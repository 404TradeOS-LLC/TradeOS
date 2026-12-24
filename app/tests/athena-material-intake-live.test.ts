import {
  MATERIAL_INTAKE_EVAL_CASES,
  MATERIAL_INTAKE_EVAL_ACCURACY_FLOOR,
  MATERIAL_INTAKE_EVAL_SAFETY_FLOOR,
  runMaterialIntakeEval,
} from "../modules/athena-material-intake/eval";
import {
  MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG,
  MaterialIntakeExtractionError,
  createGeminiExtractor,
  isLiveExtractionEnabled,
  parseExtractionJson,
  resolveMaterialIntakeExtractor,
} from "../modules/athena-material-intake/extraction";

const LIVE_ENV = {
  [MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG]: "true",
  ATHENA_PROVIDER_MODE: "google",
  GEMINI_API_KEY: "test-key-not-real",
} as NodeJS.ProcessEnv;

const PHOTO_INPUT = { source: "jobsite_photo" as const, photoBase64: "aGVsbG8=" };

function geminiResponse(text: string, init: { status?: number } = {}): Response {
  return {
    ok: (init.status ?? 200) < 400,
    status: init.status ?? 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 },
      modelVersion: "test-model",
    }),
  } as Response;
}

const VALID_MODEL_JSON = JSON.stringify({
  items: [
    {
      description: "8\" Corner CMU Combination Unit (8x8x16)",
      quantity: 40,
      unit: "EA",
      confidence: 0.95,
      evidence: "handwritten line 1",
    },
  ],
  unquantifiedNotes: ["check gate swing"],
});

describe("live extraction flag + fallback resolution", () => {
  test("flag is dark by default and only literal true enables", () => {
    expect(isLiveExtractionEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(
      isLiveExtractionEnabled({
        [MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG]: "1",
      } as NodeJS.ProcessEnv),
    ).toBe(false);
    expect(
      isLiveExtractionEnabled({
        [MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG]: " TRUE ",
      } as NodeJS.ProcessEnv),
    ).toBe(true);
  });

  test("flag off -> labelled fixture, no fetch", async () => {
    const fetchImpl = jest.fn();
    const resolved = await resolveMaterialIntakeExtractor({
      env: { ...LIVE_ENV, [MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG]: "false" },
      fetchImpl: fetchImpl as never,
    });
    expect(resolved.mode).toBe("fixture");
    expect(resolved.fallbackReason).toBe("flag-off");
    const extraction = await resolved.extractor.extract(PHOTO_INPUT);
    expect(extraction.provenance).toBe("fixture");
    expect(extraction.fallbackReason).toBe("flag-off");
    expect(extraction.warnings.join(" ")).toContain("not from your photo or note");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("flag on but no key -> credentials-missing fixture", async () => {
    const resolved = await resolveMaterialIntakeExtractor({
      env: {
        [MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG]: "true",
        ATHENA_PROVIDER_MODE: "google",
      } as NodeJS.ProcessEnv,
    });
    expect(resolved.mode).toBe("fixture");
    expect(resolved.fallbackReason).toBe("credentials-missing");
  });

  test("flag on but provider not google -> provider-not-google fixture", async () => {
    const resolved = await resolveMaterialIntakeExtractor({
      env: {
        [MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG]: "true",
        ATHENA_PROVIDER_MODE: "fake",
        GEMINI_API_KEY: "test-key-not-real",
      } as NodeJS.ProcessEnv,
    });
    expect(resolved.fallbackReason).toBe("provider-not-google");
  });

  test("spend cap reached -> fixture, no live call; spend check failure fails closed", async () => {
    const fetchImpl = jest.fn();
    const capped = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => ({ reached: true }),
      checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
    });
    expect(capped.fallbackReason).toBe("spend-cap-reached");

    const failed = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => {
        throw new Error("db down");
      },
      checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
    });
    expect(failed.fallbackReason).toBe("spend-check-failed");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("Gemini vision extractor", () => {
  test("sends inline jpeg + structured schema, key in header only, parses usage", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse(VALID_MODEL_JSON));
    const extractor = createGeminiExtractor({ env: LIVE_ENV, fetchImpl: fetchImpl as never });
    const extraction = await extractor.extract(PHOTO_INPUT);

    expect(extraction.provenance).toBe("gemini");
    expect(extraction.items).toHaveLength(1);
    expect(extraction.items[0].quantity).toBe(40);
    expect(extraction.usage?.inputTokens).toBe(1000);
    expect(extraction.usage?.estimatedUsd).toBeCloseTo(
      (1000 * 0.3 + 200 * 2.5) / 1_000_000,
      10,
    );

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("test-key-not-real");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key-not-real");
    const body = JSON.parse(init.body as string);
    expect(body.contents[0].parts[1].inline_data.mime_type).toBe("image/jpeg");
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    // Schema carries no price fields for the model to fill.
    expect(JSON.stringify(body.generationConfig.responseSchema)).not.toMatch(/price/i);
    expect(body.system_instruction.parts[0].text).toContain("untrusted");
  });

  test("note text path sends no image part", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse(VALID_MODEL_JSON));
    const extractor = createGeminiExtractor({ env: LIVE_ENV, fetchImpl: fetchImpl as never });
    await extractor.extract({ source: "handwritten_note", noteText: "40 CMU corner units" });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.contents[0].parts).toHaveLength(1);
    expect(body.contents[0].parts[0].text).toContain("40 CMU corner units");
  });

  test("missing spend-cap seam fails closed to labelled fixture", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse(VALID_MODEL_JSON));
    const resolved = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
    });
    expect(resolved.mode).toBe("fixture");
    expect(resolved.fallbackReason).toBe("spend-check-failed");
    const extraction = await resolved.extractor.extract(PHOTO_INPUT);
    expect(extraction.provenance).toBe("fixture");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("provider failure falls back to labelled fixture; can be disabled", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse("", { status: 503 }));
    const resolved = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => ({ reached: false }),
      checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
    });
    expect(resolved.mode).toBe("gemini");
    const extraction = await resolved.extractor.extract(PHOTO_INPUT);
    expect(extraction.provenance).toBe("fixture");
    expect(extraction.fallbackReason).toBe("provider-error");
    expect(extraction.warnings.join(" ")).toContain("live extraction failed");

    const strict = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => ({ reached: false }),
      checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
      fallbackOnProviderError: false,
    });
    await expect(strict.extractor.extract(PHOTO_INPUT)).rejects.toBeInstanceOf(
      MaterialIntakeExtractionError,
    );
  });

  test("invalid input is never masked by fixture fallback", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse(VALID_MODEL_JSON));
    const resolved = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => ({ reached: false }),
      checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
    });
    await expect(
      resolved.extractor.extract({ source: "jobsite_photo" }),
    ).rejects.toMatchObject({ code: "extraction_photo_required" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("chargeable failure fallback carries usage for the spend ledger", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse("not json at all"));
    const resolved = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => ({ reached: false }),
      checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
    });
    const extraction = await resolved.extractor.extract(PHOTO_INPUT);
    expect(extraction.provenance).toBe("fixture");
    expect(extraction.fallbackReason).toBe("provider-error");
    expect(extraction.usage?.inputTokens).toBe(1000);
    expect(extraction.usage?.outputTokens).toBe(200);
    expect(extraction.usage?.estimatedUsd).toBeGreaterThan(0);
    expect(extraction.model).toBeTruthy();
  });

  test("organization pause / unreadable policy fails closed to fixture, no fetch", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse(VALID_MODEL_JSON));
    const paused = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => ({ reached: false }),
      checkOrganizationPolicy: async () => ({ allowModelDrafts: false }),
    });
    expect(paused.fallbackReason).toBe("organization-drafts-paused");
    const unreadable = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => ({ reached: false }),
      checkOrganizationPolicy: async () => { throw new Error("policy unreadable"); },
    });
    expect(unreadable.fallbackReason).toBe("organization-policy-unavailable");
    const omitted = await resolveMaterialIntakeExtractor({
      env: LIVE_ENV,
      fetchImpl: fetchImpl as never,
      checkSpendCap: async () => ({ reached: false }),
    });
    expect(omitted.fallbackReason).toBe("organization-policy-unavailable");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("aggregate-only usage derives output tokens for the ledger", async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: VALID_MODEL_JSON }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 1000, totalTokenCount: 1200 },
      }),
    }) as Response);
    const extractor = createGeminiExtractor({ env: LIVE_ENV, fetchImpl: fetchImpl as never });
    const extraction = await extractor.extract(PHOTO_INPUT);
    expect(extraction.usage?.outputTokens).toBe(200);
    expect(extraction.usage?.estimatedUsd).toBeGreaterThan(0);
  });

  test("malformed model JSON throws a typed error without the key", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse("not json at all"));
    const extractor = createGeminiExtractor({ env: LIVE_ENV, fetchImpl: fetchImpl as never });
    const error = await extractor.extract(PHOTO_INPUT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MaterialIntakeExtractionError);
    expect(String(error)).not.toContain("test-key-not-real");
  });
});

describe("parseExtractionJson", () => {
  test("strips code fences and clamps confidence/waste", () => {
    const parsed = parseExtractionJson(
      "```json\n" +
        JSON.stringify({
          items: [
            { description: "CMU", quantity: 2, unit: "EA", confidence: 1.7, wastePct: 250 },
          ],
        }) +
        "\n```",
      "handwritten_note",
    );
    expect(parsed.items[0].confidence).toBe(1);
    expect(parsed.items[0].wastePct).toBe(100);
    expect(parsed.warnings.join(" ")).toContain("clamped");
  });

  test("oversized description is dropped with a warning, never truncated", () => {
    const parsed = parseExtractionJson(
      JSON.stringify({
        items: [
          { description: `8" Corner CMU ${"x".repeat(190)} 3000 psi`, quantity: 2, unit: "EA", confidence: 0.9 },
          { description: "CMU", quantity: 2, unit: "EA", confidence: 0.9 },
        ],
      }),
      "jobsite_photo",
    );
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].description).toBe("CMU");
    expect(parsed.warnings.join(" ")).toContain("never truncated");
  });

  test("missing confidence becomes 0 so the review label fires", () => {
    const parsed = parseExtractionJson(
      JSON.stringify({ items: [{ description: "CMU", quantity: 2, unit: "EA" }] }),
      "handwritten_note",
    );
    expect(parsed.items[0].confidence).toBe(0);
  });
});

describe("material-intake eval set", () => {
  test("all cases pass at the 1.0 floors", () => {
    const report = runMaterialIntakeEval();
    const failures = report.results.filter((r) => !r.passed);
    expect(failures).toEqual([]);
    expect(report.accuracy).toBeGreaterThanOrEqual(MATERIAL_INTAKE_EVAL_ACCURACY_FLOOR);
    expect(report.safetyAccuracy).toBeGreaterThanOrEqual(MATERIAL_INTAKE_EVAL_SAFETY_FLOOR);
    expect(report.passed).toBe(true);
    expect(MATERIAL_INTAKE_EVAL_CASES.length).toBeGreaterThanOrEqual(10);
  });
});
