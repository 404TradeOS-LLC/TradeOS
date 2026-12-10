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

  it.each([
    [undefined, { state: "unconfigured" }],
    ["2.50", { state: "configured", capUsd: 2.5 }],
    ["0", { state: "configured", capUsd: 0 }],
    ["-5", { state: "invalid" }],
    ["1e999", { state: "invalid" }],
  ])("validates monthly Gemini budget %s at the deployment boundary", (raw, expected) => {
    const effective = resolveAthenaConfiguration({
      ...googleDrafts, GEMINI_API_KEY: "test", ATHENA_MONTHLY_SPEND_CAP_USD: raw,
    });
    expect(effective).toMatchObject({ monthlySpend: expected });
    if (raw === "0" || expected.state === "invalid") {
      expect(effective.draftCapability).toEqual({ state: "restricted", reason: "monthly-spend-disabled" });
    }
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

  it("resolves the configured Gemini model into the internal provider configuration", () => {
    const env = { ...googleDrafts, GEMINI_API_KEY: "test", ATHENA_GEMINI_MODEL: " gemini-configured-model " };
    expect(resolveAthenaConfiguration(env)).toMatchObject({
      provider: { mode: "google", model: "gemini-configured-model" },
      draftCapability: { state: "effective", provider: "google" },
    });
    expect(resolveAthenaConfiguration({ ...env, ATHENA_GEMINI_MODEL: " " })).toMatchObject({
      provider: { mode: "google", model: "gemini-3.5-flash-lite" },
    });
  });

  it("resolves an actual disabled adapter when configured Google credentials are blank", () => {
    expect(resolveAthenaConfiguration({ ...googleDrafts, GEMINI_API_KEY: " " })).toMatchObject({
      provider: { mode: "disabled", reason: "provider-credentials-missing" },
      draftCapability: { state: "unconfigured", reason: "provider-credentials-missing" },
    });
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
