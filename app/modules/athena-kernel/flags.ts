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
