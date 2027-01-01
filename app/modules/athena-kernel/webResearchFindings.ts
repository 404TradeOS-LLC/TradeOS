// Athena web-research Slice S-C — finding review queue: list + confirm /
// discard / save-to-review transitions over the S-B org-scoped store.
// Dark behind ATHENA_WEB_RESEARCH_ENABLED at the route layer; this module
// enforces the state machine and actor rules regardless:
//
// - pending_confirmation -> confirmed | discarded | in_review
// - in_review -> confirmed | discarded (owner/admin resolves the queue)
// - confirmed / discarded are terminal
// - an expired finding (30-day D3) can be discarded but never confirmed
//   or sent to review — re-research instead of serving stale
// - pending transitions belong to the finding's creator or an org admin;
//   resolving the review queue is admin-only (design: owner reviews later)
// - confirmation makes the claim a contractor-asserted reference note; it
//   still cannot price a line or face a customer (AIE-003), and the D2
//   label rides on every serialized finding, confirmed or not.
//
// Rows are read/written in the caller's RLS session; the S-B guard trigger
// pins every column except status/updated_at, so a transition can never
// rewrite the claim, citations, label, or scope.

import type { AuthContext } from "../../backend/auth/context";
import { ApiError } from "../../backend/middleware/errorHandler";
import { basePrisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { hasAnyPermission } from "../../domain";
import {
  WEB_RESEARCH_UNVERIFIED_LABEL,
  isWebResearchFindingFresh,
} from "./webResearchPolicy";
import type { WebResearchCitation } from "./webResearchService";

export type WebResearchFindingStatus =
  | "pending_confirmation"
  | "confirmed"
  | "discarded"
  | "in_review";

export type WebResearchFindingAction = "confirm" | "discard" | "review";

export interface WebResearchFindingRecord {
  id: string;
  status: WebResearchFindingStatus;
  /** D2 label, verbatim, on every status. */
  label: typeof WEB_RESEARCH_UNVERIFIED_LABEL;
  claim: string;
  citations: WebResearchCitation[];
  /** Google Search Suggestions HTML unmodified; null on legacy rows /
   * when Google sent none. Display-only, sandboxed-iframe rendered. */
  searchSuggestionsHtml: string | null;
  query: string;
  questionClass: string;
  createdById: string;
  retrievedAt: string;
  expiresAt: string;
  expired: boolean;
  confirmationRequired: boolean;
  pricedLineAllowed: false;
  customerFacingAllowed: false;
}

const TRANSITIONS: Record<WebResearchFindingStatus, Partial<Record<WebResearchFindingAction, WebResearchFindingStatus>>> = {
  pending_confirmation: { confirm: "confirmed", discard: "discarded", review: "in_review" },
  in_review: { confirm: "confirmed", discard: "discarded" },
  confirmed: {},
  discarded: {},
};

export type WebResearchTransitionDecision =
  | { allowed: true; nextStatus: WebResearchFindingStatus }
  | { allowed: false; reason: "terminal" | "invalid-transition" | "expired" | "forbidden" };

/** Pure state-machine + actor decision (unit-tested without a database). */
export function decideWebResearchTransition(input: {
  status: WebResearchFindingStatus;
  action: WebResearchFindingAction;
  retrievedAt: Date;
  now: Date;
  isCreator: boolean;
  isAdmin: boolean;
}): WebResearchTransitionDecision {
  const nextStatus = TRANSITIONS[input.status][input.action];
  if (!nextStatus) {
    return {
      allowed: false,
      reason: input.status === "confirmed" || input.status === "discarded" ? "terminal" : "invalid-transition",
    };
  }
  if (input.action !== "discard" && !isWebResearchFindingFresh(input.retrievedAt, input.now)) {
    return { allowed: false, reason: "expired" };
  }
  // Review-queue resolution is admin-only; pending findings belong to
  // their creator (an admin may always act, e.g. discarding a bad finding).
  if (input.status === "in_review" && !input.isAdmin) return { allowed: false, reason: "forbidden" };
  if (!input.isCreator && !input.isAdmin) return { allowed: false, reason: "forbidden" };
  return { allowed: true, nextStatus };
}

function isOrgAdmin(auth: AuthContext): boolean {
  return hasAnyPermission(auth.role, ["team.manage", "company.manage", "settings.manage"]);
}

function serializeFinding(
  row: {
    id: string;
    status: string;
    label: string;
    claimText: string;
    citationsJson: unknown;
    searchSuggestionsHtml: string | null;
    queryText: string;
    questionClass: string;
    createdById: string;
    retrievedAt: Date;
    expiresAt: Date;
  },
  now: Date,
): WebResearchFindingRecord {
  const citations = Array.isArray(row.citationsJson)
    ? (row.citationsJson as WebResearchCitation[])
    : [];
  return {
    id: row.id,
    status: row.status as WebResearchFindingStatus,
    // Never trust a stored label variant: the D2 label is verbatim by
    // CHECK constraint, and serialization re-asserts it.
    label: WEB_RESEARCH_UNVERIFIED_LABEL,
    claim: row.claimText,
    citations,
    searchSuggestionsHtml: row.searchSuggestionsHtml,
    query: row.queryText,
    questionClass: row.questionClass,
    createdById: row.createdById,
    retrievedAt: row.retrievedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    expired: !isWebResearchFindingFresh(row.retrievedAt, now),
    confirmationRequired: row.status !== "confirmed",
    pricedLineAllowed: false,
    customerFacingAllowed: false,
  };
}

const FINDING_SELECT = {
  id: true,
  status: true,
  label: true,
  claimText: true,
  citationsJson: true,
  searchSuggestionsHtml: true,
  queryText: true,
  questionClass: true,
  createdById: true,
  retrievedAt: true,
  expiresAt: true,
} as const;

export async function listWebResearchFindings(
  auth: AuthContext,
  status: WebResearchFindingStatus | undefined,
  now: Date = new Date(),
): Promise<WebResearchFindingRecord[]> {
  return runInDatabaseTransaction(basePrisma, async (transaction) => {
    const rows = await transaction.athenaWebResearchFinding.findMany({
      where: { orgId: auth.orgId, ...(status ? { status } : {}) },
      orderBy: [{ retrievedAt: "desc" }, { id: "asc" }],
      take: 50,
      select: FINDING_SELECT,
    });
    return rows.map((row) => serializeFinding(row, now));
  });
}

export async function transitionWebResearchFinding(
  auth: AuthContext,
  findingId: string,
  action: WebResearchFindingAction,
  now: Date = new Date(),
): Promise<WebResearchFindingRecord> {
  return runInDatabaseTransaction(basePrisma, async (transaction) => {
    const row = await transaction.athenaWebResearchFinding.findFirst({
      where: { id: findingId, orgId: auth.orgId },
      select: FINDING_SELECT,
    });
    if (!row) throw new ApiError(404, "Web research finding was not found.");
    const decision = decideWebResearchTransition({
      status: row.status as WebResearchFindingStatus,
      action,
      retrievedAt: row.retrievedAt,
      now,
      isCreator: row.createdById === auth.userId,
      isAdmin: isOrgAdmin(auth),
    });
    if (!decision.allowed) {
      if (decision.reason === "forbidden") {
        throw new ApiError(403, "You do not have permission to act on this finding.");
      }
      if (decision.reason === "expired") {
        throw new ApiError(409, "This finding has expired. Research it again instead of confirming stale reference data.");
      }
      throw new ApiError(409, "This finding can no longer change state.");
    }
    // Conditional update on the observed status: a concurrent transition
    // wins and this one conflicts instead of double-applying.
    const updated = await transaction.athenaWebResearchFinding.updateMany({
      where: { id: findingId, orgId: auth.orgId, status: row.status },
      data: { status: decision.nextStatus },
    });
    if (updated.count !== 1) {
      throw new ApiError(409, "This finding changed state. Reload the review queue and try again.");
    }
    return serializeFinding({ ...row, status: decision.nextStatus }, now);
  });
}
