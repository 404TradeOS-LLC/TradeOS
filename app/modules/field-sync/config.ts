/**
 * Field sync receipt gate (dark, 2026-12-30).
 *
 * Server half of the offline photo queue / office-review slice
 * (packet: jobs-field-target-remainder-dec29.md phases 2-3). Both
 * flags must be explicitly on and the production fence is
 * host-independent (packet risk R4): Vercel production OR an explicit
 * TRADEOS_ENVIRONMENT=production marker hard-off, so serving from
 * Render (VERCEL_ENV unset) can never silently enable receipts in
 * production. Gate off = 404, zero behavior change. Staging
 * enablement is Billy's Dec 30 call after proof; production
 * enablement stays a separate founder decision.
 */
export function isFieldSyncReceiptEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.FIELD_JOBS_FIELD_TARGET_ENABLED !== "true") return false;
  if (env.FIELD_SYNC_RECEIPT_ENABLED !== "true") return false;
  if (env.VERCEL_ENV === "production") return false;
  if (env.TRADEOS_ENVIRONMENT === "production") return false;
  return true;
}
