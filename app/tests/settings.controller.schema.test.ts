// Regression test for the GET -> PATCH settings round-trip for an org that
// never set an accent color. GET resolves an unset accent to "" (see
// resolveCanonicalBranding in modules/settings/service.ts), and the settings
// page merges GET values over its defaults, so a PATCH body derived from a
// GET response legitimately carries accentColor: "". The controller's update
// schema must accept that round-tripped value; rejecting it made it
// impossible for any accent-unset org to save ANY settings (the failure
// surfaced as a bare "Validation failed" toast, hiding the field).
import { OrganizationSettingsService } from "../modules/settings/service";
import { organizationSettingsSchema, settingsController } from "../backend/controllers/settings.controller";

// Full PATCH body shape, mirroring a GET-derived draft: every field the
// controller schema requires, with the accent-unset state under test.
function buildDraft(overrides: Record<string, unknown> = {}) {
  return {
    companyName: "Acme Contracting",
    timezone: "America/Indiana/Indianapolis",
    currency: "USD",
    units: "imperial",
    language: "en",
    dateFormat: "MM/DD/YYYY",
    theme: "light",
    accentColor: "",
    address: "1 Main St",
    phone: "3175550100",
    website: "https://acme.example.com",
    taxId: "12-3456789",
    licenseNumber: "LIC-1",
    insuranceProvider: "Acme Insurance",
    insurancePolicy: "POLICY-1",
    logoUrl: "",
    darkLogoUrl: "",
    iconUrl: "",
    watermarkUrl: "",
    brandPrimary: "#111111",
    brandSecondary: "#222222",
    typography: "Inter",
    pdfAppearance: "standard",
    emailSignature: "Thanks,\nAcme Team",
    proposalStyle: "standard",
    invoiceStyle: "standard",
    contractStyle: "standard",
    costRegion: "midwest",
    laborRate: "",
    markupPercent: "",
    overheadPercent: "",
    profitPercent: "",
    wasteFactor: "",
    materialDefault: "",
    supplierPreference: "",
    aiProvider: "",
    defaultModel: "",
    temperature: "",
    aiMonthlyBudget: "",
    promptTemplate: "",
    aiPermissions: "",
    voiceTranscription: false,
    ocrEnabled: false,
    autoEstimate: false,
    embeddingsModel: "",
    cachePolicy: "",
    estimateApprovalFlow: "",
    crmPipelineMode: "",
    proposalTemplate: "",
    contractTemplate: "",
    invoiceTemplate: "",
    changeOrderTemplate: "",
    purchaseOrderTemplate: "",
    emailNotifications: false,
    smsNotifications: false,
    pushNotifications: false,
    reminderTiming: "",
    dailyDigest: false,
    projectAlerts: false,
    paymentReminders: false,
    passwordPolicy: "",
    mfaRequired: false,
    sessionTimeout: "",
    loginAlerts: false,
    apiTokenPolicy: "",
    ...overrides,
  };
}

describe("settings controller update schema round-trip", () => {
  test("accepts a GET-derived draft with an unset (empty) accent color", () => {
    expect(() => organizationSettingsSchema.parse(buildDraft())).not.toThrow();
    expect(organizationSettingsSchema.parse(buildDraft()).accentColor).toBe("");
  });

  test("accepts a draft with an explicit accent color", () => {
    const parsed = organizationSettingsSchema.parse(
      buildDraft({ accentColor: "#d97706" })
    );
    expect(parsed.accentColor).toBe("#d97706");
  });

  test("still rejects an overlong accent color", () => {
    expect(() =>
      organizationSettingsSchema.parse(buildDraft({ accentColor: "x".repeat(33) }))
    ).toThrow();
  });
});

describe("legacy Athena fields in the organization settings write contract", () => {
  test("accepts a complete current-settings payload without legacy Athena fields", () => {
    const draft: Record<string, unknown> = buildDraft();
    for (const key of [
      "aiProvider", "defaultModel", "temperature", "aiMonthlyBudget", "promptTemplate",
      "aiPermissions", "voiceTranscription", "ocrEnabled", "autoEstimate",
    ]) {
      delete draft[key];
    }

    expect(organizationSettingsSchema.parse(draft)).toEqual(draft);
    // Lane F partial PATCH: omitting companyName no longer blocks an
    // unrelated save; a present-but-empty companyName still fails.
    delete draft.companyName;
    expect(organizationSettingsSchema.safeParse(draft).success).toBe(true);
    expect(organizationSettingsSchema.safeParse({ companyName: "" }).success).toBe(false);
    expect(organizationSettingsSchema.safeParse({ timezone: "America/Chicago" }).success).toBe(true);
    expect(organizationSettingsSchema.safeParse({}).success).toBe(false);
  });

  test("accepts legacy callers and still validates supplied Athena values", () => {
    const draft = buildDraft({ aiProvider: "OpenAI", autoEstimate: true });
    expect(organizationSettingsSchema.parse(draft)).toMatchObject({
      aiProvider: "OpenAI",
      autoEstimate: true,
    });
    expect(organizationSettingsSchema.safeParse({ ...draft, autoEstimate: "yes" }).success).toBe(false);
  });
});


test("authenticated settings discovery identifies the accepted current write contract", async () => {
  const settings = {
    orgId: "org-1",
    currentUserId: "user-1",
    currentRole: "owner",
    canManageWorkspace: true,
    settings: { aiProvider: "OpenAI", autoEstimate: true },
    updatedAt: null,
    teamMembers: [],
    roleProfiles: [],
  };
  const getSettings = jest.spyOn(OrganizationSettingsService.prototype, "getSettings").mockResolvedValue(settings);
  const auth = { orgId: "org-1", userId: "user-1", role: "owner" };
  const req = { orgId: "org-1", auth } as unknown as Parameters<typeof settingsController.get>[0];
  const json = jest.fn();

  try {
    await settingsController.get(req, { json } as unknown as Parameters<typeof settingsController.get>[1]);
    expect(getSettings).toHaveBeenCalledWith("org-1", auth);
    expect(json).toHaveBeenCalledWith({ ...settings, writeContractVersion: 2 });
  } finally {
    getSettings.mockRestore();
  }
});
