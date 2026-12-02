// AIE-003 Slice 1 — evidence contracts: claim builder (pure).
//
// Design: docs/athena/roadmap/aie-003-evidence-contracts-design.md §3–§4,
// §9 Slice 1. `buildClaims` is pure and deterministic: same admitted
// sections in, same claims out. It runs over the section renderers'
// allowlist fields only (app/modules/athena-kernel/provider.ts), so a claim
// can only repeat a fact the model was already allowed to see — with one
// deliberate exception, the KE reference price: the renderer does not
// render `metadata.totalUnitCost` yet (Slice 2 owns renderer changes), but
// the §9 test requires the KE reference row to yield an `unverified` claim,
// so the builder reads the price from the section data and caps the claim
// at `unverified`. Nothing here is rendered or enforced (Slices 2–3).
//
// Scope of Slice 1: costbook + knowledgeEngine sections, plus
// user-supplied measurements from the request message. Estimate, customer,
// dispatch, memory, and mobile sections yield no claims yet — their rows
// are not priced facts in the renderer allowlist, and no §9 test requires
// them. Derived claims (AIE-018) do not exist yet either.
//
// Founder decisions D1/D2 — DECIDED by Billy 2026-12-02 (recorded in the
// PR body and in docs/athena/roadmap/aie-003-evidence-contracts-design.md
// §8). D1: 90 days for supplier-influenced materials, 12 months for labor
// rates; any dated claim with no `asOfDate` caps at `unverified`. D2(a):
// `unverified` claims are shown, labelled "unverified — reference data,
// confirm before quoting"; they must never appear in an estimate draft
// that could be sent to a customer without review (enforced in Slice 3).
import { createHash } from "node:crypto";
import { normalizeCostDataProvenanceStatus } from "../costbook/provenance";
import type { CostDataProvenanceStatus } from "../costbook/provenance";
import type {
  AthenaClaim,
  AthenaContextUsedEntry,
  AthenaProviderSection,
  ClaimKind,
  ClaimState,
  EvidenceKind,
  EvidenceSource,
} from "./types";

export interface BuildClaimsInput {
  /** Assembled sections, budget-admitted only — a budget-withheld section
   *  must never reach this builder (the kernel applies the one budget
   *  decision first; see provider.ts `selectBudgetAdmittedSections`). */
  sections: Partial<Record<string, AthenaProviderSection>>;
  orgId: string;
  /** Facts the contractor stated in their own request message, as
   *  extracted by `extractUserSuppliedFacts`. */
  userFacts?: UserSuppliedFact[];
  now?: Date;
}

export interface UserSuppliedFact {
  kind: "measurement";
  field: string;
  value: string;
  sourceId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

/** The same normalization `mergeReferenceResults` uses for name-dedup. */
function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

// Equivalent units name the same subject: "ft" and "feet" are one unit, so
// a price disagreement between them is a real conflict, while "ft" vs "ea"
// are different subjects that never conflict (§3.1, post-merge risk:
// "a display name alone does not establish that two prices are
// comparable").
const UNIT_SYNONYMS: Record<string, string> = {
  ft: "ft",
  foot: "ft",
  feet: "ft",
  lf: "ft",
  "linear foot": "ft",
  "linear feet": "ft",
  in: "in",
  inch: "in",
  inches: "in",
  yd: "yd",
  yard: "yd",
  yards: "yd",
  ea: "ea",
  each: "ea",
  m: "m",
  meter: "m",
  meters: "m",
  metre: "m",
  metres: "m",
  cm: "cm",
  centimeter: "cm",
  centimeters: "cm",
  centimetre: "cm",
  centimetres: "cm",
  mm: "mm",
  millimeter: "mm",
  millimeters: "mm",
  millimetre: "mm",
  millimetres: "mm",
  "sq ft": "sq ft",
  sqft: "sq ft",
  sf: "sq ft",
  "square foot": "sq ft",
  "square feet": "sq ft",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  gal: "gal",
  gallon: "gal",
  gallons: "gal",
  hr: "hr",
  hour: "hr",
  hours: "hr",
  day: "day",
  days: "day",
};

/**
 * Unit normalization shared with the Truth Protocol gate
 * (`truthprotocol.ts`): the same synonym table the claim builder uses for
 * subject identity, so a draft measurement in equivalent units matches the
 * admitted claim. Exported, not changed.
 */
export function normalizeUnit(unit: string | undefined): string {
  if (!unit) return "";
  const key = unit.trim().toLowerCase().replace(/\s+/g, " ");
  return UNIT_SYNONYMS[key] ?? key;
}

/**
 * Canonical subject identity (§3.1): the normalized subject name plus the
 * unit for amount/measurement claims. Two claims conflict only when
 * `subjectId`, `kind`, and `field` all match and the values differ, so two
 * different materials that happen to share a `kind` + `field` never
 * conflict. The identity is computed the same way for org and reference
 * sources, so a genuine disagreement about the same material still
 * matches and is detected.
 */
function subjectIdForMaterial(name: string, unit: string | undefined): string {
  return hash(`${normalizeName(name)}|${normalizeUnit(unit)}`);
}

function claimIdFor(kind: ClaimKind, subjectId: string, sourceId: string, field: string, value: string): string {
  return hash([kind, subjectId, sourceId, field, value].join("|"));
}

function formatMoney(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function amountValue(name: string, price: number, unit: string | undefined): string {
  const unitText = asText(unit);
  return `${name} — ${formatMoney(price)}${unitText ? ` per ${unitText}` : ""}`;
}

/** Dated kinds need an `asOfDate` to reach `verified` (§4.2). */
const DATED_KINDS: ReadonlySet<ClaimKind> = new Set(["amount", "measurement", "date"]);

// D1 — price-staleness thresholds (founder decision 2026-12-02): 90 days
// for supplier-influenced materials, 12 months for labor rates. Twelve
// months is approximated as 365 days so the threshold is a single
// deterministic day count, not a calendar computation.
export const MATERIAL_PRICE_STALENESS_DAYS = 90;
export const LABOR_RATE_STALENESS_DAYS = 365;

// D2(a) — the label an `unverified` knowledge-reference claim is shown
// with (founder decision 2026-12-02). The wording is the founder's, not
// the design's §3.3 example ("no recorded source/date"): the label tells
// the contractor what to do with the number.
export const UNVERIFIED_REFERENCE_LABEL = "reference data, confirm before quoting";

/** Which D1 threshold applies to an amount claim. */
export type PriceKind = "material" | "labor";

/**
 * Classifies a priced row as a material price or a labor rate from its
 * unit, after the existing unit normalization. Labor is billed per hour
 * or per day; anything else is a supplier-influenced material price. The
 * Costbook provider returns materials only today, so live rows are
 * materials — a labor row reaches this code from a time-unit row (a future
 * labor-rate provider, or an hourly-billed item). When labor rates gain
 * their own provider rows (AIE-006/AIE-015), classify on an explicit
 * record-kind field instead of the unit.
 */
export function priceKindForUnit(unit: string | undefined): PriceKind {
  const normalized = normalizeUnit(unit);
  return normalized === "hr" || normalized === "day" ? "labor" : "material";
}

function stalenessThresholdDays(priceKind: PriceKind): number {
  return priceKind === "labor" ? LABOR_RATE_STALENESS_DAYS : MATERIAL_PRICE_STALENESS_DAYS;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function formatExpiryDate(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * Claim-state derivation (§4.1), evaluated top to bottom; the first
 * matching rule wins. Conflict is handled by the conflict pass in
 * `buildClaims`, not here. `unknown` is never emitted: a claim with no
 * evidence admitted does not exist — the empty claim set is the signal to
 * say what is missing.
 *
 * The returned `reason` is the one-phrase reason the renderer tag carries
 * (§3.3). It is computed here, where the state is decided, so the renderer
 * never re-derives it. `verified` claims carry no reason.
 */
function deriveClaimState(
  kind: ClaimKind,
  evidence: EvidenceSource[],
  now: Date,
  priceKind: PriceKind = "material"
): { state: ClaimState; reason?: string } {
  // §4.3 caps (fail-closed). A user-supplied claim can never be verified —
  // it caps at unverified even if a caller passed documented provenance
  // with it. A knowledge-reference claim is unverified-legacy by
  // construction, so the provenance rule below catches it; the explicit
  // cap keeps that true if the construction ever changes.
  if (evidence.some((source) => source.kind === "user-supplied")) {
    return { state: "unverified", reason: "stated by the contractor, not independently verified" };
  }
  if (evidence.some((source) => source.kind === "knowledge-reference")) {
    return { state: "unverified", reason: UNVERIFIED_REFERENCE_LABEL };
  }
  // Rule 3: any evidence provenance ≠ documented → unverified. A
  // placeholder is unverified with the reason "source states this is a
  // stand-in" — the state is the same; the reason rides on the evidence.
  // A missing field never reads as documented: the builder normalizes
  // unknown/missing provenance to "unverified-legacy" at read time.
  if (evidence.some((source) => source.provenanceStatus === "placeholder")) {
    return { state: "unverified", reason: "source states this is a stand-in" };
  }
  if (evidence.some((source) => source.provenanceStatus !== "documented")) {
    return { state: "unverified", reason: "no recorded source/date" };
  }
  // Rule 3 (continued): a dated claim with no asOfDate caps at unverified.
  if (DATED_KINDS.has(kind) && evidence.some((source) => !source.asOfDate)) {
    return { state: "unverified", reason: "no recorded source/date" };
  }
  // Rule 4: D1 per-kind staleness (founder decision 2026-12-02) — an
  // amount claim whose datum is older than its price-kind threshold goes
  // stale. Provenance wins over expiry (§4.1): an undocumented claim
  // never reaches this line, so it can never go stale.
  if (kind === "amount") {
    const thresholdMs = stalenessThresholdDays(priceKind) * MS_PER_DAY;
    const oldestAsOf = evidence
      .map((source) => (source.asOfDate ? Date.parse(source.asOfDate) : Number.NaN))
      .filter((parsed) => Number.isFinite(parsed));
    if (oldestAsOf.length > 0 && Math.max(...oldestAsOf) < now.getTime() - thresholdMs) {
      return {
        state: "stale",
        reason: priceKind === "labor" ? "rate older than 12 months" : "price older than 90 days",
      };
    }
  }
  // Rule 4 (continued): mechanical staleness — section TTL expiry.
  const expired = evidence.find(
    (source) => source.expiresAt !== undefined && Date.parse(source.expiresAt) <= now.getTime()
  );
  if (expired?.expiresAt !== undefined) {
    return { state: "stale", reason: `evidence expired ${formatExpiryDate(expired.expiresAt)}` };
  }
  // Rule 5: all evidence documented + fresh + uncontested → verified.
  return { state: "verified" };
}

interface PricedRow {
  name: string;
  unit: string | undefined;
  price: number;
  sourceId: string;
  provenanceStatus: CostDataProvenanceStatus;
  asOfDate: string | undefined;
  /** D1: which staleness threshold applies to this row's price. */
  priceKind: PriceKind;
}

/**
 * Tenant rule for a row inside an admitted section (§3.2, §10; post-merge
 * risk: "Require the requesting org's stamp on the enclosing section.
 * Treat a null org on a row as shared only when the row comes from the
 * trusted Knowledge Engine reference path"). Returns "org" for the
 * contractor's own row, "reference" for shared KE data, or null when the
 * row must contribute nothing. A row with no `orgId` field inherits the
 * section stamp (renderer parity — the renderer renders every row of an
 * admitted section); a row stamped with another org is dropped.
 */
function resolveRowTenant(
  row: Record<string, unknown>,
  sectionKind: "costbook" | "knowledgeEngine",
  orgId: string
): "org" | "reference" | null {
  const rowOrgId = row.orgId;
  if (typeof rowOrgId === "string" && rowOrgId.length > 0) {
    return rowOrgId === orgId ? "org" : null;
  }
  if (rowOrgId === null) {
    // Shared only when the row comes from the trusted KE reference path:
    // an explicit `knowledge-reference` marker, or a row inside the KE
    // section itself. A null org without that marker is dropped.
    if (row.source === "knowledge-reference" || sectionKind === "knowledgeEngine") return "reference";
    return null;
  }
  // No orgId field: the KE section is reference data by construction;
  // a costbook row inherits the section stamp (org data).
  return sectionKind === "knowledgeEngine" ? "reference" : "org";
}

function sectionEvidenceBase(section: AthenaProviderSection): Pick<EvidenceSource, "providerId" | "providerVersion" | "sourceVersion" | "sourceHash" | "fetchedAt" | "ttlMs" | "expiresAt"> {
  return {
    providerId: section.source.providerId,
    providerVersion: section.source.providerVersion,
    ...(section.freshness.sourceVersion !== undefined ? { sourceVersion: section.freshness.sourceVersion } : {}),
    ...(section.freshness.sourceHash !== undefined ? { sourceHash: section.freshness.sourceHash } : {}),
    fetchedAt: section.freshness.fetchedAt,
    ...(section.freshness.ttlMs !== undefined ? { ttlMs: section.freshness.ttlMs } : {}),
    ...(section.freshness.expiresAt !== undefined ? { expiresAt: section.freshness.expiresAt } : {}),
  };
}

function readCostbookRow(entry: unknown, orgId: string): { row: PricedRow; tenant: "org" | "reference" } | null {
  if (!isRecord(entry)) return null;
  const tenant = resolveRowTenant(entry, "costbook", orgId);
  if (tenant === null) return null;
  const name = asText(entry.name);
  if (!name) return null;
  // A reference row prices through `referenceUnitCost` (CostItemDTO); an
  // org row prices through `unitCost`. Both are renderer-allowlist fields.
  const price = asNumber(entry.unitCost) ?? asNumber(entry.referenceUnitCost);
  if (price === undefined || price < 0) return null;
  const sourceId = asText(entry.materialId) ?? asText(entry.id);
  if (!sourceId) return null;
  return {
    row: {
      name,
      unit: asText(entry.unitOfMeasure),
      price,
      sourceId,
      provenanceStatus: normalizeCostDataProvenanceStatus(entry.provenanceStatus),
      asOfDate: asText(entry.lastPriceUpdate),
      priceKind: priceKindForUnit(asText(entry.unitOfMeasure)),
    },
    tenant,
  };
}

function readKnowledgeRow(entry: unknown, orgId: string): { row: PricedRow; tenant: "org" | "reference" } | null {
  if (!isRecord(entry)) return null;
  const tenant = resolveRowTenant(entry, "knowledgeEngine", orgId);
  if (tenant === null) return null;
  const name = asText(entry.name);
  if (!name) return null;
  // KE rows carry no rendered price: the price lives in
  // `metadata.totalUnitCost` (the corpus total unit cost). A row without a
  // finite positive total yields no amount claim.
  const metadata = isRecord(entry.metadata) ? entry.metadata : undefined;
  const price = metadata ? asNumber(metadata.totalUnitCost) : undefined;
  if (price === undefined || price <= 0) return null;
  const id = asText(entry.id);
  if (!id) return null;
  return {
    row: {
      name,
      unit: asText(entry.unitOfMeasure),
      price,
      sourceId: `knowledge:${id}`,
      provenanceStatus: normalizeCostDataProvenanceStatus(entry.provenanceStatus),
      // Vendored data stays dateless until AIE-006/AIE-015 ingestion
      // exists: `metadata.sourceDate` is present only when the raw record
      // carries one, so this is undefined for the corpus today.
      asOfDate: metadata ? asText(metadata.sourceDate) : undefined,
      // A KE row is a blended material+labor+equipment total, but it caps
      // at `unverified` before rule 4, so its D1 threshold never applies.
      priceKind: priceKindForUnit(asText(entry.unitOfMeasure)),
    },
    tenant,
  };
}

function toClaim(
  kind: ClaimKind,
  field: string,
  value: string,
  subjectId: string,
  sourceId: string,
  evidence: EvidenceSource[],
  now: Date,
  priceKind: PriceKind = "material"
): AthenaClaim {
  const { state, reason } = deriveClaimState(kind, evidence, now, priceKind);
  return {
    id: claimIdFor(kind, subjectId, sourceId, field, value),
    kind,
    subjectId,
    field,
    value,
    evidence,
    state,
    reason,
    derivedAt: now.toISOString(),
  };
}

/**
 * Renders a claim as the inline tag the renderer appends to its row
 * (§3.3): `[claim: verified]` for a verified claim, `[claim: <state> —
 * <reason>]` otherwise. The reason is the one decided at build time by
 * `deriveClaimState`; the renderer never invents wording. A claim with no
 * reason renders without one — that is the `verified` case only.
 */
export function formatClaimTag(claim: AthenaClaim): string {
  return claim.reason ? `[claim: ${claim.state} — ${claim.reason}]` : `[claim: ${claim.state}]`;
}

function evidenceForRow(
  section: AthenaProviderSection,
  orgId: string,
  tenant: "org" | "reference",
  row: PricedRow
): EvidenceSource {
  const kind: EvidenceKind = tenant === "reference" ? "knowledge-reference" : "org-record";
  return {
    ...sectionEvidenceBase(section),
    kind,
    sourceId: row.sourceId,
    provenanceStatus: row.provenanceStatus,
    ...(row.asOfDate !== undefined ? { asOfDate: row.asOfDate } : {}),
    // The section stamp was already verified to equal the requesting org
    // by `buildClaims`; a reference row is shared data, so its org is null.
    orgId: tenant === "reference" ? null : orgId,
  };
}

function buildClaimsFromSection(
  key: string,
  section: AthenaProviderSection,
  orgId: string,
  now: Date,
  out: AthenaClaim[]
): void {
  if (key === "costbook") {
    const data = isRecord(section.data) ? section.data : undefined;
    if (!data) return;
    for (const entry of asArray(data.materials)) {
      const read = readCostbookRow(entry, orgId);
      if (!read) continue;
      const { row, tenant } = read;
      const subjectId = subjectIdForMaterial(row.name, row.unit);
      const value = amountValue(row.name, row.price, row.unit);
      out.push(
        toClaim("amount", "unitCost", value, subjectId, row.sourceId, [evidenceForRow(section, orgId, tenant, row)], now, row.priceKind)
      );
    }
    return;
  }
  if (key === "knowledgeEngine") {
    const data = isRecord(section.data) ? section.data : undefined;
    if (!data) return;
    for (const entry of asArray(data.results)) {
      const read = readKnowledgeRow(entry, orgId);
      if (!read) continue;
      const { row, tenant } = read;
      const subjectId = subjectIdForMaterial(row.name, row.unit);
      const value = amountValue(row.name, row.price, row.unit);
      out.push(
        toClaim("amount", "unitCost", value, subjectId, row.sourceId, [evidenceForRow(section, orgId, tenant, row)], now, row.priceKind)
      );
    }
    return;
  }
  // Slice 1 covers costbook + knowledgeEngine only (see header). Other
  // sections yield no claims.
}

/**
 * Competing evidence (§3.1, §6.2): reference rows dropped by
 * `mergeReferenceResults` name-dedup ride on the costbook section as
 * read-only `competingEvidence` (never rendered to the model). A competing
 * row can establish a conflict but must not authorize a model assertion:
 * it is admitted only when a claim already exists for the same subject +
 * kind + field from a rendered row, and only when its value differs from
 * every claim already in that group — an agreeing competing row adds
 * nothing, and a competing row with no rendered counterpart yields no
 * claim at all.
 */
function buildClaimsFromCompetingEvidence(
  section: AthenaProviderSection,
  orgId: string,
  now: Date,
  claims: AthenaClaim[]
): void {
  const data = isRecord(section.data) ? section.data : undefined;
  if (!data) return;
  const keyOf = (claim: AthenaClaim): string => `${claim.subjectId}|${claim.kind}|${claim.field}`;
  const groups = new Map<string, AthenaClaim[]>();
  for (const claim of claims) {
    const group = groups.get(keyOf(claim));
    if (group) group.push(claim);
    else groups.set(keyOf(claim), [claim]);
  }
  for (const entry of asArray(data.competingEvidence)) {
    const read = readCostbookRow(entry, orgId);
    if (!read) continue;
    const { row, tenant } = read;
    if (tenant !== "reference") continue;
    const subjectId = subjectIdForMaterial(row.name, row.unit);
    const value = amountValue(row.name, row.price, row.unit);
    const groupKey = `${subjectId}|amount|unitCost`;
    const group = groups.get(groupKey);
    if (!group || group.length === 0) continue;
    if (group.some((claim) => claim.value === value)) continue;
    const claim = toClaim("amount", "unitCost", value, subjectId, row.sourceId, [evidenceForRow(section, orgId, tenant, row)], now, row.priceKind);
    claims.push(claim);
    group.push(claim);
  }
}

/**
 * Conflict pass (§4): two admitted evidence records disagree on the same
 * claim (same `subjectId` + `kind` + `field`, different `value`). Every
 * claim in such a group becomes `conflicting` — both evidence sets stay
 * attached (one per claim), neither value is asserted.
 */
function applyConflicts(claims: AthenaClaim[]): void {
  const groups = new Map<string, AthenaClaim[]>();
  for (const claim of claims) {
    const key = `${claim.subjectId}|${claim.kind}|${claim.field}`;
    const group = groups.get(key);
    if (group) group.push(claim);
    else groups.set(key, [claim]);
  }
  for (const group of groups.values()) {
    if (new Set(group.map((claim) => claim.value)).size <= 1) continue;
    for (const claim of group) {
      claim.state = "conflicting";
      claim.reason = "evidence disagrees on this price";
    }
  }
}

export function buildClaims(input: BuildClaimsInput): AthenaClaim[] {
  const now = input.now ?? new Date();
  const claims: AthenaClaim[] = [];

  for (const [key, section] of Object.entries(input.sections)) {
    if (!section) continue;
    // Tenant boundary (§3.2, §10), unchanged from AIE-002: a section
    // contributes claims only when its status is "available" AND its
    // stamped orgId equals the requesting org. Foreign-tenant, unstamped,
    // denied, degraded, and omitted sections contribute zero claims.
    if (section.status !== "available") continue;
    if (section.orgId !== input.orgId) continue;
    buildClaimsFromSection(key, section, input.orgId, now, claims);
  }

  // Competing evidence rides on the costbook section; it is evaluated
  // after the rendered rows so the counterpart rule above can apply.
  const costbook = input.sections.costbook;
  if (costbook && costbook.status === "available" && costbook.orgId === input.orgId) {
    buildClaimsFromCompetingEvidence(costbook, input.orgId, now, claims);
  }

  // User-supplied facts (§3.1): a measurement, date, or fact the
  // contractor states in their own request message enters the claim set
  // as an `EvidenceKind: "user-supplied"` claim, capped at `unverified`
  // (§4.3). It never supplies a price or a status the contractor did not
  // state — the extractor below only ever yields measurements.
  for (const fact of input.userFacts ?? []) {
    const subjectId = hash(`user-supplied|${fact.field}|${fact.value}`);
    const evidence: EvidenceSource = {
      kind: "user-supplied",
      providerId: "tradeos.athena.kernel.request",
      providerVersion: "1.0.0",
      sourceId: fact.sourceId,
      fetchedAt: now.toISOString(),
      provenanceStatus: "unverified-legacy",
      orgId: input.orgId,
    };
    claims.push(toClaim(fact.kind, fact.field, fact.value, subjectId, fact.sourceId, [evidence], now));
  }

  applyConflicts(claims);
  return claims;
}

/**
 * AIE-005 Slice 4 — `contextUsed` upgrade (design §9): attach the claims
 * built from each provider's section to that section's `contextUsed`
 * entry, as `{ claimId, state }[]`. Provider-section counts stay for
 * compatibility; an entry whose section yielded no claims keeps its
 * existing shape (no `claims` field is added). A claim attaches to every
 * provider in its evidence set — for a derived claim, transitively
 * through its `inputClaimIds`, since a derived claim carries no evidence
 * of its own. A claim whose evidence names no context provider (e.g. a
 * `user-supplied` claim from the request itself) attaches to no entry.
 * States are assembly-time; the Truth Protocol ledger records the
 * response-time effective states. Pure: the input entries are not
 * mutated.
 */
export function attachClaimsToContextUsed(
  contextUsed: AthenaContextUsedEntry[],
  claims: AthenaClaim[]
): AthenaContextUsedEntry[] {
  const byId = new Map(claims.map((claim) => [claim.id, claim]));
  const providerIdsFor = (claim: AthenaClaim, seen: ReadonlySet<string>): Set<string> => {
    const providers = new Set<string>();
    for (const source of claim.evidence) providers.add(source.providerId);
    if (claim.inputClaimIds) {
      const nextSeen = new Set(seen);
      nextSeen.add(claim.id);
      for (const inputId of claim.inputClaimIds) {
        if (nextSeen.has(inputId)) continue;
        const input = byId.get(inputId);
        if (input) {
          for (const providerId of providerIdsFor(input, nextSeen)) providers.add(providerId);
        }
      }
    }
    return providers;
  };
  const providersByClaim = new Map(
    claims.map((claim) => [claim.id, providerIdsFor(claim, new Set())])
  );
  return contextUsed.map((entry) => {
    const entryClaims = claims
      .filter((claim) => providersByClaim.get(claim.id)?.has(entry.providerId))
      .map((claim) => ({ claimId: claim.id, state: claim.state }));
    return entryClaims.length > 0 ? { ...entry, claims: entryClaims } : entry;
  });
}

// --- User-supplied facts -------------------------------------------------

const MEASUREMENT_UNITS = [
  "feet",
  "foot",
  "inches",
  "inch",
  "yards",
  "yard",
  "meters",
  "meter",
  "metres",
  "metre",
  "centimeters",
  "centimetres",
  "centimeter",
  "centimetre",
  "millimeters",
  "millimetres",
  "millimeter",
  "millimetre",
  "ft",
  "in",
  "yd",
  "cm",
  "mm",
  "m",
].join("|");

const DIMENSION_PAIR_PATTERN = new RegExp(
  `(?<!\\/)(\\d+(?:\\.\\d+)?)\\s*x\\s*(\\d+(?:\\.\\d+)?)\\s*(${MEASUREMENT_UNITS})\\b`,
  "gi"
);
const MEASUREMENT_PATTERN = new RegExp(
  `(?<!\\/)(\\d+(?:\\.\\d+)?)\\s*(${MEASUREMENT_UNITS})\\b`,
  "gi"
);

const MAX_USER_FACTS = 10;

function canonicalNumber(raw: string): string {
  return String(parseFloat(raw));
}

/**
 * Extracts measurements the contractor stated in their own message, as
 * closed-pattern matches — no NLP, no inference. Supported forms are a
 * bare measurement ("12 ft", "9 inches") and a dimension pair
 * ("12x10 ft"). A number that is part of a fraction ("3-5/8 inch") is
 * not a measurement: the lookbehind keeps the denominator from becoming
 * a spurious claim. Prices, dates, and bare numbers never match — a
 * user-supplied claim never supplies a price or a status.
 *
 * Limitation (documented, not hidden): the subject of the measurement is
 * not parsed from free text, so a user-supplied measurement never
 * conflicts with a catalog claim in Slice 1 — its subject is the
 * measurement itself. Broader fact extraction is out of scope.
 */
export function extractUserSuppliedFacts(message: string, requestId: string): UserSuppliedFact[] {
  const facts: UserSuppliedFact[] = [];
  const seen = new Set<string>();
  const pairSpans: Array<[number, number]> = [];

  const add = (value: string): void => {
    if (facts.length >= MAX_USER_FACTS) return;
    if (seen.has(value)) return;
    seen.add(value);
    facts.push({
      kind: "measurement",
      field: "measurement",
      value,
      sourceId: `request:${requestId}`,
    });
  };

  for (const match of message.matchAll(DIMENSION_PAIR_PATTERN)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    pairSpans.push([start, end]);
    const first = canonicalNumber(match[1]);
    const second = canonicalNumber(match[2]);
    add(`${first} x ${second} ${normalizeUnit(match[3])}`);
  }
  for (const match of message.matchAll(MEASUREMENT_PATTERN)) {
    const start = match.index ?? 0;
    if (pairSpans.some(([pairStart, pairEnd]) => start >= pairStart && start < pairEnd)) continue;
    add(`${canonicalNumber(match[1])} ${normalizeUnit(match[2])}`);
  }
  return facts;
}
