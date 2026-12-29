import { MATERIAL_PRICE_CURRENT_DAYS, STALE_LABEL, UNVERIFIED_LABEL } from "../../athena-material-intake/service";
import { LABOR_RATE_STALENESS_DAYS, priceKindForUnit } from "../../athena-kernel/claims";

// D1/D2 honesty for Athena Costbook tools (audit Dec 27 lane 08 finding 2):
// lookup/recommend/margin returned prices with only provenanceStatus — no
// price date, no stale signal — while material intake labelled correctly.
// This helper applies the same rules intake uses: material prices current
// 90 days, labor rates 12 months (365d); stale carries both labels; a row
// with no recorded price date, or reference provenance that is not
// documented, is unverified with the D2 label. Freshness is a label only —
// it never changes a price, blocks a tool, or alters armed behavior.

export type PriceFreshnessStatus = "current" | "stale" | "unverified";

export interface PriceFreshness {
  status: PriceFreshnessStatus;
  /** ISO price date when known, else null. */
  priceAsOf: string | null;
  /** Whole days between priceAsOf and now; null when undated/future-dated. */
  ageDays: number | null;
  labels: string[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function assessPriceFreshness(
  row: {
    priceAsOf?: string | null;
    provenanceStatus?: string;
    source?: string;
    unitOfMeasure?: string;
    materialId?: string | null;
    equipmentId?: string | null;
    subcontractorId?: string | null;
  },
  now: Date = new Date(),
): PriceFreshness {
  const priceAsOf = row.priceAsOf ?? null;
  const parsed = priceAsOf ? Date.parse(`${priceAsOf.slice(0, 10)}T00:00:00Z`) : Number.NaN;
  const ageDays = Number.isFinite(parsed) ? Math.floor((now.getTime() - parsed) / MS_PER_DAY) : null;

  // Undated, future-dated, or non-documented reference pricing can never
  // read as current (claims.ts caps knowledge-reference the same way).
  const undocumentedReference =
    row.source === "knowledge-reference" && row.provenanceStatus !== "documented";
  if (ageDays === null || ageDays < 0 || undocumentedReference) {
    return { status: "unverified", priceAsOf, ageDays: ageDays !== null && ageDays >= 0 ? ageDays : null, labels: [UNVERIFIED_LABEL] };
  }

  // Labor's 12-month window applies only to a pure labor row: a mixed
  // item selling by the hour still carries material/equipment pricing
  // on the 90-day clock, and the single oldest-component date must not
  // borrow labor's longer window.
  const hasNonLaborComponent = Boolean(row.materialId || row.equipmentId || row.subcontractorId);
  const thresholdDays =
    priceKindForUnit(row.unitOfMeasure) === "labor" && !hasNonLaborComponent
      ? LABOR_RATE_STALENESS_DAYS
      : MATERIAL_PRICE_CURRENT_DAYS;
  if (ageDays > thresholdDays) {
    return { status: "stale", priceAsOf, ageDays, labels: [STALE_LABEL, UNVERIFIED_LABEL] };
  }
  return { status: "current", priceAsOf, ageDays, labels: [] };
}
