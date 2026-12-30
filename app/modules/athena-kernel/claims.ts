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
// user-supplied measurements from the request message. Customer and
// memory sections yield no claims yet — their rows carry no scanned
// assertion kind. Derived claims (AIE-018) do not exist yet either.
//
// AIE-005 follow-up: dispatch + mobile sections yield `date` claims for a
// job's rendered `scheduledStart`, and the extractor below yields
// user-supplied `date` claims for closed-form dates in the request
// message. `fact` claims have two sources: `buildRegistryFactClaims`
// (AIE-006, below) builds them from reviewed registry entries, and the
// knowledgeEngine section yields them from admitted document passages
// (AIE-011, see `buildClaimsFromSection`).
//
// DES-4 leg-2 follow-up (2026-12-11): the tenant's own scoped records
// are verified-by-record. An estimate's rendered total/cost and a job's
// rendered scheduled start are the contractor's own data read back from
// their org's records — not supplier prices or reference data — so
// their claims carry documented `org-record` evidence dated at fetch
// time and verify. Before this, the estimates section yielded no
// claims at all and the job date capped at `unverified`, so Athena
// summarizing the selected job back to its owner was refused as
// "invented". Costbook/KE admission is unchanged: a catalog price
// still needs its own provenance and date.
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
import { selectRenderedCodeReferences } from "../costbook/codes/registry";
import {
  SOURCE_AUTHORITY_REGISTRY,
  findRegistryEntryForCodeReference,
  revalidateByEndOfDay,
  type SourceAuthorityEntry,
} from "./sourceRegistry";
import {
  DOCUMENT_FACT_MAX_BODY_LENGTH,
  DOCUMENT_RECHECK_DAYS,
  documentHasKnownEffectiveStart,
  documentRecheckExpiresAt,
  isElectricalTransitionPassage,
  type DocumentAuthorityKind,
} from "../knowledge-runtime/documentSearch";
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
  /**
   * AIE-011 jurisdiction (CodeRabbit round on PR #1280): the
   * jurisdictions that govern the question's location, when the
   * caller knows them (the kernel passes them from the parsed code
   * reference). A document passage whose jurisdiction is not in
   * this set yields no fact claim — defense in depth behind the
   * provider's search filter, so a section assembled from any other
   * path cannot smuggle another municipality's rule into a claim.
   * Absent means unscoped (current behavior).
   */
  jurisdictions?: string[];
  now?: Date;
}

export interface UserSuppliedFact {
  kind: "measurement" | "date" | "amount";
  field: string;
  value: string;
  sourceId: string;
  /**
   * Stated-total path (fix-list item 17, part 2): `amount` facts the
   * contractor stated carry `owner-stated` evidence — the price's
   * evidence is the contractor's statement, never a supplier price.
   * Defaults to `user-supplied` for measurement/date facts and for
   * amounts extracted without the stated-total provenance.
   */
  evidenceKind?: "user-supplied" | "owner-stated";
  /** ISO statement date; the claims asOfDate (D1 labor staleness). */
  asOfDate?: string;
  /** Subject name for `amount` claims, for canonical subject identity. */
  subject?: string;
  /** Unit for `amount` claims, for canonical subject identity. */
  unit?: string;
  /**
   * D1 staleness kind for `amount` claims. The stated-total path is
   * labor-only in v1, so owner-stated facts carry `labor` (12 months)
   * — including the stated total itself, which is the sum of labor
   * lines. Defaults to the unit-derived kind when absent.
   */
  priceKind?: "material" | "labor";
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

// AIE-005 follow-up — shared date canonicalization (used by the claim
// builder, the user-fact extractor, and the Truth Protocol gate in
// `truthprotocol.ts`, which imports these): one month table and one
// validator, so a date means the same ISO day everywhere. A date is only
// ever an exact calendar day — no fuzzy or relative dates ("next Tuesday"
// is not a date claim).
const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

/**
 * Source for the ISO date/datetime token pattern, shared by the extractor
 * below and the Truth Protocol gate (`truthprotocol.ts`): a `YYYY-MM-DD`
 * day with an optional `T<time>` suffix — a rendered dispatch datetime
 * ("starts 2026-12-15T09:00:00.000Z") repeats the same day, so the gate
 * must see it as a date token, not miss it. The negative lookahead keeps
 * `2026-12-15abc` from matching as a date. Both users compile it with
 * the `i` flag: the gate scans normalized (lowercased) text, so the `T`
 * and `Z` arrive lowercase.
 */
export const ISO_DATE_TOKEN_SOURCE =
  "\\b(\\d{4})-(\\d{2})-(\\d{2})(?:T\\d{2}:\\d{2}(?::\\d{2})?(?:\\.\\d+)?(?:Z|[+-]\\d{2}:?\\d{2})?)?(?!\\w)";

/** Month number (1–12) for a full or abbreviated English month name. */
export function monthNumberForName(name: string): number | undefined {
  return MONTH_NAME_TO_NUMBER[name.trim().toLowerCase()];
}

/**
 * Longest-first alternation of the English month names (full +
 * abbreviated), for date-token patterns in the extractor below and in the
 * Truth Protocol gate (`truthprotocol.ts`) — one table, one spelling.
 */
export const MONTH_NAME_ALTERNATION = Object.keys(MONTH_NAME_TO_NUMBER)
  .sort((a, b) => b.length - a.length)
  .join("|");

/**
 * Validates a calendar day and canonicalizes it to `YYYY-MM-DD`, or null
 * when it is not a real date ("2026-02-30", month 13). The UTC round-trip
 * is the validation: a constructed date that does not round-trip its own
 * components was never a real day.
 */
export function canonicalIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const constructed = new Date(Date.UTC(year, month - 1, day));
  if (
    constructed.getUTCFullYear() !== year ||
    constructed.getUTCMonth() !== month - 1 ||
    constructed.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * The `YYYY-MM-DD` date part of an ISO date or datetime
 * ("2026-12-15T09:00:00.000Z" → "2026-12-15"), validated — or undefined
 * when the value is not an ISO date at all. Section date claims use this
 * so a datetime-valued field still yields the calendar day the model
 * repeats.
 */
export function isoDatePart(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return undefined;
  return canonicalIsoDate(Number(match[1]), Number(match[2]), Number(match[3])) ?? undefined;
}

function dateValue(subjectName: string, isoDate: string): string {
  return `${subjectName} — ${isoDate}`;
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

// Stated-total path (fix-list item 17, part 2; design §4–§5, D2): the
// label every owner-stated line and total carries, and the one-phrase
// reason `deriveClaimState` records for an owner-stated claim. The D2
// label differs from the reference-data label: "contractor-stated —
// confirm before quoting", not "unverified — reference data".
export const OWNER_STATED_LABEL = "Contractor-stated — confirm before quoting";
export const OWNER_STATED_REASON = "contractor-stated — confirm before quoting";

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
 * D1 amount staleness: the reason when the freshest datum behind an
 * amount claim is older than its price-kind threshold, or null when the
 * claim is fresh (or dateless — a dateless claim never reaches this
 * check: the no-`asOfDate` cap catches it first, except for
 * owner-stated claims, whose own branch below calls this directly).
 */
function staleAmountReason(
  evidence: EvidenceSource[],
  now: Date,
  priceKind: PriceKind
): string | null {
  const thresholdMs = stalenessThresholdDays(priceKind) * MS_PER_DAY;
  const oldestAsOf = evidence
    .map((source) => (source.asOfDate ? Date.parse(source.asOfDate) : Number.NaN))
    .filter((parsed) => Number.isFinite(parsed));
  if (oldestAsOf.length > 0 && Math.max(...oldestAsOf) < now.getTime() - thresholdMs) {
    return priceKind === "labor" ? "rate older than 12 months" : "price older than 90 days";
  }
  return null;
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
  // Stated-total path (fix-list item 17, part 2; design §5): an
  // owner-stated amount caps at `unverified` with the contractor-stated
  // D2 label — it is not `verified` (no independent source exists) and
  // it is not unverified reference data. D1 labor staleness (12 months)
  // applies first: a stale admitted claim follows the existing
  // destination rules (downgrade in chat, refuse in customer-estimate
  // until re-confirmed).
  if (evidence.some((source) => source.kind === "owner-stated")) {
    if (kind === "amount") {
      const staleReason = staleAmountReason(evidence, now, priceKind);
      if (staleReason !== null) return { state: "stale", reason: staleReason };
    }
    return { state: "unverified", reason: OWNER_STATED_REASON };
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
    const staleReason = staleAmountReason(evidence, now, priceKind);
    if (staleReason !== null) return { state: "stale", reason: staleReason };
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

/**
 * AIE-011 — an admitted document passage, as the knowledgeEngine
 * provider returns it (full row, in-process). `phrase` is the
 * whitespace-normalized body: the claim quotes it verbatim.
 */
interface DocumentRow {
  passageId: string;
  revisionId: string;
  passageOrdinal: number;
  passageSha256: string;
  title: string | undefined;
  publisher: string | undefined;
  /** AIE-011 jurisdiction (CodeRabbit round on PR #1280): recorded so
   *  the claim builder can check applicability against the
   *  question's location. Null when the admitted entry carries none
   *  — a row with no recorded jurisdiction cannot prove it applies,
   *  so a jurisdiction-scoped build skips it. */
  jurisdictionKey: string | null;
  sourceLocator: string;
  phrase: string;
  authorityKind: DocumentAuthorityKind;
  sourceCheckedAt: string | null;
  publishedOn: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
}

const DOCUMENT_AUTHORITY_KINDS: ReadonlySet<string> = new Set([
  "regulation",
  "amendment",
  "ordinance",
  "agency-guidance",
  "manufacturer-guidance",
  "other",
]);

const PASSAGE_SHA256_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Validates one document entry from an admitted section. Admission is
 * re-checked in-process: the provider returns current, approved rows
 * only, but a section assembled from any other path must not smuggle
 * a superseded, withdrawn, or unapproved passage — or a passage
 * whose effective interval does not cover today — into a claim. A
 * passage whose body is not a quotable rule (empty, or longer than
 * the fact-claim bound) is searchable and citable but yields no fact
 * claim — the model cannot repeat it exactly, and the Truth Protocol
 * would withhold the assertion anyway. A malformed source hash
 * yields no claim: the claim could never be verified against the
 * provenance ledger.
 */
function readDocumentRow(entry: unknown, now: Date): DocumentRow | null {
  if (!isRecord(entry)) return null;
  if (entry.reviewState !== "approved" || entry.publicationState !== "current") return null;
  const passageId = asText(entry.passageId);
  const revisionId = asText(entry.revisionId);
  const passageOrdinal = asNumber(entry.passageOrdinal);
  const passageSha256 = asText(entry.passageSha256);
  const bodyText = asText(entry.bodyText);
  const sourceLocator = asText(entry.sourceLocator);
  const authorityKind = asText(entry.authorityKind);
  if (!passageId || !revisionId || !passageSha256 || !bodyText || !sourceLocator || !authorityKind) return null;
  if (passageOrdinal === undefined || !Number.isInteger(passageOrdinal) || passageOrdinal < 0) return null;
  if (!PASSAGE_SHA256_PATTERN.test(passageSha256)) return null;
  if (!DOCUMENT_AUTHORITY_KINDS.has(authorityKind)) return null;
  // Effective interval (§4): a pending/future edition cannot
  // substantiate a current requirement, and an expired interval
  // cannot either. Date-granular, same rule as the search service.
  const today = now.toISOString().slice(0, 10);
  const effectiveFrom = asText(entry.effectiveFrom);
  const effectiveTo = asText(entry.effectiveTo);
  if (effectiveFrom && today < effectiveFrom) return null;
  if (effectiveTo && today > effectiveTo) return null;
  // §4: a code-like authority (regulation, amendment, ordinance)
  // with no recorded effective start has unknown applicability —
  // research-only, so it yields no fact claim even when publishedOn
  // and a source check are recorded. A known start with an open end
  // is a verifiable open-ended interval and stays eligible.
  if (
    !documentHasKnownEffectiveStart({
      authorityKind: authorityKind as DocumentAuthorityKind,
      effectiveFrom: effectiveFrom ?? null,
    })
  ) {
    return null;
  }
  const phrase = bodyText.replace(/\s+/g, " ").trim();
  if (phrase.length === 0 || phrase.length > DOCUMENT_FACT_MAX_BODY_LENGTH) return null;
  // The check timestamp is the provenance: a value that does not
  // parse as a date is no check at all, and a check dated after
  // `now` cannot have happened yet — both stay unverified-legacy,
  // never documented. A documented claim without a valid check
  // would otherwise verify with no expiry.
  const rawCheckedAt = entry.sourceCheckedAt;
  if (rawCheckedAt !== null && typeof rawCheckedAt !== "string") return null;
  let sourceCheckedAt: string | null = null;
  if (typeof rawCheckedAt === "string") {
    const parsed = Date.parse(rawCheckedAt);
    if (!Number.isNaN(parsed) && parsed <= now.getTime()) sourceCheckedAt = rawCheckedAt;
  }
  const publishedOn = asText(entry.publishedOn) ?? null;
  return {
    passageId,
    revisionId,
    passageOrdinal,
    passageSha256,
    title: asText(entry.title),
    publisher: asText(entry.publisher),
    jurisdictionKey: asText(entry.jurisdictionKey) ?? null,
    sourceLocator,
    phrase,
    authorityKind: authorityKind as DocumentAuthorityKind,
    sourceCheckedAt,
    publishedOn,
    effectiveFrom: effectiveFrom ?? null,
    effectiveTo: effectiveTo ?? null,
  };
}

/**
 * The rendered source identity of a passage — what the model repeats
 * as the claim subject (design §5 worked case: "OSHA
 * 1926.451(g)(1)"). Titles carry that identity before the " — "
 * separator; without one, publisher + locator is the identity. The
 * claim value is "<subject> — <phrase>", the form
 * `parseFactClaimValue` in truthprotocol.ts splits on.
 */
function documentSubjectForPassage(row: DocumentRow): string | null {
  const head = row.title?.split(" — ")[0]?.trim();
  if (head) return head;
  if (row.publisher) return `${row.publisher} ${row.sourceLocator}`;
  return null;
}

/**
 * A document claim's expiry: the earlier of its source recheck
 * deadline and the start of the day after its effective interval
 * ends. A regulation checked Dec 1 and effective through Dec 4
 * stops verifying on Dec 5 even though its 30-day recheck runs to
 * Dec 31 — `deriveClaimState` only consults `expiresAt`, so without
 * this cap a rule verified while its interval covered today would
 * keep verifying after the interval ended. Null when no check was
 * ever recorded: the claim is then unverified-legacy and provenance
 * (not expiry) decides its state.
 */
function documentClaimExpiresAt(row: DocumentRow): string | null {
  const recheck = documentRecheckExpiresAt(row);
  if (recheck === null || row.effectiveTo === null) return recheck;
  const cutoff = new Date(`${row.effectiveTo}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000;
  if (Number.isNaN(cutoff)) return recheck;
  const cutoffIso = new Date(cutoff).toISOString();
  return recheck < cutoffIso ? recheck : cutoffIso;
}

function readKnowledgeRow(entry: unknown, orgId: string): { row: PricedRow; tenant: "org" | "reference" } | null {  if (!isRecord(entry)) return null;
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
  priceKind: PriceKind = "material",
  subjectAliases?: string[]
): AthenaClaim {
  const { state, reason } = deriveClaimState(kind, evidence, now, priceKind);
  const aliases = subjectAliases?.filter((alias) => alias.trim().length > 0);
  return {
    id: claimIdFor(kind, subjectId, sourceId, field, value),
    kind,
    subjectId,
    field,
    value,
    ...(aliases && aliases.length > 0 ? { subjectAliases: aliases } : {}),
    evidence,
    state,
    reason,
    derivedAt: now.toISOString(),
  };
}

/**
 * Evidence for a value read from the tenant's own scoped record (an
 * estimate total, a job's scheduled start): verified-by-record. The
 * record itself is the source — provenance is documented by
 * construction and the datum's date is the fetch, so D1 price
 * staleness (a supplier-price rule) never ages the contractor's own
 * record out from under a summary of it. The section stamp was
 * already verified to equal the requesting org by `buildClaims`;
 * that stamp is the tenant boundary, exactly as for dispatch rows.
 */
function orgRecordEvidence(
  section: AthenaProviderSection,
  orgId: string,
  sourceId: string
): EvidenceSource {
  // The section cache TTL is not the record's expiry (the document
  // claim precedent): a scoped record read this request does not go
  // stale because a provider cache window closed.
  const { ttlMs: _ttlMs, expiresAt: _expiresAt, ...base } = sectionEvidenceBase(section);
  return {
    ...base,
    kind: "org-record",
    sourceId,
    provenanceStatus: "documented",
    asOfDate: section.freshness.fetchedAt,
    orgId,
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

/**
 * Send-path claim construction (design
 * `docs/athena/roadmap/customer-estimate-send-path-design.md` §3, §8).
 *
 * The proposal send gate rebuilds amount claims from the stored estimate
 * record — there is no provider section and no generation record at send
 * time, so `buildClaims` cannot run. This is the one pure constructor the
 * send-claims builder (`app/modules/proposals/sendClaims.ts`) uses: one
 * amount claim per asserted line/range/allowance amount, with the caller
 * supplying the evidence the line resolved to. State derivation is the
 * shared `deriveClaimState` — the gate adds no new claim states.
 */
export interface SendLineClaimInput {
  /** Human-readable subject the draft text asserts (line description, "Price low", "Allowance: …"). */
  subject: string;
  /** The amount asserted for the line (lineCost, range endpoint, allowance amount). */
  amount: number;
  /** Unit the amount is per (line unit of measure; undefined for a bare range/allowance amount). */
  unit?: string;
  /** Claim field: "lineAmount" for estimate lines, "allowanceAmount" for allowances, "rangeLow"/"rangeHigh" for range endpoints. */
  field: string;
  /** Evidence source id (cost-item/assembly id, or an estimate-scoped id for contractor-stated amounts). */
  sourceId: string;
  /** Evidence kind the line resolved to ("org-record", "knowledge-reference", "owner-stated"). */
  evidenceKind: EvidenceKind;
  /**
   * Provenance of the evidence. DB catalog rows carry no stored
   * provenance — the only `provenanceStatus` column in the schema is on
   * the research-candidate queue, not on CostItem/Material/LaborRate —
   * so a catalog line is "unverified-legacy" by construction UNLESS the
   * AIE-006 governed registry vouches for it (see `registry` below):
   * a resolved reviewed entry supplies `documented` + the freshness
   * datum, and the claim can then reach `verified` (or `stale` under
   * D1 / past the entry's revalidate-by date).
   */
  provenanceStatus: CostDataProvenanceStatus;
  /** Freshness datum when one exists (Material.lastPriceUpdate; estimate creation for contractor-stated). */
  asOfDate?: string;
  orgId: string;
  priceKind?: PriceKind;
  /**
   * AIE-006 registry attestation for a catalog line: the reviewed entry
   * that vouches for the row's price (`resolveCatalogRegistryEvidence`
   * in `sourceRegistry.ts`). When present, the claim carries a second
   * evidence source (`reviewed-registry`, `registry:<entry-id>`) with
   * the same freshness datum and the entry's revalidate-by date as
   * `expiresAt` — the audit trail for the `verified` state, and the
   * mechanism by which a lapsed entry makes the claim `stale`. The
   * registry source carries the same `asOfDate` as the org source on
   * purpose: the D1 age check takes the freshest datum across
   * evidence, so a recent review date must never mask an old price.
   */
  registry?: { entryId: string; asOfDate: string; expiresAt: string };
}

export function buildSendLineClaim(input: SendLineClaimInput, now: Date = new Date()): AthenaClaim {
  const subjectId = subjectIdForMaterial(input.subject, input.unit);
  const value = amountValue(input.subject, input.amount, input.unit);
  const evidence: EvidenceSource[] = [
    {
      kind: input.evidenceKind,
      providerId: "tradeos.costbook",
      providerVersion: "1.0.0",
      sourceId: input.sourceId,
      fetchedAt: now.toISOString(),
      provenanceStatus: input.provenanceStatus,
      ...(input.asOfDate !== undefined ? { asOfDate: input.asOfDate } : {}),
      orgId: input.orgId,
    },
  ];
  if (input.registry) {
    evidence.push({
      kind: "reviewed-registry",
      providerId: "tradeos.athena.registry",
      providerVersion: "1.0.0",
      sourceId: `registry:${input.registry.entryId}`,
      fetchedAt: now.toISOString(),
      provenanceStatus: "documented",
      asOfDate: input.registry.asOfDate,
      expiresAt: input.registry.expiresAt,
      // Shared governed data, not org-scoped — the same null org as a
      // knowledge-reference source.
      orgId: null,
    });
  }
  return toClaim("amount", input.field, value, subjectId, input.sourceId, evidence, now, input.priceKind ?? priceKindForUnit(input.unit));
}

/**
 * Send-path helper: the amount claim built for one line subject, if
 * admitted. The stated-total branch rebuilds through `buildClaims`
 * (the #1276 rebuild, reused unchanged), so the gate locates each
 * line's claim by canonical subject identity instead of rebuilding it.
 * Two lines sharing a description + unit share a subject id — the first
 * match is representative: the conflict pass marks both with the same
 * state/reason, and identical amounts build identical claims.
 */
export function findSendLineClaim(
  claims: AthenaClaim[],
  subject: string,
  unit: string | undefined,
  field: string
): AthenaClaim | undefined {
  const subjectId = subjectIdForMaterial(subject, unit);
  return claims.find((claim) => claim.subjectId === subjectId && claim.field === field);
}

// --- AIE-006 Source Authority Registry: first `fact` claims -------------

/** One resolved code/permit reference, as the code-reference tool returns it. */
export interface RegistryFactInput {
  citation: string;
  issuer: string;
  sourceUrl: string;
}

/**
 * The first `fact` claims in the system (AIE-006; design §3.1, §6.3).
 * One claim per reviewed registry entry that governs the input
 * reference — a claim about the SOURCE, not about parcel applicability:
 * "<citation> — <official URL>" is the exact form the code-reference
 * tool renders, so Gate 2 exact-matches it when a draft repeats the
 * citation, and the claim never supplies a price or a status the source
 * did not state (a permit requirement for a parcel is not in the value
 * at all — the reference's own `applicability` stays `unverified` and
 * its `nextAction` still applies). Ungoverned references and pending
 * families build no claim. State comes from the shared derivation:
 * `documented` + in-window → `verified`; past the entry's
 * revalidate-by date → `stale` via the evidence `expiresAt`.
 */
export function buildRegistryFactClaims(
  inputs: readonly RegistryFactInput[],
  now: Date = new Date(),
  entries: readonly SourceAuthorityEntry[] = SOURCE_AUTHORITY_REGISTRY
): AthenaClaim[] {
  const claims: AthenaClaim[] = [];
  for (const input of inputs) {
    const entry = findRegistryEntryForCodeReference(
      { citation: input.citation, issuer: input.issuer },
      entries
    );
    // The registry attests only the URL in `authorityUrl`: the lookup
    // matches citation + issuer, so a reference pairing a reviewed
    // citation with a different (even allowlisted) URL builds no claim
    // — the value must be a URL the review pass actually attested.
    if (!entry || input.sourceUrl !== entry.authorityUrl) continue;
    const value = `${input.citation} — ${input.sourceUrl}`;
    const subjectId = hash(normalizeName(input.citation));
    const evidence: EvidenceSource = {
      kind: "reviewed-registry",
      providerId: "tradeos.athena.context.code-references",
      providerVersion: "1.0.0",
      sourceId: `registry:${entry.id}`,
      fetchedAt: now.toISOString(),
      provenanceStatus: "documented",
      ...(entry.asOfDate !== undefined ? { asOfDate: entry.asOfDate } : {}),
      expiresAt: revalidateByEndOfDay(entry),
      // Shared governed data, not org-scoped — the same null org as a
      // knowledge-reference source.
      orgId: null,
    };
    claims.push(toClaim("fact", "sourceAuthority", value, subjectId, evidence.sourceId, [evidence], now));
  }
  return claims;
}

function isCodeReferenceToolItem(value: unknown): value is RegistryFactInput & { county: string | null } {
  if (!isRecord(value)) return false;
  return (
    typeof value.citation === "string" &&
    value.citation.length > 0 &&
    typeof value.issuer === "string" &&
    value.issuer.length > 0 &&
    typeof value.sourceUrl === "string" &&
    value.sourceUrl.length > 0 &&
    (value.county === null || value.county === undefined || typeof value.county === "string")
  );
}

/**
 * Fact claims from a code-reference tool result's `data` envelope
 * (`{ items, total }`), for the kernel's tool-result path: the claims
 * cover exactly the references the tool rendered (local-county first,
 * at most three — `selectRenderedCodeReferences`), never the full
 * matched set. The selection runs on the RAW rows first and invalid
 * rows are dropped after — the same order the tool renders in — so a
 * row with an empty citation/issuer/sourceUrl cannot shift the
 * selection: claims are always a subset of what the contractor saw.
 * Defensive by design: malformed tool data yields no claims and never
 * throws — a missing claim is `unknown`, never a crash on the tool
 * path. The kernel C013-validates every claim this returns before it
 * reaches the client.
 */
export function buildRegistryFactClaimsFromToolData(
  data: unknown,
  now: Date = new Date(),
  entries: readonly SourceAuthorityEntry[] = SOURCE_AUTHORITY_REGISTRY
): AthenaClaim[] {
  if (!isRecord(data)) return [];
  const rawItems = asArray(data.items).filter(isRecord);
  // Select the rendered three from the raw rows, exactly as the tool
  // does, then drop invalid rows — never the other way around.
  const rendered = selectRenderedCodeReferences(
    rawItems as Array<Record<string, unknown> & { county: string | null }>
  );
  const items: Array<RegistryFactInput & { county: string | null }> = [];
  for (const entry of rendered) {
    if (!isCodeReferenceToolItem(entry)) continue;
    items.push({
      citation: entry.citation,
      issuer: entry.issuer,
      sourceUrl: entry.sourceUrl,
      county: typeof entry.county === "string" ? entry.county : null,
    });
  }
  return buildRegistryFactClaims(items, now, entries);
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

/**
 * AIE-005 follow-up — a `date` claim for a job's scheduled start. The
 * renderer shows the date ("starts 2026-12-15…") so the gate must be able
 * to check it; a rendered-but-unclaimed date is exactly the gap Gate 2
 * exists to close. The claim value is "<subject> — <ISO date>", the same
 * subject-first form as amount claims. DES-4 leg-2 follow-up: the job
 * is the tenant's own record, so the claim is verified-by-record
 * (`orgRecordEvidence`) instead of capping at `unverified` for want of
 * catalog provenance a job row never carries. The job number and the
 * title ride as subject aliases — a summary naming either one binds.
 * Only the rendered `scheduledStart` is claimed: `scheduledEnd` is not in
 * the renderer allowlist, so it yields no claim. The section stamp is the
 * tenant boundary here (renderer parity — the renderer renders every row
 * of an admitted section).
 */
function pushScheduledStartClaim(
  jobNumber: string | undefined,
  title: string | undefined,
  scheduledStart: unknown,
  sourceId: string | undefined,
  section: AthenaProviderSection,
  orgId: string,
  now: Date,
  out: AthenaClaim[]
): void {
  const subjectName = [jobNumber, title].filter(Boolean).join(" ");
  if (!subjectName || !sourceId) return;
  const isoDate = isoDatePart(typeof scheduledStart === "string" ? scheduledStart : undefined);
  if (!isoDate) return;
  const subjectId = hash(`job|${sourceId}`);
  const aliases = [jobNumber, title].filter(
    (alias): alias is string => alias !== undefined && alias !== subjectName
  );
  out.push(
    toClaim(
      "date",
      "scheduledStart",
      dateValue(subjectName, isoDate),
      subjectId,
      sourceId,
      [orgRecordEvidence(section, orgId, sourceId)],
      now,
      "material",
      aliases
    )
  );
}

function buildClaimsFromSection(
  key: string,
  section: AthenaProviderSection,
  orgId: string,
  now: Date,
  out: AthenaClaim[],
  jurisdictions?: string[],
): void {
  if (key === "dispatch") {
    const data = isRecord(section.data) ? section.data : undefined;
    if (!data) return;
    for (const entry of asArray(data.jobs)) {
      if (!isRecord(entry)) continue;
      pushScheduledStartClaim(
        asText(entry.jobNumber),
        asText(entry.title),
        entry.scheduledStart,
        asText(entry.jobId),
        section,
        orgId,
        now,
        out
      );
    }
    return;
  }
  if (key === "mobile") {
    const data = isRecord(section.data) ? section.data : undefined;
    const job = data && isRecord(data.job) ? data.job : undefined;
    if (!job) return;
    const schedule = isRecord(job.schedule) ? job.schedule : undefined;
    pushScheduledStartClaim(
      asText(job.jobNumber),
      asText(job.title),
      schedule?.scheduledStart,
      asText(job.jobId),
      section,
      orgId,
      now,
      out
    );
    return;
  }
  if (key === "estimates") {
    // DES-4 leg-2 follow-up: the renderer shows an estimate's total
    // and cost ("Estimate v1 (draft), total $1,500.00, cost …"), so
    // the gate must be able to check them — before this branch the
    // estimates section yielded no claims and Athena repeating the
    // selected estimate's own total was refused as invented. The
    // estimate is the tenant's own record: verified-by-record
    // (`orgRecordEvidence`), never D1 supplier-price staleness. The
    // subject is the rendered identity ("Estimate v<version>") with
    // "estimate" as an alias, so "the estimate total is …" binds;
    // subject identity is per estimate id, so two same-version
    // estimates never falsely conflict. Fields mirror the rendered
    // labels: a bare price next to a total word asserts
    // `totalPrice` at the gate; a bare price next to a cost word
    // asserts `subtotalCost`, so a combined total+cost sentence
    // checks each figure against its own field.
    const data = isRecord(section.data) ? section.data : undefined;
    if (!data) return;
    for (const entry of asArray(data.estimates)) {
      if (!isRecord(entry)) continue;
      const estimateId = asText(entry.estimateId);
      if (!estimateId) continue;
      const version = asNumber(entry.version);
      const subjectName = `Estimate v${version ?? "?"}`;
      const subjectId = hash(`estimate|${estimateId}`);
      const evidence = [orgRecordEvidence(section, orgId, estimateId)];
      const totalPrice = asNumber(entry.totalPrice);
      if (totalPrice !== undefined && totalPrice >= 0) {
        out.push(
          toClaim("amount", "totalPrice", amountValue(subjectName, totalPrice, undefined), subjectId, estimateId, evidence, now, "material", ["estimate"])
        );
      }
      const subtotalCost = asNumber(entry.subtotalCost);
      if (subtotalCost !== undefined && subtotalCost >= 0) {
        out.push(
          toClaim("amount", "subtotalCost", amountValue(subjectName, subtotalCost, undefined), subjectId, estimateId, evidence, now, "material", ["estimate"])
        );
      }
    }
    return;
  }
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
    // AIE-011: admitted document passages yield `fact` claims, field
    // "rule", value "<source identity> — <phrase>". The claim's
    // evidence is the passage itself: sourceId is the passage id,
    // sourceVersion the revision id, sourceHash the passage hash,
    // orgId null (shared reference data). The passage's own recheck
    // clock replaces the section fetch TTL: a document claim goes
    // stale at its source recheck deadline (30/180 days), not when
    // the provider's 5-minute section cache expires — capped at the
    // start of the day after its effective interval ends, so a rule
    // stops verifying once it no longer applies
    // (`documentClaimExpiresAt`). `asOfDate` is
    // the underlying datum's date (published, else effective). A
    // passage with no recorded check is unverified-legacy, never
    // documented. `deriveClaimState` needs no document-specific rule:
    // documented + unexpired evidence verifies; expiry goes stale.
    // The subject id binds subject identity + locator + passage
    // ordinal, so two passages of one section (different locators,
    // or the same locator at different ordinals — distinct
    // sub-rules under one section) never falsely conflict, while
    // two authorities disagreeing on the same section + locator at
    // the same ordinal do. The ordinal is the within-revision
    // passage discriminator (unique per document + revision); the
    // passage id itself must stay out of the key, or no two claims
    // could ever share a subject and genuine-conflict detection
    // would be dead code.
    for (const entry of asArray(data.documents)) {
      const row = readDocumentRow(entry, now);
      if (!row) continue;
      // AIE-011 jurisdiction (CodeRabbit round on PR #1280): when
      // the caller knows the applicable jurisdictions, a passage
      // from another jurisdiction yields no claim here, even if the
      // section carrying it was assembled outside the provider's
      // search filter. A row with no recorded jurisdiction cannot
      // prove it applies, so it is skipped too.
      if (
        jurisdictions !== undefined &&
        (row.jurisdictionKey === null ||
          !jurisdictions.some((key) => key.toLowerCase() === row.jurisdictionKey?.toLowerCase()))
      ) {
        continue;
      }
      const subject = documentSubjectForPassage(row);
      if (!subject) continue;
      const subjectId = hash(
        `document|${normalizeName(subject)}|${normalizeName(row.sourceLocator)}|${row.passageOrdinal}`
      );
      const value = `${subject} — ${row.phrase}`;
      const expiresAt = documentClaimExpiresAt(row);
      const asOfDate = row.publishedOn ?? row.effectiveFrom ?? undefined;
      out.push(
        toClaim(
          "fact",
          "rule",
          value,
          subjectId,
          row.passageId,
          [
            {
              providerId: section.source.providerId,
              providerVersion: section.source.providerVersion,
              kind: "document",
              sourceId: row.passageId,
              sourceVersion: row.revisionId,
              sourceHash: row.passageSha256,
              fetchedAt: section.freshness.fetchedAt,
              ttlMs: DOCUMENT_RECHECK_DAYS[row.authorityKind] * 24 * 60 * 60 * 1000,
              ...(expiresAt !== null ? { expiresAt } : {}),
              ...(asOfDate !== undefined ? { asOfDate } : {}),
              provenanceStatus:
                row.sourceCheckedAt && !isElectricalTransitionPassage(row, now)
                  ? "documented"
                  : "unverified-legacy",
              orgId: null,
            },
          ],
          now
        )
      );
    }
    return;
  }
  // Slice 1 covers costbook + knowledgeEngine (amounts, plus AIE-011
  // document facts), dispatch + mobile (scheduled-start dates,
  // AIE-005 follow-up), and estimates (total/cost amounts, DES-4
  // leg-2 follow-up). Other sections yield no claims. The AIE-006
  // reviewed registry is also a `fact` source, built by
  // `buildRegistryFactClaims` (below), not by this section builder.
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
      // The amount wording is pinned by existing tests; a fact claim
      // disagrees on a rule, not a price.
      claim.reason = claim.kind === "fact" ? "evidence disagrees on this rule" : "evidence disagrees on this price";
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
    buildClaimsFromSection(key, section, input.orgId, now, claims, input.jurisdictions);
  }

  // Competing evidence rides on the costbook section; it is evaluated
  // after the rendered rows so the counterpart rule above can apply.
  const costbook = input.sections.costbook;
  if (costbook && costbook.status === "available" && costbook.orgId === input.orgId) {
    buildClaimsFromCompetingEvidence(costbook, input.orgId, now, claims);
  }

  // User-supplied facts (§3.1): a measurement, date, or amount the
  // contractor states in their own request message enters the claim set
  // as an `EvidenceKind: "user-supplied"` claim — or, for a stated-total
  // `amount` fact, as `"owner-stated"` — capped at `unverified` (§4.3).
  // It never supplies a price or a status the contractor did not state.
  // An `amount` fact with a subject carries canonical subject identity
  // (subject name + unit, as for material rows) so the Truth Protocol
  // gate can bind a draft amount to the claim by subject + cents + unit;
  // other user facts keep the value-identity subject.
  for (const fact of input.userFacts ?? []) {
    const subjectId =
      fact.kind === "amount" && fact.subject
        ? subjectIdForMaterial(fact.subject, fact.unit)
        : hash(`user-supplied|${fact.field}|${fact.value}`);
    const evidence: EvidenceSource = {
      kind: fact.evidenceKind ?? "user-supplied",
      providerId: "tradeos.athena.kernel.request",
      providerVersion: "1.0.0",
      sourceId: fact.sourceId,
      fetchedAt: now.toISOString(),
      provenanceStatus: "unverified-legacy",
      ...(fact.asOfDate !== undefined ? { asOfDate: fact.asOfDate } : {}),
      orgId: input.orgId,
    };
    claims.push(toClaim(fact.kind, fact.field, fact.value, subjectId, fact.sourceId, [evidence], now, fact.priceKind ?? priceKindForUnit(fact.unit)));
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

const ISO_DATE_PATTERN = new RegExp(ISO_DATE_TOKEN_SOURCE, "gi");
const SLASH_DATE_PATTERN = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
const LONG_DATE_PATTERN = new RegExp(
  `\\b(${MONTH_NAME_ALTERNATION})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})\\b`,
  "gi"
);
const LONG_DATE_DAY_FIRST_PATTERN = new RegExp(
  `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAME_ALTERNATION})\\s+(\\d{4})\\b`,
  "gi"
);

// Stated-total path (fix-list item 17, part 2; design §2, §5): a total
// the contractor labels as the total. "Subtotal" does not match — the
// `\b` before `total` keeps a mid-word occurrence from matching — and a
// bare "$700" with no total word never matches.
const STATED_TOTAL_PATTERN = /\b(?:total\s+labor|contractor\s+total|total)\s*[:=]?\s*\$([\d,]+(?:\.\d{1,2})?)/gi;

function canonicalNumber(raw: string): string {
  return String(parseFloat(raw));
}

/**
 * Extracts measurements, dates, and stated totals the contractor stated
 * in their own message, as closed-pattern matches — no NLP, no
 * inference. Supported forms are a bare measurement ("12 ft",
 * "9 inches"), a dimension pair ("12x10 ft"), a calendar date
 * ("2026-12-15", "12/15/2026", "December 15, 2026", "15 December
 * 2026"), and a labelled total ("Total labor: $700", "Total: $700.00",
 * "Contractor total $700"). A number that is part of a fraction
 * ("3-5/8 inch") is not a measurement: the lookbehind keeps the
 * denominator from becoming a spurious claim. An invalid calendar day
 * ("2026-02-30") and a dateless month ("Dec 15" with no year) never
 * match. A bare "$700" never matches as a total: it could be a material
 * budget, a deposit, or a not-to-exceed figure — only a total the
 * contractor labels as the total is extracted, and extraction proposes;
 * it never silently becomes the estimate total (design §2).
 *
 * Limitation (documented, not hidden): the subject of the measurement or
 * date is not parsed from free text, so a user-supplied measurement or
 * date never conflicts with a catalog claim — its subject is the value
 * itself. Broader fact extraction is out of scope.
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

  // AIE-005 follow-up — dates, canonicalized to the ISO day so the gate
  // can match any closed form the draft repeats ("12/15/2026",
  // "December 15, 2026") against the one admitted value.
  const addDate = (isoDate: string | null): void => {
    if (isoDate === null) return;
    if (facts.length >= MAX_USER_FACTS) return;
    if (seen.has(isoDate)) return;
    seen.add(isoDate);
    facts.push({
      kind: "date",
      field: "date",
      value: isoDate,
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
  for (const match of message.matchAll(ISO_DATE_PATTERN)) {
    addDate(canonicalIsoDate(Number(match[1]), Number(match[2]), Number(match[3])));
  }
  for (const match of message.matchAll(SLASH_DATE_PATTERN)) {
    addDate(canonicalIsoDate(Number(match[3]), Number(match[1]), Number(match[2])));
  }
  for (const match of message.matchAll(LONG_DATE_PATTERN)) {
    const month = monthNumberForName(match[1]);
    if (month === undefined) continue;
    addDate(canonicalIsoDate(Number(match[3]), month, Number(match[2])));
  }
  for (const match of message.matchAll(LONG_DATE_DAY_FIRST_PATTERN)) {
    const month = monthNumberForName(match[2]);
    if (month === undefined) continue;
    addDate(canonicalIsoDate(Number(match[3]), month, Number(match[1])));
  }
  // Stated total (fix-list item 17, part 2): a labelled total only.
  // The value is the canonical amount-claim form ("Stated total —
  // $700.00") so the Truth Protocol gate can bind it by subject +
  // cents; the evidence kind is `owner-stated`, and with no `asOfDate`
  // the claim caps at `unverified` (the D1 no-date rule).
  for (const match of message.matchAll(STATED_TOTAL_PATTERN)) {
    const amount = Number(match[1].replace(/,/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const value = amountValue("Stated total", amount, undefined);
    if (facts.length >= MAX_USER_FACTS) break;
    if (seen.has(value)) continue;
    seen.add(value);
    facts.push({
      kind: "amount",
      field: "statedTotal",
      value,
      sourceId: `request:${requestId}`,
      evidenceKind: "owner-stated",
      subject: "Stated total",
      priceKind: "labor",
    });
  }
  return facts;
}

/**
 * Stated-total path (fix-list item 17, part 2; design §5): the
 * owner-stated amount facts for one stated-total estimate — one claim
 * for the stated total, one per line amount, bound to its clause. The
 * caller supplies the structured tool/service input, never re-parsed
 * free text: every amount comes from the contractor or is refused.
 * `asOfDate` is the statement date (D1 labor staleness, 12 months);
 * `sourceId` names the record the statement is bound to (the estimate
 * id once created, `estimate:<id>`).
 */
export interface OwnerStatedFactInput {
  statedTotal: number;
  lines: Array<{
    clauseIndex: number;
    description: string;
    quantity: number;
    unitOfMeasure: string;
    unitCost: number;
    lineCost: number;
  }>;
  sourceId: string;
  statedAt: string;
}

export function buildOwnerStatedFacts(input: OwnerStatedFactInput): UserSuppliedFact[] {
  const facts: UserSuppliedFact[] = [
    {
      kind: "amount",
      field: "statedTotal",
      value: amountValue("Stated total", input.statedTotal, undefined),
      sourceId: input.sourceId,
      evidenceKind: "owner-stated",
      asOfDate: input.statedAt,
      subject: "Stated total",
      priceKind: "labor",
    },
  ];
  for (const line of input.lines) {
    facts.push({
      kind: "amount",
      field: "lineAmount",
      value: amountValue(line.description, line.lineCost, line.unitOfMeasure),
      sourceId: `${input.sourceId}:clause-${line.clauseIndex}`,
      evidenceKind: "owner-stated",
      asOfDate: input.statedAt,
      subject: line.description,
      unit: line.unitOfMeasure,
      priceKind: "labor",
    });
  }
  return facts;
}
