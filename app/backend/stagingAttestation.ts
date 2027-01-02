/**
 * Staging-only runtime attestation (audit OPS-2, 2027-01-01).
 *
 * Render staging health was web `/` 200 while serving SHA, database
 * readiness, and flag state stayed unverified — the identity endpoint
 * was Vercel-preview-specific and 404s on Render. This endpoint lets
 * evidence automation attest the exact staging candidate: serving
 * revision, database readiness + staging project ref, and redacted
 * flag verdicts (names + enabled/disabled/scaffolding only, never
 * values).
 *
 * Fail-closed: any production signal, a non-staging database ref, an
 * unparseable revision, or a not-ready database yields 404/503 with
 * no detail beyond the verdict. Production never exposes it.
 */
import { resolveDatabaseProjectRef, type ReadinessPayload } from "./health";

export const STAGING_SUPABASE_PROJECT_REF = "qfbgdkbamfaasmtjfyru";

/**
 * Flags whose verdict evidence runs may attest. Allowlist only:
 * a name not listed here is never reported, and no value is ever
 * returned — only whether it reads exactly "true".
 */
export const ATTESTED_FLAG_NAMES = [
  "ATHENA_KERNEL_ENABLED",
  "ATHENA_ROUTER_PLANNER_ENABLED",
  "ATHENA_TRUST_RAIL_ENABLED",
  "ATHENA_TALKTHROUGH_ESTIMATE_ENABLED",
  "ATHENA_WEB_RESEARCH_ENABLED",
  "ATHENA_FORMULA_REGISTRY_ENABLED",
  "ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED",
  "FIELD_SYNC_RECEIPT_ENABLED",
  "MONEY_REPORTS_ENABLED",
  "MONEY_CSV_IMPORT_ENABLED",
  "MONEY_CSV_COMMIT_ENABLED",
  "ESTIMATE_MANUAL_DISCOUNT_ENABLED",
  "ESTIMATE_CREW_PLAN_ENABLED",
  "ATHENA_ESTIMATE_CONFIDENCE_GATE_ENABLED",
  "PROJECT_MESSAGING_ENABLED",
  "BANK_SYNC_ENABLED",
] as const;

/**
 * ARCH-1 (2027-01-01): merged flags with no runtime caller. Flipping
 * them cannot enable a user journey, so attestation reports them as
 * scaffolding regardless of env value, and they are excluded from
 * enablement until a caller is wired and staging-proven.
 */
export const SCAFFOLDING_FLAG_NAMES = [
  "COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED",
  "ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED",
] as const;

export type FlagVerdict = "enabled" | "disabled" | "scaffolding-unwired";

export interface StagingAttestation {
  status: number;
  body: Record<string, unknown>;
}

function isProductionSignal(env: Record<string, string | undefined>): boolean {
  return (
    env.VERCEL_ENV === "production" ||
    env.TRADEOS_ENVIRONMENT === "production" ||
    env.APP_ENVIRONMENT?.trim().toLowerCase() === "production"
  );
}

function isStagingRuntime(env: Record<string, string | undefined>): boolean {
  if (isProductionSignal(env)) return false;
  if (env.TRADEOS_ENVIRONMENT === "staging") return true;
  // Render staging service: RENDER is set by the platform; the
  // database ref check below still has to prove staging data plane.
  if (env.RENDER === "true") return true;
  // Vercel staging deploys as preview off the staging branch.
  return env.VERCEL_ENV === "preview" && env.VERCEL_GIT_COMMIT_REF === "staging";
}

function servingRevision(env: Record<string, string | undefined>): string | null {
  const candidate =
    env.RENDER_GIT_COMMIT ?? env.VERCEL_GIT_COMMIT_SHA ?? env.GIT_COMMIT_SHA;
  return candidate && /^[a-f0-9]{40}$/.test(candidate) ? candidate : null;
}

export function flagVerdicts(
  env: Record<string, string | undefined>
): Record<string, FlagVerdict> {
  const verdicts: Record<string, FlagVerdict> = {};
  for (const name of ATTESTED_FLAG_NAMES) {
    // Match runtime flag parsing (Athena trims + lowercases).
    verdicts[name] = env[name]?.trim().toLowerCase() === "true" ? "enabled" : "disabled";
  }
  for (const name of SCAFFOLDING_FLAG_NAMES) {
    verdicts[name] = "scaffolding-unwired";
  }
  return verdicts;
}

export function buildStagingAttestation(
  env: Record<string, string | undefined>,
  readiness: ReadinessPayload,
  now: Date = new Date()
): StagingAttestation {
  if (!isStagingRuntime(env)) {
    return { status: 404, body: { error: "Not found" } };
  }
  const projectRef = resolveDatabaseProjectRef(env as NodeJS.ProcessEnv);
  const commitSha = servingRevision(env);
  if (projectRef !== STAGING_SUPABASE_PROJECT_REF || !commitSha) {
    // Never echo the offending value: it may carry credentials.
    return { status: 503, body: { error: "Staging attestation unavailable" } };
  }
  const databaseReady =
    readiness.status === "ready" && readiness.checks.database.status === "ok";
  return {
    status: databaseReady ? 200 : 503,
    body: {
      status: databaseReady ? "attested" : "not_ready",
      commitSha,
      branch: env.RENDER_GIT_BRANCH ?? env.VERCEL_GIT_COMMIT_REF ?? null,
      database: {
        status: readiness.checks.database.status,
        projectRef,
        schema: readiness.checks.schema.status,
      },
      flags: flagVerdicts(env),
      scope: "staging_attestation_only",
      generatedAt: now.toISOString(),
    },
  };
}
