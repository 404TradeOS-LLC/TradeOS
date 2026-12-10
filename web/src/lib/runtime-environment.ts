/**
 * Display label for the deployment environment shown in Settings > Developer.
 *
 * NODE_ENV is "production" for every Vercel deployment (production, staging,
 * preview), so it cannot distinguish them — staging rendered as "Production".
 * Vercel publishes VERCEL_ENV (production | preview | development) instead,
 * and staging deploys as a preview-target deployment off the `staging`
 * branch: the same signal `staging-runtime-identity.ts` already uses to
 * identify the staging runtime. Only the exact values Vercel publishes are
 * recognized; anything else falls back to the NODE_ENV-derived label, so an
 * unknown runtime never claims to be a deployment it is not.
 */
export type DisplayEnvironment = "Production" | "Staging" | "Preview" | "Development";

export function resolveDisplayEnvironment(
  env: Record<string, string | undefined>,
): DisplayEnvironment {
  if (env.VERCEL_ENV === "production") return "Production";
  if (env.VERCEL_ENV === "preview") {
    // Mirror the staging-runtime-identity gate: a preview deployment off the
    // staging branch (and not retargeted at production) is staging.
    if (env.VERCEL_GIT_COMMIT_REF === "staging" && env.VERCEL_TARGET_ENV !== "production") {
      return "Staging";
    }
    return "Preview";
  }
  if (env.VERCEL_ENV === "development") return "Development";
  // Outside Vercel (local dev, `next start`): NODE_ENV is the only signal.
  return env.NODE_ENV === "production" ? "Production" : "Development";
}
