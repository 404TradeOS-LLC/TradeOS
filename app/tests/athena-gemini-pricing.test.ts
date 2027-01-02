import { estimateGeminiUsd, geminiPriceForModel } from "../modules/athena-kernel/geminiPricing";

describe("model-aware Gemini spend estimator", () => {
  it("prices the default Flash-Lite at audit rates", () => {
    expect(estimateGeminiUsd("gemini-3.5-flash-lite", 1_000_000, 1_000_000)).toBeCloseTo(2.8);
  });
  it("prices silently-routed gemini-3.5-flash as 3.6 Flash, not lite", () => {
    expect(geminiPriceForModel("gemini-3.5-flash")).toMatchObject({ billedAs: "gemini-3.6-flash", known: true });
    expect(estimateGeminiUsd("gemini-3.5-flash", 1_000_000, 1_000_000)).toBeCloseTo(9.0);
  });
  it("unknown model fails closed at conservative guard bound", () => {
    expect(geminiPriceForModel("gemini-9-ultra")).toMatchObject({ known: false });
    expect(estimateGeminiUsd("gemini-9-ultra", 1_000_000, 0)).toBeGreaterThan(
      estimateGeminiUsd("gemini-3.5-flash", 1_000_000, 0)! * 5,
    );
  });
  it("missing usage stays undefined", () => {
    expect(estimateGeminiUsd("gemini-3.5-flash-lite", undefined, 10)).toBeUndefined();
  });
});
