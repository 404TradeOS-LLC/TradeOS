import { getAthenaFlags } from "./configuration";

export { getAthenaFlags };
export type { AthenaFeatureFlags, AthenaProviderMode } from "./configuration";

export function isAthenaKernelEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAthenaFlags(env).kernelEnabled;
}

export function isAthenaObservabilityEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAthenaFlags(env).observabilityEnabled;
}

export function isAthenaWebResearchEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAthenaFlags(env).webResearchEnabled;
}

export function isAthenaConfirmationPolicyEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAthenaFlags(env).confirmationPolicyEnabled;
}

/** Tool-registry feature flag gating the web-research tool (Slice S-C). */
export const ATHENA_WEB_RESEARCH_TOOL_FLAG = "athena-web-research";

export function isAthenaTrustRailEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAthenaFlags(env).trustRailEnabled;
}

export function isAthenaFormulaRegistryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAthenaFlags(env).formulaRegistryEnabled;
}

/**
 * Tool-registry feature flags gating dark tools (web research S-C,
 * formula registry). ONE global env flag each (ATHENA_WEB_RESEARCH_ENABLED
 * / ATHENA_FORMULA_REGISTRY_ENABLED, both default OFF; formula default
 * approved by Billy 2026-12-25, no per-org opt-in unlike web research);
 * the flag name is granted to discovery/dispatch only while its env flag
 * is on, so a registered dark tool is undiscoverable, dispatch-blocked,
 * and refuses. Rollback = flag off, no deploy.
 */
export const ATHENA_FORMULA_REGISTRY_FEATURE_FLAG = "athena-formula-registry";

/** Tool-registry flag gating Athena Crew Plan tools; granted only while
 *  ESTIMATE_CREW_PLAN_ENABLED is exactly "true" (same flag as the
 *  internal Crew Plan routes; staging on, production off). */
export const CREW_PLAN_TOOL_FLAG = "estimate-crew-plan";

export function athenaToolFeatureFlags(env: NodeJS.ProcessEnv = process.env): string[] {
  const flags: string[] = [];
  if (isAthenaWebResearchEnabled(env)) flags.push(ATHENA_WEB_RESEARCH_TOOL_FLAG);
  if (isAthenaFormulaRegistryEnabled(env)) flags.push(ATHENA_FORMULA_REGISTRY_FEATURE_FLAG);
  if (env.ESTIMATE_CREW_PLAN_ENABLED === "true") flags.push(CREW_PLAN_TOOL_FLAG);
  return flags;
}
