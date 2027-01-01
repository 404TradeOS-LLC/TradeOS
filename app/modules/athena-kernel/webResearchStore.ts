// Athena web-research production dependencies for webResearchService:
// org opt-in read, atomic D4 budget reservation + finalize (S-C), and the
// org-scoped finding store. Dark: constructing these deps enables nothing;
// the service still refuses unless the global flag and per-org opt-in are
// on, the corpus missed, and the atomic reservation passes.
//
// Every database touch runs in a short RLS session from the caller's actor
// (runInDatabaseTransaction) — the grounding wait itself never holds a
// transaction or pool connection. Reservation/finalize go through the
// SECURITY DEFINER functions in migration
// 20261225120000_add_athena_web_research_budget_reservation, which fail
// closed on session org/actor mismatch and serialize concurrent
// reservations per org/day under an advisory lock.

import { Prisma } from "../../generated/prisma/client";
import type { AuthContext } from "../../backend/auth/context";
import { basePrisma } from "../../db/client";
import { getCurrentDatabaseSessionActor, runInDatabaseTransaction } from "../../db/requestSession";
import { getAthenaOrganizationPolicy } from "./organizationPolicy";
import { GoogleGeminiWebResearchGroundingClient } from "./webResearchGrounding";
import type { WebResearchBudgetRefusal } from "./webResearchPolicy";
import type {
  WebResearchDependencies,
  WebResearchFinding,
  WebResearchLedgerEntry,
  WebResearchReservation,
  WebResearchReservationInput,
} from "./webResearchService";

const BUDGET_REFUSALS: ReadonlySet<string> = new Set([
  "invalid-input",
  "daily-cap-disabled",
  "daily-count-cap-reached",
  "sub-budget-exhausted",
  "daily-cap-exhausted",
]);

export function createProductionWebResearchDependencies(
  auth: AuthContext,
  env: NodeJS.ProcessEnv = process.env,
): WebResearchDependencies {
  return {
    grounding: new GoogleGeminiWebResearchGroundingClient(env),
    env,
    // Fail closed on identity mismatch: the opt-in is read for the
    // authenticated org only, never an org id supplied by a caller/tool.
    readOrgOptIn: async (orgId) => {
      if (orgId !== auth.orgId) return false;
      const policy = await getAthenaOrganizationPolicy(auth);
      return policy.allowWebResearch === true;
    },
    reserveBudget: async (input: WebResearchReservationInput): Promise<WebResearchReservation> => {
      if (input.orgId !== auth.orgId || input.actorUserId !== auth.userId) {
        return { allowed: false, reason: "invalid-input" };
      }
      return runInDatabaseTransaction(basePrisma, async (transaction) => {
        const rows = await transaction.$queryRaw<
          Array<{ reservation_id: string | null; refusal_reason: string | null }>
        >(
          Prisma.sql`select reservation_id, refusal_reason from public.athena_reserve_web_research_budget(
            ${input.orgId}::uuid, ${input.actorUserId}::uuid, ${input.requestId}, ${input.traceId},
            ${new Prisma.Decimal(input.reservedUsd)}, ${new Prisma.Decimal(input.dailyCapUsd)})`,
        );
        const row = rows[0];
        if (row?.reservation_id) return { allowed: true, reservationId: row.reservation_id };
        const reason = row?.refusal_reason ?? "";
        return {
          allowed: false,
          reason: (BUDGET_REFUSALS.has(reason) ? reason : "invalid-input") as WebResearchBudgetRefusal,
        };
      });
    },
    finalizeLedger: async (reservationId: string, entry: WebResearchLedgerEntry): Promise<void> => {
      if (entry.orgId !== auth.orgId || entry.actorUserId !== auth.userId) {
        throw new Error("Web research ledger scope does not match the authenticated actor.");
      }
      await runInDatabaseTransaction(basePrisma, async (transaction) => {
        await transaction.$queryRaw(
          // Explicit casts: Prisma binds JS null as unknown and JS numbers
          // as bigint, which does not match the function's text/integer
          // signature (42883) when failureCode/providerVersion are null.
          Prisma.sql`select public.athena_finalize_web_research_budget(
            ${reservationId}::uuid, ${entry.orgId}::uuid, ${entry.actorUserId}::uuid,
            ${entry.status}::text, ${entry.failureCode ?? null}::text, ${entry.model}::text,
            ${entry.providerVersion ?? null}::text, ${entry.inputTokens ?? null}::integer,
            ${entry.outputTokens ?? null}::integer, ${new Prisma.Decimal(entry.estimatedUsd)}::numeric,
            ${entry.groundingQueryCount}::integer, ${entry.latencyMs}::integer) as finalized`,
        );
      });
    },
    storeFinding: async (finding: WebResearchFinding, actorUserId: string): Promise<string> => {
      if (finding.orgId !== auth.orgId || actorUserId !== auth.userId) {
        throw new Error("Web research finding scope does not match the authenticated actor.");
      }
      return runInDatabaseTransaction(basePrisma, async (transaction) => {
        const row = await transaction.athenaWebResearchFinding.create({
          data: {
            orgId: finding.orgId,
            createdById: actorUserId,
            status: finding.status,
            questionClass: finding.questionClass,
            queryText: finding.query,
            claimText: finding.claim,
            label: finding.label,
            citationsJson: finding.citations as unknown as Prisma.InputJsonValue,
            searchSuggestionsHtml: finding.searchSuggestionsHtml,
            retrievedAt: new Date(finding.retrievedAt),
            expiresAt: new Date(finding.expiresAt),
          },
          select: { id: true },
        });
        return row.id;
      });
    },
  };
}

/**
 * Resolve production deps for the tool registry (Slice S-C registration).
 * The registry is built once without an actor, so deps resolve from the
 * ambient session actor the chat controller established; a missing or
 * mismatched actor fails closed (opt-in false, reservation invalid) and
 * can never spend or store.
 */
export function createWebResearchDependenciesForScope(scope: {
  orgId: string;
  actorUserId: string;
}): WebResearchDependencies {
  const auth = getCurrentDatabaseSessionActor();
  if (!auth || auth.orgId !== scope.orgId || auth.userId !== scope.actorUserId) {
    return {
      grounding: new GoogleGeminiWebResearchGroundingClient({} as NodeJS.ProcessEnv),
      readOrgOptIn: async () => false,
      reserveBudget: async () => ({ allowed: false, reason: "invalid-input" }),
      finalizeLedger: async () => undefined,
      storeFinding: async () => {
        throw new Error("Web research finding scope does not match the authenticated actor.");
      },
    };
  }
  return createProductionWebResearchDependencies(auth);
}
