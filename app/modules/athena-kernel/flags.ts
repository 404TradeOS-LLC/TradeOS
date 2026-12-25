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

/** Tool-registry feature flag gating the web-research tool (Slice S-C). */
export const ATHENA_WEB_RESEARCH_TOOL_FLAG = "athena-web-research";

/**
 * Feature flags passed to tool discovery/execution. The web-research tool
 * is registered dark: while ATHENA_WEB_RESEARCH_ENABLED is off its
 * required flag is absent, so discovery hides it and execution denies it.
 */
export function athenaToolFeatureFlags(env: NodeJS.ProcessEnv = process.env): string[] {
  return isAthenaWebResearchEnabled(env) ? [ATHENA_WEB_RESEARCH_TOOL_FLAG] : [];
}
