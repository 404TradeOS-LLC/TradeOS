import { prisma } from "../../db/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import {
  buildClaims,
  buildOwnerStatedFacts,
  buildSendLineClaim,
  findSendLineClaim,
  formatClaimTag,
  priceKindForUnit,
} from "../athena-kernel/claims";
import {
  SOURCE_AUTHORITY_REGISTRY,
  resolveCatalogRegistryEvidence,
  type SourceAuthorityEntry,
} from "../athena-kernel/sourceRegistry";
import type { AthenaClaim, ClaimState } from "../athena-kernel/types";
import { AssembliesDatabaseService } from "../assemblies-database/service";
import { CostDatabaseService } from "../cost-database/service";
import { round2 } from "../estimate-engine/formulas";
import { computeStatedTotalVariance, isOwnerStatedSourceKey, parseOwnerStatedClauseIndex } from "../estimate-engine/statedTotal";
import { priceReviewIsCurrent } from "../estimate-engine/priceReviewRevision";
import type { ResolvedDocumentEstimator } from "../documents/estimator";

/**
 * Customer-estimate send-path claim rebuilding (design
 * `docs/athena/roadmap/customer-estimate-send-path-design.md` §3, §8).
 *
 * The proposal send gate rebuilds the estimate's amount claims from the
 * record at send time — the kernel's chat-time claims describe a chat
 * draft, not the stored estimate, so they are not reused. Lines resolve
 * in the design's kind order:
 *
 * 1. Stated-total estimate — the #1276 rebuild (`buildOwnerStatedFacts`
 *    + `buildClaims`), reused unchanged, owner-stated claims bound to
 *    their clauses.
 * 2. Catalog-backed line (`costItemId` / `assemblyId`) — the DB row is
 *    resolved (org-scoped, so a foreign-org row yields no claim) and
 *    the line's current `unitCost` is compared to the catalog row's
 *    current price FIRST: a mismatch is drift (kind 4), never a kind-2
 *    pass. A deleted or unresolvable row yields no claim (Gate 1).
 * 3. Line with no catalog reference — contractor-stated, evidence kind
 *    `owner-stated`, exactly as #1276.
 * 4. Drift — treated as kind 3's provenance but refused outright by
 *    the gate (service-level pre-check): the contractor restores the
 *    catalog price or re-enters the amount as contractor-stated.
 *
 * Measured provenance finding (design §3 asks for the split as a
 * finding, not a blocker): the DB catalog tables carry NO stored
 * provenance — the only `provenanceStatus` column in the schema is on
 * the research-candidate queue (`CostbookResearchCandidate`), not on
 * CostItem / Material / LaborRate. A catalog line therefore builds
 * with provenance "unverified-legacy" and caps at `unverified` ("no
 * recorded source/date") in v1 — UNLESS the AIE-006 governed registry
 * vouches for the row's supplier (`resolveCatalogRegistryEvidence`):
 * a resolved reviewed entry supplies `documented` provenance + the
 * freshness datum, so the claim can reach `verified`, or go `stale`
 * under D1 / past the entry's revalidate-by date. The seed registry's
 * catalog families are all `pending` (no review pass exists), so no
 * seeded row verifies today — the mechanism is live, the attestation
 * is not. `asOfDate` comes from `Material.lastPriceUpdate` when
 * present, else the entry's data date; labor-backed lines have no date
 * (LaborRate carries none) and are dateless → `unverified`. Assembly
 * lines never resolve (their leaves may carry different suppliers) and
 * stay `unverified-legacy`.
 *
 * The gate never trusts a state recorded at draft time: every claim
 * state is re-derived here from the current evidence at send time.
 */

export interface SendEstimateLineInput {
  id: string;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost: number;
  costItemId: string | null;
  assemblyId: string | null;
  sourceKey: string | null;
  costType: string;
  sortOrder: number;
}

export interface SendEstimateInput {
  id: string;
  orgId: string;
  pricingBasis: string;
  statedTotal: number | null;
  totalPrice: number | null;
  /** Manual discount (Lane A): fixed dollars off the pre-tax sell price. */
  discountAmount?: number | null;
  taxAmount?: number | null;
  exclusionsReviewedAt: Date | null;
  priceSourcesReviewedAt: Date | null;
  /** Priced-line revision bound at review; absent/stale = not reviewed. */
  priceSourcesReviewedRevision?: string | null;
  createdAt: Date;
}

export interface SendProposalAmountsInput {
  finalPrice: number | null;
  priceLow: number | null;
  priceHigh: number | null;
  allowances: Array<{ id: string; description: string; amount: number }>;
}

/**
 * Customer-visible proposal text frozen alongside the amounts at the
 * gated transition (pages audit §5.3): the portal and PDF rendered the
 * frozen Investment but live scope/timeline, so one post-send staff edit
 * produced two different customer truths until resend. Every field the
 * customer can read is frozen here; a post-send edit reaches the
 * customer only through a re-gated resend.
 */
export interface SendProposalTextInput {
  companyName: string | null;
  showLineItemDetail: boolean;
  scopeOfWork: string | null;
  assumptions: string | null;
  exclusions: string | null;
  timeline: string | null;
  termsAndConditions: string | null;
  /**
   * D10 estimator resolved at send (override > Settings default) and
   * frozen with the text. Present-with-null = issued with no estimator;
   * absent (older callers) keeps the legacy absent-field snapshot shape.
   */
  estimator?: ResolvedDocumentEstimator | null;
}

export interface BuildSendClaimsInput {
  proposalId: string;
  estimate: SendEstimateInput | null;
  lines: SendEstimateLineInput[];
  proposalAmounts: SendProposalAmountsInput;
  /** Frozen into the snapshot verbatim; omitted by older callers/tests. */
  proposalText?: SendProposalTextInput;
  orgId: string;
  now?: Date;
  /**
   * AIE-006: the registry the catalog resolution reads. Defaults to the
   * seeded registry; tests inject a reviewed entry to exercise the
   * verified path (the seed's catalog families are all `pending`, so
   * no seeded row verifies). Never pass a registry whose entries have
   * not been reviewed — the resolver validates them and resolves only
   * `reviewed` entries.
   */
  registryEntries?: readonly SourceAuthorityEntry[];
}

export interface SendRefusedLine {
  lineId?: string;
  subject: string;
  value: string;
  reason: string;
  fix: string;
}

export interface SendLineOutcome {
  lineId: string;
  description: string;
  claimId: string | null;
  /** Claim state, or "no-claim" (Gate 1: deleted/foreign row) / "drift" (kind 4). */
  state: ClaimState | "no-claim" | "drift";
  label: string | null;
}

export interface SendSnapshotLine {
  lineId: string;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  lineCost: number;
  label: string | null;
}

export interface SendSnapshot {
  version: 1;
  proposalId: string;
  estimateId: string | null;
  checkedAt: string;
  lines: SendSnapshotLine[];
  total: number;
  totalLabel: string | null;
  finalPrice: number | null;
  priceLow: number | null;
  priceHigh: number | null;
  rangeLabels: { low: string | null; high: string | null };
  allowances: Array<{ id: string; description: string; amount: number; label: string | null }>;
  /**
   * Customer-visible text frozen at the same transition (see
   * SendProposalTextInput). Optional because snapshots frozen before
   * this field existed carry no text: readers distinguish an absent
   * field (legacy snapshot → live fallback) from a frozen null (the
   * customer was sent no text, so a later edit stays invisible).
   */
  companyName?: string | null;
  showLineItemDetail?: boolean;
  scopeOfWork?: string | null;
  assumptions?: string | null;
  exclusions?: string | null;
  timeline?: string | null;
  termsAndConditions?: string | null;
  /**
   * Manual discount frozen at send (Lane A): the "Discount" amount the
   * customer saw, so portal/PDF/email foot after later estimate edits.
   * Absent on legacy snapshots (no discount existed).
   */
  discountAmount?: number;
  taxAmount?: number;
  /**
   * D10 estimator frozen at send. Absent on legacy snapshots (renderers
   * fall through to override/Settings); frozen null suppresses.
   */
  estimator?: ResolvedDocumentEstimator | null;
}

export interface SendGateBuild {
  claims: AthenaClaim[];
  draftText: string;
  now: Date;
  reviewComplete: boolean;
  varianceZero: boolean;
  perLine: SendLineOutcome[];
  total: { state: ClaimState; label: string | null };
  refused: SendRefusedLine[];
  snapshot: SendSnapshot;
}

const DRIFT_FIX = "Restore the catalog price, or convert the line to a custom (contractor-stated) line and re-send.";

function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

/**
 * The estimate's statement date for contractor-stated claims. A real
 * Prisma row always carries createdAt; a missing or unparsable value
 * falls back to the build time instead of throwing — the gate must
 * refuse or pass on claim grounds, never crash on a timestamp.
 */
function estimateStatedAt(estimate: { createdAt?: unknown } | null, now: Date): string {
  if (estimate?.createdAt == null) return now.toISOString();
  const parsed = new Date(estimate.createdAt as string | number | Date);
  return Number.isNaN(parsed.getTime()) ? now.toISOString() : parsed.toISOString();
}

/**
 * The verified snapshot (§2): the amounts as checked, frozen at the
 * gated transition. It rides the transition's own delivery event
 * (`proposal.sent` / `proposal.accepted` / `proposal.resent`, in
 * `metadataJson.verifiedSnapshot`) — an existing persisted record, so
 * no schema change. Customer-visible reads (`getPdf`, the portal
 * proposal view) render this snapshot, not the live estimate lines; an
 * estimate edit after send is invisible to the customer until a
 * re-gated resend freezes a new snapshot. Drafts and legacy sent
 * proposals (no snapshot) fall back to the live render.
 */
export function parseVerifiedSnapshot(metadata: unknown): SendSnapshot | null {
  if (!metadata || typeof metadata !== "object") return null;
  const snapshot = (metadata as Record<string, unknown>).verifiedSnapshot;
  if (!snapshot || typeof snapshot !== "object") return null;
  const candidate = snapshot as Record<string, unknown>;
  if (candidate.version !== 1 || typeof candidate.proposalId !== "string" || !Array.isArray(candidate.lines)) {
    return null;
  }
  // Normalize the frozen text fields: a present-but-malformed value must
  // not reach the portal/PDF as a non-string. Absent stays absent (the
  // legacy-snapshot live fallback); present null stays frozen null.
  const parsed = { ...(snapshot as SendSnapshot) };
  for (const field of ["companyName", "scopeOfWork", "assumptions", "exclusions", "timeline", "termsAndConditions"] as const) {
    if (field in candidate && candidate[field] !== null && typeof candidate[field] !== "string") {
      parsed[field] = null;
    }
  }
  if ("showLineItemDetail" in candidate && typeof candidate.showLineItemDetail !== "boolean") {
    delete parsed.showLineItemDetail;
  }
  return parsed;
}

export type SendSnapshotTextField =
  | "companyName"
  | "scopeOfWork"
  | "assumptions"
  | "exclusions"
  | "timeline"
  | "termsAndConditions";

/**
 * Customer-visible text for one field: the frozen snapshot value when
 * the snapshot carries the field (including a frozen null — the
 * customer was sent no text, so a post-send edit stays invisible until
 * resend), otherwise the live value (no snapshot, or a legacy snapshot
 * frozen before text was captured).
 */
export function frozenSnapshotText(
  snapshot: SendSnapshot | null | undefined,
  field: SendSnapshotTextField,
  live: string | null | undefined,
): string | null {
  if (snapshot && field in snapshot) return snapshot[field] ?? null;
  return live ?? null;
}

/**
 * Tri-state variant for renderers with default text: a frozen field
 * returns its exact value — including `""` and `null`, which suppress
 * the renderer's default/branding fallback — while an absent field
 * (no snapshot, or a legacy snapshot frozen before text capture)
 * returns the live value, or `undefined` when live is also unset so
 * the renderer's existing default still applies. Collapsing frozen
 * null/blank into `undefined` would resurrect mutable branding and
 * default terms the customer was never sent.
 */
export function frozenSnapshotTextState(
  snapshot: SendSnapshot | null | undefined,
  field: SendSnapshotTextField,
  live: string | null | undefined,
): string | null | undefined {
  if (snapshot && field in snapshot) return snapshot[field] ?? null;
  return live ?? undefined;
}

/** Latest frozen snapshot across a proposal's deliveries (newest first). */
export function latestVerifiedSnapshot(
  deliveries: ReadonlyArray<{ metadataJson?: unknown; metadata?: Record<string, unknown> | null }>
): SendSnapshot | null {
  for (const delivery of deliveries ?? []) {
    const metadata = (delivery as { metadataJson?: unknown }).metadataJson ?? (delivery as { metadata?: unknown }).metadata;
    const snapshot = parseVerifiedSnapshot(metadata);
    if (snapshot) return snapshot;
  }
  return null;
}

interface CatalogEvidence {
  asOfDate: string | undefined;
  /** Material's supplier name, for AIE-006 registry resolution (undefined when the material has no supplier). */
  supplierName: string | undefined;
}

export async function buildSendClaimsForEstimate(input: BuildSendClaimsInput): Promise<SendGateBuild> {
  const now = input.now ?? new Date();
  const { estimate } = input;
  // The price review must cover the exact lines being sent: a line
  // added or repriced after review invalidates the attestation even
  // though the checklist timestamp still exists.
  const reviewComplete =
    estimate != null &&
    estimate.exclusionsReviewedAt != null &&
    priceReviewIsCurrent(estimate.priceSourcesReviewedAt, estimate.priceSourcesReviewedRevision, input.lines);
  const lines = [...input.lines].sort((a, b) => a.sortOrder - b.sortOrder);
  const lineSum = round2(lines.reduce((total, line) => total + line.lineCost, 0));
  const totalPrice = estimate?.totalPrice ?? lineSum;
  const refused: SendRefusedLine[] = [];

  // §6 finalPrice drift: a present headline price must equal the
  // estimate's current total (after round2). A null finalPrice is a
  // range-only proposal — no headline price to compare.
  if (estimate != null && input.proposalAmounts.finalPrice != null) {
    if (round2(input.proposalAmounts.finalPrice) !== round2(totalPrice)) {
      refused.push({
        subject: "Proposal price",
        value: money(input.proposalAmounts.finalPrice),
        reason: `final price ${money(input.proposalAmounts.finalPrice)} does not match the estimate total ${money(totalPrice)}`,
        fix: "Re-finalize the estimate or correct the proposal price and re-send.",
      });
    }
  }

  const claims: AthenaClaim[] = [];
  const perLine: SendLineOutcome[] = [];
  const draftLines: string[] = [];

  if (estimate != null && estimate.pricingBasis === "stated-total") {
    // Kind 1 — the #1276 rebuild, moved intact: owner-stated claims
    // rebuilt from the estimate record (one per line amount, one for
    // the stated total, bound to their clauses). The stated-total
    // variance gate is the #1276 rule: stated total vs line sum $0.
    const statedTotal = estimate.statedTotal;
    const statedLines = lines.map((line) => ({
      clauseIndex: parseOwnerStatedClauseIndex(line.sourceKey) ?? line.sortOrder,
      description: line.description,
      quantity: line.quantity,
      unitOfMeasure: line.unitOfMeasure,
      unitCost: line.unitCost,
      lineCost: line.lineCost,
    }));
    const varianceZero =
      statedTotal !== null && computeStatedTotalVariance(statedTotal, lineSum) === 0;
    const statedClaims = buildClaims({
      sections: {},
      orgId: input.orgId,
      userFacts:
        statedTotal === null
          ? []
          : buildOwnerStatedFacts({
              statedTotal,
              lines: statedLines,
              sourceId: `estimate:${estimate.id}`,
              statedAt: estimateStatedAt(estimate, now),
            }),
      now,
    });
    claims.push(...statedClaims);
    for (const line of lines) {
      const claim = findSendLineClaim(statedClaims, line.description, line.unitOfMeasure, "lineAmount");
      perLine.push({
        lineId: line.id,
        description: line.description,
        claimId: claim?.id ?? null,
        state: claim?.state ?? "no-claim",
        label: claim && claim.state !== "verified" ? formatClaimTag(claim) : null,
      });
      draftLines.push(`${line.description} — ${money(line.lineCost)}`);
    }
    return finishBuild(input, { claims, draftLines, now, reviewComplete, varianceZero, perLine, refused, totalPrice });
  }

  // General branch — per-line resolution in the §3 kind order.
  const statedTotal = estimate?.statedTotal ?? null;
  const ownerStatedLines = lines.filter((line) => isOwnerStatedSourceKey(line.sourceKey));
  const ownerStatedSum = round2(ownerStatedLines.reduce((total, line) => total + line.lineCost, 0));
  // No stated total to vary from → vacuous; a stated total on a mixed
  // estimate covers the owner-stated lines (the only lines it states).
  const varianceZero =
    statedTotal === null || computeStatedTotalVariance(statedTotal, ownerStatedSum) === 0;

  // Batched catalog loads (the priceReadiness pattern): assembly
  // structure first (visited-set cycle guard), then one cost-item load
  // for direct lines and assembly leaves. Org-scoped throughout — a
  // row stamped with another org yields no row, hence no claim.
  const costDatabase = new CostDatabaseService();
  const assembliesDatabase = new AssembliesDatabaseService();
  const assemblyRows = await loadAssemblyRows(lines, input.orgId);
  const leafCostItemIds = new Set<string>();
  for (const rows of assemblyRows.values()) {
    for (const row of rows) if (row.costItemId) leafCostItemIds.add(row.costItemId);
  }
  const costItemIds = [
    ...new Set([
      ...lines.map((line) => line.costItemId).filter((id): id is string => id !== null),
      ...leafCostItemIds,
    ]),
  ];
  const costItems =
    costItemIds.length > 0
      ? await prisma.costItem.findMany({
          where: { id: { in: costItemIds }, orgId: input.orgId },
          select: { id: true, material: { select: { lastPriceUpdate: true, supplier: { select: { name: true } } } } },
        })
      : [];
  const costItemEvidence = new Map<string, CatalogEvidence>(
    costItems.map((item) => [
      item.id,
      {
        asOfDate: item.material?.lastPriceUpdate?.toISOString(),
        supplierName: item.material?.supplier?.name,
      },
    ])
  );

  const statedAt = estimateStatedAt(estimate, now);
  for (const line of lines) {
    if (isOwnerStatedSourceKey(line.sourceKey)) {
      // Kind 1 on a mixed estimate — an owner-stated line keeps the
      // #1276 treatment (labor, stated at estimate creation).
      const claim = buildSendLineClaim(
        {
          subject: line.description,
          amount: line.lineCost,
          unit: line.unitOfMeasure,
          field: "lineAmount",
          sourceId: `estimate:${estimate?.id ?? "unknown"}:clause-${parseOwnerStatedClauseIndex(line.sourceKey) ?? line.sortOrder}`,
          evidenceKind: "owner-stated",
          provenanceStatus: "unverified-legacy",
          asOfDate: statedAt,
          orgId: input.orgId,
          priceKind: "labor",
        },
        now
      );
      claims.push(claim);
      perLine.push({
        lineId: line.id,
        description: line.description,
        claimId: claim.id,
        state: claim.state,
        label: claim.state !== "verified" ? formatClaimTag(claim) : null,
      });
      draftLines.push(`${line.description} — ${money(line.lineCost)}`);
      continue;
    }
    if (line.costItemId) {
      const outcome = await resolveCatalogLine({
        line,
        orgId: input.orgId,
        now,
        costItemEvidence,
        registryEntries: input.registryEntries ?? SOURCE_AUTHORITY_REGISTRY,
        currentUnitCost: () =>
          costDatabase
            .getUnitCost(line.costItemId as string, line.quantity, undefined, input.orgId)
            .then((breakdown) => ({
              total: breakdown.totalUnitCost,
              // The registry vouches for the material supplier only:
              // a composite cost (material + labor/equipment) is
              // material-only exactly when the other legs contribute $0.
              materialOnly: breakdown.laborCostPerUnit === 0 && breakdown.equipmentCostPerUnit === 0,
            })),
      });
      if (outcome.claim) {
        claims.push(outcome.claim);
        draftLines.push(`${line.description} — ${money(line.lineCost)}`);
      }
      perLine.push(outcome.outcome);
      if (outcome.refusal) refused.push(outcome.refusal);
      continue;
    }
    if (line.assemblyId) {
      const asOfDate = assemblyAsOfDate(line.assemblyId, assemblyRows, costItemEvidence);
      const outcome = await resolveCatalogLine({
        line,
        orgId: input.orgId,
        now,
        asOfDate,
        registryEntries: input.registryEntries ?? SOURCE_AUTHORITY_REGISTRY,
        currentUnitCost: () =>
          assembliesDatabase
            .getAssemblyUnitCost(line.assemblyId as string, undefined, new Set(), input.orgId)
            // Assemblies never resolve to the registry (their leaves may
            // carry different suppliers), so materialOnly is always false.
            .then((result) => ({ total: result.unitCost, materialOnly: false })),
      });
      if (outcome.claim) {
        claims.push(outcome.claim);
        draftLines.push(`${line.description} — ${money(line.lineCost)}`);
      }
      perLine.push(outcome.outcome);
      if (outcome.refusal) refused.push(outcome.refusal);
      continue;
    }
    // Kind 3 — no catalog reference: contractor-stated, evidence kind
    // `owner-stated`, exactly as #1276. priceKind by unit (HR/day →
    // labor, else material): a hand-entered material amount is a
    // material price, not a labor rate.
    const claim = buildSendLineClaim(
      {
        subject: line.description,
        amount: line.lineCost,
        unit: line.unitOfMeasure,
        field: "lineAmount",
        sourceId: `estimate:${estimate?.id ?? "unknown"}:line-${line.id}`,
        evidenceKind: "owner-stated",
        provenanceStatus: "unverified-legacy",
        asOfDate: statedAt,
        orgId: input.orgId,
        priceKind: priceKindForUnit(line.unitOfMeasure),
      },
      now
    );
    claims.push(claim);
    perLine.push({
      lineId: line.id,
      description: line.description,
      claimId: claim.id,
      state: claim.state,
      label: claim.state !== "verified" ? formatClaimTag(claim) : null,
    });
    draftLines.push(`${line.description} — ${money(line.lineCost)}`);
  }

  return finishBuild(input, { claims, draftLines, now, reviewComplete, varianceZero, perLine, refused, totalPrice });
}

async function loadAssemblyRows(
  lines: SendEstimateLineInput[],
  orgId: string
): Promise<Map<string, Array<{ costItemId: string | null; childAssemblyId: string | null }>>> {
  const cache = new Map<string, Promise<Array<{ costItemId: string | null; childAssemblyId: string | null }>>>();
  const load = (assemblyId: string, visited: ReadonlySet<string>): Promise<Array<{ costItemId: string | null; childAssemblyId: string | null }>> => {
    if (visited.has(assemblyId)) return Promise.resolve([]);
    const cached = cache.get(assemblyId);
    if (cached) return cached;
    const pending = (async () => {
      const next = new Set(visited);
      next.add(assemblyId);
      const items = await prisma.assemblyItem.findMany({
        where: { assemblyId, assembly: { orgId } },
        select: { costItemId: true, childAssemblyId: true },
      });
      await Promise.all(
        items.filter((item) => item.childAssemblyId !== null).map((item) => load(item.childAssemblyId as string, next))
      );
      return items;
    })();
    cache.set(assemblyId, pending);
    return pending;
  };
  const assemblyIds = [...new Set(lines.map((line) => line.assemblyId).filter((id): id is string => id !== null))];
  await Promise.all(assemblyIds.map((assemblyId) => load(assemblyId, new Set())));
  const rows = new Map<string, Array<{ costItemId: string | null; childAssemblyId: string | null }>>();
  for (const [assemblyId, promise] of cache) rows.set(assemblyId, await promise);
  return rows;
}

/**
 * Assembly freshness datum: the oldest dated material leaf. A
 * dateless leaf means recency cannot be verified for that input, so an
 * assembly with no dated material leaf is dateless → `unverified`
 * ("no recorded source/date"). Labor-only leaves carry no date by
 * construction (LaborRate has none).
 */
function assemblyAsOfDate(
  assemblyId: string,
  assemblyRows: Map<string, Array<{ costItemId: string | null; childAssemblyId: string | null }>>,
  costItemEvidence: Map<string, CatalogEvidence>
): string | undefined {
  const dates: number[] = [];
  const collect = (id: string, visited: ReadonlySet<string>): void => {
    if (visited.has(id)) return;
    const next = new Set(visited);
    next.add(id);
    for (const row of assemblyRows.get(id) ?? []) {
      if (row.costItemId) {
        const asOfDate = costItemEvidence.get(row.costItemId)?.asOfDate;
        if (asOfDate) dates.push(Date.parse(asOfDate));
      } else if (row.childAssemblyId) {
        collect(row.childAssemblyId, next);
      }
    }
  };
  collect(assemblyId, new Set());
  if (dates.length === 0) return undefined;
  return new Date(Math.min(...dates)).toISOString();
}

async function resolveCatalogLine(input: {
  line: SendEstimateLineInput;
  orgId: string;
  now: Date;
  costItemEvidence?: Map<string, CatalogEvidence>;
  asOfDate?: string;
  registryEntries?: readonly SourceAuthorityEntry[];
  /**
   * The line's current catalog unit cost, plus whether it is a
   * material-only cost. The registry vouches for the material supplier
   * alone, so only a material-only cost may be promoted to
   * `documented` on material evidence — a composite cost keeps
   * `unverified` even when its material leg is reviewed.
   */
  currentUnitCost: () => Promise<{ total: number; materialOnly: boolean }>;
}): Promise<{ claim: AthenaClaim | null; outcome: SendLineOutcome; refusal: SendRefusedLine | null }> {
  const { line } = input;
  const sourceId = (line.costItemId ?? line.assemblyId) as string;
  const noClaim = (reason: string): { claim: null; outcome: SendLineOutcome; refusal: SendRefusedLine } => ({
    claim: null,
    outcome: { lineId: line.id, description: line.description, claimId: null, state: "no-claim", label: null },
    refusal: { lineId: line.id, subject: line.description, value: money(line.lineCost), reason, fix: DRIFT_FIX },
  });
  // Existence first (batched load for cost items; the assembly's own
  // row for assemblies): a missing or foreign-org row yields no claim.
  if (line.costItemId && !input.costItemEvidence?.has(line.costItemId)) {
    return noClaim("no catalog record found for this line (the catalog row was deleted or belongs to another organization)");
  }
  let current: { total: number; materialOnly: boolean };
  try {
    current = await input.currentUnitCost();
  } catch (error) {
    // The pricing service throws ApiError 404 for a missing row and
    // 409 for a circular assembly reference: unresolvable → no claim.
    // Anything else (a database failure, not a missing row) propagates
    // as a 500 rather than masquerading as a missing catalog row.
    if (error instanceof ApiError) {
      return noClaim("no catalog record found for this line (the catalog row was deleted or belongs to another organization)");
    }
    throw error;
  }
  // Kind 2 accepts only an amount that still equals its catalog source.
  // A mismatch is drift (kind 4) — never a kind-2 pass.
  if (round2(line.unitCost) !== round2(current.total)) {
    return {
      claim: null,
      outcome: { lineId: line.id, description: line.description, claimId: null, state: "drift", label: null },
      refusal: {
        lineId: line.id,
        subject: line.description,
        value: money(line.lineCost),
        reason: `price no longer matches its catalog source (line ${money(line.unitCost)} per ${line.unitOfMeasure}, catalog ${money(current.total)} per ${line.unitOfMeasure})`,
        fix: DRIFT_FIX,
      },
    };
  }
  const asOfDate =
    input.asOfDate ?? input.costItemEvidence?.get(line.costItemId as string)?.asOfDate;
  // AIE-006: a direct catalog line resolves to the reviewed registry
  // entry that vouches for its supplier, when one exists. The entry
  // supplies `documented` provenance + the freshness datum, so the
  // claim can reach `verified` (or `stale` under D1 / past the entry's
  // revalidate-by date). Assembly lines never resolve — their leaves
  // may carry different suppliers — and keep `unverified-legacy`.
  // A composite cost item never resolves either: its material evidence
  // vouches for the material leg only, not the labor/equipment legs
  // folded into the same unit cost. An unresolvable line is unchanged:
  // `unverified` by construction.
  const registry =
    line.costItemId && current.materialOnly
      ? resolveCatalogRegistryEvidence(
          {
            supplierName: input.costItemEvidence?.get(line.costItemId)?.supplierName,
            asOfDate,
            now: input.now,
          },
          input.registryEntries ?? SOURCE_AUTHORITY_REGISTRY
        )
      : null;
  const claim = buildSendLineClaim(
    {
      subject: line.description,
      amount: line.lineCost,
      unit: line.unitOfMeasure,
      field: "lineAmount",
      sourceId,
      evidenceKind: "org-record",
      provenanceStatus: registry ? "documented" : "unverified-legacy",
      ...(registry ? { asOfDate: registry.asOfDate } : asOfDate !== undefined ? { asOfDate } : {}),
      orgId: input.orgId,
      // The entry's declared price window governs a resolved line — a
      // material price on a "day" line still ages on 90 days. Only
      // unresolved lines fall back to the unit classifier.
      priceKind: registry?.priceKind ?? priceKindForUnit(line.unitOfMeasure),
      ...(registry
        ? { registry: { entryId: registry.entryId, asOfDate: registry.asOfDate, expiresAt: registry.expiresAt } }
        : {}),
    },
    input.now
  );
  return {
    claim,
    outcome: {
      lineId: line.id,
      description: line.description,
      claimId: claim.id,
      state: claim.state,
      label: claim.state !== "verified" ? formatClaimTag(claim) : null,
    },
    refusal: null,
  };
}

function finishBuild(
  input: BuildSendClaimsInput,
  parts: {
    claims: AthenaClaim[];
    draftLines: string[];
    now: Date;
    reviewComplete: boolean;
    varianceZero: boolean;
    perLine: SendLineOutcome[];
    refused: SendRefusedLine[];
    totalPrice: number;
  }
): SendGateBuild {
  const { proposalAmounts } = input;
  // Proposal-level amounts (§6): range endpoints and allowances are
  // contractor-entered amounts — kind 3, labelled, review-gated. They
  // are asserted in the draft text so the verifier binds them to these
  // claims; a range does not hide an unverified line behind two
  // contractor numbers.
  const rangeClaims: AthenaClaim[] = [];
  const rangeLabels: { low: string | null; high: string | null } = { low: null, high: null };
  const allowanceLabels: Array<{ id: string; description: string; amount: number; label: string | null }> = [];
  const statedAt = estimateStatedAt(input.estimate, parts.now);
  const contractorClaim = (subject: string, amount: number, field: string, sourceId: string): AthenaClaim =>
    buildSendLineClaim(
      {
        subject,
        amount,
        field,
        sourceId,
        evidenceKind: "owner-stated",
        provenanceStatus: "unverified-legacy",
        asOfDate: statedAt,
        orgId: input.orgId,
        priceKind: "labor",
      },
      parts.now
    );
  if (proposalAmounts.priceLow != null) {
    const claim = contractorClaim("Price low", proposalAmounts.priceLow, "rangeLow", `proposal:${input.proposalId}:range-low`);
    rangeClaims.push(claim);
    rangeLabels.low = claim.state !== "verified" ? formatClaimTag(claim) : null;
    parts.draftLines.push(`Price low — ${money(proposalAmounts.priceLow)}`);
  }
  if (proposalAmounts.priceHigh != null) {
    const claim = contractorClaim("Price high", proposalAmounts.priceHigh, "rangeHigh", `proposal:${input.proposalId}:range-high`);
    rangeClaims.push(claim);
    rangeLabels.high = claim.state !== "verified" ? formatClaimTag(claim) : null;
    parts.draftLines.push(`Price high — ${money(proposalAmounts.priceHigh)}`);
  }
  // Manual discount (Lane A): a contractor-entered amount like the
  // range/allowance amounts — kind 3, labelled, review-gated. The
  // claim carries the positive amount; every customer surface renders
  // it as "Discount −$X". Without this claim the discounted total
  // would assert a number no claim explains (lines sum higher).
  const discountAmount = round2(input.estimate?.discountAmount ?? 0);
  if (input.estimate != null && discountAmount > 0) {
    const claim = contractorClaim("Discount", discountAmount, "discountAmount", `estimate:${input.estimate.id}:manual-discount`);
    rangeClaims.push(claim);
    parts.draftLines.push(`Discount — ${money(discountAmount)}`);
  }
  for (const allowance of proposalAmounts.allowances) {
    const claim = contractorClaim(
      `Allowance: ${allowance.description}`,
      allowance.amount,
      "allowanceAmount",
      `proposal:${input.proposalId}:allowance-${allowance.id}`
    );
    rangeClaims.push(claim);
    allowanceLabels.push({
      id: allowance.id,
      description: allowance.description,
      amount: allowance.amount,
      label: claim.state !== "verified" ? formatClaimTag(claim) : null,
    });
    parts.draftLines.push(`Allowance: ${allowance.description} — ${money(allowance.amount)}`);
  }
  const allClaims = [...parts.claims, ...rangeClaims];

  // The derived total (§6): it passes only when every input passes, and
  // carries the weakest input's label. The draft asserts the total only
  // when an estimate exists and something is asserted — a proposal with
  // no amounts at all passes with nothing to check, and a proposal with
  // no estimate has no derived total to assert (a $0 total would be
  // invented, not verified).
  let totalState: ClaimState = "verified";
  let totalLabel: string | null = null;
  if (allClaims.length > 0 && input.estimate != null) {
    parts.draftLines.push(`Total: ${money(parts.totalPrice)}`);
    // Weakest input wins the total's label (first in line order among
    // the weakest): stale is weakest, then unverified, then verified.
    const rank: Record<ClaimState, number> = { verified: 0, unverified: 1, stale: 2, conflicting: 3, unknown: 3 };
    let weakest: AthenaClaim | null = null;
    for (const claim of allClaims) {
      if (weakest === null || rank[claim.state] > rank[weakest.state]) weakest = claim;
    }
    totalState = weakest?.state ?? "verified";
    totalLabel = weakest && weakest.state !== "verified" ? formatClaimTag(weakest) : null;
  }

  const snapshot: SendSnapshot = {
    version: 1,
    proposalId: input.proposalId,
    estimateId: input.estimate?.id ?? null,
    checkedAt: parts.now.toISOString(),
    lines: parts.perLine.map((outcome) => {
      const line = input.lines.find((candidate) => candidate.id === outcome.lineId);
      return {
        lineId: outcome.lineId,
        description: outcome.description,
        quantity: line?.quantity ?? 0,
        unitOfMeasure: line?.unitOfMeasure ?? "",
        lineCost: line?.lineCost ?? 0,
        label: outcome.label,
      };
    }),
    total: parts.totalPrice,
    totalLabel,
    finalPrice: proposalAmounts.finalPrice,
    priceLow: proposalAmounts.priceLow,
    priceHigh: proposalAmounts.priceHigh,
    rangeLabels,
    allowances: allowanceLabels,
    // Freeze the customer-visible text with the amounts (see
    // SendProposalTextInput). Spread only when supplied so a caller
    // that does not pass text keeps the legacy absent-field shape.
    ...(input.proposalText
      ? {
          companyName: input.proposalText.companyName,
          showLineItemDetail: input.proposalText.showLineItemDetail,
          scopeOfWork: input.proposalText.scopeOfWork,
          assumptions: input.proposalText.assumptions,
          exclusions: input.proposalText.exclusions,
          timeline: input.proposalText.timeline,
          termsAndConditions: input.proposalText.termsAndConditions,
          ...("estimator" in input.proposalText
            ? { estimator: input.proposalText.estimator ?? null }
            : {}),
        }
      : {}),
    discountAmount,
    taxAmount: round2(input.estimate?.taxAmount ?? 0),
  };

  return {
    claims: allClaims,
    draftText: parts.draftLines.join("\n"),
    now: parts.now,
    reviewComplete: parts.reviewComplete,
    varianceZero: parts.varianceZero,
    perLine: parts.perLine,
    total: { state: totalState, label: totalLabel },
    refused: parts.refused,
    snapshot,
  };
}
