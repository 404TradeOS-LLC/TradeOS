import { getAthenaFlags, isAthenaKernelEnabled, isAthenaTrustRailEnabled } from "../modules/athena-kernel/flags";

describe("athena kernel feature flags", () => {
  it("ships dark by default: kernel disabled, provider disabled, draft responses disabled", () => {
    const flags = getAthenaFlags({} as NodeJS.ProcessEnv);
    expect(flags.kernelEnabled).toBe(false);
    expect(flags.providerMode).toBe("disabled");
    expect(flags.draftResponsesEnabled).toBe(false);
  });

  it("defaults telemetry and cost tracking to enabled (metadata-only, not a business behavior gate)", () => {
    const flags = getAthenaFlags({} as NodeJS.ProcessEnv);
    expect(flags.telemetryEnabled).toBe(true);
    expect(flags.costTrackingEnabled).toBe(true);
  });

  it("only the literal string 'true' enables a boolean flag", () => {
    expect(getAthenaFlags({ ATHENA_KERNEL_ENABLED: "1" } as NodeJS.ProcessEnv).kernelEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_KERNEL_ENABLED: "TRUE" } as NodeJS.ProcessEnv).kernelEnabled).toBe(true);
    expect(getAthenaFlags({ ATHENA_KERNEL_ENABLED: "true" } as NodeJS.ProcessEnv).kernelEnabled).toBe(true);
  });

  it("only 'fake' selects the fake provider; every other value stays disabled", () => {
    expect(getAthenaFlags({ ATHENA_PROVIDER_MODE: "fake" } as NodeJS.ProcessEnv).providerMode).toBe("fake");
    expect(getAthenaFlags({ ATHENA_PROVIDER_MODE: "production" } as NodeJS.ProcessEnv).providerMode).toBe("disabled");
    expect(getAthenaFlags({ ATHENA_PROVIDER_MODE: "" } as NodeJS.ProcessEnv).providerMode).toBe("disabled");
  });

  it("'google' selects the Gemini provider; a missing key still fails closed at resolution time", () => {
    expect(getAthenaFlags({ ATHENA_PROVIDER_MODE: "google" } as NodeJS.ProcessEnv).providerMode).toBe("google");
    expect(getAthenaFlags({ ATHENA_PROVIDER_MODE: "GOOGLE" } as NodeJS.ProcessEnv).providerMode).toBe("disabled");
  });

  it("isAthenaKernelEnabled mirrors getAthenaFlags().kernelEnabled", () => {
    expect(isAthenaKernelEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isAthenaKernelEnabled({ ATHENA_KERNEL_ENABLED: "true" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("routerPlannerEnabled defaults to false and is independent of kernelEnabled", () => {
    expect(getAthenaFlags({} as NodeJS.ProcessEnv).routerPlannerEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_KERNEL_ENABLED: "true" } as NodeJS.ProcessEnv).routerPlannerEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_ROUTER_PLANNER_ENABLED: "true" } as NodeJS.ProcessEnv).routerPlannerEnabled).toBe(true);
    expect(getAthenaFlags({ ATHENA_ROUTER_PLANNER_ENABLED: "1" } as NodeJS.ProcessEnv).routerPlannerEnabled).toBe(false);
  });

  it("actionEngineEnabled defaults to false and is independent of kernelEnabled and routerPlannerEnabled", () => {
    expect(getAthenaFlags({} as NodeJS.ProcessEnv).actionEngineEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_KERNEL_ENABLED: "true", ATHENA_ROUTER_PLANNER_ENABLED: "true" } as NodeJS.ProcessEnv).actionEngineEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_ACTION_ENGINE_ENABLED: "true" } as NodeJS.ProcessEnv).actionEngineEnabled).toBe(true);
    expect(getAthenaFlags({ ATHENA_ACTION_ENGINE_ENABLED: "true" } as NodeJS.ProcessEnv).routerPlannerEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_ACTION_ENGINE_ENABLED: "1" } as NodeJS.ProcessEnv).actionEngineEnabled).toBe(false);
  });

  // Audit finding 14: confirmation gating ships OFF so the armed
  // no-approval posture (founder, Dec 4 2026) is the default.
  it("confirmationPolicyEnabled defaults to false and only literal 'true' enables it", () => {
    expect(getAthenaFlags({} as NodeJS.ProcessEnv).confirmationPolicyEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_CONFIRMATION_POLICY_ENABLED: "1" } as NodeJS.ProcessEnv).confirmationPolicyEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_CONFIRMATION_POLICY_ENABLED: "false" } as NodeJS.ProcessEnv).confirmationPolicyEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_CONFIRMATION_POLICY_ENABLED: "true" } as NodeJS.ProcessEnv).confirmationPolicyEnabled).toBe(true);
    expect(getAthenaFlags({ ATHENA_KERNEL_ENABLED: "true", ATHENA_ACTION_ENGINE_ENABLED: "true" } as NodeJS.ProcessEnv).confirmationPolicyEnabled).toBe(false);
  });
  // Trust rail (Figma 289:2) ships dark: display-only over existing
  // response metadata, independent of the kernel flag.
  it("trustRailEnabled defaults to false and only literal 'true' enables it", () => {
    expect(getAthenaFlags({} as NodeJS.ProcessEnv).trustRailEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_KERNEL_ENABLED: "true" } as NodeJS.ProcessEnv).trustRailEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_TRUST_RAIL_ENABLED: "1" } as NodeJS.ProcessEnv).trustRailEnabled).toBe(false);
    expect(getAthenaFlags({ ATHENA_TRUST_RAIL_ENABLED: "true" } as NodeJS.ProcessEnv).trustRailEnabled).toBe(true);
    expect(isAthenaTrustRailEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isAthenaTrustRailEnabled({ ATHENA_TRUST_RAIL_ENABLED: "true" } as NodeJS.ProcessEnv)).toBe(true);
  });

});
