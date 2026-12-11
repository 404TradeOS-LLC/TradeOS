import {
  applyPdfLogoReferencePlan,
  classifyPdfLogoUrl,
  planPdfLogoReference,
  verifyOwnedPdfLogoObject,
  type PdfLogoReferencePlan,
} from "../modules/documents/pdf-logo-reference";

const orgId = "11111111-1111-4111-8111-111111111111";
const otherOrg = "22222222-2222-4222-8222-222222222222";
const objectId = "33333333-3333-4333-8333-333333333333";
const storagePath = `organizations/${orgId}/brand-assets/logoUrl-${objectId}`;
const origin = new URL("https://example.supabase.co");
const originalEnv = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
const originalFetch = globalThis.fetch;

describe("classifyPdfLogoUrl", () => {
  it("recognizes the org-owned proxy URL", () => {
    expect(classifyPdfLogoUrl(orgId, `/api/brand-assets/${orgId}/logoUrl`, origin)).toEqual({ kind: "proxy" });
    expect(classifyPdfLogoUrl(orgId, `/api/brand-assets/${otherOrg}/logoUrl`, origin)).toEqual({ kind: "other" });
  });

  it("recognizes the org-owned proxy URL with a query string (cache-buster) and still rejects other orgs", () => {
    expect(classifyPdfLogoUrl(orgId, `/api/brand-assets/${orgId}/logoUrl?v=1`, origin)).toEqual({ kind: "proxy" });
    expect(classifyPdfLogoUrl(orgId, `/api/brand-assets/${orgId}/logoUrl?v=1`, null)).toEqual({ kind: "proxy" });
    expect(classifyPdfLogoUrl(orgId, `/api/brand-assets/${otherOrg}/logoUrl?v=1`, origin)).toEqual({ kind: "other" });
    // An absolute URL on any host with the proxy path is not the app's proxy.
    expect(classifyPdfLogoUrl(orgId, `https://cdn.example.com/api/brand-assets/${orgId}/logoUrl`, origin)).toEqual({
      kind: "other",
    });
  });

  it("recognizes direct owned-storage URLs in public and authenticated forms", () => {
    for (const form of ["public", "authenticated"]) {
      expect(
        classifyPdfLogoUrl(orgId, `https://example.supabase.co/storage/v1/object/${form}/project-files/${storagePath}`, origin),
      ).toEqual({ kind: "storage", storagePath });
    }
    expect(
      classifyPdfLogoUrl(
        orgId,
        `https://example.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}?token=abc`,
        origin,
      ),
    ).toEqual({ kind: "storage", storagePath });
  });

  it("rejects storage URLs for another org, another bucket, another host, or a non-UUID object", () => {
    const otherPath = `organizations/${otherOrg}/brand-assets/logoUrl-${objectId}`;
    expect(
      classifyPdfLogoUrl(orgId, `https://example.supabase.co/storage/v1/object/authenticated/project-files/${otherPath}`, origin),
    ).toEqual({ kind: "other" });
    expect(
      classifyPdfLogoUrl(orgId, `https://example.supabase.co/storage/v1/object/authenticated/other-bucket/${storagePath}`, origin),
    ).toEqual({ kind: "other" });
    expect(
      classifyPdfLogoUrl(orgId, `https://other.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`, origin),
    ).toEqual({ kind: "other" });
    expect(
      classifyPdfLogoUrl(orgId, `https://example.supabase.co/storage/v1/object/authenticated/project-files/organizations/${orgId}/brand-assets/logoUrl-not-a-uuid`, origin),
    ).toEqual({ kind: "other" });
    expect(
      classifyPdfLogoUrl(orgId, `http://example.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`, origin),
    ).toEqual({ kind: "other" });
  });

  it("treats external, default, empty, and malformed URLs as other — and needs no origin for the proxy", () => {
    expect(classifyPdfLogoUrl(orgId, "https://cdn.example.com/logo.png", origin)).toEqual({ kind: "other" });
    expect(classifyPdfLogoUrl(orgId, "/brand/horizontal-light-1600.png", origin)).toEqual({ kind: "other" });
    expect(classifyPdfLogoUrl(orgId, "", origin)).toEqual({ kind: "other" });
    expect(classifyPdfLogoUrl(orgId, null, origin)).toEqual({ kind: "other" });
    expect(classifyPdfLogoUrl(orgId, undefined, origin)).toEqual({ kind: "other" });
    expect(classifyPdfLogoUrl(orgId, "not a url", origin)).toEqual({ kind: "other" });
    expect(classifyPdfLogoUrl(orgId, `/api/brand-assets/${orgId}/logoUrl`, null)).toEqual({ kind: "proxy" });
    expect(
      classifyPdfLogoUrl(orgId, `https://example.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`, null),
    ).toEqual({ kind: "other" });
  });
});

describe("verifyOwnedPdfLogoObject", () => {
  const fetchMock = jest.fn();
  const listResponse = (items: unknown[]) =>
    new Response(JSON.stringify(items), { status: 200, headers: { "Content-Type": "application/json" } });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-server-secret";
    globalThis.fetch = fetchMock as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalEnv.url === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalEnv.url;
    if (originalEnv.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalEnv.key;
  });

  it("verifies an owned object from Storage list metadata", async () => {
    fetchMock.mockResolvedValue(
      listResponse([{ name: storagePath, metadata: { size: 1200, mimetype: "image/png" } }]),
    );
    await expect(verifyOwnedPdfLogoObject(storagePath)).resolves.toEqual({
      contentType: "image/png",
      sizeBytes: 1200,
    });
    const [url, options] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe("https://example.supabase.co/storage/v1/object/list/project-files");
    expect(options.method).toBe("POST");
    expect(options.headers).toEqual(
      expect.objectContaining({ apikey: "test-server-secret", Authorization: "Bearer test-server-secret" }),
    );
    expect(JSON.parse(String(options.body))).toEqual(
      expect.objectContaining({ prefix: `organizations/${orgId}/brand-assets/`, search: `logoUrl-${objectId}` }),
    );
  });

  it("matches a basename-only list name and metadata fallbacks", async () => {
    fetchMock.mockResolvedValue(
      listResponse([{ name: `logoUrl-${objectId}`, metadata: { contentLength: 900, contentType: "image/jpeg" } }]),
    );
    await expect(verifyOwnedPdfLogoObject(storagePath)).resolves.toEqual({
      contentType: "image/jpeg",
      sizeBytes: 900,
    });
  });

  it("fails closed on no match, wrong MIME, out-of-bounds size, failed fetch, or missing credentials", async () => {
    fetchMock.mockResolvedValue(listResponse([{ name: "organizations/other/logoUrl-x", metadata: { size: 10, mimetype: "image/png" } }]));
    expect(await verifyOwnedPdfLogoObject(storagePath)).toBeNull();
    fetchMock.mockResolvedValue(
      listResponse([{ name: storagePath, metadata: { size: 1200, mimetype: "image/svg+xml" } }]),
    );
    expect(await verifyOwnedPdfLogoObject(storagePath)).toBeNull();
    fetchMock.mockResolvedValue(
      listResponse([{ name: storagePath, metadata: { size: 1024 * 1024 + 1, mimetype: "image/png" } }]),
    );
    expect(await verifyOwnedPdfLogoObject(storagePath)).toBeNull();
    fetchMock.mockResolvedValue(
      listResponse([{ name: storagePath, metadata: { size: 10, mimetype: "image/png" } }]),
    );
    expect(await verifyOwnedPdfLogoObject(storagePath)).toBeNull();
    fetchMock.mockResolvedValue(new Response("nope", { status: 500 }));
    expect(await verifyOwnedPdfLogoObject(storagePath)).toBeNull();
    fetchMock.mockRejectedValue(new Error("network down"));
    expect(await verifyOwnedPdfLogoObject(storagePath)).toBeNull();
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(await verifyOwnedPdfLogoObject(storagePath)).toBeNull();
  });
});

describe("planPdfLogoReference", () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-server-secret";
    globalThis.fetch = fetchMock as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalEnv.url === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalEnv.url;
    if (originalEnv.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalEnv.key;
  });

  it("keeps the proxy row, derives verified owned storage, and clears everything else without a network call", async () => {
    await expect(planPdfLogoReference(orgId, `/api/brand-assets/${orgId}/logoUrl`)).resolves.toEqual({ action: "keep" });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify([{ name: storagePath, metadata: { size: 1200, mimetype: "image/png" } }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(
      planPdfLogoReference(orgId, `https://example.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`),
    ).resolves.toEqual({
      action: "upsert",
      storageBucket: "project-files",
      storagePath,
      contentType: "image/png",
      sizeBytes: 1200,
    });
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify([{ name: storagePath, metadata: { size: 1200, mimetype: "image/svg+xml" } }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(
      planPdfLogoReference(orgId, `https://example.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`),
    ).resolves.toEqual({ action: "clear" });
    await expect(planPdfLogoReference(orgId, "https://cdn.example.com/logo.png")).resolves.toEqual({ action: "clear" });
    await expect(planPdfLogoReference(orgId, "")).resolves.toEqual({ action: "clear" });
    await expect(planPdfLogoReference(orgId, "/brand/horizontal-light-1600.png")).resolves.toEqual({ action: "clear" });
  });
});

describe("applyPdfLogoReferencePlan", () => {
  const tx = {
    settingsAssetUpload: { upsert: jest.fn(), deleteMany: jest.fn() },
  };
  beforeEach(() => jest.clearAllMocks());

  it("keeps the row untouched, clears the slot, or upserts the verified reference", async () => {
    await applyPdfLogoReferencePlan(tx as never, orgId, { action: "keep" });
    expect(tx.settingsAssetUpload.upsert).not.toHaveBeenCalled();
    expect(tx.settingsAssetUpload.deleteMany).not.toHaveBeenCalled();

    await applyPdfLogoReferencePlan(tx as never, orgId, { action: "clear" });
    expect(tx.settingsAssetUpload.deleteMany).toHaveBeenCalledWith({
      where: { orgId, assetKey: "logoUrl" },
    });
    expect(tx.settingsAssetUpload.upsert).not.toHaveBeenCalled();

    const plan: PdfLogoReferencePlan = {
      action: "upsert",
      storageBucket: "project-files",
      storagePath,
      contentType: "image/png",
      sizeBytes: 1200,
    };
    await applyPdfLogoReferencePlan(tx as never, orgId, plan);
    expect(tx.settingsAssetUpload.upsert).toHaveBeenCalledWith({
      where: { orgId_assetKey: { orgId, assetKey: "logoUrl" } },
      update: {
        storageBucket: "project-files",
        storagePath,
        contentType: "image/png",
        sizeBytes: 1200,
      },
      create: {
        orgId,
        assetKey: "logoUrl",
        storageBucket: "project-files",
        storagePath,
        contentType: "image/png",
        sizeBytes: 1200,
        uploadedBy: null,
      },
    });
  });
});
