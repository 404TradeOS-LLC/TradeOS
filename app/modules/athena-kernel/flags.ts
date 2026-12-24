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

export function isAthenaFormulaRegistryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAthenaFlags(env).formulaRegistryEnabled;
}

/**
 * Feature flags passed to tool discovery/execution. Dark tools are
 * registered but undiscoverable/dispatch-blocked while their env flag
 * is off, because the required flag is absent.
 */
export function athenaToolFeatureFlags(env: NodeJS.ProcessEnv = process.env): string[] {
  const flags: string[] = [];
  if (isAthenaWebResearchEnabled(env)) flags.push(ATHENA_WEB_RESEARCH_TOOL_FLAG);
  if (isAthenaFormulaRegistryEnabled(env)) flags.push("athena-formula-registry");
}
