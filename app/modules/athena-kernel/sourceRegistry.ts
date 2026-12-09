// AIE-006 — Source Authority Registry (cross-source governed registry).
//
// Design: docs/athena/roadmap/aie-006-source-authority-registry-design.md.
//
// The registry is the governed record of which outside sources Athena may
// treat as reviewed: one entry per reviewed source family, carrying the
// source identity, the authority and its URL, the review pass (reviewer +
// reviewedAt), the data date (`asOfDate`), the provenance status, the
// scope of subjects it covers, and the revalidation window after which
// the entry lapses. Reviewed entries are the `verified`-capable source
// family; anything without a registry entry — or with only a `pending`
// entry — caps at `unverified` by design, and a reviewed entry older
// than its window is stale, never silently `verified`.
//
// Persistence shape (design §4): a vendored, version-controlled module,
// not a DB table. Registry entries change only by reviewed PR — the same
// governance that already carries the reviewed code references
// (`app/modules/costbook/codes/registry.ts`, "SEED SOURCE ONLY") and the
// vendored Knowledge Engine corpus — so the review pass IS the PR review
// plus the recorded pass below, and no new table, migration, RLS surface,
// secret, external service, or production write is introduced. A DB
// table would add a migration + RLS + a review UI to be useful, for data
// that changes a few times a year by human review. If a family ever needs
// runtime review (a UI that marks sources reviewed), the entry shape
// here is the table shape: promote this module to a seed, not a redesign.
//
// Review states: `pending` → `reviewed` → `superseded` / `retired`.
// Who can mark a source reviewed: a human reviewer, recorded by name on
// the entry's review pass, landed by reviewed PR — there is no runtime
// "mark reviewed" path, no model call, and no new permission. The audit
// trail is the entry's `reviews[]` array (every pass: reviewer, date,
// decision, note) plus git history of this file. The one exception is
// the three seeded code/permit entries: their 2026-11-08 review pass
// predates the registry and recorded no reviewer (`codes_source.
// reviewed_by` is NULL in migration 20261109220000), so the pass records
// reviewer `"unrecorded"` with a note citing the migration — never an
// invented name. New passes MUST name their reviewer; `"unrecorded"` is
// allowed only for pre-registry passes adopted with the adoption PR
// cited (enforced by the seed test, not by the validator, which only
// requires a non-empty reviewer string).
//
// No new PII surface: entries name public authorities and (for new
// passes) the human reviewer by name as recorded in the review — the
// same names already in git history. Record ids, org ids, and permission
// names are never rendered to the model: a registry claim's evidence
// carries the entry id (`registry:<entry-id>`) and the public citation
// + URL only.
import type { CostDataProvenanceStatus } from "../costbook/provenance";

/** Source families the registry governs. A family is a source of facts or prices, not a tenant. */
export type SourceFamily =
  | "code-permit" // reviewed code/permit references (Vigo UZO, Indiana DHS, INDOT)
  | "abc-catalog" // ABC Supply catalog prices (sandbox import; Phase 3 durable import pending)
  | "bls-ppi" // BLS Producer Price Index series (static ingestion)
  | "bls-oews" // BLS Occupational Employment & Wage Statistics (static ingestion)
  | "indot-unit-prices"; // INDOT CY2025 unit-price benchmarks (static ingestion)

/** Governance lifecycle of a registry entry. */
export type RegistryReviewStatus = "pending" | "reviewed" | "superseded" | "retired";

/** One review pass on an entry — the audit trail. */
export interface RegistryReviewPass {
  reviewer: string;
  reviewedAt: string; // ISO date (YYYY-MM-DD)
  decision: "approved" | "superseded" | "retired";
  note?: string;
}

/**
 * One governed source. `provenanceStatus` is `"documented"` exactly when
 * the entry is `reviewed` (it traces to a recorded source, date, and
 * review pass); every other status carries `"unverified-legacy"`.
 * `asOfDate` is the date of the underlying data the entry covers (the
 * source document's publication date, the catalog snapshot date) — not
 * the review date. It is absent when the source carries no date (the
 * INDOT permit pages), and a price family without a data date can never
 * verify a catalog price (the resolver returns null).
 */
export interface SourceAuthorityEntry {
  id: string;
  family: SourceFamily;
  title: string;
  authority: string;
  authorityUrl: string;
  status: RegistryReviewStatus;
  provenanceStatus: CostDataProvenanceStatus;
  /** Human reviewer of the latest approved pass. `"unrecorded"` only for pre-registry passes (see header). */
  reviewer?: string;
  /** Date of the latest approved pass (YYYY-MM-DD). */
  reviewedAt?: string;
  /** Date of the underlying data covered (YYYY-MM-DD), when the source carries one. */
  asOfDate?: string;
  /** Days after `reviewedAt` before the entry must be revalidated. Price families use the D1 windows (90 material / 365 labor); code/permit facts use 365 (annual revalidation, design decision — see design §5). */
  revalidateAfterDays: number;
  /** Which D1 window this family's prices use. Absent for non-price families (code/permit facts). */
  priceKind?: "material" | "labor";
  /** Every review pass, oldest first. Empty until the first pass. */
  reviews: RegistryReviewPass[];
  scope: {
    /** Catalog families: supplier names as recorded (matching normalizes spelling — "ABC Supply" / "ABCSupply" / "ABC_SUPPLY" are one supplier). */
    suppliers?: string[];
    /** Code/permit family: the citations this entry governs (stable across the pilot registry and the DB seed). */
    citations?: string[];
    /** BLS PPI family: the series ids this entry governs. */
    seriesIds?: string[];
    /** Plain-language statement of what the entry covers — and what it does not. */
    note: string;
  };
}

const KNOWN_FAMILIES: ReadonlySet<string> = new Set([
  "code-permit",
  "abc-catalog",
  "bls-ppi",
  "bls-oews",
  "indot-unit-prices",
]);

const KNOWN_STATUSES: ReadonlySet<string> = new Set(["pending", "reviewed", "superseded", "retired"]);

// D1 — price-staleness thresholds (founder decision 2026-12-02, design
// §8): 90 days for supplier-influenced materials, 12 months for labor
// rates. Twelve months is 365 days, the same day count `claims.ts`
// uses (LABOR_RATE_STALENESS_DAYS). Code/permit facts are not prices;
// their 365-day window is the annual-revalidation design default
// (design §5), matching the labor window rather than inventing a third.
export const REGISTRY_MATERIAL_REVALIDATE_DAYS = 90;
export const REGISTRY_LABOR_REVALIDATE_DAYS = 365;
export const REGISTRY_CODE_PERMIT_REVALIDATE_DAYS = 365;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
}

/**
 * Validates a registry (the seed, or a caller-supplied set) and throws
 * on the first violation. Fail-closed: a corrupt registry resolves
 * nothing — every resolver below validates before it looks anything up,
 * so a bad entry can never silently verify a claim.
 */
export function assertValidSourceAuthorityRegistry(entries: readonly SourceAuthorityEntry[]): void {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (typeof entry.id !== "string" || entry.id.length === 0) {
      throw new Error("SourceAuthorityEntry.id must be a non-empty string");
    }
    if (ids.has(entry.id)) throw new Error(`SourceAuthorityEntry has a duplicate id: ${entry.id}`);
    ids.add(entry.id);
    if (!KNOWN_FAMILIES.has(entry.family)) {
      throw new Error(`SourceAuthorityEntry ${entry.id} has an unknown family: ${String(entry.family)}`);
    }
    if (!KNOWN_STATUSES.has(entry.status)) {
      throw new Error(`SourceAuthorityEntry ${entry.id} has an unknown status: ${String(entry.status)}`);
    }
    if (typeof entry.title !== "string" || entry.title.length === 0) {
      throw new Error(`SourceAuthorityEntry ${entry.id} must have a title`);
    }
    if (typeof entry.authority !== "string" || entry.authority.length === 0) {
      throw new Error(`SourceAuthorityEntry ${entry.id} must have an authority`);
    }
    if (typeof entry.authorityUrl !== "string" || entry.authorityUrl.length === 0) {
      throw new Error(`SourceAuthorityEntry ${entry.id} must have an authorityUrl`);
    }
    if (!Number.isInteger(entry.revalidateAfterDays) || entry.revalidateAfterDays <= 0) {
      throw new Error(`SourceAuthorityEntry ${entry.id} must have a positive revalidateAfterDays`);
    }
    if (!Array.isArray(entry.reviews)) {
      throw new Error(`SourceAuthorityEntry ${entry.id} must carry a reviews array`);
    }
    for (const pass of entry.reviews) {
      if (typeof pass.reviewer !== "string" || pass.reviewer.length === 0) {
        throw new Error(`SourceAuthorityEntry ${entry.id} has a review pass without a reviewer`);
      }
      if (!isIsoDate(pass.reviewedAt)) {
        throw new Error(`SourceAuthorityEntry ${entry.id} has a review pass without an ISO reviewedAt date`);
      }
    }
    if (entry.status === "reviewed") {
      if (entry.provenanceStatus !== "documented") {
        throw new Error(`SourceAuthorityEntry ${entry.id} is reviewed but its provenance is not documented`);
      }
      if (typeof entry.reviewer !== "string" || entry.reviewer.length === 0) {
        throw new Error(`SourceAuthorityEntry ${entry.id} is reviewed but names no reviewer`);
      }
      if (!isIsoDate(entry.reviewedAt)) {
        throw new Error(`SourceAuthorityEntry ${entry.id} is reviewed but has no reviewedAt date`);
      }
      const approved = entry.reviews.filter((pass) => pass.decision === "approved");
      if (approved.length === 0) {
        throw new Error(`SourceAuthorityEntry ${entry.id} is reviewed but has no approved review pass`);
      }
      // The top-level summary must be the latest approved pass: the
      // revalidation date derives from `reviewedAt`, so a summary
      // dated after its only approved pass would let a fact verify
      // without an approved renewal. The latest pass is the approved
      // pass with the newest date (last in array order on ties —
      // `reviews` is oldest-first).
      const latestApproved = approved.reduce((latest, pass) =>
        pass.reviewedAt >= latest.reviewedAt ? pass : latest
      );
      if (entry.reviewer !== latestApproved.reviewer || entry.reviewedAt !== latestApproved.reviewedAt) {
        throw new Error(
          `SourceAuthorityEntry ${entry.id} summary (reviewer ${entry.reviewer}, reviewedAt ${entry.reviewedAt}) does not match its latest approved pass (${latestApproved.reviewer}, ${latestApproved.reviewedAt})`
        );
      }
    } else {
      if (entry.provenanceStatus === "documented") {
        throw new Error(`SourceAuthorityEntry ${entry.id} is not reviewed but claims documented provenance`);
      }
      // Only `pending` entries must carry no review history: a
      // `retired` or `superseded` entry keeps its approval and
      // retirement passes as the audit trail. Inactive entries stay
      // excluded from resolution (the resolvers check `reviewed`).
      if (entry.status === "pending" && entry.reviews.length > 0) {
        throw new Error(`SourceAuthorityEntry ${entry.id} is pending but carries review passes`);
      }
    }
    if (entry.asOfDate !== undefined && !isIsoDate(entry.asOfDate)) {
      throw new Error(`SourceAuthorityEntry ${entry.id} has a non-ISO asOfDate`);
    }
    if (typeof entry.scope?.note !== "string" || entry.scope.note.length === 0) {
      throw new Error(`SourceAuthorityEntry ${entry.id} must state its scope`);
    }
  }
}

/**
 * The date by which a reviewed entry must be revalidated
 * (`reviewedAt` + `revalidateAfterDays`, YYYY-MM-DD). The design
 * treats the entry as fresh on this day and stale the day after.
 */
export function revalidateBy(entry: SourceAuthorityEntry): string {
  const reviewedAt = entry.reviewedAt as string;
  const date = new Date(`${reviewedAt}T00:00:00.000Z`);
  return new Date(date.getTime() + entry.revalidateAfterDays * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * End of the revalidate-by day (23:59:59.999Z) — the claim evidence
 * `expiresAt`. A date-only `expiresAt` parses to midnight UTC, which
 * would mark the claim stale at the start of the revalidate-by day;
 * the design keeps it fresh for that whole day, so both claim paths
 * (fact claims and catalog evidence) carry this end-of-day instant —
 * the same boundary `isRegistryEntryFresh` implements.
 */
export function revalidateByEndOfDay(entry: SourceAuthorityEntry): string {
  return new Date(Date.parse(`${revalidateBy(entry)}T00:00:00.000Z`) + MS_PER_DAY - 1).toISOString();
}

/** True while the entry is reviewed and inside its revalidation window. */
export function isRegistryEntryFresh(entry: SourceAuthorityEntry, now: Date): boolean {
  if (entry.status !== "reviewed" || !entry.reviewedAt) return false;
  return now.getTime() <= new Date(`${revalidateBy(entry)}T00:00:00.000Z`).getTime() + MS_PER_DAY - 1;
}

function normalizeCitation(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeAuthority(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * The reviewed code/permit entry governing one reference, matched on
 * the stable (citation, authority) pair — the same strings in the pilot
 * registry (`codes/registry.ts`) and the DB seed (migration
 * 20261109220000; DB rows carry UUID ids, not pilot ids, so the pilot id
 * cannot be the key). Returns null for an ungoverned citation, a wrong
 * authority, or a non-reviewed entry: an unreviewed reference builds no
 * claim.
 */
export function findRegistryEntryForCodeReference(
  input: { citation: string; issuer: string },
  entries: readonly SourceAuthorityEntry[] = SOURCE_AUTHORITY_REGISTRY
): SourceAuthorityEntry | null {
  assertValidSourceAuthorityRegistry(entries);
  const citation = normalizeCitation(input.citation);
  const authority = normalizeAuthority(input.issuer);
  for (const entry of entries) {
    if (entry.family !== "code-permit" || entry.status !== "reviewed") continue;
    if (normalizeAuthority(entry.authority) !== authority) continue;
    if ((entry.scope.citations ?? []).some((covered) => normalizeCitation(covered) === citation)) {
      return entry;
    }
  }
  return null;
}

/** Supplier-name normalization: spelling variants are one supplier ("ABC Supply" / "ABCSupply" / "ABC_SUPPLY"). */
export function normalizeSupplierName(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

export interface CatalogRegistryResolution {
  entryId: string;
  provenanceStatus: "documented";
  /** The freshness datum for the price: the row's date when it has one, else the entry's data date. */
  asOfDate: string;
  /** The D1 window the entry declares for its prices — the send claim uses this, not the line's unit, so a material price on a "day" line still ages on the 90-day window. */
  priceKind?: "material" | "labor";
  /** The entry's revalidate-by day, end of day — the claim's evidence `expiresAt`. */
  expiresAt: string;
}

/**
 * Resolves a DB catalog row to the reviewed registry entry that vouches
 * for it, by the row material's supplier name. Returns null when no
 * reviewed entry covers the supplier, or when neither the row nor the
 * entry carries a data date (a price family without a date can never
 * verify — the caller keeps the row `unverified`). Freshness is NOT
 * decided here: a lapsed entry still resolves, and the shared claim
 * derivation marks the claim `stale` from `expiresAt` / the D1 age —
 * that is how D1 staleness fires for DB catalog rows.
 */
export function resolveCatalogRegistryEvidence(
  input: { supplierName: string | undefined; asOfDate: string | undefined; now?: Date },
  entries: readonly SourceAuthorityEntry[] = SOURCE_AUTHORITY_REGISTRY
): CatalogRegistryResolution | null {
  assertValidSourceAuthorityRegistry(entries);
  if (!input.supplierName) return null;
  const supplier = normalizeSupplierName(input.supplierName);
  for (const entry of entries) {
    if (entry.status !== "reviewed" || entry.provenanceStatus !== "documented") continue;
    if (!(entry.scope.suppliers ?? []).some((name) => normalizeSupplierName(name) === supplier)) continue;
    const asOfDate = input.asOfDate ?? entry.asOfDate;
    if (!asOfDate) return null;
    return {
      entryId: entry.id,
      provenanceStatus: "documented",
      asOfDate,
      ...(entry.priceKind !== undefined ? { priceKind: entry.priceKind } : {}),
      expiresAt: revalidateByEndOfDay(entry),
    };
  }
  return null;
}

// --- Seed -----------------------------------------------------------------
//
// Reviewed entries transcribe the existing reviewed record — the DB
// `codes_source` seed (migration 20261109220000, status `reviewed`,
// reviewed_at 2026-11-08) and the pilot registry
// (`app/modules/costbook/codes/registry.ts`, REVIEW_DATE 2026-11-08).
// No provenance is invented: every other family is `pending` because no
// review pass exists for it, even where the underlying data is dated and
// source-backed. Pending families and their evidence:
//
// - ABC catalog: the sandbox holds a real catalog (258,491 items in the
//   Phase 2 proof run, disposable DB; durable import blocked on
//   credentials), but no review pass has ever approved ABC prices, and
//   the 47802 supplier observations (observed 2026-09-13/14) are past
//   the 90-day D1 window. Pending until a named reviewer approves a
//   dated snapshot.
// - BLS PPI: series definitions carry source URLs
//   (`blsPpi.ts`, download.bls.gov) but no review pass and no approval
//   to quote index values as prices.
// - BLS OEWS: the module states the wages "enter TradeOS as
//   source-backed research candidates for review context only" —
//   explicitly not reviewed for production pricing.
// - INDOT unit prices: the module states "a later reviewed contract
//   must model installed/unit-price benchmark evidence explicitly
//   before promotion into operational pricing" — pending until that
//   contract exists.
const PRE_REGISTRY_REVIEW_NOTE =
  "Pre-registry review recorded in migration 20261109220000 (codes_source.status='reviewed', reviewed_at 2026-11-08, reviewed_by NULL — no reviewer was recorded); adopted into the registry by the AIE-006 PR.";

export const SOURCE_AUTHORITY_REGISTRY: readonly SourceAuthorityEntry[] = [
  {
    id: "code-permit-vigo-uzo",
    family: "code-permit",
    title: "Vigo County Unified Zoning Ordinance — sign regulation and permits",
    authority: "Vigo County Area Planning",
    authorityUrl: "https://www.vigocounty.in.gov/egov/docs/1088861399_472198.pdf",
    status: "reviewed",
    provenanceStatus: "documented",
    reviewer: "unrecorded",
    reviewedAt: "2026-11-08",
    asOfDate: "1996-10-21",
    revalidateAfterDays: REGISTRY_CODE_PERMIT_REVALIDATE_DAYS,
    reviews: [
      { reviewer: "unrecorded", reviewedAt: "2026-11-08", decision: "approved", note: PRE_REGISTRY_REVIEW_NOTE },
    ],
    scope: {
      citations: ["Vigo County UZO §16", "Vigo County UZO §5"],
      note: "Covers the two Vigo County UZO references (sign regulation §16, permits §5). Attests the ordinance is published by Vigo County Area Planning at the cited URL — it does not attest parcel applicability, later amendments, or permit approval; the reference's own applicability stays 'unverified' and its nextAction still applies.",
    },
  },
  {
    id: "code-permit-indiana-dhs",
    family: "code-permit",
    title: "Indiana adopted building and electrical codes — state adoption register",
    authority: "Indiana Department of Homeland Security",
    authorityUrl: "https://www.in.gov/dhs/boards-and-commissions/fpbsc-rules/",
    status: "reviewed",
    provenanceStatus: "documented",
    reviewer: "unrecorded",
    reviewedAt: "2026-11-08",
    asOfDate: "2014-12-01",
    revalidateAfterDays: REGISTRY_CODE_PERMIT_REVALIDATE_DAYS,
    reviews: [
      { reviewer: "unrecorded", reviewedAt: "2026-11-08", decision: "approved", note: PRE_REGISTRY_REVIEW_NOTE },
    ],
    scope: {
      citations: ["675 IAC 13-2.6", "675 IAC 17-1.8"],
      note: "Covers the Indiana Building Code (675 IAC 13-2.6, source 2014-12-01) and Electrical Code (675 IAC 17-1.8, source 2009-08-26) adoption-register entries; asOfDate is the latest covered source date. Attests the register listing only — confirm the adopted edition on the job date.",
    },
  },
  {
    id: "code-permit-indot",
    family: "code-permit",
    title: "INDOT outdoor advertising and right-of-way occupancy permits",
    authority: "Indiana Department of Transportation",
    authorityUrl: "https://www.in.gov/indot/doing-business-with-indot/permits/",
    status: "reviewed",
    provenanceStatus: "documented",
    reviewer: "unrecorded",
    reviewedAt: "2026-11-08",
    revalidateAfterDays: REGISTRY_CODE_PERMIT_REVALIDATE_DAYS,
    reviews: [
      { reviewer: "unrecorded", reviewedAt: "2026-11-08", decision: "approved", note: PRE_REGISTRY_REVIEW_NOTE },
    ],
    scope: {
      citations: ["INDOT — Outdoor Advertising Sign Permits", "INDOT — Above Ground Occupancy"],
      note: "Covers the two INDOT permit references. The INDOT pages carry no publication date, so this entry has no asOfDate — its fact claims attest the source listing, not a dated datum. Confirm control route, right-of-way, and classification with INDOT District Permits.",
    },
  },
  {
    id: "abc-catalog",
    family: "abc-catalog",
    title: "ABC Supply catalog prices (sandbox)",
    authority: "ABC Supply",
    authorityUrl: "https://www.abcsupply.com/",
    status: "pending",
    provenanceStatus: "unverified-legacy",
    revalidateAfterDays: REGISTRY_MATERIAL_REVALIDATE_DAYS,
    priceKind: "material",
    reviews: [],
    scope: {
      suppliers: ["ABC Supply"],
      note: "Governs ABC Supply catalog prices once a named reviewer approves a dated snapshot. Pending: no review pass exists, the Phase 2 proof run (258,491 items) went into a disposable database, the durable import is blocked on credentials, and the 47802 supplier observations (2026-09-13/14) are past the 90-day D1 window.",
    },
  },
  {
    id: "bls-ppi",
    family: "bls-ppi",
    title: "BLS Producer Price Index series",
    authority: "U.S. Bureau of Labor Statistics",
    authorityUrl: "https://download.bls.gov/pub/time.series/pc",
    status: "pending",
    provenanceStatus: "unverified-legacy",
    revalidateAfterDays: REGISTRY_MATERIAL_REVALIDATE_DAYS,
    priceKind: "material",
    reviews: [],
    scope: {
      seriesIds: ["PCU321---321---", "PCU326---326---", "PCU327---327---", "PCU331---331---", "PCU335---335---", "PCU221---221---"],
      note: "Governs BLS PPI series (wood, plastics-rubber, nonmetallic-mineral, primary-metal, electrical-machinery, utilities) once a named reviewer approves their use. Pending: the series definitions carry source URLs but no review pass, and index values are not prices.",
    },
  },
  {
    id: "bls-oews",
    family: "bls-oews",
    title: "BLS OEWS wage benchmarks — Terre Haute, IN MSA",
    authority: "U.S. Bureau of Labor Statistics",
    authorityUrl: "https://www.bls.gov/regions/midwest/news-release/2026/occupationalemploymentandwages_terrehaute_20260710.htm",
    status: "pending",
    provenanceStatus: "unverified-legacy",
    revalidateAfterDays: REGISTRY_LABOR_REVALIDATE_DAYS,
    priceKind: "labor",
    reviews: [],
    scope: {
      note: "Governs May 2025 OEWS wage estimates for the Terre Haute, IN MSA (Clay, Sullivan, Vermillion, Vigo counties) once a named reviewer approves their use. Pending: the ingestion module states these enter as research candidates for review context only — employee wage benchmarks, not loaded labor costs or customer bill rates.",
    },
  },
  {
    id: "indot-unit-prices",
    family: "indot-unit-prices",
    title: "INDOT CY2025 unit-price benchmarks",
    authority: "Indiana Department of Transportation",
    authorityUrl: "https://www.in.gov/indot/doing-business-with-indot/files/CY2025-Unit-Price-Summary.xlsx",
    status: "pending",
    provenanceStatus: "unverified-legacy",
    asOfDate: "2025-12-31",
    revalidateAfterDays: REGISTRY_MATERIAL_REVALIDATE_DAYS,
    priceKind: "material",
    reviews: [],
    scope: {
      note: "Governs CY2025 INDOT weighted-average unit prices (awarded Indiana contracts) once a named reviewer approves their use. Pending: the ingestion module requires a later reviewed contract to model installed/unit-price benchmark evidence explicitly before promotion — composite installed prices, not raw material costs.",
    },
  },
];
