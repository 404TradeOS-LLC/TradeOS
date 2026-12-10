/**
 * Units the org default labor rate (a per-hour rate, Settings > Pricing)
 * may price. Mirrors the backend check in
 * `app/modules/estimate-engine/service.ts` (`isHourlyUnitOfMeasure`) — the
 * two must agree, or the builder would prefill a rate the backend rejects
 * for a non-hourly line. Kept to the spellings the repo itself uses ("HR"
 * in the costbook and estimate tests; "hour"/"hours" via the shared unit
 * synonyms). "HRS" is deliberately not included: it is not a repo
 * spelling, and an unknown unit fails closed to the explicit-cost path.
 */
export function isHourlyUnitOfMeasure(unitOfMeasure: string): boolean {
  return ["hr", "hour", "hours"].includes(unitOfMeasure.trim().toLowerCase());
}
