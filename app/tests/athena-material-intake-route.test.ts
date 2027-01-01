import { readFileSync } from "node:fs";
import { join } from "node:path";

// Route-slice coverage for Athena Q2 material intake: request schema,
// stored-photo resolution (#870), intake orchestration (spend seam +
// usage ledger), and the dark-flag / mount-order contract. DB and
// storage are injected fakes; no network, no model spend.

jest.mock("../db/client", () => ({
  prisma: { projectFile: { findFirst: jest.fn() } },
  basePrisma: {},
}));
jest.mock("../db/requestSession", () => ({
  runInDatabaseTransaction: async (_client: unknown, fn: () => Promise<unknown>) => fn(),
  runWithSessionActor: async (_actor: unknown, fn: () => Promise<unknown>) => fn(),
}));

import { athenaMaterialIntakeRequestSchema } from "../backend/controllers/athenaMaterialIntake.controller";
import { MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG } from "../modules/athena-material-intake/extraction";
import {
  runMaterialIntake,
  type MaterialIntakeUsageRecord,
} from "../modules/athena-material-intake/intake";
import {
  createSupabaseStoredObjectReader,
  isGeneratedProjectPhotoPath,
  resolveProjectPhotoForIntake,
  type ProjectPhotoFileRecord,
} from "../modules/athena-material-intake/storedPhoto";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const FILE_ID = "33333333-3333-4333-8333-333333333333";
const ACTOR = { orgId: ORG_ID, userId: "user-1" };
const STORAGE_PATH = `${PROJECT_ID}/44444444-4444-4444-8444-444444444444-jobsite.jpg`;
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

const LIVE_ENV = {
  [MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG]: "true",
  ATHENA_PROVIDER_MODE: "google",
  GEMINI_API_KEY: "test-key-not-real",
} as NodeJS.ProcessEnv;

function photoFile(overrides: Partial<ProjectPhotoFileRecord> = {}): ProjectPhotoFileRecord {
  return {
    id: FILE_ID,
    projectId: PROJECT_ID,
    fileType: "photo",
    fileName: "jobsite.jpg",
    storagePath: STORAGE_PATH,
    ...overrides,
  };
}

function geminiResponse(text: string): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 },
    }),
  } as Response;
}

const MODEL_JSON = JSON.stringify({
  items: [
    {
      description: "8\" Corner CMU Combination Unit (8x8x16)",
      quantity: 40,
      unit: "EA",
      confidence: 0.95,
      unitPrice: 999,
    },
  ],
  unquantifiedNotes: [],
});

describe("material-intake request schema", () => {
  test("accepts stored photo and note text shapes", () => {
    expect(
      athenaMaterialIntakeRequestSchema.parse({
        source: "jobsite_photo",
        projectId: PROJECT_ID,
        fileId: FILE_ID,
      }),
    ).toBeTruthy();
    expect(
      athenaMaterialIntakeRequestSchema.parse({
        source: "handwritten_note",
        noteText: "40 CMU",
      }),
    ).toBeTruthy();
    expect(
      athenaMaterialIntakeRequestSchema.parse({
        source: "handwritten_note",
        projectId: PROJECT_ID,
        fileId: FILE_ID,
      }),
    ).toBeTruthy();
  });

  test("rejects URLs, storage paths, partial photo refs, and mixed inputs", () => {
    // #870: no URL / path field exists in the contract at all.
    expect(() =>
      athenaMaterialIntakeRequestSchema.parse({
        source: "jobsite_photo",
        fileUrl: "https://example.com/photo.jpg",
      }),
    ).toThrow();
    expect(() =>
      athenaMaterialIntakeRequestSchema.parse({
        source: "jobsite_photo",
        storagePath: STORAGE_PATH,
      }),
    ).toThrow();
    expect(() =>
      athenaMaterialIntakeRequestSchema.parse({ source: "jobsite_photo", projectId: PROJECT_ID }),
    ).toThrow();
    expect(() =>
      athenaMaterialIntakeRequestSchema.parse({
        source: "handwritten_note",
        projectId: PROJECT_ID,
        fileId: FILE_ID,
        noteText: "both",
      }),
    ).toThrow();
    expect(() =>
      athenaMaterialIntakeRequestSchema.parse({ source: "handwritten_note" }),
    ).toThrow();
  });
});

describe("stored project-photo resolution (#870)", () => {
  const resolve = (
    file: ProjectPhotoFileRecord | null,
    readObject: (ref: { bucket: string; path: string }) => Promise<Uint8Array | null>,
  ) =>
    resolveProjectPhotoForIntake(
      ACTOR,
      { projectId: PROJECT_ID, fileId: FILE_ID, source: "jobsite_photo" },
      { findFile: async () => file, readObject },
    );

  test("reads by DB storagePath reference and returns base64 JPEG", async () => {
    const readObject = jest.fn(async () => JPEG_BYTES);
    const input = await resolve(photoFile(), readObject);
    expect(readObject).toHaveBeenCalledWith({ bucket: "project-files", path: STORAGE_PATH });
    expect(input.photoBase64).toBe(JPEG_BYTES.toString("base64"));
    expect(input.source).toBe("jobsite_photo");
  });

  test("legacy fileUrl-only row is refused, storage never read", async () => {
    const readObject = jest.fn(async () => JPEG_BYTES);
    await expect(resolve(photoFile({ storagePath: null }), readObject)).rejects.toMatchObject({
      code: "extraction_photo_legacy_url",
    });
    expect(readObject).not.toHaveBeenCalled();
  });

  test("foreign/missing file, non-photo, non-generated path, and non-JPEG are refused", async () => {
    const readObject = jest.fn(async () => JPEG_BYTES);
    await expect(resolve(null, readObject)).rejects.toMatchObject({
      code: "extraction_photo_not_found",
    });
    await expect(resolve(photoFile({ fileType: "document" }), readObject)).rejects.toMatchObject({
      code: "extraction_photo_not_photo",
    });
    await expect(
      resolve(photoFile({ storagePath: `${ORG_ID}/photo.jpg` }), readObject),
    ).rejects.toMatchObject({ code: "extraction_photo_path_invalid" });
    await expect(
      resolve(
        photoFile({
          storagePath: `${PROJECT_ID}/44444444-4444-4444-8444-444444444444-photo.png`,
        }),
        readObject,
      ),
    ).rejects.toMatchObject({ code: "extraction_photo_jpeg_only" });
    expect(readObject).not.toHaveBeenCalled();
  });

  test("invalid bytes and oversized photos are refused after read", async () => {
    await expect(
      resolve(photoFile(), async () => Buffer.from([1, 2, 3, 4])),
    ).rejects.toMatchObject({ code: "extraction_photo_bytes_invalid" });
    const big = Buffer.alloc(600_000, 0x11);
    big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff;
    big[big.length - 2] = 0xff; big[big.length - 1] = 0xd9;
    await expect(resolve(photoFile(), async () => big)).rejects.toMatchObject({
      code: "extraction_photo_too_large",
      // Actionable: states the ~0.5 MB budget and both workarounds.
      message: expect.stringMatching(/0\.5 MB.*smaller JPEG copy.*Note text/),
    });
    await expect(resolve(photoFile(), async () => null)).rejects.toMatchObject({
      code: "extraction_photo_not_found",
    });
  });

  test("generated-path pattern mirrors the web upload shape", () => {
    expect(isGeneratedProjectPhotoPath(PROJECT_ID, STORAGE_PATH)).toBe(true);
    expect(isGeneratedProjectPhotoPath(PROJECT_ID, `${PROJECT_ID}/../secret.jpg`)).toBe(false);
    expect(isGeneratedProjectPhotoPath("not-a-uuid", STORAGE_PATH)).toBe(false);
  });

  test("supabase reader pins origin/bucket, sends key in headers, caps type", async () => {
    const fetchImpl = jest.fn(async () =>
      new Response(JPEG_BYTES, { status: 200, headers: { "Content-Type": "image/jpeg" } }),
    );
    const reader = createSupabaseStoredObjectReader(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "test-server-secret",
      } as NodeJS.ProcessEnv,
      fetchImpl as never,
    );
    await expect(reader({ bucket: "project-files", path: STORAGE_PATH })).resolves.toEqual(
      JPEG_BYTES,
    );
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe(
      `https://example.supabase.co/storage/v1/object/authenticated/project-files/${STORAGE_PATH}`,
    );
    expect(url.toString()).not.toContain("test-server-secret");
    expect(init.redirect).toBe("error");

    // Wrong bucket / unconfigured / non-supabase origin never fetch.
    await expect(reader({ bucket: "other", path: STORAGE_PATH })).resolves.toBeNull();
    const unconfigured = createSupabaseStoredObjectReader({} as NodeJS.ProcessEnv, fetchImpl as never);
    await expect(unconfigured({ bucket: "project-files", path: STORAGE_PATH })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("runMaterialIntake orchestration", () => {
  const baseDeps = {
    resolvePhoto: async () => ({
      source: "jobsite_photo" as const,
      photoBase64: JPEG_BYTES.toString("base64"),
    }),
  };

  test("live flag off -> labelled fixture draft, no fetch, no ledger write", async () => {
    const fetchImpl = jest.fn();
    const settleUsage = jest.fn(async () => undefined);
    const result = await runMaterialIntake(
      ACTOR,
      { source: "jobsite_photo", projectId: PROJECT_ID, fileId: FILE_ID },
      {
        ...baseDeps,
        env: { ...LIVE_ENV, [MATERIAL_INTAKE_LIVE_EXTRACTION_FLAG]: "false" },
        fetchImpl: fetchImpl as never,
        reserveSpend: async () => ({ reached: false }),
        checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
        settleUsage,
      },
    );
    expect(result.draft.provenance).toBe("fixture");
    expect(result.draft.fallbackReason).toBe("flag-off");
    expect(result.draft.requiresReview).toBe(true);
    expect(result.draft.customerFacing).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(settleUsage).not.toHaveBeenCalled();
  });

  test("live extraction records usage to the ledger and drops model prices", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse(MODEL_JSON));
    const settleUsage = jest.fn(async (_record: MaterialIntakeUsageRecord) => undefined);
    const result = await runMaterialIntake(
      ACTOR,
      { source: "handwritten_note", noteText: "40 corner CMU" },
      {
        ...baseDeps,
        env: LIVE_ENV,
        fetchImpl: fetchImpl as never,
        reserveSpend: async () => ({ reached: false }),
        checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
        settleUsage,
      },
    );
    expect(result.draft.provenance).toBe("gemini");
    expect(result.draft.warnings.join(" ")).toContain("pricing comes from Costbook only");
    expect(result.draft.lines[0].unitPrice).not.toBe(999);
    expect(settleUsage).toHaveBeenCalledTimes(1);
    expect(settleUsage.mock.calls[0][0]).toMatchObject({
      orgId: ORG_ID,
      userId: ACTOR.userId,
      source: "handwritten_note",
      inputTokens: 1000,
      outputTokens: 200,
    });
    expect(settleUsage.mock.calls[0][0].estimatedUsd).toBeGreaterThan(0);
  });

  test("spend cap reached -> labelled fixture, no live call", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse(MODEL_JSON));
    const result = await runMaterialIntake(
      ACTOR,
      { source: "handwritten_note", noteText: "40 corner CMU" },
      {
        ...baseDeps,
        env: LIVE_ENV,
        fetchImpl: fetchImpl as never,
        reserveSpend: async () => ({ reached: true }),
        checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
        settleUsage: async () => undefined,
      },
    );
    expect(result.draft.provenance).toBe("fixture");
    expect(result.draft.fallbackReason).toBe("spend-cap-reached");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // Audit OPS-3: with an atomic reservation seam, two concurrent
  // extractions cannot both pass the cap — the loser falls back to
  // the labelled fixture and never calls the provider.
  test("concurrent extractions: only the reservation holder calls the provider", async () => {
    let reservationsLeft = 1;
    const reserveSpend = jest.fn(async () =>
      reservationsLeft-- > 0
        ? { reached: false, reservationId: "reservation-1" }
        : { reached: true },
    );
    const fetchImpl = jest.fn(async () => geminiResponse(MODEL_JSON));
    const settleUsage = jest.fn(async (_record: MaterialIntakeUsageRecord) => undefined);
    const run = () =>
      runMaterialIntake(
        ACTOR,
        { source: "handwritten_note", noteText: "40 corner CMU" },
        {
          ...baseDeps,
          env: LIVE_ENV,
          fetchImpl: fetchImpl as never,
          reserveSpend,
          checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
          settleUsage,
        },
      );
    const [first, second] = await Promise.all([run(), run()]);
    const provenances = [first.draft.provenance, second.draft.provenance].sort();
    expect(provenances).toEqual(["fixture", "gemini"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(settleUsage).toHaveBeenCalledTimes(1);
    expect(settleUsage.mock.calls[0][0]).toMatchObject({
      status: "succeeded",
      reservationId: "reservation-1",
    });
  });

  test("chargeable failed extraction ledgers a failed usage record", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse("not json at all"));
    const settleUsage = jest.fn(async (_record: MaterialIntakeUsageRecord) => undefined);
    const result = await runMaterialIntake(
      ACTOR,
      { source: "handwritten_note", noteText: "40 corner CMU" },
      {
        ...baseDeps,
        env: LIVE_ENV,
        fetchImpl: fetchImpl as never,
        reserveSpend: async () => ({ reached: false }),
        checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
        settleUsage,
      },
    );
    expect(result.draft.provenance).toBe("fixture");
    expect(result.draft.fallbackReason).toBe("provider-error");
    expect(settleUsage).toHaveBeenCalledTimes(1);
    expect(settleUsage.mock.calls[0][0]).toMatchObject({
      status: "failed",
      inputTokens: 1000,
      outputTokens: 200,
    });
    expect(settleUsage.mock.calls[0][0].estimatedUsd).toBeGreaterThan(0);
  });

  test("ledger write failure warns on the draft instead of failing the request", async () => {
    const fetchImpl = jest.fn(async () => geminiResponse(MODEL_JSON));
    const result = await runMaterialIntake(
      ACTOR,
      { source: "handwritten_note", noteText: "40 corner CMU" },
      {
        ...baseDeps,
        env: LIVE_ENV,
        fetchImpl: fetchImpl as never,
        reserveSpend: async () => ({ reached: false }),
        checkOrganizationPolicy: async () => ({ allowModelDrafts: true }),
        settleUsage: async () => {
          throw new Error("ledger down");
        },
      },
    );
    expect(result.draft.provenance).toBe("gemini");
    expect(result.draft.warnings.join(" ")).toContain("spend ledger");
  });
});

describe("dark-flag + mount-order contract", () => {
  const server = readFileSync(join(__dirname, "../backend/server.ts"), "utf8");
  const controller = readFileSync(
    join(__dirname, "../backend/controllers/athenaMaterialIntake.controller.ts"),
    "utf8",
  );

  test("route mounts after requireAuth, before databaseSession", () => {
    const authAt = server.indexOf('app.use("/api/v1", requireAuth)');
    const intakeAt = server.indexOf('app.use("/api/v1/athena", athenaMaterialIntakeRouter)');
    const sessionAt = server.indexOf('app.use("/api/v1", databaseSession)');
    expect(authAt).toBeGreaterThan(-1);
    expect(intakeAt).toBeGreaterThan(authAt);
    expect(sessionAt).toBeGreaterThan(intakeAt);
  });

  test("controller 404s while the intake surface flag is off, before auth work", () => {
    const flagAt = controller.indexOf("isAthenaPhotoIntakeEnabled()");
    const authAt = controller.indexOf("requireAuthContext(req)");
    expect(flagAt).toBeGreaterThan(-1);
    expect(authAt).toBeGreaterThan(flagAt);
    expect(controller).toContain("getDailySpendStatus");
    expect(controller).toContain("getMonthlySpendStatus");
    expect(controller).toContain("monthlySpend");
    expect(controller).toContain("getAthenaOrganizationPolicy");
    expect(controller).toContain("createAthenaGenerationRecord");
    // No estimate/customer/invoice write surface in this slice.
    expect(controller).not.toMatch(/prisma\.(estimate|invoice|customer)/);
  });
});
