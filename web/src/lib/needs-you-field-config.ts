/**
 * Needs You field-issue gate (dark slice, 2026-12-26).
 * Explicit opt-in and never in Vercel Production (Team & Time precedent).
 * Gate off = zero behavior change on /dashboard/needs-you.
 */
export function isNeedsYouFieldIssuesEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.NEEDS_YOU_FIELD_ISSUES_ENABLED !== "true") return false;
  if (env.VERCEL_ENV === "production") return false;
  // Host-independent fence (packet risk R4, 2026-12-30): on Render
  // VERCEL_ENV is unset, so the explicit environment marker must also
  // hard-off production. Same pattern as field-target-config.ts.
  if (env.TRADEOS_ENVIRONMENT === "production") return false;
  return true;
}
