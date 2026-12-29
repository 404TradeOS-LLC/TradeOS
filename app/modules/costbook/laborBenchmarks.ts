import { BLS_OEWS_TERRE_HAUTE_2025_WAGES, BLS_OEWS_TERRE_HAUTE_2025_REGIONAL_BASIS } from "./blsOewsTerreHaute";

export type OewsGeographyType = "msa" | "state" | "national";

export interface OewsLaborBenchmark {
  socCode: string;
  occupation: string;
  geographyType: OewsGeographyType;
  geographyCode: string;
  geographyName: string;
  referencePeriod: string;
  employment: number | null;
  hourlyMean: number;
  hourlyMedian: number;
  source: "bls_oews";
}

export interface ResolvedOewsBenchmark extends OewsLaborBenchmark {
  fallbackFrom: "0045460" | null;
  /** AIE-003 D1 labor freshness, evaluated at resolution time. */
  freshness: LaborBenchmarkFreshness;
}

/**
 * AIE-003 D1 (founder decision 2026-12-02): labor rates are current
 * for 12 months, approximated as 365 days — the same deterministic
 * threshold the Athena claim gate uses (LABOR_RATE_STALENESS_DAYS in
 * athena-kernel/claims.ts; duplicated here because Costbook must not
 * depend on the Athena kernel). Enforced in code below, not just
 * documented: every resolved/derived benchmark carries its freshness
 * and, past the window, the D2 stale label.
 */
export const LABOR_RATE_STALENESS_DAYS = 365;

export const STALE_LABOR_RATE_LABEL =
  "Stale labor rate — unverified reference data, confirm before quoting";

export interface LaborBenchmarkFreshness {
  referencePeriod: string;
  /** First day of the reference period (conservative as-of date). */
  asOfDate: string;
  ageDays: number;
  stale: boolean;
  /** D2 label when stale; null while inside the 12-month window. */
  staleLabel: string | null;
}

/**
 * D1 freshness for a labor reference period ("YYYY-MM" or an ISO
 * date). A month period ages from its first day, so a benchmark is
 * never presented current past 12 months from any day it could
 * describe. An unparseable period fails closed as stale.
 */
export function laborBenchmarkFreshness(
  referencePeriod: string,
  now: Date = new Date()
): LaborBenchmarkFreshness {
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(referencePeriod.trim());
  const asOf = monthMatch
    ? new Date(Date.UTC(Number(monthMatch[1]), Number(monthMatch[2]) - 1, 1))
    : new Date(referencePeriod);
  if (Number.isNaN(asOf.getTime())) {
    return {
      referencePeriod,
      asOfDate: referencePeriod,
      ageDays: Number.POSITIVE_INFINITY,
      stale: true,
      staleLabel: STALE_LABOR_RATE_LABEL,
    };
  }
  const ageDays = Math.floor((now.getTime() - asOf.getTime()) / 86_400_000);
  const stale = ageDays > LABOR_RATE_STALENESS_DAYS;
  return {
    referencePeriod,
    asOfDate: asOf.toISOString().slice(0, 10),
    ageDays,
    stale,
    staleLabel: stale ? STALE_LABOR_RATE_LABEL : null,
  };
}

export interface BurdenedLaborBenchmark {
  baseWage: number;
  benefitLoad: number;
  burdenedCost: number;
  benefitRatePct: number;
  baseWageSource: "bls_oews";
  benefitSource: "bls_ecec";
  benefitGeographicScope: "national";
  verifiedVsInferred: "inferred";
  confidence: "MEDIUM";
  inferenceNotes: string;
  /** D1 freshness of the oldest input (base wage period vs ECEC period). */
  freshness: LaborBenchmarkFreshness;
}

export const TERRE_HAUTE_OEWS_AREA_CODE = "0045460";
export const TERRE_HAUTE_OEWS_GEOGRAPHY = BLS_OEWS_TERRE_HAUTE_2025_REGIONAL_BASIS;
export const INDIANA_OEWS_STATE_CODE = "18";
export const NATIONAL_OEWS_CODE = "US";

/**
 * Verified May 2025 Terre Haute OEWS examples from the Costbook source
 * validation. These are employee wage benchmarks, not organization-specific
 * loaded cost and never a customer bill rate.
 */
export const TERRE_HAUTE_OEWS_2025_CORE_TRADES: readonly OewsLaborBenchmark[] =
  BLS_OEWS_TERRE_HAUTE_2025_WAGES
    .filter((row) => row.employment != null && row.hourlyMean != null)
    .map((row) => ({
      socCode: row.socCode,
      occupation: row.occupation,
      geographyType: "msa" as const,
      geographyCode: TERRE_HAUTE_OEWS_AREA_CODE,
      geographyName: TERRE_HAUTE_OEWS_GEOGRAPHY,
      referencePeriod: "2025-05",
      employment: row.employment ?? null,
      hourlyMean: row.hourlyMean as number,
      hourlyMedian: row.hourlyMedian,
      source: "bls_oews" as const,
    }));

export const BLS_ECEC_PRIVATE_CONSTRUCTION_JUNE_2026 = {
  referencePeriod: "2026-06",
  wagesPerHour: 36.13,
  benefitsPerHour: 15.84,
  geographicScope: "national" as const,
  source: "bls_ecec" as const,
};

/**
 * Resolve an OEWS benchmark using the governed fallback order:
 * Terre Haute MSA -> Indiana -> national.
 *
 * The function accepts rows from an ingestion adapter, so unavailable local
 * occupations can fall back without fabricating a local value. The selected
 * row retains its real geography and explicitly reports that fallback occurred.
 */
export function resolveOewsBenchmark(
  rows: readonly OewsLaborBenchmark[],
  socCode: string,
  now: Date = new Date()
): ResolvedOewsBenchmark | null {
  const candidates = rows.filter((row) => row.socCode === socCode);
  const selected =
    candidates.find((row) => row.geographyType === "msa" && row.geographyCode === TERRE_HAUTE_OEWS_AREA_CODE) ??
    candidates.find((row) => row.geographyType === "state" && row.geographyCode === INDIANA_OEWS_STATE_CODE) ??
    candidates.find((row) => row.geographyType === "national" && row.geographyCode === NATIONAL_OEWS_CODE) ??
    null;

  if (!selected) return null;
  return {
    ...selected,
    fallbackFrom:
      selected.geographyType === "msa" && selected.geographyCode === TERRE_HAUTE_OEWS_AREA_CODE
        ? null
        : TERRE_HAUTE_OEWS_AREA_CODE,
    // D1: a benchmark past 12 months resolves only stale-labelled
    // (D2), never silently current. Callers that need a current rate
    // must check freshness.stale and treat it as a gap.
    freshness: laborBenchmarkFreshness(selected.referencePeriod, now),
  };
}

/**
 * Apply the verified national ECEC construction benefit dollars to an
 * observed OEWS wage. This is intentionally labelled inferred: ECEC does not
 * provide a Terre Haute construction benefit load. ECEC already includes
 * legally-required benefits, so callers must not add payroll taxes again.
 */
export function deriveEcecBurdenedLaborCost(
  baseWage: number,
  options: { baseReferencePeriod?: string; now?: Date } = {}
): BurdenedLaborBenchmark {
  if (!Number.isFinite(baseWage) || baseWage < 0) {
    throw new Error("baseWage must be a finite non-negative number");
  }
  const now = options.now ?? new Date();
  // D1 ages on the oldest input: a fresh ECEC load cannot freshen a
  // stale base wage, and an undated base wage fails closed as stale.
  const baseFreshness = options.baseReferencePeriod
    ? laborBenchmarkFreshness(options.baseReferencePeriod, now)
    : laborBenchmarkFreshness("", now);
  const ececFreshness = laborBenchmarkFreshness(
    BLS_ECEC_PRIVATE_CONSTRUCTION_JUNE_2026.referencePeriod,
    now
  );
  const freshness = baseFreshness.ageDays >= ececFreshness.ageDays ? baseFreshness : ececFreshness;
  const benefitLoad = BLS_ECEC_PRIVATE_CONSTRUCTION_JUNE_2026.benefitsPerHour;
  const burdenedCost = round2(baseWage + benefitLoad);
  return {
    baseWage: round2(baseWage),
    benefitLoad,
    burdenedCost,
    benefitRatePct: round2((benefitLoad / BLS_ECEC_PRIVATE_CONSTRUCTION_JUNE_2026.wagesPerHour) * 100),
    baseWageSource: "bls_oews",
    benefitSource: "bls_ecec",
    benefitGeographicScope: "national",
    verifiedVsInferred: "inferred",
    confidence: "MEDIUM",
    inferenceNotes:
      "National BLS ECEC private-construction benefits applied to an OEWS wage benchmark; this is not a Terre Haute-specific benefit load and does not include contractor overhead, profit, or customer markup." +
      (freshness.staleLabel ? ` ${freshness.staleLabel} (reference period ${freshness.referencePeriod || "undated"}).` : ""),
    freshness,
  };
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
