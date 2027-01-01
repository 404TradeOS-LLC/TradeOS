import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import { getRequestDatabaseClient, runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import { getOrganizationEstimatorDefault, resolveOrganizationCompanyName } from "../documents/branding";
import { estimatorOverrideForStorage, estimatorOverrideFromJson, estimatorOverrideToDto, freezeDocumentEstimator } from "../documents/estimator";
import { ProposalGeneratorService } from "../proposal-generator/service";
import { ProposalDocument } from "../proposal-generator/types";
import type { CopperlineCoverImageRef } from "../documents/pdf-copperline";
import { ProjectIntakeService } from "../project-intake/service";
import { ActivityTimelineService } from "../intelligence/service";
import { getDefaultAthenaEventService } from "../athena-events/service";
import { legacyProjectStatusMap, legacyProposalStatusMap, normalizeEstimateStatus, normalizeProposalStatus } from "../../domain";
import { verifyDraftClaims } from "../athena-kernel/truthprotocol";
import { buildSendClaimsForEstimate, frozenSnapshotTextState, latestVerifiedSnapshot } from "./sendClaims";
import type { SendRefusedLine, SendSnapshot } from "./sendClaims";
import { clampQueueLimit, decodeUpdatedAtCursor, encodeUpdatedAtCursor, buildUpdatedAtRange, QueuePage } from "../shared/pagination";
import { expandCanonicalStatusFilter } from "../shared/statusFilter";
import { CreateProposalAllowanceInput, CreateProposalInput, CreateProposalSelectionInput, ProposalAllowanceDTO, ProposalChildDeleteResult, ProposalDTO, ProposalDeliveryDTO, ProposalDraftPreviewDTO, ProposalQueueFilters, ProposalQueueItemDTO, ProposalSelectionDTO, ProposalSelectionStatus, UpdateProposalAllowanceInput, UpdateProposalInput, UpdateProposalSelectionInput } from "./types";
import { isValidSignatureDataUrl } from "./signatureValidation";
import {
  assertDocumentEmailConfigured,
  capDocumentEmailLines,
  DocumentEmailNotConfiguredError,
  enqueueDocumentEmail,
} from "../email/documentDelivery";
import { PaymentTermsService } from "../payment-terms/service";
import { deriveAuthoredSchedule, dollarsToCents } from "../payment-terms/math";
import { frozenPaymentScheduleRows, latestFrozenPaymentTerms } from "../payment-terms/snapshot";

/** Proposal/portal totals are rounded whole dollars (Billy, Dec 21). */
function formatWholeDollars(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(Math.round(value));
}

/**
 * Lane B (Dec 26 job-add audit): proposal money columns
 * (priceLow/priceHigh/finalPrice, allowance amount) are
 * Decimal(14, 2). The controller schema enforces this for HTTP
 * callers; the service re-checks so internal/Athena callers cannot
 * store a non-finite, negative, column-overflowing, or inverted-range
 * price either.
 */
const MAX_PROPOSAL_MONEY = 999_999_999_999.99;

function assertProposalMoneyField(field: string, value: number | null | undefined): void {
  if (value === undefined || value === null) return;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_PROPOSAL_MONEY) {
    throw new ApiError(400, `${field} must be a finite amount between 0 and ${MAX_PROPOSAL_MONEY}`);
  }
}

function assertProposalMoney(input: {
  priceLow?: number | null;
  priceHigh?: number | null;
  finalPrice?: number | null;
}): void {
  assertProposalMoneyField("priceLow", input.priceLow);
  assertProposalMoneyField("priceHigh", input.priceHigh);
  assertProposalMoneyField("finalPrice", input.finalPrice);
  if (input.priceLow != null && input.priceHigh != null && input.priceLow > input.priceHigh) {
    throw new ApiError(400, "priceLow must not exceed priceHigh");
  }
}

/**
 * Stored project statuses that may still move to "estimating" when a
 * proposal is created/sent/resent/rejected/duplicated: every legacy
 * spelling that normalizes to lead/estimating, plus on_hold (whose
 * transition map allows estimating). Awarded/active/completed/
 * archived — and legacy won/accepted/contract — are deliberately
 * absent: a proposal action must never un-award a won project
 * (Lane B, Dec 26 job-add audit).
 */
const ESTIMATING_ELIGIBLE_PROJECT_STATUSES = Object.entries(legacyProjectStatusMap)
  .filter(([, canonical]) => canonical === "lead" || canonical === "estimating" || canonical === "on_hold")
  .map(([stored]) => stored);

/**
 * Portal Request changes dark flag (prep 2026-12-26). Default OFF: the
 * endpoint 503s and the web form is hidden until BOTH the API and web
 * environments set PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED=true (after
 * the migration is applied and staging pixel acceptance passes).
 * True-only parsing, matching the other dark flags.
 */
export function isPortalProposalRequestChangesEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED === "true";
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalize(entry)])
    );
  }
  return value;
}

function proposalRequestHash(input: CreateProposalInput): string {
  // orgId is request scope, not request content; confirmedNoMatch is the
  // contractor's explicit confirmation, not proposal content. Neither may
  // change the hash, or a retry that gains (or loses) the flag would 409
  // instead of replaying the original draft.
  const request = Object.fromEntries(
    Object.entries(input).filter(([key]) => key !== "orgId" && key !== "confirmedNoMatch"),
  );
  return createHash("sha256").update(JSON.stringify(canonicalize(request))).digest("hex");
}

async function withProposalCreateSavepoint<T>(operation: () => Promise<T>): Promise<T> {
  const activeTransaction = getRequestDatabaseClient();
  if (!activeTransaction) return operation();

  // A duplicate insert aborts the current PostgreSQL transaction. Isolate the
  // insert and its project side effect so the caller can read the winner after rollback.
  const savepoint = `proposal_create_${randomUUID().replace(/-/g, "")}`;
  await activeTransaction.$executeRawUnsafe(`SAVEPOINT "${savepoint}"`);
  try {
    const result = await operation();
    await activeTransaction.$executeRawUnsafe(`RELEASE SAVEPOINT "${savepoint}"`);
    return result;
  } catch (error) {
    await activeTransaction.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT "${savepoint}"`);
    await activeTransaction.$executeRawUnsafe(`RELEASE SAVEPOINT "${savepoint}"`);
    throw error;
  }
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");
}

interface PaymentScheduleEntry {
  label: string;
  amountPercent: number;
  notes?: string;
}

export class ProposalsService {
  private readonly proposalGenerator = new ProposalGeneratorService();
  private readonly projectIntake = new ProjectIntakeService();
  private readonly activityService = new ActivityTimelineService();
  private readonly paymentTerms = new PaymentTermsService();

  /**
   * Move a pre-award project to "estimating" without ever regressing a
   * won/active/finished project. The status predicate is part of the
   * UPDATE itself, so a concurrent award cannot be overwritten by a
   * stale read; orgId scopes the write when known (defense in depth
   * alongside RLS).
   */
  private async markProjectEstimating(projectId: string, orgId?: string | null): Promise<void> {
    await prisma.project.updateMany({
      where: {
        id: projectId,
        ...(orgId ? { orgId } : {}),
        status: { in: ESTIMATING_ELIGIBLE_PROJECT_STATUSES },
      },
      data: { status: "estimating" },
    });
  }

  async create(input: CreateProposalInput): Promise<ProposalDTO> {
    assertProposalMoney(input);
    const row = input.estimateId
      ? await this.createFromEstimate(input)
      : await this.createFromProject(input);
    // DES-10 Status Check: the unkeyed (legacy) create path records the
    // same confirmation event as the keyed path. A flag without a key
    // must not silently drop the contractor's explicit confirmation;
    // this path has no replays, so a retry creates a second draft (the
    // legacy path's pre-existing behavior).
    if (input.confirmedNoMatch === true && input.orgId) {
      await this.recordStatusCheckConfirmation(row, input.orgId, input.estimateId ?? null, null);
    }
    return toDTO(row);
  }

  /**
   * Persist a contractor's explicit Status Check no-match confirmation as
   * a `proposal.status_check_confirmed` activity event on the project.
   * Recorded only on a genuinely fresh create, never on a replay; the
   * flag is never part of the idempotency hash.
   */
  private async recordStatusCheckConfirmation(
    row: { id: string; projectId: string },
    orgId: string,
    estimateId: string | null,
    idempotencyKey: string | null,
  ): Promise<void> {
    await this.activityService.record({
      orgId,
      entityType: "project",
      entityId: row.projectId,
      eventType: "proposal.status_check_confirmed",
      title:
        "Contractor confirmed no proposal for this project and estimate was present in the loaded list; created again",
      metadata: {
        proposalId: row.id,
        estimateId,
        idempotencyKey,
      },
    });
  }

  /**
   * Creates one proposal for an organization-scoped request key. A replay
   * returns the original proposal; reusing the key for different input fails
   * with 409. The database unique constraint arbitrates simultaneous requests.
   */
  async createWithIdempotency(
    input: CreateProposalInput,
    idempotencyKey: string
  ): Promise<{ proposal: ProposalDTO; replayed: boolean }> {
    assertProposalMoney(input);
    if (!input.orgId) throw new ApiError(400, "Organization context is required");
    const requestHash = proposalRequestHash(input);
    let projectId: string;

    if (input.estimateId) {
      const estimate = await prisma.estimate.findFirst({
        where: { id: input.estimateId, orgId: input.orgId },
        select: { projectId: true },
      });
      if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);
      projectId = estimate.projectId;
    } else {
      if (!input.projectId) throw new ApiError(400, "projectId is required when estimateId is not provided");
      const project = await this.getProjectDraftContext(input.projectId, input.orgId);
      projectId = project.id;
    }

    const findReplay = async () => {
      const existing = await prisma.proposal.findFirst({
        where: { projectId, idempotencyKey, project: { orgId: input.orgId } },
        // Load the child collections too: a replay returns the original
        // proposal, and Prisma excludes relations unless requested, so
        // without these the replay would report empty selections and a
        // zero allowances total for a proposal that has both.
        include: {
          deliveries: { orderBy: { occurredAt: "desc" } },
          selections: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
          allowances: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      });
      if (!existing) return null;
      if (existing.idempotencyHash !== requestHash) {
        // Stable details.code (same convention as organization_name_required):
        // the web classifies a 409 by this code, not by message text, so a
        // draft-estimate rejection must not look like key reuse.
        throw new ApiError(409, "This proposal request key was already used with different details. Check the project proposal list before starting a new draft.", { code: "idempotency_key_reused" });
      }
      return { proposal: toDTO(existing), replayed: true as const };
    };

    const replay = await findReplay();
    if (replay) return replay;

    try {
      const row = await withProposalCreateSavepoint(() =>
        input.estimateId
          ? this.createFromEstimate(input, { idempotencyKey, requestHash })
          : this.createFromProject(input, { idempotencyKey, requestHash })
      );
      if (input.confirmedNoMatch === true) {
        // A replay records nothing — the original attempt already
        // recorded it (or never carried the flag).
        await this.recordStatusCheckConfirmation(row, input.orgId, input.estimateId ?? null, idempotencyKey);
      }
      return { proposal: toDTO(row), replayed: false };
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      const concurrentReplay = await findReplay();
      if (concurrentReplay) return concurrentReplay;
      throw error;
    }
  }

  async listByProject(projectId: string, orgId?: string): Promise<ProposalDTO[]> {
    const rows = await prisma.proposal.findMany({
      where: { projectId, project: orgId ? { orgId } : undefined },
      // Load the child collections too: Prisma excludes relations unless
      // requested, so without these every listed proposal would report
      // empty selections and a zero allowances total.
      include: {
        deliveries: { orderBy: { occurredAt: "desc" } },
        selections: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        allowances: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(toDTO);
  }

  /**
   * Organization-wide, newest-activity-first proposal queue. "Unsigned"
   * means no Contract row references this proposal yet (conversion is the
   * Contract's existence, independent of that contract's own signature
   * state). "Stale" is caller-defined via `staleBefore` against `sentAt` —
   * this domain has no canonical canceled/voided proposal status, so that
   * exclusion rule from the product spec has nothing to apply to today.
   */
  async listOrganizationQueue(filters: ProposalQueueFilters): Promise<QueuePage<ProposalQueueItemDTO>> {
    const limit = clampQueueLimit(filters.limit);
    const conditions: Prisma.ProposalWhereInput[] = [{ project: { orgId: filters.orgId } }];

    if (filters.statuses?.length) conditions.push({ status: { in: expandCanonicalStatusFilter(filters.statuses, legacyProposalStatusMap) } });
    if (filters.sent === true) conditions.push({ sentAt: { not: null } });
    if (filters.sent === false) conditions.push({ sentAt: null });
    if (filters.viewed === true) conditions.push({ viewedAt: { not: null } });
    if (filters.viewed === false) conditions.push({ viewedAt: null });
    if (filters.unsigned === true) conditions.push({ contracts: { none: {} } });
    if (filters.unsigned === false) conditions.push({ contracts: { some: {} } });
    if (filters.staleBefore) conditions.push({ sentAt: { lte: new Date(filters.staleBefore) } });

    const updatedAtRange = buildUpdatedAtRange(filters);
    if (updatedAtRange) conditions.push({ updatedAt: updatedAtRange });

    // filterWhere excludes the cursor predicate so count() reflects the
    // exact total for the filter, not just rows remaining after the cursor
    // position — pageWhere adds the cursor on top of it for findMany only.
    const filterWhere: Prisma.ProposalWhereInput = { AND: conditions };
    let pageWhere = filterWhere;
    if (filters.cursor) {
      const cursor = decodeUpdatedAtCursor(filters.cursor);
      pageWhere = {
        AND: [
          ...conditions,
          { OR: [{ updatedAt: { lt: cursor.updatedAt } }, { AND: [{ updatedAt: cursor.updatedAt }, { id: { lt: cursor.id } }] }] },
        ],
      };
    }

    const [total, rows] = await Promise.all([
      prisma.proposal.count({ where: filterWhere }),
      prisma.proposal.findMany({
        where: pageWhere,
        // Explicit column list (#1093): a select-all read 500s the whole
        // queue when the database lags the code by an additive column
        // (here: the DES-10-F7 signature columns). The queue item consumes
        // only these columns, mirroring the invoices queue's
        // explicit-column raw SQL.
        select: {
          id: true,
          projectId: true,
          status: true,
          finalPrice: true,
          sentAt: true,
          viewedAt: true,
          updatedAt: true,
          project: { select: { name: true, customer: { select: { name: true } } } },
          contracts: { select: { id: true }, orderBy: { createdAt: "desc" }, take: 1 },
        },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: limit,
      }),
    ]);

    const items = rows.map(toQueueItemDTO);
    const last = rows[rows.length - 1];
    const nextCursor = rows.length === limit && last ? encodeUpdatedAtCursor({ updatedAt: last.updatedAt, id: last.id }) : null;

    return { items, total, nextCursor };
  }

  async getById(id: string, orgId?: string): Promise<ProposalDTO> {
    const row = await this.findOrThrow(id, orgId);
    const dto = toDTO(row);
    // S102: cent-exact terms (rows authoritative, legacy JSON converted for
    // presentation). A broken legacy schedule never breaks the read; the
    // send/accept gates surface it as a refusal.
    dto.paymentTerms = await this.paymentTerms.getTermsSafe(id, orgId);
    return dto;
  }

  // --- DES-10-F8: proposal selections (Copperline section 03) ---
  // Selections and allowances are editable through the same draft rules as
  // the proposal itself (see update()): an accepted proposal, or one with a
  // contract, is immutable. Nothing here touches acceptance, estimate
  // finalization, or totals — allowancesTotal is display-only.

  /**
   * Serialize child mutations against proposal acceptance. Acceptance
   * commits through a conditional update on the proposal row, so taking a
   * row lock on the parent first — inside the same transaction as the child
   * write — orders the two: whichever commits first wins, and the loser
   * re-reads the committed state (the editability check below, or the
   * conditional updateMany/deleteMany predicate) instead of racing past it.
   * Mirrors EstimateEngineService.lockEstimateForMutation. Skipped when the
   * client cannot run raw SQL (mocked Prisma in unit tests), where the
   * conditional predicates remain the only guard.
   */
  private async lockProposalForMutation(proposalId: string): Promise<void> {
    if (typeof prisma.$queryRaw !== "function") return;
    await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id
      FROM public.proposals
      WHERE id = CAST(${proposalId} AS uuid)
      FOR UPDATE
    `);
  }

  /**
   * Advance the parent proposal's revision after a child mutation, so a
   * customer holding the approval page rendered before the change cannot
   * accept the stale revision: acceptAsPortalCustomer compares the
   * proposal's updatedAt against the expectedUpdatedAt the page rendered
   * with, and a child-only change left updatedAt untouched. Runs inside
   * the same transaction as the child write, under the parent row lock.
   */
  private async bumpProposalRevision(proposalId: string): Promise<string> {
    const updatedAt = new Date();
    await prisma.proposal.update({ where: { id: proposalId }, data: { updatedAt } });
    return updatedAt.toISOString();
  }

  /**
   * Optimistic-concurrency guard for child mutations, checked under the
   * parent row lock before the child write. The staff editor sends the
   * revision it rendered; if another writer advanced the proposal first,
   * the child write refuses instead of bumping past that edit — so the
   * editor can adopt the returned revision after its own child change
   * (preserving unsaved fields) without ever adopting a revision that
   * contains someone else's unsaved-over edit. Omitted token (older
   * clients) keeps the previous unguarded behavior.
   */
  private async assertChildMutationRevision(
    proposalId: string,
    expectedUpdatedAt: string | undefined,
    orgId?: string
  ): Promise<void> {
    const expected = parseExpectedUpdatedAt(expectedUpdatedAt);
    if (!expected) return;
    const row = await prisma.proposal.findFirst({
      where: { id: proposalId, project: orgId ? { orgId } : undefined },
      select: { updatedAt: true },
    });
    if (!row) throw new ApiError(404, `Proposal ${proposalId} not found`);
    if (row.updatedAt.getTime() !== expected.getTime()) {
      throw new ApiError(409, "This proposal changed since you opened it — reload the page to see the latest version before saving.", { code: "proposal_revision_conflict" });
    }
  }

  /**
   * Lifecycle counterpart of assertChildMutationRevision (#1728): when
   * the staff page presents the revision it rendered, a lifecycle
   * transition (send/resend/decline/accept) refuses with 409 if another
   * writer advanced the proposal first. That is what makes the returned
   * post-transition revision safe for the mounted editor to adopt —
   * it cannot contain an intervening writer's edit. The conditional
   * updateMany in each transition also predicates on the loaded
   * updatedAt, so the check is atomic. Omitted token (older/API
   * clients) keeps the previous unguarded behavior.
   */
  private assertLifecycleRevision(
    row: { updatedAt: Date },
    expectedUpdatedAt: string | undefined
  ): void {
    const expected = parseExpectedUpdatedAt(expectedUpdatedAt);
    if (!expected) return;
    if (row.updatedAt.getTime() !== expected.getTime()) {
      throw new ApiError(409, "This proposal changed since you opened it — reload the page to see the latest version before saving.", { code: "proposal_revision_conflict" });
    }
  }

  /**
   * Run a child mutation inside one transaction (reusing the active request
   * transaction when one exists) so the parent lock above and the child
   * write commit or roll back together. Falls through to the direct call
   * when the client has no $transaction (mocked Prisma in unit tests);
   * there the request-scoped transaction already provides the boundary, or
   * there is no concurrent writer to serialize against.
   */
  private async inProposalMutationTransaction<T>(operation: () => Promise<T>): Promise<T> {
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  async listSelections(proposalId: string, orgId?: string): Promise<ProposalSelectionDTO[]> {
    await this.findOrThrow(proposalId, orgId);
    const rows = await prisma.proposalSelection.findMany({
      where: { proposalId, proposal: { project: orgId ? { orgId } : undefined } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    return rows.map(toSelectionDTO);
  }

  async createSelection(proposalId: string, input: CreateProposalSelectionInput, orgId?: string): Promise<ProposalSelectionDTO> {
    return this.inProposalMutationTransaction(() => this.createSelectionInTransaction(proposalId, input, orgId));
  }

  private async createSelectionInTransaction(proposalId: string, input: CreateProposalSelectionInput, orgId?: string): Promise<ProposalSelectionDTO> {
    await this.lockProposalForMutation(proposalId);
    const parent = await this.findEditableProposal(proposalId, orgId);
    await this.assertChildMutationRevision(proposalId, input.expectedUpdatedAt, orgId);
    const validated = validateSelectionInput(input);
    if (validated.label === undefined) throw new ApiError(400, "Selection label must be 1-120 characters");
    const childOrgId = parent.project.orgId ?? orgId;
    if (!childOrgId) throw new ApiError(500, `Proposal ${proposalId} is missing organization scope`);
    // Allocate after the highest surviving row, not the row count: after a
    // delete, count() would reuse a deleted slot and the new row could land
    // before a surviving one. Runs under the parent row lock, inside the
    // same transaction as the insert (see lockProposalForMutation).
    const maxSortOrder = await prisma.proposalSelection.aggregate({ where: { proposalId }, _max: { sortOrder: true } });
    const sortOrder = (maxSortOrder._max.sortOrder ?? -1) + 1;
    const row = await prisma.proposalSelection.create({
      data: {
        orgId: childOrgId,
        proposalId,
        sortOrder,
        label: validated.label,
        detail: validated.detail ?? null,
        status: validated.status ?? "action_required",
        dueDate: validated.dueDate ?? null,
      },
    });
    const proposalUpdatedAt = await this.bumpProposalRevision(proposalId);
    return { ...toSelectionDTO(row), proposalUpdatedAt };
  }

  async updateSelection(selectionId: string, proposalId: string, input: UpdateProposalSelectionInput, orgId?: string): Promise<ProposalSelectionDTO> {
    return this.inProposalMutationTransaction(() => this.updateSelectionInTransaction(selectionId, proposalId, input, orgId));
  }

  private async updateSelectionInTransaction(selectionId: string, proposalId: string, input: UpdateProposalSelectionInput, orgId?: string): Promise<ProposalSelectionDTO> {
    await this.lockProposalForMutation(proposalId);
    await this.assertChildMutationRevision(proposalId, input.expectedUpdatedAt, orgId);
    const validated = validateSelectionInput(input, true);
    const updated = await prisma.proposalSelection.updateMany({
      where: {
        id: selectionId,
        proposal: {
          id: proposalId,
          status: { not: "accepted" },
          contracts: { none: {} },
          project: orgId ? { orgId } : undefined,
        },
      },
      data: {
        label: validated.label,
        detail: validated.detail,
        status: validated.status,
        dueDate: validated.dueDate,
      },
    });
    if (updated.count !== 1) throw await this.selectionWriteError(selectionId, proposalId, orgId);
    const proposalUpdatedAt = await this.bumpProposalRevision(proposalId);
    const row = await prisma.proposalSelection.findFirstOrThrow({ where: { id: selectionId } });
    return { ...toSelectionDTO(row), proposalUpdatedAt };
  }

  async deleteSelection(
    selectionId: string,
    proposalId: string,
    orgId?: string,
    expectedUpdatedAt?: string
  ): Promise<ProposalChildDeleteResult> {
    return this.inProposalMutationTransaction(() =>
      this.deleteSelectionInTransaction(selectionId, proposalId, orgId, expectedUpdatedAt)
    );
  }

  private async deleteSelectionInTransaction(
    selectionId: string,
    proposalId: string,
    orgId?: string,
    expectedUpdatedAt?: string
  ): Promise<ProposalChildDeleteResult> {
    await this.lockProposalForMutation(proposalId);
    await this.assertChildMutationRevision(proposalId, expectedUpdatedAt, orgId);
    const deleted = await prisma.proposalSelection.deleteMany({
      where: {
        id: selectionId,
        proposal: {
          id: proposalId,
          status: { not: "accepted" },
          contracts: { none: {} },
          project: orgId ? { orgId } : undefined,
        },
      },
    });
    if (deleted.count !== 1) throw await this.selectionWriteError(selectionId, proposalId, orgId);
    return { proposalUpdatedAt: await this.bumpProposalRevision(proposalId) };
  }

  // --- DES-10-F8: proposal allowances (Copperline section 04) ---

  async listAllowances(proposalId: string, orgId?: string): Promise<ProposalAllowanceDTO[]> {
    await this.findOrThrow(proposalId, orgId);
    const rows = await prisma.proposalAllowance.findMany({
      where: { proposalId, proposal: { project: orgId ? { orgId } : undefined } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    return rows.map(toAllowanceDTO);
  }

  async createAllowance(proposalId: string, input: CreateProposalAllowanceInput, orgId?: string): Promise<ProposalAllowanceDTO> {
    return this.inProposalMutationTransaction(() => this.createAllowanceInTransaction(proposalId, input, orgId));
  }

  private async createAllowanceInTransaction(proposalId: string, input: CreateProposalAllowanceInput, orgId?: string): Promise<ProposalAllowanceDTO> {
    await this.lockProposalForMutation(proposalId);
    const parent = await this.findEditableProposal(proposalId, orgId);
    await this.assertChildMutationRevision(proposalId, input.expectedUpdatedAt, orgId);
    const validated = validateAllowanceInput(input);
    if (validated.description === undefined || validated.amount === undefined) {
      throw new ApiError(400, "Allowance description and amount are required");
    }
    const childOrgId = parent.project.orgId ?? orgId;
    if (!childOrgId) throw new ApiError(500, `Proposal ${proposalId} is missing organization scope`);
    // Allocate after the highest surviving row, not the row count: after a
    // delete, count() would reuse a deleted slot and the new row could land
    // before a surviving one. Runs under the parent row lock, inside the
    // same transaction as the insert (see lockProposalForMutation).
    const maxSortOrder = await prisma.proposalAllowance.aggregate({ where: { proposalId }, _max: { sortOrder: true } });
    const sortOrder = (maxSortOrder._max.sortOrder ?? -1) + 1;
    const row = await prisma.proposalAllowance.create({
      data: {
        orgId: childOrgId,
        proposalId,
        sortOrder,
        description: validated.description,
        amount: validated.amount,
      },
    });
    const proposalUpdatedAt = await this.bumpProposalRevision(proposalId);
    return { ...toAllowanceDTO(row), proposalUpdatedAt };
  }

  async updateAllowance(allowanceId: string, proposalId: string, input: UpdateProposalAllowanceInput, orgId?: string): Promise<ProposalAllowanceDTO> {
    return this.inProposalMutationTransaction(() => this.updateAllowanceInTransaction(allowanceId, proposalId, input, orgId));
  }

  private async updateAllowanceInTransaction(allowanceId: string, proposalId: string, input: UpdateProposalAllowanceInput, orgId?: string): Promise<ProposalAllowanceDTO> {
    await this.lockProposalForMutation(proposalId);
    await this.assertChildMutationRevision(proposalId, input.expectedUpdatedAt, orgId);
    const validated = validateAllowanceInput(input, true);
    const updated = await prisma.proposalAllowance.updateMany({
      where: {
        id: allowanceId,
        proposal: {
          id: proposalId,
          status: { not: "accepted" },
          contracts: { none: {} },
          project: orgId ? { orgId } : undefined,
        },
      },
      data: {
        description: validated.description,
        amount: validated.amount,
      },
    });
    if (updated.count !== 1) throw await this.allowanceWriteError(allowanceId, proposalId, orgId);
    const proposalUpdatedAt = await this.bumpProposalRevision(proposalId);
    const row = await prisma.proposalAllowance.findFirstOrThrow({ where: { id: allowanceId } });
    return { ...toAllowanceDTO(row), proposalUpdatedAt };
  }

  async deleteAllowance(
    allowanceId: string,
    proposalId: string,
    orgId?: string,
    expectedUpdatedAt?: string
  ): Promise<ProposalChildDeleteResult> {
    return this.inProposalMutationTransaction(() =>
      this.deleteAllowanceInTransaction(allowanceId, proposalId, orgId, expectedUpdatedAt)
    );
  }

  private async deleteAllowanceInTransaction(
    allowanceId: string,
    proposalId: string,
    orgId?: string,
    expectedUpdatedAt?: string
  ): Promise<ProposalChildDeleteResult> {
    await this.lockProposalForMutation(proposalId);
    await this.assertChildMutationRevision(proposalId, expectedUpdatedAt, orgId);
    const deleted = await prisma.proposalAllowance.deleteMany({
      where: {
        id: allowanceId,
        proposal: {
          id: proposalId,
          status: { not: "accepted" },
          contracts: { none: {} },
          project: orgId ? { orgId } : undefined,
        },
      },
    });
    if (deleted.count !== 1) throw await this.allowanceWriteError(allowanceId, proposalId, orgId);
    return { proposalUpdatedAt: await this.bumpProposalRevision(proposalId) };
  }

  /**
   * Beta item #11: the proposal form's company default must be the org's
   * configured company, not the bare organization record name — the same
   * name the PDFs print. `resolveOrganizationCompanyName` shares the
   * `getDocumentBrand` precedence (Brand Studio display name → legacy
   * organization-settings company name → caller-supplied name →
   * organization record name → "Your Company Name"); the record name is
   * the account name, not the contractor's trading name, so defaulting
   * to it put "404 TradeOS LLC" on the form while the org trades as
   * something else. The caller-supplied slot carries the project row's
   * organization name so an org with no brand configured at all still
   * resolves to its own record name. The name-only resolver is used
   * here instead of the full `getDocumentBrand` on purpose: the
   * proposal path needs just the name, not the Brand Studio profile,
   * preview, logos, or colors.
   */
  private async resolveDefaultCompanyName(orgId: string | undefined, fallbackCompanyName?: string): Promise<string> {
    if (!orgId) return fallbackCompanyName ?? "Your Company";
    return resolveOrganizationCompanyName(orgId, fallbackCompanyName);
  }

  async previewProjectDraft(projectId: string, orgId?: string, companyName?: string): Promise<ProposalDraftPreviewDTO> {
    const project = await this.getProjectDraftContext(projectId, orgId);
    const latestVisit = project.siteVisits[0];
    const resolvedCompanyName = companyName ?? (await this.resolveDefaultCompanyName(orgId, project.organization?.name));
    const draft = this.projectIntake.buildProposalDraft({
      companyName: resolvedCompanyName,
      customerName: project.customer?.name,
      projectName: project.name,
      simpleScope: project.simpleScope,
      jobType: project.jobType,
      projectAddress: project.siteAddress,
      notes: latestVisit?.notes,
      transcript: latestVisit?.transcript,
      measurements: asRecord(latestVisit?.measurementsJson),
    });

    return {
      companyName: resolvedCompanyName,
      normalizedJobType: draft.normalizedJobType,
      confidenceScore: latestVisit?.confidenceScore ? toNullableNumber(latestVisit.confidenceScore) : null,
      missingInfo: toStringArray(latestVisit?.missingInfoJson),
      aiQuestions: toStringArray(latestVisit?.aiQuestionsJson),
      scopeOfWork: draft.scopeOfWork,
      assumptions: draft.assumptions,
      exclusions: draft.exclusions,
      timeline: draft.timeline,
      priceLow: draft.priceLow,
      priceHigh: draft.priceHigh,
      paymentSchedule: draft.paymentSchedule,
    };
  }

  async update(id: string, input: UpdateProposalInput, orgId?: string): Promise<ProposalDTO> {
    // Lock before reading/revalidating terms: a concurrent terms PUT must
    // not commit between revalidation and applyRevalidatedTerms, or the
    // stale prepared package would silently restore the old schedule.
    return this.inProposalMutationTransaction(async () => {
    await this.lockProposalForMutation(id);
    const existing = await this.findOrThrow(id, orgId);
    // Optimistic concurrency (pages audit §5.3): refuse a save from a
    // stale editor instead of silently overwriting a newer edit. The
    // row lock above serializes writers, and the updateMany predicate
    // below re-checks atomically. Stable details.code so the web can
    // tell a revision conflict from the immutability 409.
    const expectedUpdatedAt = parseExpectedUpdatedAt(input.expectedUpdatedAt);
    if (expectedUpdatedAt && existing.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
      throw new ApiError(409, "This proposal changed since you opened it — reload the page to see the latest version before saving.", { code: "proposal_revision_conflict" });
    }
    // Lane B: validate the merged money fields — a partial update that
    // only raises priceLow can still invert the stored range.
    assertProposalMoney({
      priceLow: input.priceLow !== undefined ? input.priceLow : toNullableNumber(existing.priceLow),
      priceHigh: input.priceHigh !== undefined ? input.priceHigh : toNullableNumber(existing.priceHigh),
      finalPrice: input.finalPrice !== undefined ? input.finalPrice : toNullableNumber(existing.finalPrice),
    });
    // S102 §4.9: a finalPrice edit revalidates stored terms in the same
    // request; a broken invariant refuses the price edit with the delta.
    const revalidatedTerms =
      input.paymentTerms === undefined
        ? await this.paymentTerms.revalidateForPriceChange(id, input.finalPrice, orgId)
        : null;
    const updated = await prisma.proposal.updateMany({
      where: {
        id,
        project: orgId ? { orgId } : undefined,
        status: { not: "accepted" },
        contracts: { none: {} },
        ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
      },
      data: {
        companyName: input.companyName,
        showLineItemDetail: input.showLineItemDetail,
        scopeOfWork: input.scopeOfWork,
        assumptions: input.assumptions,
        exclusions: input.exclusions,
        timeline: input.timeline,
        priceLow: input.priceLow,
        priceHigh: input.priceHigh,
        finalPrice: input.finalPrice,
        paymentScheduleJson:
          input.paymentScheduleJson === undefined
            ? undefined
            : (this.normalizePaymentSchedule(input.paymentScheduleJson, existing.paymentScheduleJson) as object | undefined),
        termsAndConditions: input.termsAndConditions,
        // D10 override: undefined leaves it; null clears to inherit.
        estimatorOverrideJson:
          input.estimatorOverride === undefined
            ? undefined
            : (estimatorOverrideForStorage(input.estimatorOverride) ?? Prisma.DbNull),
      },
    });
    if (updated.count !== 1) {
      throw new ApiError(409, `Proposal ${id} is immutable after acceptance or contract creation; use a change order or duplicate revision`);
    }
    if (input.paymentTerms !== undefined) {
      if (input.paymentTerms === null) await this.paymentTerms.deleteTerms(id, orgId);
      else await this.paymentTerms.putTerms(id, input.paymentTerms, orgId);
    } else if (revalidatedTerms) {
      await this.paymentTerms.applyRevalidatedTerms(id, revalidatedTerms, orgId);
    }
    return this.getById(id, orgId);
    });
  }

  async getPdf(
    id: string,
    orgId?: string,
    // Staff cover options (Dec 27): explicit includeCover wins over the
    // org default; coverImageRef is {projectId, fileId} only, never a
    // URL, and is pinned server-side to the document's own project.
    // Customer-portal callers pass nothing (org default applies).
    coverOptions?: { includeCover?: boolean; coverImageRef?: CopperlineCoverImageRef | null },
  ): Promise<ProposalDocument> {
    const row = await this.findOrThrow(id, orgId);
    // Verified snapshot (§2): a sent/viewed/accepted proposal renders
    // the amounts frozen at its last gated transition, not the live
    // estimate lines — an estimate edit after send is invisible until
    // a re-gated resend freezes a new snapshot. Drafts and legacy sent
    // proposals (no snapshot) fall back to the live render.
    const snapshot = latestVerifiedSnapshot(row.deliveries ?? []);
    // S102 §5: customer PDF renders terms frozen at the last gated
    // transition. A post-send staff edit stays invisible until resend;
    // a frozen null suppresses the schedule entirely. Legacy proposals
    // with no frozen package fall back to live/legacy terms below.
    const frozenTerms = latestFrozenPaymentTerms(row.deliveries ?? [], id);
    if (!row.estimateId) {
      return this.proposalGenerator.generateProjectProposal({
        proposalId: id,
        orgId,
        verifiedSnapshot: snapshot ?? undefined,
        paymentScheduleJson: frozenTerms.found ? frozenPaymentScheduleRows(frozenTerms.terms) : undefined,
        paymentTermsNote: frozenTerms.found ? (frozenTerms.terms?.paymentTermsNote ?? null) : undefined,
        includeCover: coverOptions?.includeCover,
        coverImageRef: coverOptions?.coverImageRef,
        estimator: estimatorOverrideFromJson(row.estimatorOverrideJson),
      });
    }
    return this.proposalGenerator.generateProposal({
      estimateId: row.estimateId,
      orgId,
      // Frozen snapshot text wins over the live row, including frozen
      // nulls — same rule as the amounts. A legacy snapshot without
      // text fields (field absent) falls back to the live row.
      companyName: frozenSnapshotTextState(snapshot, "companyName", row.companyName),
      showLineItemDetail: snapshot?.showLineItemDetail ?? row.showLineItemDetail,
      termsAndConditions: frozenSnapshotTextState(snapshot, "termsAndConditions", row.termsAndConditions),
      scopeOfWork: frozenSnapshotTextState(snapshot, "scopeOfWork", row.scopeOfWork),
      assumptions: frozenSnapshotTextState(snapshot, "assumptions", row.assumptions),
      exclusions: frozenSnapshotTextState(snapshot, "exclusions", row.exclusions),
      timeline: frozenSnapshotTextState(snapshot, "timeline", row.timeline),
      priceLow: row.priceLow != null ? Number(row.priceLow) : null,
      priceHigh: row.priceHigh != null ? Number(row.priceHigh) : null,
      finalPrice: row.finalPrice != null ? Number(row.finalPrice) : null,
      paymentScheduleJson: frozenTerms.found
        ? frozenPaymentScheduleRows(frozenTerms.terms)
        : (await this.paymentTerms.getTermsSafe(id, orgId))?.rows.map((termRow) => ({
            label: termRow.label,
            amountCents: termRow.amountCents,
            dueTrigger: termRow.dueTrigger,
            dueDate: termRow.dueDate,
            notes: termRow.notes ?? undefined,
          })) ?? row.paymentScheduleJson,
      paymentTermsNote: frozenTerms.found
        ? (frozenTerms.terms?.paymentTermsNote ?? null)
        : ((await this.paymentTerms.getTermsSafe(id, orgId))?.paymentTermsNote ?? null),
      verifiedSnapshot: snapshot ?? undefined,
      includeCover: coverOptions?.includeCover,
      coverImageRef: coverOptions?.coverImageRef,
      // The recorded portal signature (if any) renders in the PDF Acceptance
      // block; the project-draft path reads the same fields from the row.
      acceptance: {
        signerName: row.signerName ?? null,
        signerEmail: row.signerEmail ?? null,
        signatureDataUrl: row.signatureDataUrl ?? null,
        signedAt: row.signedAt ?? null,
      },
      estimator: estimatorOverrideFromJson(row.estimatorOverrideJson),
    });
  }

  /**
   * Beta fix-list item #6: a proposal must never flip to "sent" with no
   * recipient. Send and resend both require a linked customer with an email
   * address on the project; otherwise the status claims the customer
   * received a proposal nobody got. The web UI disables Send and confirms
   * the recipient first — this is the server-side backstop for older
   * bundles and direct API callers.
   */
  /**
   * Queue the real send email through the S074 outbox, atomic with the
   * caller's status transition (same request transaction). Amounts come
   * from the verified send-gate snapshot — never live estimate lines — at
   * whole dollars, with the D2 total/line labels carried verbatim.
   */
  private async enqueueProposalEmail(input: {
    row: { id: string; companyName?: string | null; project: { name: string; orgId?: string | null; customer?: { email?: string | null } | null } };
    orgId: string;
    snapshot: SendSnapshot;
    sentAt: Date;
  }): Promise<{ id: string }> {
    const recipientEmail = input.row.project.customer?.email?.trim();
    if (!recipientEmail) {
      throw new ApiError(409, `Link a customer with an email address to this project before sending proposal ${input.row.id}`);
    }
    const companyName =
      input.row.companyName?.trim() || (await resolveOrganizationCompanyName(input.orgId));
    const { snapshot } = input;
    const amountLabel =
      snapshot.finalPrice != null
        ? formatWholeDollars(snapshot.finalPrice)
        : snapshot.priceLow != null || snapshot.priceHigh != null
          ? `${formatWholeDollars(snapshot.priceLow ?? snapshot.priceHigh ?? snapshot.total)}–${formatWholeDollars(snapshot.priceHigh ?? snapshot.priceLow ?? snapshot.total)}`
          : formatWholeDollars(snapshot.total);
    const capped = capDocumentEmailLines([
      ...snapshot.lines.map((line) => ({
        description: line.description,
        amountLabel: formatWholeDollars(line.lineCost),
        label: line.label,
      })),
      // Manual discount (Lane A): whole-dollar portal/email rounding
      // preserved; the frozen snapshot amount, never a live read.
      ...((snapshot.discountAmount ?? 0) > 0
        ? [{ description: "Discount", amountLabel: `-${formatWholeDollars(snapshot.discountAmount ?? 0)}`, label: null }]
        : []),
    ]);
    return enqueueDocumentEmail({
      kind: "proposal_sent",
      orgId: input.orgId,
      to: recipientEmail,
      dedupeSeed: `${input.orgId}|${input.row.id}|${input.sentAt.toISOString()}`,
      document: {
        companyName,
        projectName: input.row.project.name,
        documentLabel: "a proposal",
        amountLabel,
        totalLabel: snapshot.totalLabel,
        lines: capped.lines,
        omittedLineCount: capped.omittedLineCount,
      },
    });
  }

  private assertDocumentEmailReady(): void {
    try {
      assertDocumentEmailConfigured();
    } catch (error) {
      if (error instanceof DocumentEmailNotConfiguredError) throw new ApiError(503, error.message);
      throw error;
    }
  }

  private assertSendRecipient(row: { project?: { customer?: { email?: string | null } | null } | null }, id: string): void {
    if (!row.project?.customer?.email?.trim()) {
      throw new ApiError(409, `Link a customer with an email address to this project before sending proposal ${id}`);
    }
  }

  async send(id: string, orgId?: string, actorUserId?: string, expectedUpdatedAt?: string): Promise<ProposalDTO> {
    const row = await this.findOrThrow(id, orgId);
    this.assertLifecycleRevision(row, expectedUpdatedAt);
    if (row.status !== "draft") throw new ApiError(409, `Proposal ${id} has already been sent`);
    // S102: schedule-sum mismatch refuses the send; nothing is sent. The
    // relational rows are authoritative — the legacy JSON is only a rounded
    // display mirror (a valid $1 fixed row on a $50,000 proposal mirrors to
    // 0%), so its percent guards apply only to a true legacy schedule.
    const sendTerms = await this.paymentTerms.validateForTransition(id, orgId);
    if (!sendTerms || sendTerms.legacy) this.normalizePaymentSchedule(row.paymentScheduleJson);
    // Recipient guard runs after the draft's own validation and before any
    // mutation, so a malformed draft still reports its own defect first.
    this.assertSendRecipient(row, id);
    // Real email delivery (Lane 1): refuse before any mutation when no
    // durable delivery path exists, so "sent" never claims an email that
    // was not queued through the S074 outbox.
    this.assertDocumentEmailReady();
    // Unified customer-estimate send gate (design §2–§8; replaces the
    // #1276 stated-total-only gate): catalog, stated-total, mixed, and
    // hand-entered estimates are all verified at this boundary, and the
    // verified amounts are frozen into the snapshot the customer reads.
    // A refusal sends nothing — no status change, no sentAt, no
    // delivery event, no ProposalSent event (only the refusal activity
    // event, recorded inside the gate).
    const snapshot = await this.assertSendGate(row, orgId);
    // Sending and staff-recorded offline approval compete for the same draft.
    // Require the exact revision we validated so neither can overwrite the other.
    const sentAt = new Date();
    const updated = await prisma.proposal.updateMany({
      where: { id, status: "draft", updatedAt: row.updatedAt, project: orgId ? { orgId } : undefined },
      data: { status: "sent", sentAt },
    });
    if (updated.count !== 1) throw new ApiError(409, `Proposal ${id} changed before it could be sent`);
    const effectiveOrgId = orgId ?? row.project.orgId ?? undefined;
    if (!effectiveOrgId) throw new ApiError(500, `Proposal ${id} is missing organization scope`);
    // Atomic with the transition (same request transaction): an enqueue
    // failure rolls the send back to draft.
    const outbox = await this.enqueueProposalEmail({ row, orgId: effectiveOrgId, snapshot, sentAt });
    try {
      await getDefaultAthenaEventService().publish({
        orgId: orgId ?? row.project.orgId ?? "",
        type: "ProposalSent",
        version: "1.0.0",
        entity: { type: "proposal", id: row.id },
        actor: actorUserId ? { type: "user", id: actorUserId } : { type: "system", id: null },
        payload: { projectId: row.projectId, customerId: row.project.customer?.id ?? null },
        correlationId: randomUUID(),
        idempotencyKey: `proposal:${row.id}:sent:v1`,
      });
    } catch (error) {
      console.error("[athena-events] failed to publish ProposalSent event", error);
    }
    await this.recordDeliveryEvent({
      orgId: effectiveOrgId,
      proposalId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "proposal.sent",
      deliveryChannel: "email",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: { previousStatus: row.status, newStatus: "sent", verifiedSnapshot: snapshot, emailOutboxId: outbox.id, paymentTerms: sendTerms },
    });
    await this.markProjectEstimating(row.projectId, effectiveOrgId);
    return this.getById(id, orgId);
  }

  /**
   * Unified customer-estimate send gate (design
   * `docs/athena/roadmap/customer-estimate-send-path-design.md` §2–§8;
   * replaces `assertOwnerStatedSendGate`, #1276).
   *
   * One enforcement point, one refusal shape, one call site per
   * transition (`send`, `acceptOffline`, `resend`). The gate loads the
   * estimate + lines + allowances itself, so no caller can forget to
   * pass the estimate in. It runs after the recipient guard and before
   * any mutation, so a refusal sends nothing.
   *
   * What it checks, in order:
   * 1. Final-price drift (§6) and per-line drift / missing catalog rows
   *    (§3 kinds 2/4) — service-level pre-checks, refused with the
   *    line named and the fix stated. A drifted line never becomes a
   *    catalog claim, so the reviewed gate below cannot bless it.
   * 2. The rebuilt claims against the `customer-estimate` destination
   *    (`verifyDraftClaims`): verified amounts pass untouched;
   *    unverified/stale catalog amounts pass labelled only under the
   *    reviewed gate (DES-10-F2 checklist complete); owner-stated /
   *    contractor-stated amounts pass labelled only under the
   *    owner-stated gate (checklist complete AND stated-total variance
   *    $0 — vacuous when no stated total exists); conflicting, unknown,
   *    and no-claim amounts refuse even after review.
   *
   * On refusal the gate records one proposal activity event
   * (`proposal.send_refused`, parsed subject + value tokens only, never
   * draft sentences) and throws 409. The refusal writes nothing else:
   * no status change, no delivery row (nothing was delivered), no
   * ProposalSent event. On pass it returns the verified snapshot to
   * freeze at the transition — the caller attaches it to the
   * transition's delivery event.
   *
   * Checklist invalidation on edit is enforced (data audit Jan 1):
   * the price review is bound to a priced-line revision hash, so a
   * cost/unit/quantity/source edit after review makes the checklist
   * incomplete until re-reviewed. Still open (§12): review age
   * freshness and stale prices passing labelled instead of requiring
   * a fresh re-price.
   *
   * Rollback (§11): remove the unified gate call from the three call
   * sites AND restore `assertOwnerStatedSendGate` at `send()` — the
   * unified gate replaces it, so removing the unified gate without
   * restoring it would also remove the stated-total send protection.
   * The old gate is in git history at 42f9adb6
   * (`app/modules/proposals/service.ts`, `assertOwnerStatedSendGate`).
   */
  private async assertSendGate(
    row: {
      id: string;
      projectId: string;
      estimateId?: string | null;
      finalPrice?: unknown;
      priceLow?: unknown;
      priceHigh?: unknown;
      companyName?: string | null;
      showLineItemDetail?: boolean;
      scopeOfWork?: string | null;
      assumptions?: string | null;
      exclusions?: string | null;
      timeline?: string | null;
      termsAndConditions?: string | null;
      estimatorOverrideJson?: unknown;
    },
    orgId?: string,
  ): Promise<SendSnapshot> {
    const estimate = row.estimateId
      ? await prisma.estimate.findFirst({
          where: { id: row.estimateId, orgId },
          include: { lineItems: { orderBy: { sortOrder: "asc" } } },
        })
      : null;
    const allowances = await prisma.proposalAllowance.findMany({
      where: { proposalId: row.id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    const build = await buildSendClaimsForEstimate({
      proposalId: row.id,
      estimate: estimate
        ? {
            id: estimate.id,
            orgId: estimate.orgId ?? "",
            pricingBasis: estimate.pricingBasis,
            statedTotal: estimate.statedTotal != null ? Number(estimate.statedTotal) : null,
            totalPrice: estimate.totalPrice != null ? Number(estimate.totalPrice) : null,
            discountAmount: estimate.discountAmount != null ? Number(estimate.discountAmount) : null,
            taxAmount: estimate.taxAmount != null ? Number(estimate.taxAmount) : null,
            exclusionsReviewedAt: estimate.exclusionsReviewedAt,
            priceSourcesReviewedAt: estimate.priceSourcesReviewedAt,
            priceSourcesReviewedRevision: (estimate as { priceSourcesReviewedRevision?: string | null }).priceSourcesReviewedRevision ?? null,
            createdAt: estimate.createdAt,
          }
        : null,
      lines: (estimate?.lineItems ?? []).map((line) => ({
        id: line.id,
        description: line.description,
        quantity: Number(line.quantity),
        unitOfMeasure: line.unitOfMeasure,
        unitCost: Number(line.unitCost),
        lineCost: Number(line.lineCost),
        costItemId: line.costItemId,
        assemblyId: line.assemblyId,
        sourceKey: line.sourceKey,
        costType: line.costType,
        sortOrder: line.sortOrder,
      })),
      proposalAmounts: {
        finalPrice: toNullableNumber(row.finalPrice),
        priceLow: toNullableNumber(row.priceLow),
        priceHigh: toNullableNumber(row.priceHigh),
        allowances: allowances.map((allowance) => ({
          id: allowance.id,
          description: allowance.description,
          amount: toNullableNumber(allowance.amount) ?? 0,
        })),
      },
      // Freeze the customer-visible text with the amounts: the portal
      // and PDF render the snapshot, so a post-send scope/timeline edit
      // stays invisible until a re-gated resend (pages audit §5.3).
      proposalText: {
        // D10: freeze override > Settings default at send; a later
        // Settings or override edit must not rewrite the issued
        // proposal (invisible until a re-gated resend).
        estimator: freezeDocumentEstimator({
          override: estimatorOverrideFromJson(row.estimatorOverrideJson),
          settingsDefault: await getOrganizationEstimatorDefault(orgId ?? estimate?.orgId ?? undefined),
        }),
        companyName: row.companyName ?? null,
        showLineItemDetail: row.showLineItemDetail ?? false,
        scopeOfWork: row.scopeOfWork ?? null,
        assumptions: row.assumptions ?? null,
        exclusions: row.exclusions ?? null,
        timeline: row.timeline ?? null,
        termsAndConditions: row.termsAndConditions ?? null,
      },
      orgId: orgId ?? estimate?.orgId ?? "",
    });

    if (build.refused.length > 0) {
      await this.recordSendRefusal(row, orgId, build.refused);
      const detail = build.refused
        .map((entry) => `${entry.subject} (${entry.value}): ${entry.reason}. ${entry.fix}`)
        .join("; ");
      throw new ApiError(409, `Proposal ${row.id} cannot be sent: ${detail}`);
    }
    if (build.claims.length > 0) {
      const verification = verifyDraftClaims(build.draftText, build.claims, {
        destination: "customer-estimate",
        ownerStatedGate: { reviewComplete: build.reviewComplete, varianceZero: build.varianceZero },
        reviewedGate: { reviewComplete: build.reviewComplete },
        now: build.now,
      });
      if (verification.verdict === "refused") {
        const refused: SendRefusedLine[] = verification.ledger.refused.map((entry) => ({
          subject: entry.subject ?? entry.value,
          value: entry.value,
          reason: entry.reason,
          fix: fixForVerificationRefusal(entry.reason),
        }));
        await this.recordSendRefusal(row, orgId, refused);
        throw new ApiError(409, `Proposal ${row.id} cannot be sent: ${verification.text}`);
      }
    }
    return build.snapshot;
  }

  /**
   * §4: a refused send is recorded as a proposal activity event so a
   * later reader can see the send was attempted and refused, and why.
   * It is an activity record, NOT a delivery row — nothing was
   * delivered, so no `proposalDelivery` row is created (the #1276
   * refusal test pins this). Refused assertions are parsed subject +
   * value tokens only, never draft sentences (the Gate 3 ledger rule).
   * A failed audit write never turns a refused send into a sent one:
   * the 409 still goes out and the failure is logged.
   */
  private async recordSendRefusal(
    row: { id: string; projectId: string },
    orgId: string | undefined,
    refused: SendRefusedLine[],
  ): Promise<void> {
    if (!orgId) return;
    try {
      await this.activityService.record({
        orgId,
        entityType: "project",
        entityId: row.projectId,
        eventType: "proposal.send_refused",
        title: "Proposal send refused by the customer-estimate check",
        metadata: { proposalId: row.id, refused },
      });
    } catch (error) {
      console.error("[proposals] failed to record send refusal", error);
    }
  }

  async markViewed(id: string, orgId?: string, actorUserId?: string): Promise<ProposalDTO> {
    const row = await this.findOrThrow(id, orgId);
    const currentStatus = normalizeProposalStatus(row.status);
    if (currentStatus === "draft") throw new ApiError(409, `Proposal ${id} has not been sent yet`);
    if (currentStatus === "viewed" || currentStatus === "accepted" || currentStatus === "declined" || currentStatus === "changes_requested") return toDTO(row);
    const updated = await prisma.proposal.updateMany({
      where: { id, status: "sent", project: orgId ? { orgId } : undefined },
      data: { status: "viewed", viewedAt: new Date() },
    });
    if (updated.count !== 1) {
      const latest = await this.findOrThrow(id, orgId);
      const latestStatus = normalizeProposalStatus(latest.status);
      if (latestStatus === "viewed" || latestStatus === "accepted" || latestStatus === "declined" || latestStatus === "changes_requested") return toDTO(latest);
      throw new ApiError(409, `Proposal ${id} changed before it could be marked viewed`);
    }
    await this.recordDeliveryEvent({
      orgId: orgId ?? row.project.orgId ?? undefined,
      proposalId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "proposal.viewed",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: { previousStatus: row.status, newStatus: "viewed" },
    });
    return this.getById(row.id, orgId);
  }

  /**
   * Staff-recorded acceptance of a sent/viewed proposal (beta fix-list
   * item #7, first slice). The beta run showed a one-click "Mark accepted"
   * with no signer captured, so the acceptance carried no proof of who
   * accepted. Staff accept now requires the same record the governed
   * portal path writes (DES-10-F7, `acceptAsPortalCustomer`): the
   * customer's printed name plus a drawn signature image, validated by
   * the shared `isValidSignatureDataUrl` rule (magic bytes, ≤ 2,000,000
   * chars) and by the migration trigger as the last line. The signer
   * email is the linked customer record's email on file, never a request
   * value — proposals with no linked customer record it as null. No
   * signer IP/user-agent is recorded: those would be the staff member's,
   * not the signer's. The delivery event carries `signerName` and
   * `source: "staff_recorded"` so the timeline distinguishes this from a
   * portal acceptance and from offline acceptance. Status rules,
   * conditional-update concurrency, the `awarded` side effect, and the
   * `documents.manage` boundary are unchanged. This is bounded in-app
   * acceptance evidence (ADR-007), not a legal e-signature claim.
   */
  async accept(
    id: string,
    orgId?: string,
    actorUserId?: string,
    input?: { signerName: string; signatureDataUrl: string; expectedUpdatedAt?: string },
  ): Promise<ProposalDTO> {
    const signerName = input?.signerName?.trim() ?? "";
    if (signerName.length < 1 || signerName.length > 200) {
      throw new ApiError(400, "Signer name is required");
    }
    if (!isValidSignatureDataUrl(input?.signatureDataUrl) || (input?.signatureDataUrl?.length ?? 0) > 2_000_000) {
      throw new ApiError(400, "A drawn signature is required to accept this proposal");
    }
    const row = await this.findOrThrow(id, orgId);
    this.assertLifecycleRevision(row, input?.expectedUpdatedAt);
    const currentStatus = normalizeProposalStatus(row.status);
    if (!["sent", "viewed"].includes(currentStatus)) throw new ApiError(409, `Proposal ${id} cannot be accepted from status ${currentStatus}`);
    const acceptTerms = await this.acceptanceTerms(row, id, orgId);
    const now = new Date();
    const updated = await prisma.proposal.updateMany({
      where: { id, status: currentStatus, updatedAt: row.updatedAt, project: orgId ? { orgId } : undefined },
      data: {
        status: "accepted",
        respondedAt: now,
        signerName,
        signerEmail: row.project.customer?.email ?? null,
        signatureDataUrl: input?.signatureDataUrl,
        signedAt: now,
      },
    });
    if (updated.count !== 1) throw new ApiError(409, `Proposal ${id} changed before it could be accepted`);
    // S102: freeze terms into the billing plan in the acceptance transaction.
    await this.paymentTerms.freezeOnAcceptance({
      proposalId: row.id,
      projectId: row.projectId,
      orgId: orgId ?? row.project.orgId ?? "",
      acceptedAt: now,
      prepared: acceptTerms,
    });
    await this.recordDeliveryEvent({
      orgId: orgId ?? row.project.orgId ?? undefined,
      proposalId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "proposal.accepted",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: { previousStatus: row.status, newStatus: "accepted", signerName, source: "staff_recorded", paymentTerms: acceptTerms },
    });
    await prisma.project.update({ where: { id: row.projectId }, data: { status: "awarded" } });
    return this.getById(row.id, orgId);
  }

  /**
   * Staff-recorded customer approval received outside TradeOS.
   * This is deliberately distinct from send: it never sets sentAt,
   * triggers email delivery, or manufactures a ProposalSent event.
   */
  async acceptOffline(
    id: string,
    input: { channel: "in_person" | "phone" | "signed_document"; note: string; expectedUpdatedAt?: string },
    orgId?: string,
    actorUserId?: string
  ): Promise<ProposalDTO> {
    if (!orgId || !actorUserId) throw new ApiError(403, "Authenticated organization and actor are required");
    const note = input.note?.trim() ?? "";
    if (!["in_person", "phone", "signed_document"].includes(input.channel) || note.length < 10 || note.length > 500) {
      throw new ApiError(400, "Provide the acceptance method and a 10-500 character audit note");
    }

    const row = await this.findOrThrow(id, orgId);
    this.assertLifecycleRevision(row, input.expectedUpdatedAt);
    const currentStatus = normalizeProposalStatus(row.status);
    if (currentStatus !== "draft") {
      throw new ApiError(409, `Proposal ${id} is not a draft and cannot be recorded as accepted offline`);
    }
    if (!row.scopeOfWork?.trim() || row.finalPrice == null || !Number.isFinite(Number(row.finalPrice)) || Number(row.finalPrice) <= 0) {
      throw new ApiError(409, "Finish the written scope and final price before recording customer acceptance");
    }
    // Relational terms are authoritative; the rounded legacy mirror is
    // validated only for a true legacy schedule (see send()).
    const offlineTerms = await this.paymentTerms.validateForTransition(id, orgId);
    if (!offlineTerms || offlineTerms.legacy) this.normalizePaymentSchedule(row.paymentScheduleJson);
    // The offline-acceptance bypass (design §2): a draft recorded as
    // accepted offline is a customer acceptance of these numbers, so
    // the same unified gate runs before the status flip. A refusal
    // records no acceptance.
    const snapshot = await this.assertSendGate(row, orgId);
    const updated = await prisma.proposal.updateMany({
      where: { id, status: "draft", updatedAt: row.updatedAt, project: { orgId } },
      data: { status: "accepted", respondedAt: new Date() },
    });
    if (updated.count !== 1) throw new ApiError(409, `Proposal ${id} changed before offline acceptance could be recorded`);
    await this.paymentTerms.freezeOnAcceptance({
      proposalId: row.id,
      projectId: row.projectId,
      orgId,
      acceptedAt: new Date(),
      prepared: offlineTerms,
    });

    await this.recordDeliveryEvent({
      orgId,
      proposalId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "proposal.accepted",
      recipientEmail: null,
      metadata: {
        previousStatus: "draft",
        newStatus: "accepted",
        acceptanceChannel: input.channel,
        acceptanceNote: note,
        source: "staff_recorded_offline",
        verifiedSnapshot: snapshot,
        paymentTerms: offlineTerms,
      },
    });
    await prisma.project.update({ where: { id: row.projectId }, data: { status: "awarded" } });
    return this.getById(row.id, orgId);
  }

  async reject(id: string, orgId?: string, actorUserId?: string, expectedUpdatedAt?: string): Promise<ProposalDTO> {
    const row = await this.findOrThrow(id, orgId);
    this.assertLifecycleRevision(row, expectedUpdatedAt);
    const currentStatus = normalizeProposalStatus(row.status);
    if (!["sent", "viewed"].includes(currentStatus)) throw new ApiError(409, `Proposal ${id} cannot be declined from status ${currentStatus}`);
    const updated = await prisma.proposal.updateMany({
      where: { id, status: currentStatus, updatedAt: row.updatedAt, project: orgId ? { orgId } : undefined },
      data: { status: "declined", respondedAt: new Date() },
    });
    if (updated.count !== 1) throw new ApiError(409, `Proposal ${id} changed before it could be declined`);
    await this.recordDeliveryEvent({
      orgId: orgId ?? row.project.orgId ?? undefined,
      proposalId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "proposal.declined",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: { previousStatus: currentStatus, newStatus: "declined" },
    });
    await this.markProjectEstimating(row.projectId, orgId ?? row.project.orgId);
    return this.getById(row.id, orgId);
  }

  /**
   * DES-10-F7: governed public-portal acceptance. The customer answers from
   * a redeemed magic-link session (ADR-010) — no staff JWT, no customer
   * account. The caller is the token holder: signerEmail comes from the
   * customer record on file (passed in by CustomerPortalService, never from
   * the HTTP body), and the signature must be a drawn image, not a
   * free-text field alone.
   *
   * Governance, in order: the portal service asserts the proposal belongs
   * to this session's customer (404 otherwise, before any write); the
   * response is bound to the revision the customer reviewed
   * (expectedUpdatedAt — a staff edit after the page rendered is a 409,
   * and the conditional update also predicates on it, so the check is
   * atomic); the conditional update requires sent/viewed and the
   * org/customer project scope; the 20261124150000 migration grants one
   * narrow portal UPDATE policy keyed by the transaction-local portal
   * proposal id and a trigger that pins every column except the response
   * itself. A second accept, an accept of a draft/declined proposal, or a
   * replayed token all fail here with 409/404 before anything is recorded.
   *
   * No Athena event is published and no email is sent — this records the
   * customer's own answer, it does not originate a staff action.
   */
  async acceptAsPortalCustomer(
    id: string,
    input: {
      orgId: string;
      customerId: string;
      portalSessionId: string;
      signerName: string;
      signerEmail: string;
      signatureDataUrl: string;
      signatureIpReported?: string;
      signatureUserAgentReported?: string;
      expectedUpdatedAt?: string;
    },
  ): Promise<ProposalDTO> {
    const signerName = input.signerName?.trim() ?? "";
    if (signerName.length < 1 || signerName.length > 200) {
      throw new ApiError(400, "Signer name is required");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.signerEmail ?? "")) {
      throw new ApiError(409, "Customer email is required to attribute a signature");
    }
    if (!isValidSignatureDataUrl(input.signatureDataUrl) || input.signatureDataUrl.length > 2_000_000) {
      throw new ApiError(400, "A drawn signature is required to accept this proposal");
    }
    const expectedUpdatedAt = parseExpectedUpdatedAt(input.expectedUpdatedAt);

    const row = await this.findOrThrow(id, input.orgId);
    const currentStatus = normalizeProposalStatus(row.status);
    if (!["sent", "viewed"].includes(currentStatus)) {
      throw new ApiError(409, `Proposal ${id} cannot be accepted from status ${currentStatus}`);
    }
    if (row.project.customer?.id !== input.customerId) {
      throw new ApiError(404, `Proposal ${id} not found`);
    }
    assertReviewedRevision(row, expectedUpdatedAt);
    const portalTerms = await this.acceptanceTerms(row, id, input.orgId);

    // Portal sessions carry app.role = 'portal_customer', so the staff
    // proposals write policy denies them. The 20261124150000 migration
    // grants one narrowly scoped portal UPDATE policy keyed by this
    // transaction-local proposal id (same shape as app.portal_contract_id
    // for contract signing); the whole portal request runs in one
    // transaction, so the setting covers the update, the award, and the
    // response-event inserts below. Staff sessions ignore it — their own
    // write policy already permits the update. Skipped when the client
    // cannot run raw SQL (mocked Prisma in unit tests), where the
    // conditional predicates remain the only guard.
    if (typeof prisma.$queryRaw === "function") {
      await prisma.$queryRaw(Prisma.sql`
        select
          set_config('app.portal_proposal_id', ${id}, true),
          set_config('app.portal_proposal_project_id', ${row.projectId}, true)
      `);
    }
    const now = new Date();
    const updated = await prisma.proposal.updateMany({
      where: {
        id,
        status: currentStatus,
        updatedAt: expectedUpdatedAt ?? row.updatedAt,
        project: { orgId: input.orgId, customerId: input.customerId },
      },
      data: {
        status: "accepted",
        respondedAt: now,
        signerName,
        signerEmail: input.signerEmail,
        signatureDataUrl: input.signatureDataUrl,
        signatureIpReported: input.signatureIpReported,
        signatureUserAgentReported: input.signatureUserAgentReported,
        signedAt: now,
      },
    });
    if (updated.count !== 1) throw new ApiError(409, `Proposal ${id} changed before it could be accepted`);
    // S102: freeze inside the portal acceptance transaction; the migration's
    // portal insert policies scope this to exactly this proposal.
    await this.paymentTerms.freezeOnAcceptance({
      proposalId: row.id,
      projectId: row.projectId,
      orgId: input.orgId,
      acceptedAt: now,
      prepared: portalTerms,
    });
    await this.recordDeliveryEvent({
      orgId: input.orgId,
      proposalId: row.id,
      projectId: row.projectId,
      eventType: "proposal.accepted",
      deliveryChannel: "portal",
      recipientEmail: input.signerEmail,
      metadata: {
        previousStatus: currentStatus,
        newStatus: "accepted",
        actorType: "customer_portal",
        customerId: input.customerId,
        portalSessionId: input.portalSessionId,
        signerName,
        signatureIpReported: input.signatureIpReported ?? null,
        signatureUserAgentReported: input.signatureUserAgentReported ?? null,
        paymentTerms: portalTerms,
      },
    });
    // Staff accept parity: award the project. Best-effort under the portal
    // session — the narrow award policy only permits estimating -> awarded
    // for this proposal's project, so a project already awarded through
    // another proposal simply stays awarded and the acceptance still stands.
    await prisma.project.updateMany({
      where: { id: row.projectId, status: "estimating", orgId: input.orgId, customerId: input.customerId },
      data: { status: "awarded" },
    });
    return this.getById(row.id, input.orgId);
  }

  /**
   * DES-10-F7: governed public-portal decline. Same token scoping and
   * audit trail as the portal accept, minus the signature: declining
   * records who declined (the token holder's customer + session), when,
   * and the optional reason. It deliberately does NOT touch the project:
   * a project may carry several proposals, and declining one must not
   * un-award a project won through another (unlike staff reject(), which
   * sets 'estimating' unconditionally).
   */
  async declineAsPortalCustomer(
    id: string,
    input: { orgId: string; customerId: string; portalSessionId: string; reason?: string; expectedUpdatedAt?: string },
  ): Promise<ProposalDTO> {
    const reason = input.reason?.trim() ?? "";
    if (reason.length > 500) throw new ApiError(400, "Decline reason must be 500 characters or fewer");
    const expectedUpdatedAt = parseExpectedUpdatedAt(input.expectedUpdatedAt);

    const row = await this.findOrThrow(id, input.orgId);
    const currentStatus = normalizeProposalStatus(row.status);
    if (!["sent", "viewed"].includes(currentStatus)) {
      throw new ApiError(409, `Proposal ${id} cannot be declined from status ${currentStatus}`);
    }
    if (row.project.customer?.id !== input.customerId) {
      throw new ApiError(404, `Proposal ${id} not found`);
    }
    assertReviewedRevision(row, expectedUpdatedAt);

    if (typeof prisma.$queryRaw === "function") {
      await prisma.$queryRaw(Prisma.sql`select set_config('app.portal_proposal_id', ${id}, true)`);
    }
    const updated = await prisma.proposal.updateMany({
      where: {
        id,
        status: currentStatus,
        ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
        project: { orgId: input.orgId, customerId: input.customerId },
      },
      data: { status: "declined", respondedAt: new Date(), declinedReason: reason || null },
    });
    if (updated.count !== 1) throw new ApiError(409, `Proposal ${id} changed before it could be declined`);
    await this.recordDeliveryEvent({
      orgId: input.orgId,
      proposalId: row.id,
      projectId: row.projectId,
      eventType: "proposal.declined",
      deliveryChannel: "portal",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: {
        previousStatus: currentStatus,
        newStatus: "declined",
        actorType: "customer_portal",
        customerId: input.customerId,
        portalSessionId: input.portalSessionId,
        declinedReason: reason || null,
      },
    });
    return this.getById(row.id, input.orgId);
  }

  /**
   * Portal Request changes (dark prep 2026-12-26): the third governed
   * portal response beside accept/decline. The customer neither accepts
   * nor declines — they ask staff to revise, with a required note
   * (1-1000 chars). Same governance as decline: org/customer token scope
   * asserted by CustomerPortalService, revision-bound via
   * expectedUpdatedAt, conditional update on sent/viewed, narrow portal
   * RLS policy + trigger (migration 20261226010000) pinning every other
   * column. No signature, no project status change, no email, no money:
   * this records the request; staff revise and explicitly resend, which
   * clears respondedAt/changeRequestNote/changesRequestedAt for a fresh
   * accept/decline/request-changes cycle (history stays in the
   * proposal.changes_requested delivery event).
   *
   * Dark: 503 before any read/write unless
   * PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED=true.
   */
  async requestChangesAsPortalCustomer(
    id: string,
    input: { orgId: string; customerId: string; portalSessionId: string; note: string; expectedUpdatedAt?: string },
  ): Promise<ProposalDTO> {
    if (!isPortalProposalRequestChangesEnabled()) {
      throw new ApiError(503, "Requesting changes is not available yet");
    }
    const note = input.note?.trim() ?? "";
    if (note.length < 1 || note.length > 1000) {
      throw new ApiError(400, "Tell your contractor what to change (1-1000 characters)");
    }
    const expectedUpdatedAt = parseExpectedUpdatedAt(input.expectedUpdatedAt);

    const row = await this.findOrThrow(id, input.orgId);
    const currentStatus = normalizeProposalStatus(row.status);
    if (!["sent", "viewed"].includes(currentStatus)) {
      throw new ApiError(409, `Proposal ${id} cannot request changes from status ${currentStatus}`);
    }
    if (row.project.customer?.id !== input.customerId) {
      throw new ApiError(404, `Proposal ${id} not found`);
    }
    assertReviewedRevision(row, expectedUpdatedAt);

    if (typeof prisma.$queryRaw === "function") {
      await prisma.$queryRaw(Prisma.sql`select set_config('app.portal_proposal_id', ${id}, true)`);
    }
    const now = new Date();
    const updated = await prisma.proposal.updateMany({
      where: {
        id,
        status: currentStatus,
        ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
        project: { orgId: input.orgId, customerId: input.customerId },
      },
      data: { status: "changes_requested", respondedAt: now, changeRequestNote: note, changesRequestedAt: now },
    });
    if (updated.count !== 1) throw new ApiError(409, `Proposal ${id} changed before changes could be requested`);
    await this.recordDeliveryEvent({
      orgId: input.orgId,
      proposalId: row.id,
      projectId: row.projectId,
      eventType: "proposal.changes_requested",
      deliveryChannel: "portal",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: {
        previousStatus: currentStatus,
        newStatus: "changes_requested",
        actorType: "customer_portal",
        customerId: input.customerId,
        portalSessionId: input.portalSessionId,
        changeRequestNote: note,
      },
    });
    return this.getById(row.id, input.orgId);
  }

  async resend(id: string, orgId?: string, actorUserId?: string, expectedUpdatedAt?: string): Promise<ProposalDTO> {
    const row = await this.findOrThrow(id, orgId);
    this.assertLifecycleRevision(row, expectedUpdatedAt);
    const currentStatus = normalizeProposalStatus(row.status);
    if (!["sent", "viewed", "changes_requested"].includes(currentStatus)) {
      throw new ApiError(409, `Proposal ${id} cannot be resent from status ${currentStatus}`);
    }
    this.assertSendRecipient(row, id);
    this.assertDocumentEmailReady();
    // Resend re-runs the same gate (design §2): the estimate can change
    // between send and resend, and the PDF renders estimate lines live —
    // a resend must never re-deliver amounts that were never gated. A
    // refusal leaves the proposal in its previous sent/viewed state.
    const snapshot = await this.assertSendGate(row, orgId);
    const resendTerms = await this.paymentTerms.validateForTransition(id, orgId);

    const sentAt = new Date();
    const updated = await prisma.proposal.updateMany({
      where: { id, status: row.status, updatedAt: row.updatedAt, project: orgId ? { orgId } : undefined },
      // A resend after portal Request changes opens a fresh response
      // cycle: clear the prior response fields (the note survives in the
      // proposal.changes_requested delivery event) so the portal trigger's
      // responded_at-is-null guard admits the next accept/decline.
      data: {
        status: "sent",
        sentAt,
        ...(currentStatus === "changes_requested"
          ? { respondedAt: null, changeRequestNote: null, changesRequestedAt: null }
          : {}),
      },
    });
    if (updated.count !== 1) throw new ApiError(409, `Proposal ${id} changed before it could be resent`);
    const effectiveOrgId = orgId ?? row.project.orgId ?? undefined;
    if (!effectiveOrgId) throw new ApiError(500, `Proposal ${id} is missing organization scope`);
    const outbox = await this.enqueueProposalEmail({ row, orgId: effectiveOrgId, snapshot, sentAt });
    await this.recordDeliveryEvent({
      orgId: effectiveOrgId,
      proposalId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "proposal.resent",
      deliveryChannel: "email",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: { previousStatus: currentStatus, newStatus: "sent", verifiedSnapshot: snapshot, emailOutboxId: outbox.id, paymentTerms: resendTerms },
    });
    await this.markProjectEstimating(row.projectId, effectiveOrgId);
    return this.getById(id, orgId);
  }

  async duplicate(id: string, orgId?: string): Promise<ProposalDTO> {
    const row = await this.findOrThrow(id, orgId);
    const duplicated = await prisma.proposal.create({
      data: {
        projectId: row.projectId,
        estimateId: row.estimateId,
        companyName: row.companyName,
        showLineItemDetail: row.showLineItemDetail,
        scopeOfWork: row.scopeOfWork,
        assumptions: row.assumptions,
        exclusions: row.exclusions,
        timeline: row.timeline,
        priceLow: toNullableNumber(row.priceLow),
        priceHigh: toNullableNumber(row.priceHigh),
        finalPrice: toNullableNumber(row.finalPrice),
        paymentScheduleJson: row.paymentScheduleJson as object | undefined,
        // D10: the copy keeps this proposal's estimator choice
        // (inherit / suppressed / named), like the other text.
        estimatorOverrideJson: row.estimatorOverrideJson ?? undefined,
        termsAndConditions: row.termsAndConditions,
      },
    });
    // A duplicate is a fresh draft revision of the same proposal: carry the
    // customer's pending decisions and allowance lines with it so the copy
    // does not silently lose them.
    const [selections, allowances] = await Promise.all([
      prisma.proposalSelection.findMany({ where: { proposalId: id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
      prisma.proposalAllowance.findMany({ where: { proposalId: id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    ]);
    if (selections.length > 0) {
      await prisma.proposalSelection.createMany({
        data: selections.map((selection) => ({
          orgId: selection.orgId,
          proposalId: duplicated.id,
          label: selection.label,
          detail: selection.detail,
          status: selection.status,
          dueDate: selection.dueDate,
          sortOrder: selection.sortOrder,
        })),
      });
    }
    if (allowances.length > 0) {
      await prisma.proposalAllowance.createMany({
        data: allowances.map((allowance) => ({
          orgId: allowance.orgId,
          proposalId: duplicated.id,
          description: allowance.description,
          amount: allowance.amount,
          sortOrder: allowance.sortOrder,
        })),
      });
    }
    await this.paymentTerms.copyTermsToProposal(id, duplicated.id, orgId);
    await this.markProjectEstimating(row.projectId, orgId ?? row.project.orgId);
    // Reload the copy: the bare create result carries no relations, so
    // returning it directly would report empty selections and a zero
    // allowances total even though the children were just copied.
    const reloaded = await this.findOrThrow(duplicated.id, orgId);
    return toDTO(reloaded);
  }

  /**
   * Terms an acceptance of a sent/viewed proposal freezes: the package
   * actually shown to the customer. Staff may edit a sent proposal's live
   * terms without resending; the portal/PDF keep displaying the frozen
   * send-time package, so acceptance must freeze that same package — never
   * the unseen live edit (a customer who signed a 30% deposit must not be
   * recorded at an edited 50%). A frozen absence freezes no plan even if
   * terms were added after send; a malformed frozen package refuses until
   * a resend re-freezes readable terms. Legacy proposals with no frozen
   * package fall back to the live/legacy terms the portal displays.
   */
  private async acceptanceTerms(
    row: { deliveries?: Array<{ metadataJson?: unknown }> },
    id: string,
    orgId?: string,
  ) {
    const frozen = latestFrozenPaymentTerms(row.deliveries ?? [], id);
    if (!frozen.found) return this.paymentTerms.validateForTransition(id, orgId);
    if (frozen.malformed) {
      throw new ApiError(
        409,
        `Proposal ${id} payment terms cannot be verified from the sent package; resend the proposal before acceptance`,
      );
    }
    if (!frozen.terms) return null;
    return {
      totalCents: frozen.terms.totalCents,
      paymentTermsNote: frozen.terms.paymentTermsNote,
      rows: frozen.terms.rows,
      legacy: false,
    };
  }

  private async findEditableProposal(proposalId: string, orgId?: string) {
    const row = await prisma.proposal.findFirst({
      where: { id: proposalId, project: orgId ? { orgId } : undefined },
      include: {
        project: { select: { orgId: true } },
        contracts: { select: { id: true }, take: 1 },
      },
    });
    if (!row) throw new ApiError(404, `Proposal ${proposalId} not found`);
    if (normalizeProposalStatus(row.status) === "accepted" || row.contracts.length > 0) {
      throw new ApiError(409, `Proposal ${proposalId} is immutable after acceptance or contract creation; use a change order or duplicate revision`);
    }
    return row;
  }

  private async selectionWriteError(selectionId: string, proposalId: string, orgId?: string): Promise<ApiError> {
    const existing = await prisma.proposalSelection.findFirst({
      where: { id: selectionId, proposal: { id: proposalId, project: orgId ? { orgId } : undefined } },
      include: { proposal: { include: { contracts: { select: { id: true }, take: 1 } } } },
    });
    if (!existing) return new ApiError(404, `Proposal selection ${selectionId} not found`);
    return new ApiError(409, `Proposal ${proposalId} is immutable after acceptance or contract creation; use a change order or duplicate revision`);
  }

  private async allowanceWriteError(allowanceId: string, proposalId: string, orgId?: string): Promise<ApiError> {
    const existing = await prisma.proposalAllowance.findFirst({
      where: { id: allowanceId, proposal: { id: proposalId, project: orgId ? { orgId } : undefined } },
      include: { proposal: { include: { contracts: { select: { id: true }, take: 1 } } } },
    });
    if (!existing) return new ApiError(404, `Proposal allowance ${allowanceId} not found`);
    return new ApiError(409, `Proposal ${proposalId} is immutable after acceptance or contract creation; use a change order or duplicate revision`);
  }

  private async findOrThrow(id: string, orgId?: string) {
    const row = await prisma.proposal.findFirst({
      where: { id, project: orgId ? { orgId } : undefined },
      include: {
        deliveries: { orderBy: { occurredAt: "desc" } },
        selections: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        allowances: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        project: {
          include: {
            customer: {
              select: { id: true, email: true },
            },
          },
        },
      },
    });
    if (!row) throw new ApiError(404, `Proposal ${id} not found`);
    return row;
  }

  private async recordDeliveryEvent(input: {
    orgId?: string;
    proposalId: string;
    projectId: string;
    actorUserId?: string;
    eventType: string;
    deliveryChannel?: string;
    recipientEmail?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    if (!input.orgId) {
      throw new ApiError(500, `Proposal ${input.proposalId} is missing organization scope`);
    }
    await prisma.proposalDelivery.create({
      data: {
        orgId: input.orgId,
        proposalId: input.proposalId,
        eventType: input.eventType,
        deliveryChannel: input.deliveryChannel ?? "app",
        recipientEmail: input.recipientEmail,
        actorUserId: input.actorUserId,
        metadataJson: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });
    await this.activityService.record({
      orgId: input.orgId,
      entityType: "project",
      entityId: input.projectId,
      eventType: input.eventType,
      title: input.eventType.replace("proposal.", "Proposal ").replaceAll("_", " "),
      actorUserId: input.actorUserId,
      metadata: {
        proposalId: input.proposalId,
        recipientEmail: input.recipientEmail ?? null,
        ...(input.metadata ?? {}),
      },
    });
  }

  private async createFromEstimate(input: CreateProposalInput, idempotency?: { idempotencyKey: string; requestHash: string }) {
    const estimate = await prisma.estimate.findFirst({
      where: { id: input.estimateId, orgId: input.orgId },
      include: { project: { select: { simpleScope: true } } },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);

    const estimateStatus = normalizeEstimateStatus(estimate.status);
    if (estimateStatus === "draft") {
      // Stable details.code (same convention as organization_name_required):
      // this 409 happens before insertion, so the web must classify it as a
      // known rejection, never as key reuse with recovery guidance.
      throw new ApiError(409, `Estimate ${input.estimateId} must be finalized before creating a proposal`, { code: "estimate_not_finalized" });
    }
    const finalizedEstimatePrice = estimate.totalPrice;
    const hasExplicitRange = input.priceLow != null || input.priceHigh != null;
    // Pages audit §8: an estimate-backed proposal inherits the scope the
    // estimate was built from, not a fresh intake draft. The estimate
    // row carries no scope text of its own — the builder's Scope stage
    // writes the project's simpleScope — so that is the inherited text
    // when the caller supplies none. Assumptions/exclusions/timeline
    // have no estimate-side source and stay caller-supplied (the form
    // prefills them from the intake draft only for intake-only creates).
    const inheritedScope = estimate.project?.simpleScope?.trim() ? estimate.project.simpleScope : undefined;
    // Beta item #11: a proposal created without a company name stores the
    // org's configured company (the same default the form shows), not null,
    // so the stored name agrees with what the PDF prints.
    const resolvedCompanyName = input.companyName ?? (await this.resolveDefaultCompanyName(input.orgId, undefined));
    if (input.paymentTerms) {
      // Range-priced drafts defer pricing: terms persist unpriced and
      // re-derive when a final price is set (send refuses until then).
      deriveAuthoredSchedule(
        dollarsToCents(input.finalPrice ?? (hasExplicitRange ? null : finalizedEstimatePrice)),
        input.paymentTerms,
      );
    }

    const proposal = await prisma.proposal.create({
      data: {
        projectId: estimate.projectId,
        estimateId: input.estimateId,
        companyName: resolvedCompanyName,
        showLineItemDetail: input.showLineItemDetail ?? false,
        scopeOfWork: input.scopeOfWork?.trim() ? input.scopeOfWork : inheritedScope,
        assumptions: input.assumptions,
        exclusions: input.exclusions,
        timeline: input.timeline,
        priceLow: input.priceLow,
        priceHigh: input.priceHigh,
        finalPrice: input.finalPrice ?? (hasExplicitRange ? null : finalizedEstimatePrice),
        paymentScheduleJson: this.normalizePaymentSchedule(input.paymentScheduleJson) as object | undefined,
        estimatorOverrideJson: estimatorOverrideForStorage(input.estimatorOverride) ?? undefined,
        termsAndConditions: input.termsAndConditions,
        idempotencyKey: idempotency?.idempotencyKey,
        idempotencyHash: idempotency?.requestHash,
      },
    });
    if (input.paymentTerms) await this.paymentTerms.putTerms(proposal.id, input.paymentTerms, input.orgId);
    await this.markProjectEstimating(estimate.projectId, input.orgId);
    return proposal;
  }

  private async createFromProject(input: CreateProposalInput, idempotency?: { idempotencyKey: string; requestHash: string }) {
    if (!input.projectId) throw new ApiError(400, "projectId is required when estimateId is not provided");

    const project = await this.getProjectDraftContext(input.projectId, input.orgId);

    const latestVisit = project.siteVisits[0];
    // Beta item #11: same org-company default as the draft preview — a
    // project-first create without a company name stores the org's
    // configured company, not the bare organization record name (and not
    // null), so the stored name agrees with what the PDF prints.
    const resolvedCompanyName = input.companyName ?? (await this.resolveDefaultCompanyName(input.orgId, project.organization?.name));
    const draft = this.projectIntake.buildProposalDraft({
      companyName: resolvedCompanyName,
      customerName: project.customer?.name,
      projectName: project.name,
      simpleScope: project.simpleScope,
      jobType: project.jobType,
      projectAddress: project.siteAddress,
      notes: latestVisit?.notes,
      transcript: latestVisit?.transcript,
      measurements: asRecord(latestVisit?.measurementsJson),
    });

    // Lane B: the stored range merges caller input with intake-draft
    // defaults; validate the merged values, not just the payload.
    assertProposalMoney({
      priceLow: input.priceLow ?? draft.priceLow,
      priceHigh: input.priceHigh ?? draft.priceHigh,
      finalPrice: input.finalPrice ?? null,
    });
    // Intake-only drafts defer fixed pricing to draft review: authored
    // terms persist unpriced rather than rejecting the normal submission.
    if (input.paymentTerms) deriveAuthoredSchedule(dollarsToCents(input.finalPrice ?? null), input.paymentTerms);
    const proposal = await prisma.proposal.create({
      data: {
        projectId: project.id,
        estimateId: null,
        companyName: resolvedCompanyName,
        showLineItemDetail: input.showLineItemDetail ?? false,
        scopeOfWork: input.scopeOfWork ?? draft.scopeOfWork,
        assumptions: input.assumptions ?? draft.assumptions,
        exclusions: input.exclusions ?? draft.exclusions,
        timeline: input.timeline ?? draft.timeline,
        priceLow: input.priceLow ?? draft.priceLow,
        priceHigh: input.priceHigh ?? draft.priceHigh,
        finalPrice: input.finalPrice ?? null,
        paymentScheduleJson: this.normalizePaymentSchedule(input.paymentScheduleJson, draft.paymentSchedule) as object | undefined,
        estimatorOverrideJson: estimatorOverrideForStorage(input.estimatorOverride) ?? undefined,
        termsAndConditions: input.termsAndConditions,
        idempotencyKey: idempotency?.idempotencyKey,
        idempotencyHash: idempotency?.requestHash,
      },
    });
    if (input.paymentTerms) await this.paymentTerms.putTerms(proposal.id, input.paymentTerms, input.orgId);
    await this.markProjectEstimating(project.id, input.orgId);
    return proposal;
  }

  private async getProjectDraftContext(projectId: string, orgId?: string) {
    const project = await prisma.project.findFirst({
      where: { id: projectId, orgId },
      include: {
        organization: true,
        customer: true,
        // Proposal context is field evidence: a schedule-only (captured_at
        // NULL) follow-up must never replace the latest captured visit.
        siteVisits: { where: { capturedAt: { not: null } }, orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    if (!project) throw new ApiError(404, `Project ${projectId} not found`);
    return project;
  }

  private normalizePaymentSchedule(input: unknown, fallback?: unknown): PaymentScheduleEntry[] | undefined {
    const source = input ?? fallback;
    if (source === undefined || source === null) return undefined;
    if (!Array.isArray(source) || source.length === 0) {
      throw new ApiError(400, "Payment schedule must include at least one milestone");
    }

    const schedule = source.map((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new ApiError(400, `Payment milestone ${index + 1} is invalid`);
      }

      const item = entry as Record<string, unknown>;
      const label = typeof item.label === "string" ? item.label.trim() : "";
      const notes = typeof item.notes === "string" ? item.notes.trim() : undefined;
      const amountPercent = typeof item.amountPercent === "number" ? item.amountPercent : Number(item.amountPercent);

      if (!label) throw new ApiError(400, `Payment milestone ${index + 1} needs a label`);
      if (!Number.isFinite(amountPercent) || amountPercent <= 0) {
        throw new ApiError(400, `Payment milestone ${index + 1} needs a positive percent`);
      }

      return {
        label,
        amountPercent: roundPercent(amountPercent),
        ...(notes ? { notes } : {}),
      };
    });

    const totalPercent = schedule.reduce((sum, entry) => sum + entry.amountPercent, 0);
    if (Math.abs(totalPercent - 100) > 0.01) {
      throw new ApiError(400, "Payment schedule must total 100%");
    }

    return schedule;
  }
}

function toQueueItemDTO(row: {
  id: string;
  projectId: string;
  status: string;
  finalPrice: unknown;
  sentAt: Date | null;
  viewedAt: Date | null;
  updatedAt: Date;
  project: { name: string; customer: { name: string } | null };
  contracts: Array<{ id: string }>;
}): ProposalQueueItemDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    projectName: row.project.name,
    customerName: row.project.customer?.name ?? null,
    status: normalizeProposalStatus(row.status),
    amount: toNullableNumber(row.finalPrice),
    contractId: row.contracts[0]?.id ?? null,
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    viewedAt: row.viewedAt ? row.viewedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * DES-10-F7 (review repair): bind a portal response to the revision the
 * customer reviewed. The portal page renders the proposal's updatedAt and
 * the form returns it as expectedUpdatedAt; a staff edit after the page
 * rendered bumps updatedAt (Prisma @updatedAt), so the response is
 * rejected with 409 and the customer must review the updated document.
 * Omitted when the caller cannot send a revision (older clients) — the
 * status + scope predicates remain the guard then. The conditional update
 * also predicates on updatedAt, so the check is atomic.
 */
function parseExpectedUpdatedAt(value: string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new ApiError(400, "expectedUpdatedAt must be a valid date-time");
  }
  return parsed;
}

function assertReviewedRevision(row: { updatedAt: Date }, expectedUpdatedAt: Date | undefined): void {
  if (expectedUpdatedAt && row.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
    throw new ApiError(409, "Proposal changed since it was reviewed — please review the updated proposal before responding");
  }
}

/**
 * What fixes a verifier refusal, by reason. A conflicting price needs
 * the disagreement resolved; an amount with no matching claim needs
 * its catalog source restored (or the line converted to
 * contractor-stated); everything else an unverified/stale amount
 * needs is the DES-10-F2 price-sources review.
 */
function fixForVerificationRefusal(reason: string): string {
  if (reason.includes("conflicting")) {
    return "Resolve the price disagreement — the two sources state different prices — and re-send.";
  }
  if (reason.includes("no matching claim") || reason.includes("no evidence admitted")) {
    return "Restore the catalog price for the line, or convert the line to a custom (contractor-stated) line, and re-send.";
  }
  return "Complete the DES-10-F2 price-sources review and re-send.";
}

function toDTO(row: {
  id: string;
  projectId: string;
  estimateId: string | null;
  idempotencyKey: string | null;
  status: string;
  companyName: string | null;
  showLineItemDetail: boolean;
  scopeOfWork: string | null;
  assumptions: string | null;
  exclusions: string | null;
  timeline: string | null;
  priceLow: unknown;
  priceHigh: unknown;
  finalPrice: unknown;
  paymentScheduleJson: unknown;
  estimatorOverrideJson?: unknown;
  pdfUrl: string | null;
  termsAndConditions: string | null;
  sentAt: Date | null;
  viewedAt: Date | null;
  respondedAt: Date | null;
  signerName: string | null;
  signerEmail: string | null;
  signatureDataUrl: string | null;
  signedAt: Date | null;
  declinedReason: string | null;
  changeRequestNote?: string | null;
  changesRequestedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deliveries?: Array<{
    id: string;
    proposalId: string;
    eventType: string;
    deliveryChannel: string;
    recipientEmail: string | null;
    actorUserId: string | null;
    metadataJson: Prisma.JsonValue | null;
    occurredAt: Date;
    createdAt: Date;
  }>;
  selections?: Array<{
    id: string;
    proposalId: string;
    label: string;
    detail: string | null;
    status: string;
    dueDate: Date | null;
    sortOrder: number;
    createdAt: Date;
    updatedAt: Date;
  }>;
  allowances?: Array<{
    id: string;
    proposalId: string;
    description: string;
    amount: unknown;
    sortOrder: number;
    createdAt: Date;
    updatedAt: Date;
  }>;
}): ProposalDTO {
  const selections = (row.selections ?? []).map(toSelectionDTO);
  const allowances = (row.allowances ?? []).map(toAllowanceDTO);
  return {
    id: row.id,
    projectId: row.projectId,
    estimateId: row.estimateId,
    idempotencyKey: row.idempotencyKey,
    status: normalizeProposalStatus(row.status),
    companyName: row.companyName,
    showLineItemDetail: row.showLineItemDetail,
    scopeOfWork: row.scopeOfWork,
    assumptions: row.assumptions,
    exclusions: row.exclusions,
    timeline: row.timeline,
    priceLow: toNullableNumber(row.priceLow),
    priceHigh: toNullableNumber(row.priceHigh),
    finalPrice: toNullableNumber(row.finalPrice),
    paymentScheduleJson: row.paymentScheduleJson,
    estimatorOverride: estimatorOverrideToDto(row.estimatorOverrideJson),
    pdfUrl: row.pdfUrl,
    termsAndConditions: row.termsAndConditions,
    sentAt: row.sentAt,
    viewedAt: row.viewedAt,
    respondedAt: row.respondedAt,
    signerName: row.signerName ?? null,
    signerEmail: row.signerEmail ?? null,
    signatureDataUrl: row.signatureDataUrl ?? null,
    signedAt: row.signedAt ?? null,
    declinedReason: row.declinedReason ?? null,
    changeRequestNote: row.changeRequestNote ?? null,
    changesRequestedAt: row.changesRequestedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deliveries: (row.deliveries ?? []).map(toDeliveryDTO),
    selections,
    allowances,
    allowancesTotal: allowances.reduce((sum, allowance) => sum + allowance.amount, 0),
    sendSnapshot: latestVerifiedSnapshot(row.deliveries ?? []),
  };
}

function toSelectionDTO(row: {
  id: string;
  proposalId: string;
  label: string;
  detail: string | null;
  status: string;
  dueDate: Date | null;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}): ProposalSelectionDTO {
  return {
    id: row.id,
    proposalId: row.proposalId,
    label: row.label,
    detail: row.detail,
    status: normalizeSelectionStatus(row.status),
    dueDate: row.dueDate ? row.dueDate.toISOString() : null,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAllowanceDTO(row: {
  id: string;
  proposalId: string;
  description: string;
  amount: unknown;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}): ProposalAllowanceDTO {
  return {
    id: row.id,
    proposalId: row.proposalId,
    description: row.description,
    amount: toNullableNumber(row.amount) ?? 0,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const PROPOSAL_SELECTION_STATUSES: readonly ProposalSelectionStatus[] = ["action_required", "confirmed"];

function normalizeSelectionStatus(status: string): ProposalSelectionStatus {
  return (PROPOSAL_SELECTION_STATUSES as readonly string[]).includes(status)
    ? (status as ProposalSelectionStatus)
    : "action_required";
}

function validateSelectionInput(
  input: CreateProposalSelectionInput | UpdateProposalSelectionInput,
  partial = false
): { label?: string; detail?: string | null; status?: ProposalSelectionStatus; dueDate?: Date | null } {
  const result: { label?: string; detail?: string | null; status?: ProposalSelectionStatus; dueDate?: Date | null } = {};

  if (input.label !== undefined || !partial) {
    const label = typeof input.label === "string" ? input.label.trim() : "";
    if (label.length < 1 || label.length > 120) {
      throw new ApiError(400, "Selection label must be 1-120 characters");
    }
    result.label = label;
  }
  if (input.detail !== undefined) {
    if (input.detail === null) {
      result.detail = null;
    } else {
      const detail = typeof input.detail === "string" ? input.detail.trim() : "";
      if (detail.length > 500) throw new ApiError(400, "Selection detail must be at most 500 characters");
      result.detail = detail === "" ? null : detail;
    }
  }
  if (input.status !== undefined) {
    if (!(PROPOSAL_SELECTION_STATUSES as readonly string[]).includes(input.status)) {
      throw new ApiError(400, "Selection status must be action_required or confirmed");
    }
    result.status = input.status;
  }
  if (input.dueDate !== undefined) {
    if (input.dueDate === null) {
      result.dueDate = null;
    } else {
      const dueDate = new Date(input.dueDate);
      if (Number.isNaN(dueDate.getTime())) throw new ApiError(400, "Selection due date must be a valid date");
      result.dueDate = dueDate;
    }
  }
  return result;
}

function validateAllowanceInput(
  input: CreateProposalAllowanceInput | UpdateProposalAllowanceInput,
  partial = false
): { description?: string; amount?: number } {
  const result: { description?: string; amount?: number } = {};

  if (input.description !== undefined || !partial) {
    const description = typeof input.description === "string" ? input.description.trim() : "";
    if (description.length < 1 || description.length > 200) {
      throw new ApiError(400, "Allowance description must be 1-200 characters");
    }
    result.description = description;
  }
  if (input.amount !== undefined) {
    const amount = typeof input.amount === "number" ? input.amount : Number(input.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > MAX_PROPOSAL_MONEY) {
      throw new ApiError(400, `Allowance amount must be a finite number between 0 and ${MAX_PROPOSAL_MONEY}`);
    }
    result.amount = amount;
  } else if (!partial) {
    throw new ApiError(400, "Allowance amount must be a finite number of 0 or more");
  }
  return result;
}

function toDeliveryDTO(row: {
  id: string;
  proposalId: string;
  eventType: string;
  deliveryChannel: string;
  recipientEmail: string | null;
  actorUserId: string | null;
  metadataJson: Prisma.JsonValue | null;
  occurredAt: Date;
  createdAt: Date;
}): ProposalDeliveryDTO {
  return {
    id: row.id,
    proposalId: row.proposalId,
    eventType: row.eventType,
    deliveryChannel: row.deliveryChannel,
    recipientEmail: row.recipientEmail,
    actorUserId: row.actorUserId,
    metadata: asRecord(row.metadataJson),
    occurredAt: row.occurredAt,
    createdAt: row.createdAt,
  };
}

function toNullableNumber(value: unknown) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "object" && value && "toString" in value) return Number(String(value));
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

function roundPercent(value: number) {
  return Math.round(value * 100) / 100;
}
