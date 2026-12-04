import { resolveAthenaConfiguration } from "../modules/athena-kernel/configuration";
import { getAthenaFlags } from "../modules/athena-kernel/flags";
import { parseDailySpendCapUsd } from "../modules/athena-kernel/spendCap";

describe("Athena deployment configuration", () => {
  const googleDrafts = {
    ATHENA_KERNEL_ENABLED: "true",
    ATHENA_DRAFT_RESPONSES_ENABLED: "true",
    ATHENA_PROVIDER_MODE: "google",
  };

  it("defaults to a restricted kernel and a one-dollar daily circuit breaker", () => {
    const effective = resolveAthenaConfiguration({});
    expect(effective.version).toBe(1);
    expect(effective.flags).toEqual(getAthenaFlags({}));
    expect(effective.dailySpendCapUsd).toBe(1);
    expect(effective.draftCapability).toEqual({ state: "restricted", reason: "kernel-disabled" });
  });

  it("requires configuration for Google drafts and keeps credentials out of the result", () => {
    expect(resolveAthenaConfiguration(googleDrafts).draftCapability).toEqual({
      state: "unconfigured", reason: "provider-credentials-missing",
    });
    const effective = resolveAthenaConfiguration({ ...googleDrafts, GEMINI_API_KEY: "server-only-test-value" });
    expect(effective.draftCapability).toEqual({ state: "effective", provider: "google" });
    expect(JSON.stringify(effective)).not.toContain("server-only-test-value");
  });

  it.each(["OpenAI", "Anthropic", "disabled", ""])("fails closed on provider mode %j", (mode) => {
    expect(resolveAthenaConfiguration({ ...googleDrafts, ATHENA_PROVIDER_MODE: mode }).draftCapability)
      .toEqual({ state: "unavailable", reason: "provider-disabled" });
  });

  it("distinguishes the draft rollout switch from provider configuration", () => {
    expect(resolveAthenaConfiguration({ ...googleDrafts, ATHENA_DRAFT_RESPONSES_ENABLED: "false" }).draftCapability)
      .toEqual({ state: "restricted", reason: "drafts-disabled" });
  });

  it("preserves the real-provider kill switch and allows the fake adapter at zero spend", () => {
    const env = { ...googleDrafts, GEMINI_API_KEY: "test", ATHENA_DAILY_SPEND_CAP_USD: "0" };
    expect(parseDailySpendCapUsd(env)).toBe(0);
    expect(resolveAthenaConfiguration(env).draftCapability)
      .toEqual({ state: "restricted", reason: "daily-spend-disabled" });
    expect(resolveAthenaConfiguration({ ...env, ATHENA_PROVIDER_MODE: "fake" }).draftCapability)
      .toEqual({ state: "effective", provider: "fake" });
  });

  it.each([["-2", 1], ["Infinity", 1], ["", 1], ["2.5", 2.5]])(
    "uses the same daily spend cap as the runtime for %j", (value, expected) => {
      const env = { ATHENA_DAILY_SPEND_CAP_USD: value };
      expect(resolveAthenaConfiguration(env).dailySpendCapUsd).toBe(expected);
      expect(parseDailySpendCapUsd(env)).toBe(expected);
    },
  );
});
