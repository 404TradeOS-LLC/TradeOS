/**
 * Jobs/Field TARGET gate (dark foundational slice, 2026-12-29).
 *
 * Covers the field sync center on /field (Field Today) and the office
 * review lane on Needs You. Explicit opt-in only, and never in
 * production. The production fence is host-independent (packet risk
 * R4): it trips on Vercel's production env OR an explicit
 * TRADEOS_ENVIRONMENT=production marker, so moving serving to Render
 * (where VERCEL_ENV is unset) cannot silently enable this surface.
 * NODE_ENV is deliberately not used: staging hosts run production
 * builds, so it cannot distinguish staging from production.
 *
 * Gate off = zero behavior change; nothing here sends, enables, or
 * touches money. Production enablement is a separate founder call.
 */
export function isFieldTargetEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.FIELD_JOBS_FIELD_TARGET_ENABLED !== "true") return false;
  if (env.VERCEL_ENV === "production") return false;
  if (env.TRADEOS_ENVIRONMENT === "production") return false;
  return true;
}
