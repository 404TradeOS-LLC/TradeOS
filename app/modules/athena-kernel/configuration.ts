// A1 ships dark by default (docs/athena/roadmap/A1-ai-kernel-implementation-plan.md
// "Feature Flags"). Every flag is re-read from process.env on each call
// (no module-level caching) so tests can toggle behavior per request
// without reloading modules.
export type AthenaProviderMode = "fake" | "disabled" | "google";

export interface AthenaFeatureFlags {
  kernelEnabled: boolean;
  providerMode: AthenaProviderMode;
  draftResponsesEnabled: boolean;
  telemetryEnabled: boolean;
  costTrackingEnabled: boolean;
  routerPlannerEnabled: boolean;
  actionEngineEnabled: boolean;
  observabilityEnabled: boolean;
  webResearchEnabled: boolean;
  confirmationPolicyEnabled: boolean;
  formulaRegistryEnabled: boolean;
  trustRailEnabled: boolean;
}

function parseBooleanFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.trim().toLowerCase() === "true";
}

function parseProviderMode(env: NodeJS.ProcessEnv): AthenaProviderMode {
  const mode = env.ATHENA_PROVIDER_MODE;
  return mode === "fake" || mode === "google" ? mode : "disabled";
}

export function getAthenaFlags(env: NodeJS.ProcessEnv = process.env): AthenaFeatureFlags {
  return {
    kernelEnabled: parseBooleanFlag(env.ATHENA_KERNEL_ENABLED, false),
    providerMode: parseProviderMode(env),
    draftResponsesEnabled: parseBooleanFlag(env.ATHENA_DRAFT_RESPONSES_ENABLED, false),
    telemetryEnabled: parseBooleanFlag(env.ATHENA_TELEMETRY_ENABLED, true),
    costTrackingEnabled: parseBooleanFlag(env.ATHENA_COST_TRACKING_ENABLED, true),
    // A5 dark-by-default flag (docs/athena/roadmap/A5-router-planner-implementation-plan.md).
    // Independent of kernelEnabled: the live HTTP path is already gated by
    // kernelEnabled, so this only controls whether that already-gated path
    // uses A5's router/planner/live-context orchestration or A1's original
    // routing/planning stand-ins.
    routerPlannerEnabled: parseBooleanFlag(env.ATHENA_ROUTER_PLANNER_ENABLED, false),
    // A6 dark-by-default flag (docs/athena/roadmap/A6-action-engine-implementation-plan.md).
    // Independent of routerPlannerEnabled and kernelEnabled: the tool_call
    // step loop below is only reachable at all when routerPlannerEnabled is
    // true, so this only controls whether that already-gated loop actually
    // invokes the Action Engine (executeAthenaAction()) for an eligible step
    // or preserves A5's exact dormant behavior (classify/authorize, never
    // execute). Enabling this flag never enables routerPlannerEnabled or
    // kernelEnabled on its own.
    actionEngineEnabled: parseBooleanFlag(env.ATHENA_ACTION_ENGINE_ENABLED, false),
    // A10 dark-by-default flag (docs/athena/roadmap/
    // A10-observability-implementation-plan.md). Independent of every flag
    // above: observability only reads already-persisted C011 telemetry, so
    // it works whether or not the kernel itself is currently enabled. It
    // ships dark by default anyway, matching every prior Athena milestone's
    // rollout posture, and so an operator dashboard is never reachable
    // before it has been explicitly turned on for a deployment.
    observabilityEnabled: parseBooleanFlag(env.ATHENA_OBSERVABILITY_ENABLED, false),
    // Web-research Slice S-A kill switch (approved design Dec 23, 2026).
    // Default OFF, true-only parsing like every dark flag above. S-A ships
    // policy only — no grounding call exists yet — and even once S-B lands,
    // this flag alone never enables research: the per-org opt-in
    // (organizationPolicy.allowWebResearch, default OFF), a corpus miss, and
    // the D4 sub-budget must also pass (webResearchPolicy.ts). Do not set
    // this in production until staging evidence + eval floor 1.0 pass.
    webResearchEnabled: parseBooleanFlag(env.ATHENA_WEB_RESEARCH_ENABLED, false),
    // Audit finding 14 (Dec 27, 2026): tool confirmationPolicy
    // ("never"|"contextual"|"always") was registry-validated but consulted
    // by no text-channel gate, and every registered tool is risk "low", so
    // the risk gate alone never required approval. This flag wires the
    // declared policy into the permission/action-engine/dispatcher gates.
    // It ships OFF and must stay off by default: Athena is armed with no
    // approval step (founder decision, Dec 4, 2026), and with this flag
    // unset every gate returns exactly its pre-wiring decision. Only an
    // explicit ATHENA_CONFIRMATION_POLICY_ENABLED=true makes a
    // contextual/always tool require a verified approval. Enabling it is
    // a founder decision, not an operator toggle to flip casually.
    confirmationPolicyEnabled: parseBooleanFlag(env.ATHENA_CONFIRMATION_POLICY_ENABLED, false),
    // Formula-registry wiring kill switch (31 definitions approved by
    // Billy 2026-12-24; wiring prep Dec 24, dark). Default OFF. Even
    // when ON, computation also requires ask-first confirmed inputs
    // (formula-registry/evaluation.ts); the tool is registered and
    // planner-routed (Dec 26) but undiscoverable while this is off.
    // Do not set in
    // production before that proof.
    formulaRegistryEnabled: parseBooleanFlag(env.ATHENA_FORMULA_REGISTRY_ENABLED, false),
    // Athena Workspace trust rail (Figma 289:2 right rail: CONTEXT USED /
    // TRUST / NOT IN THIS RESPONSE), Dec 29 2026 gap P2. Default OFF.
    // Display-only: the rail renders existing response metadata
    // (contextUsed, draftEvidence, claim states) and enables no tool,
    // send, or write. While off, the workspace keeps its two-column
    // layout with Context used in the left rail exactly as before.
    trustRailEnabled: parseBooleanFlag(env.ATHENA_TRUST_RAIL_ENABLED, false),
  };
}

export const ATHENA_DAILY_SPEND_CAP_ENV_VAR = "ATHENA_DAILY_SPEND_CAP_USD";
export const ATHENA_DEFAULT_DAILY_SPEND_CAP_USD = 1;

export function parseDailySpendCapUsd(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[ATHENA_DAILY_SPEND_CAP_ENV_VAR];
  if (raw === undefined || raw.trim() === "") return ATHENA_DEFAULT_DAILY_SPEND_CAP_USD;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return ATHENA_DEFAULT_DAILY_SPEND_CAP_USD;
  return parsed;
}

export type AthenaMonthlySpendConfiguration =
  | { state: "unconfigured" }
  | { state: "invalid" }
  | { state: "configured"; capUsd: number };

function resolveMonthlySpend(env: NodeJS.ProcessEnv): AthenaMonthlySpendConfiguration {
  const raw = env.ATHENA_MONTHLY_SPEND_CAP_USD?.trim();
  if (!raw) return { state: "unconfigured" };

  const capUsd = Number(raw);
  if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(capUsd)) return { state: "invalid" };
  return { state: "configured", capUsd };
}

export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";

export function resolveGeminiModel(env: NodeJS.ProcessEnv): string {
  return env.ATHENA_GEMINI_MODEL?.trim() || GEMINI_DEFAULT_MODEL;
}

type DisabledProviderReason = "provider-disabled" | "provider-credentials-missing";

export type AthenaProviderConfiguration =
  | { mode: "fake" }
  | { mode: "google"; model: string }
  | { mode: "disabled"; reason: DisabledProviderReason };

export function resolveAthenaProviderConfiguration(env: NodeJS.ProcessEnv): AthenaProviderConfiguration {
  switch (parseProviderMode(env)) {
    case "fake":
      return { mode: "fake" };
    case "google":
      return env.GEMINI_API_KEY?.trim()
        ? { mode: "google", model: resolveGeminiModel(env) }
        : { mode: "disabled", reason: "provider-credentials-missing" };
    case "disabled":
      return { mode: "disabled", reason: "provider-disabled" };
  }
}

export type AthenaDraftCapability =
  | { state: "restricted"; reason: "kernel-disabled" | "drafts-disabled" | "daily-spend-disabled" | "monthly-spend-disabled" }
  | { state: "unavailable"; reason: "provider-disabled" }
  | { state: "unconfigured"; reason: "provider-credentials-missing" }
  | { state: "effective"; provider: "fake" | "google" };

export interface AthenaDeploymentConfiguration {
  version: 1;
  flags: AthenaFeatureFlags;
  dailySpendCapUsd: number;
  monthlySpend: AthenaMonthlySpendConfiguration;
  provider: AthenaProviderConfiguration;
  draftCapability: AthenaDraftCapability;
}

// Deployment configuration alone cannot establish provider health, tenant
// authorization, or whether an organization's recorded spend reached the cap.
export function resolveAthenaConfiguration(env: NodeJS.ProcessEnv = process.env): AthenaDeploymentConfiguration {
  const flags = getAthenaFlags(env);
  const dailySpendCapUsd = parseDailySpendCapUsd(env);
  const monthlySpend = resolveMonthlySpend(env);
  const provider = resolveAthenaProviderConfiguration(env);
  return {
    version: 1,
    flags,
    dailySpendCapUsd,
    monthlySpend,
    provider,
    draftCapability: resolveDraftCapability(flags, dailySpendCapUsd, monthlySpend, provider),
  };
}

function resolveDraftCapability(
  flags: AthenaFeatureFlags,
  dailySpendCapUsd: number,
  monthlySpend: AthenaMonthlySpendConfiguration,
  provider: AthenaProviderConfiguration,
): AthenaDraftCapability {
  if (!flags.kernelEnabled) return { state: "restricted", reason: "kernel-disabled" };
  if (!flags.draftResponsesEnabled) return { state: "restricted", reason: "drafts-disabled" };
  if (provider.mode === "disabled") {
    return provider.reason === "provider-credentials-missing"
      ? { state: "unconfigured", reason: provider.reason }
      : { state: "unavailable", reason: provider.reason };
  }
  if (provider.mode === "google" && dailySpendCapUsd === 0) {
    return { state: "restricted", reason: "daily-spend-disabled" };
  }
  if (provider.mode === "google" &&
      (monthlySpend.state === "invalid" || (monthlySpend.state === "configured" && monthlySpend.capUsd === 0))) {
    return { state: "restricted", reason: "monthly-spend-disabled" };
  }
  return { state: "effective", provider: provider.mode };
}
