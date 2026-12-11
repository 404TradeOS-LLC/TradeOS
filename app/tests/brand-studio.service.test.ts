const mockTransaction = {
  organization: {
    update: jest.fn(),
  },
  brandProfile: {
    upsert: jest.fn(),
  },
  brandAsset: {
    create: jest.fn(),
  },
  brandDocumentSettings: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  settingsAssetUpload: {
    upsert: jest.fn(),
    deleteMany: jest.fn(),
  },
};

const mockPrisma = {
  organization: {
    findUnique: jest.fn(),
  },
  brandProfile: {
    findUnique: jest.fn(),
  },
  brandAsset: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    delete: jest.fn(),
  },
  brandDocumentSettings: {
    findUnique: jest.fn(),
  },
  $transaction: jest.fn(),
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));

import { BrandStudioService } from "../modules/brand-studio/service";

describe("BrandStudioService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (callback: (tx: typeof mockTransaction) => Promise<unknown>) => callback(mockTransaction));
    mockPrisma.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Roofing" });
  });

  it("updates the profile, normalizes data, and syncs the organization shell fields", async () => {
    mockTransaction.brandProfile.upsert.mockResolvedValue({
      id: "brand-1",
      organizationId: "org-1",
      companyDisplayName: "Acme Exteriors",
      tagline: "Storm-ready crews",
      primaryColor: "#112233",
      secondaryColor: "#FFFFFF",
      accentColor: "#AABBCC",
      logoUrl: "https://cdn.example.com/logo.png",
      logoDarkUrl: null,
      logoLightUrl: null,
      iconUrl: null,
      watermarkUrl: null,
      coverImageUrl: null,
      typographyStyle: "Professional",
      defaultDocumentTheme: "signature-frame",
      proposalStyle: "premium",
      invoiceStyle: "compact",
      contractStyle: "formal",
      emailSignature: "Acme Exteriors",
      websiteUrl: "https://acme.example.com/",
      phone: "317-555-0100",
      email: "sales@acme.example.com",
      addressLine1: "123 Main St",
      addressLine2: "Suite 500",
      city: "Indianapolis",
      state: "IN",
      postalCode: "46204",
      licenseNumber: "LIC-44",
      insuranceSummary: "2M aggregate",
      bondingSummary: "Available",
      yearsInBusiness: 12,
      serviceAreasJson: ["Indianapolis", "Carmel"],
      certificationsJson: ["Owens Corning Platinum"],
      socialLinksJson: [{ label: "Instagram", url: "https://instagram.com/acme" }],
      reviewLinksJson: [],
      financingLinksJson: [],
      createdAt: new Date("2026-07-03T17:00:00.000Z"),
      updatedAt: new Date("2026-07-03T17:05:00.000Z"),
    });

    const service = new BrandStudioService();
    const profile = await service.updateProfile("org-1", {
      companyDisplayName: "Acme Exteriors",
      tagline: "Storm-ready crews",
      primaryColor: "#123",
      secondaryColor: "#ffffff",
      accentColor: "#aabbcc",
      logoUrl: "https://cdn.example.com/logo.png",
      websiteUrl: "https://acme.example.com",
      phone: "317-555-0100",
      email: "Sales@Acme.Example.com",
      addressLine1: "123 Main St",
      addressLine2: "Suite 500",
      city: "Indianapolis",
      state: "IN",
      postalCode: "46204",
      licenseNumber: "LIC-44",
      insuranceSummary: "2M aggregate",
      bondingSummary: "Available",
      yearsInBusiness: 12,
      serviceAreas: ["Indianapolis", "Carmel", "Indianapolis"],
      certifications: ["Owens Corning Platinum"],
      socialLinks: [{ label: "Instagram", url: "https://instagram.com/acme" }],
      reviewLinks: [],
      financingLinks: [],
      emailSignature: "Acme Exteriors",
      defaultDocumentTheme: "signature-frame",
      proposalStyle: "premium",
      invoiceStyle: "compact",
      contractStyle: "formal",
      typographyStyle: "Professional",
    });

    expect(mockTransaction.organization.update).toHaveBeenCalledWith({
      where: { id: "org-1" },
      data: expect.objectContaining({
        name: "Acme Exteriors",
        phone: "317-555-0100",
        email: "sales@acme.example.com",
        logoUrl: "https://cdn.example.com/logo.png",
        address: "123 Main St\nSuite 500\nIndianapolis, IN\n46204",
      }),
    });
    expect(mockTransaction.brandProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          primaryColor: "#112233",
          secondaryColor: "#FFFFFF",
          accentColor: "#AABBCC",
          serviceAreasJson: ["Indianapolis", "Carmel"],
        }),
      })
    );
    expect(profile.socialLinks[0].url).toBe("https://instagram.com/acme");
    expect(profile.companyDisplayName).toBe("Acme Exteriors");
  });

  it("creates org-scoped brand assets using the current organization's profile", async () => {
    mockTransaction.brandProfile.upsert.mockResolvedValue({ id: "brand-1" });
    mockTransaction.brandAsset.create.mockResolvedValue({
      id: "asset-1",
      organizationId: "org-1",
      brandProfileId: "brand-1",
      type: "logo",
      label: "Primary logo",
      url: "https://cdn.example.com/logo.svg",
      mimeType: "image/svg+xml",
      sizeBytes: 2000,
      width: 320,
      height: 120,
      createdAt: new Date("2026-07-03T17:10:00.000Z"),
    });

    const service = new BrandStudioService();
    const asset = await service.createAsset("org-1", {
      type: "Logo",
      label: "Primary logo",
      url: "https://cdn.example.com/logo.svg",
      mimeType: "image/svg+xml",
      sizeBytes: 2000,
      width: 320,
      height: 120,
    });

    expect(mockTransaction.brandAsset.create).toHaveBeenCalledWith({
      data: {
        organizationId: "org-1",
        brandProfileId: "brand-1",
        type: "logo",
        label: "Primary logo",
        url: "https://cdn.example.com/logo.svg",
        mimeType: "image/svg+xml",
        sizeBytes: 2000,
        width: 320,
        height: 120,
      },
    });
    expect(asset.brandProfileId).toBe("brand-1");
  });

  it("builds a normalized preview with fallback theme values and missing-item detection", async () => {
    mockPrisma.brandProfile.findUnique.mockResolvedValue({
      id: "brand-1",
      organizationId: "org-1",
      companyDisplayName: "Acme Exteriors",
      tagline: "Storm-ready crews",
      primaryColor: "#123456",
      secondaryColor: null,
      accentColor: "#D97706",
      logoUrl: "",
      logoDarkUrl: null,
      logoLightUrl: null,
      iconUrl: null,
      watermarkUrl: null,
      coverImageUrl: null,
      typographyStyle: "Modern",
      defaultDocumentTheme: "signature-frame",
      proposalStyle: "premium",
      invoiceStyle: "compact",
      contractStyle: "formal",
      emailSignature: "",
      websiteUrl: "",
      phone: "317-555-0100",
      email: "",
      addressLine1: "",
      addressLine2: "",
      city: "",
      state: "",
      postalCode: "",
      licenseNumber: "LIC-44",
      insuranceSummary: "2M aggregate",
      bondingSummary: null,
      yearsInBusiness: 12,
      serviceAreasJson: ["Indianapolis"],
      certificationsJson: ["GAF Master Elite"],
      socialLinksJson: [{ label: "Instagram", url: "https://instagram.com/acme" }],
      reviewLinksJson: [{ label: "Google", url: "https://google.com/maps" }],
      financingLinksJson: [],
      createdAt: new Date("2026-07-03T17:00:00.000Z"),
      updatedAt: new Date("2026-07-03T17:05:00.000Z"),
    });
    mockPrisma.brandDocumentSettings.findUnique.mockResolvedValue({
      id: "doc-1",
      organizationId: "org-1",
      brandProfileId: "brand-1",
      showPoweredByTradeOS: false,
      showLicenseNumber: true,
      showInsuranceSummary: true,
      showGoogleRating: true,
      showSocialLinks: true,
      defaultCoverMode: null,
      defaultHeaderStyle: null,
      defaultFooterStyle: null,
      createdAt: new Date("2026-07-03T17:00:00.000Z"),
      updatedAt: new Date("2026-07-03T17:05:00.000Z"),
    });
    mockPrisma.brandAsset.findMany.mockResolvedValue([
      {
        id: "asset-1",
        organizationId: "org-1",
        brandProfileId: "brand-1",
        type: "logo",
        label: "Primary logo",
        url: "https://cdn.example.com/logo.svg",
        mimeType: "image/svg+xml",
        sizeBytes: 2000,
        width: 320,
        height: 120,
        createdAt: new Date("2026-07-03T17:10:00.000Z"),
      },
    ]);

    const service = new BrandStudioService();
    const preview = await service.getPreview("org-1");

    expect(preview.validatedColors.primary).toBe("#123456");
    expect(preview.validatedColors.secondary).toBe("#F7F5F1");
    expect(preview.resolvedLogoUrls.logoUrl).toBe("https://cdn.example.com/logo.svg");
    expect(preview.derivedLogoVariants.find((item) => item.kind === "favicon")?.source).toBe("derived");
    // Only a primary logo is owned (no dark/light variant): mono and
    // print-safe still derive from that owned logo, not from the platform
    // default dark/light URLs.
    const monochrome = preview.derivedLogoVariants.find((item) => item.kind === "monochrome");
    expect(monochrome?.url).toBe("https://cdn.example.com/logo-mono.svg");
    expect(monochrome?.source).toBe("derived");
    expect(monochrome?.derivedFrom).toBe("https://cdn.example.com/logo.svg");
    const printSafe = preview.derivedLogoVariants.find((item) => item.kind === "print-safe");
    expect(printSafe?.url).toBe("https://cdn.example.com/logo-print.svg");
    expect(printSafe?.source).toBe("derived");
    expect(printSafe?.derivedFrom).toBe("https://cdn.example.com/logo.svg");
    expect(preview.typography.style).toBe("Modern");
    expect(preview.documentTheme.coverMode).toBe("editorial");
    expect(preview.visibleTrustSignals.map((item) => item.id)).toEqual(
      expect.arrayContaining(["license", "insurance", "certifications", "social", "reviews"])
    );
    expect(preview.missingSetupItems).toEqual(
      expect.arrayContaining(["Add your website URL", "Add a customer-facing email", "Add your business address"])
    );
    expect(preview.completionPercentage).toBeGreaterThan(0);
  });

  it("resolves an unbranded organization to the TradeOS master logo package defaults", async () => {
    mockPrisma.brandProfile.findUnique.mockResolvedValue(null);
    mockPrisma.brandDocumentSettings.findUnique.mockResolvedValue(null);
    mockPrisma.brandAsset.findMany.mockResolvedValue([]);

    const service = new BrandStudioService();
    const preview = await service.getPreview("org-1");

    expect(preview.validatedColors).toEqual({
      primary: "#222426",
      secondary: "#F7F5F1",
      accent: "#C98460",
    });
    expect(preview.resolvedLogoUrls).toEqual({
      logoUrl: "/brand/horizontal-light-1600.png",
      logoDarkUrl: "/brand/horizontal-dark-1600.png",
      logoLightUrl: "/brand/horizontal-light-1600.png",
      iconUrl: "/brand/favicon.svg",
      watermarkUrl: "/brand/mark-copper-1024.png",
      coverImageUrl: "/brand/social-cover.png",
    });
    // The platform default is not the organization's own brand: the setup
    // checklist still prompts for their logo.
    expect(preview.missingSetupItems).toEqual(expect.arrayContaining(["Add a primary logo"]));
    const favicon = preview.derivedLogoVariants.find((item) => item.kind === "favicon");
    expect(favicon?.url).toBe("/brand/favicon.svg");
    expect(favicon?.source).toBe("default");
    const monochrome = preview.derivedLogoVariants.find((item) => item.kind === "monochrome");
    expect(monochrome?.source).toBe("missing");
  });

  // F9 §11.2: the "Powered by TradeOS" footer defaults ON. A settings row
  // only exists after an explicit save, so no row means "never chose";
  // a stored `false` is an explicit opt-out and is respected.
  it("defaults showPoweredByTradeOS ON for an org that never saved document settings", async () => {
    mockPrisma.brandDocumentSettings.findUnique.mockResolvedValue(null);

    const service = new BrandStudioService();
    const settings = await service.getDocumentSettings("org-1");

    expect(settings.showPoweredByTradeOS).toBe(true);
  });

  it("respects an explicit stored opt-out of the Powered by TradeOS footer", async () => {
    mockPrisma.brandDocumentSettings.findUnique.mockResolvedValue({
      id: "doc-1",
      organizationId: "org-1",
      brandProfileId: "brand-1",
      showPoweredByTradeOS: false,
      showLicenseNumber: true,
      showInsuranceSummary: true,
      showGoogleRating: false,
      showSocialLinks: true,
      defaultCoverMode: null,
      defaultHeaderStyle: null,
      defaultFooterStyle: null,
      createdAt: new Date("2026-07-03T17:00:00.000Z"),
      updatedAt: new Date("2026-07-03T17:05:00.000Z"),
    });

    const service = new BrandStudioService();
    const settings = await service.getDocumentSettings("org-1");

    expect(settings.showPoweredByTradeOS).toBe(false);
  });

  it("keeps a stored opt-out when a partial document-settings save omits the flag", async () => {
    mockTransaction.brandProfile.upsert.mockResolvedValue({ id: "brand-1", organizationId: "org-1" });
    mockTransaction.brandDocumentSettings.findUnique.mockResolvedValue({ showPoweredByTradeOS: false });
    mockTransaction.brandDocumentSettings.upsert.mockResolvedValue({
      id: "doc-1",
      organizationId: "org-1",
      brandProfileId: "brand-1",
      showPoweredByTradeOS: false,
      showLicenseNumber: true,
      showInsuranceSummary: true,
      showGoogleRating: false,
      showSocialLinks: true,
      defaultCoverMode: "editorial",
      defaultHeaderStyle: "split",
      defaultFooterStyle: "trust-bar",
      createdAt: new Date("2026-07-03T17:00:00.000Z"),
      updatedAt: new Date("2026-07-03T17:05:00.000Z"),
    });

    const service = new BrandStudioService();
    const settings = await service.updateDocumentSettings("org-1", { showLicenseNumber: true });

    expect(settings.showPoweredByTradeOS).toBe(false);
    expect(mockTransaction.brandDocumentSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ showPoweredByTradeOS: false }) })
    );
  });

  it("defaults a first document-settings save to footer ON when the flag is omitted", async () => {
    mockTransaction.brandProfile.upsert.mockResolvedValue({ id: "brand-1", organizationId: "org-1" });
    mockTransaction.brandDocumentSettings.findUnique.mockResolvedValue(null);
    mockTransaction.brandDocumentSettings.upsert.mockResolvedValue({
      id: "doc-1",
      organizationId: "org-1",
      brandProfileId: "brand-1",
      showPoweredByTradeOS: true,
      showLicenseNumber: true,
      showInsuranceSummary: true,
      showGoogleRating: false,
      showSocialLinks: true,
      defaultCoverMode: "editorial",
      defaultHeaderStyle: "split",
      defaultFooterStyle: "trust-bar",
      createdAt: new Date("2026-07-03T17:00:00.000Z"),
      updatedAt: new Date("2026-07-03T17:05:00.000Z"),
    });

    const service = new BrandStudioService();
    const settings = await service.updateDocumentSettings("org-1", { showLicenseNumber: true });

    expect(settings.showPoweredByTradeOS).toBe(true);
    expect(mockTransaction.brandDocumentSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ showPoweredByTradeOS: true }) })
    );
  });

  describe("updateProfile brand colors (D-870-1)", () => {
    beforeEach(() => {
      mockTransaction.brandProfile.upsert.mockResolvedValue({ id: "brand-1", organizationId: "org-1" });
    });

    it("saves unrelated changes when every brand color is empty (fresh org)", async () => {
      const profile = await new BrandStudioService().updateProfile("org-1", {
        companyDisplayName: "Acme Roofing",
        primaryColor: "",
        secondaryColor: "",
        accentColor: "   ",
        logoUrl: "https://cdn.example.com/logo.png",
      });
      expect(mockTransaction.brandProfile.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({
            primaryColor: null,
            secondaryColor: null,
            accentColor: null,
            logoUrl: "https://cdn.example.com/logo.png",
          }),
        })
      );
      expect(profile.primaryColor).toBe("");
    });

    it("still rejects a malformed non-empty color, naming the field", async () => {
      await expect(
        new BrandStudioService().updateProfile("org-1", { primaryColor: "blue-ish" })
      ).rejects.toThrow("Primary color must be a valid hex color (for example #112233), or left blank.");
      await expect(
        new BrandStudioService().updateProfile("org-1", { accentColor: "#12345" })
      ).rejects.toThrow("Accent color must be a valid hex color");
      expect(mockTransaction.brandProfile.upsert).not.toHaveBeenCalled();
    });
  });

  describe("updateProfile PDF logo reference (#870)", () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const objectId = "33333333-3333-4333-8333-333333333333";
    const storagePath = `organizations/${orgId}/brand-assets/logoUrl-${objectId}`;
    const storageUrl = `https://example.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`;
    const originalEnv = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
    const originalFetch = globalThis.fetch;
    const fetchMock = jest.fn();

    beforeEach(() => {
      mockTransaction.brandProfile.upsert.mockResolvedValue({ id: "brand-1", organizationId: orgId });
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

    it("clears the PDF logo slot when the profile logo becomes an external URL", async () => {
      await new BrandStudioService().updateProfile(orgId, { logoUrl: "https://cdn.example.com/logo.png" });
      expect(mockTransaction.settingsAssetUpload.deleteMany).toHaveBeenCalledWith({
        where: { orgId, assetKey: "logoUrl" },
      });
      expect(mockTransaction.settingsAssetUpload.upsert).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("clears the PDF logo slot when the profile logo is removed", async () => {
      await new BrandStudioService().updateProfile(orgId, { logoUrl: "" });
      expect(mockTransaction.settingsAssetUpload.deleteMany).toHaveBeenCalledWith({
        where: { orgId, assetKey: "logoUrl" },
      });
    });

    it("leaves the PDF logo slot untouched for the org-owned proxy URL", async () => {
      await new BrandStudioService().updateProfile(orgId, { logoUrl: `/api/brand-assets/${orgId}/logoUrl` });
      expect(mockTransaction.settingsAssetUpload.deleteMany).not.toHaveBeenCalled();
      expect(mockTransaction.settingsAssetUpload.upsert).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("derives the PDF logo slot from a verified owned-storage URL", async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify([{ name: storagePath, metadata: { size: 1200, mimetype: "image/png" } }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await new BrandStudioService().updateProfile(orgId, { logoUrl: storageUrl });
      expect(mockTransaction.settingsAssetUpload.upsert).toHaveBeenCalledWith({
        where: { orgId_assetKey: { orgId, assetKey: "logoUrl" } },
        update: {
          storageBucket: "project-files",
          storagePath,
          contentType: "image/png",
          sizeBytes: 1200,
        },
        create: expect.objectContaining({
          orgId,
          assetKey: "logoUrl",
          storageBucket: "project-files",
          storagePath,
          contentType: "image/png",
          sizeBytes: 1200,
        }),
      });
      expect(mockTransaction.settingsAssetUpload.deleteMany).not.toHaveBeenCalled();
    });

    it("clears the PDF logo slot when an owned-storage URL cannot be verified", async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify([{ name: storagePath, metadata: { size: 1200, mimetype: "image/svg+xml" } }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await new BrandStudioService().updateProfile(orgId, { logoUrl: storageUrl });
      expect(mockTransaction.settingsAssetUpload.deleteMany).toHaveBeenCalledWith({
        where: { orgId, assetKey: "logoUrl" },
      });
      expect(mockTransaction.settingsAssetUpload.upsert).not.toHaveBeenCalled();
    });

    it("never lets another org's storage URL write this org's slot", async () => {
      const otherPath = `organizations/22222222-2222-4222-8222-222222222222/brand-assets/logoUrl-${objectId}`;
      await new BrandStudioService().updateProfile(orgId, {
        logoUrl: `https://example.supabase.co/storage/v1/object/authenticated/project-files/${otherPath}`,
      });
      expect(mockTransaction.settingsAssetUpload.deleteMany).toHaveBeenCalledWith({
        where: { orgId, assetKey: "logoUrl" },
      });
      expect(mockTransaction.settingsAssetUpload.upsert).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
