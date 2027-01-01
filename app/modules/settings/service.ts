import type { AuthContext } from "../../backend/auth/context";
import { AdminDashboardService } from "../admin-dashboard/service";
import { Prisma, type BrandProfile } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import {
  OrganizationSettingsDTO,
  OrganizationSettingsSnapshot,
  RecordSettingsAssetUploadInput,
  RecordSettingsAssetUploadResult,
  SettingsAssetKey,
  SettingsAssetUploadDTO,
  SettingsRoleProfileDTO,
  SettingsTeamMemberDTO,
  UpdateOrganizationSettingsInput,
} from "./types";
import { canonicalRoles, isLegacyRole, normalizeRole } from "../../domain";
import { applyPdfLogoReferencePlan, planPdfLogoReference } from "../documents/pdf-logo-reference";

export class OrganizationSettingsService {
  private readonly adminDashboard = new AdminDashboardService();

  async getSettings(orgId: string, auth: AuthContext): Promise<OrganizationSettingsDTO> {
    const organization = await prisma.organization.findUnique({
      where: { id: orgId },
      select: {
        id: true,
        name: true,
        phone: true,
        address: true,
        logoUrl: true,
      },
    });
    if (!organization) throw new ApiError(404, `Organization ${orgId} not found`);

    const row = await prisma.organizationSettings.findUnique({
      where: { orgId },
      select: { settingsJson: true, updatedAt: true },
    });

    const parsed: Partial<OrganizationSettingsSnapshot> = isSettingsSnapshot(row?.settingsJson) ? row.settingsJson : {};
    const profile = await prisma.brandProfile.findUnique({ where: { organizationId: orgId } });
    const adoption = buildLazyBrandProfileAdoption(parsed, organization, profile);
    // Conditional adoption (CodeRabbit on PR #1601): GET /settings is on
    // the S094 fan-out allowlist, so this lazy write can now run beside a
    // settings PATCH on another pool connection in the same instance.
    // Adoption must only fill fields still null in the database, never
    // overwrite a value a concurrent save just committed: per-field
    // guarded updateMany when a profile row exists, and a create-only
    // upsert (no-op update) when it does not — if a concurrent save
    // created the row first, its values win and any remaining adoption
    // lands on the next GET through the guarded path.
    const adoptedProfile = adoption
      ? await runInDatabaseTransaction(prisma, async (transaction) => {
          if (!profile) {
            return transaction.brandProfile.upsert({
              where: { organizationId: orgId },
              update: {},
              create: { organizationId: orgId, ...adoption },
            });
          }
          for (const [field, value] of Object.entries(adoption)) {
            if (value === null || value === undefined) continue;
            await transaction.brandProfile.updateMany({
              where: { organizationId: orgId, [field]: null },
              data: { [field]: value },
            });
          }
          return transaction.brandProfile.findUnique({ where: { organizationId: orgId } });
        })
      : profile;
    const canManageWorkspace = auth.role === "owner" || auth.role === "admin";
    const teamMembers = canManageWorkspace ? await this.getTeamMembers(orgId) : [];
    const roleProfiles = canManageWorkspace ? buildRoleProfiles(teamMembers) : [];

    return {
      orgId,
      currentUserId: auth.userId,
      updatedAt: row?.updatedAt ?? null,
      currentRole: normalizeRole(auth.role),
      canManageWorkspace,
      teamMembers,
      roleProfiles,
      settings: {
        ...parsed,
        ...resolveCanonicalBranding(parsed, organization, adoptedProfile),
      },
    };
  }

  async updateSettings(orgId: string, input: UpdateOrganizationSettingsInput, auth: AuthContext): Promise<OrganizationSettingsDTO> {
    const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } });
    if (!organization) throw new ApiError(404, `Organization ${orgId} not found`);

    // #870: same slot invariant as Brand Studio — the PDF logo reference
    // must match the logo this save persists. A logo set by URL derives
    // the reference only when the file is the org's own storage object;
    // anything else clears the slot so a PDF never renders a logo the
    // settings page no longer shows. Verified before the transaction;
    // applied inside it.
    // Lane F partial PATCH: only keys present in the input are written.
    // An unrelated save (e.g. timezone) must not touch the organization
    // row's identity columns or the BrandProfile Brand Studio owns.
    const has = (key: keyof UpdateOrganizationSettingsInput) =>
      Object.prototype.hasOwnProperty.call(input, key);
    const logoPlan = has("logoUrl")
      ? await planPdfLogoReference(orgId, emptyToNull(input.logoUrl))
      : null;

    const row = await runInDatabaseTransaction(prisma, async (transaction) => {
      // CRM uses the same organization row as its write lock. Lock it
      // before reading settings JSON so a concurrent writer commits first.
      // Raw SQL bypasses Prisma's @@map("organizations"), and the id column
      // is uuid — match the pricing-policy / payment-terms lock pattern.
      await transaction.$executeRaw`SELECT id FROM organizations WHERE id = CAST(${orgId} AS uuid) FOR UPDATE`;

      const organizationData: Record<string, unknown> = {};
      if (has("companyName")) organizationData.name = input.companyName;
      if (has("phone")) organizationData.phone = emptyToNull(input.phone);
      if (has("address")) organizationData.address = emptyToNull(input.address);
      if (has("logoUrl")) organizationData.logoUrl = emptyToNull(input.logoUrl);
      if (has("laborRate")) organizationData.defaultLaborRate = toNullableDecimal(input.laborRate);
      if (has("markupPercent")) organizationData.defaultMarkupPercent = toNullableDecimal(input.markupPercent);
      if (Object.keys(organizationData).length > 0) {
        await transaction.organization.update({ where: { id: orgId }, data: organizationData });
      }

      const existingSettings = await transaction.organizationSettings.findUnique({
        where: { orgId },
        select: { settingsJson: true },
      });
      const settingsJson = mergeSettingsJson(existingSettings?.settingsJson, input);

      const brandProfileData = mapSettingsToBrandProfile(input);
      if (Object.keys(brandProfileData).length > 0) {
        // Insurance is stored as one summary; when only one half is
        // present, combine it with the stored other half instead of
        // wiping it.
        if (has("insuranceProvider") !== has("insurancePolicy")) {
          const existingProfile = await transaction.brandProfile.findUnique({
            where: { organizationId: orgId },
            select: { insuranceSummary: true },
          });
          // Legacy source is the stored snapshot: with no canonical
          // summary yet, the other half may exist only in settingsJson.
          const legacy = isSettingsSnapshot(existingSettings?.settingsJson)
            ? existingSettings.settingsJson
            : {};
          const stored = resolveInsurance(legacy, {
            insuranceSummary: existingProfile?.insuranceSummary ?? null,
          } as BrandProfile);
          brandProfileData.insuranceSummary = combineInsuranceSummary(
            has("insuranceProvider") ? (input.insuranceProvider ?? "") : stored.provider,
            has("insurancePolicy") ? (input.insurancePolicy ?? "") : stored.policy,
          );
        }
        await transaction.brandProfile.upsert({
          where: { organizationId: orgId },
          update: brandProfileData,
          create: { organizationId: orgId, ...brandProfileData },
        });
      }

      const settingsRow = await transaction.organizationSettings.upsert({
        where: { orgId },
        update: { settingsJson },
        create: { orgId, settingsJson },
        select: { updatedAt: true, settingsJson: true },
      });
      if (logoPlan) await applyPdfLogoReferencePlan(transaction, orgId, logoPlan);
      return settingsRow;
    });

    const teamMembers = await this.getTeamMembers(orgId);

    return {
      orgId,
      currentUserId: auth.userId,
      updatedAt: row.updatedAt,
      currentRole: normalizeRole(auth.role),
      canManageWorkspace: auth.role === "owner" || auth.role === "admin",
      teamMembers,
      roleProfiles: buildRoleProfiles(teamMembers),
      settings: isSettingsSnapshot(row.settingsJson) ? row.settingsJson : {},
    };
  }

  // Read-only lookup used by the web app's server-side asset proxy route to
  // resolve the current storage location for a brand asset before generating
  // bytes/a signed URL via the service_role Supabase client. Any org member
  // may read (matches this module's existing select-policy posture).
  async getAssetUpload(orgId: string, assetKey: SettingsAssetKey): Promise<SettingsAssetUploadDTO | null> {
    const row = await prisma.settingsAssetUpload.findUnique({
      where: { orgId_assetKey: { orgId, assetKey } },
    });
    if (!row) return null;
    return toAssetUploadDTO(row);
  }

  // Persists new storage metadata for one asset slot and returns whatever the
  // previous record was (if any) so the caller -- which alone has access to
  // Supabase Storage -- can delete the old object only after this new record
  // has been durably persisted. Never deletes storage bytes itself; this
  // service only ever touches the application's own Postgres schema.
  async recordAssetUpload(
    orgId: string,
    input: RecordSettingsAssetUploadInput,
    auth: AuthContext
  ): Promise<RecordSettingsAssetUploadResult> {
    assertSettingsAssetStorageLocation(orgId, input);

    const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } });
    if (!organization) throw new ApiError(404, `Organization ${orgId} not found`);

    const previousRow = await prisma.settingsAssetUpload.findUnique({
      where: { orgId_assetKey: { orgId, assetKey: input.assetKey } },
    });

    const row = await prisma.settingsAssetUpload.upsert({
      where: { orgId_assetKey: { orgId, assetKey: input.assetKey } },
      update: {
        storageBucket: input.storageBucket,
        storagePath: input.storagePath,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        uploadedBy: auth.userId,
      },
      create: {
        orgId,
        assetKey: input.assetKey,
        storageBucket: input.storageBucket,
        storagePath: input.storagePath,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        uploadedBy: auth.userId,
      },
    });

    return {
      current: toAssetUploadDTO(row),
      previous: previousRow ? toAssetUploadDTO(previousRow) : null,
    };
  }

  // Deletes the metadata row for an explicit "Remove" action and returns the
  // deleted record (if any) so the caller can delete the underlying storage
  // object. A no-op (returns null) if nothing was set, so this is safe to
  // call unconditionally.
  async clearAssetUpload(orgId: string, assetKey: SettingsAssetKey): Promise<SettingsAssetUploadDTO | null> {
    const row = await prisma.settingsAssetUpload.findUnique({
      where: { orgId_assetKey: { orgId, assetKey } },
    });
    if (!row) return null;
    await prisma.settingsAssetUpload.delete({ where: { id: row.id } });
    return toAssetUploadDTO(row);
  }

  private async getTeamMembers(orgId: string): Promise<SettingsTeamMemberDTO[]> {
    const members = await this.adminDashboard.listOrganizationMembers(orgId);
    return members.map((member) => ({
      membershipId: member.membershipId,
      userId: member.userId,
      fullName: member.fullName,
      email: member.email,
      role: member.role,
      status: member.status,
      createdAt: member.createdAt,
      updatedAt: member.updatedAt,
    }));
  }
}

const SETTINGS_ASSET_STORAGE_BUCKET = "project-files";
const SETTINGS_ASSET_OBJECT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertSettingsAssetStorageLocation(orgId: string, input: RecordSettingsAssetUploadInput): void {
  const expectedPrefix = `organizations/${orgId}/brand-assets/${input.assetKey}-`;
  const objectId = input.storagePath.startsWith(expectedPrefix) ? input.storagePath.slice(expectedPrefix.length) : "";
  if (
    input.storageBucket !== SETTINGS_ASSET_STORAGE_BUCKET ||
    !SETTINGS_ASSET_OBJECT_ID_PATTERN.test(objectId)
  ) {
    throw new ApiError(400, "Invalid settings asset storage location");
  }
}

function toAssetUploadDTO(row: {
  assetKey: string;
  storageBucket: string;
  storagePath: string;
  contentType: string;
  sizeBytes: number;
  updatedAt: Date;
}): SettingsAssetUploadDTO {
  return {
    assetKey: row.assetKey as SettingsAssetKey,
    storageBucket: row.storageBucket,
    storagePath: row.storagePath,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    updatedAt: row.updatedAt,
  };
}

function emptyToNull(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length ? trimmed : null;
}

function toNullableDecimal(value: string | undefined): Prisma.Decimal | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new ApiError(400, `Expected a numeric value but received "${value}"`);
  }
  // Labor rate and markup percent are the only callers, and neither may be
  // negative: a negative default would otherwise flow straight into
  // estimate pricing (the estimate engine treats stored negatives as
  // unset, but the save is where the bad value must be stopped).
  if (parsed < 0) {
    throw new ApiError(400, `Expected a non-negative value but received "${value}"`);
  }
  return new Prisma.Decimal(parsed);
}

type OrganizationBrandingShell = {
  name: string;
  phone: string | null;
  address: string | null;
  logoUrl: string | null;
};

type CanonicalBrandingField =
  | "companyDisplayName"
  | "logoUrl"
  | "logoDarkUrl"
  | "iconUrl"
  | "watermarkUrl"
  | "primaryColor"
  | "secondaryColor"
  | "accentColor"
  | "typographyStyle"
  | "defaultDocumentTheme"
  | "proposalStyle"
  | "invoiceStyle"
  | "contractStyle"
  | "emailSignature"
  | "websiteUrl"
  | "phone"
  | "licenseNumber"
  | "insuranceSummary"
  | "addressLine1";

const SETTINGS_TO_BRAND_PROFILE: Array<
  [keyof UpdateOrganizationSettingsInput, CanonicalBrandingField]
> = [
  ["companyName", "companyDisplayName"],
  ["logoUrl", "logoUrl"],
  ["darkLogoUrl", "logoDarkUrl"],
  ["iconUrl", "iconUrl"],
  ["watermarkUrl", "watermarkUrl"],
  ["brandPrimary", "primaryColor"],
  ["brandSecondary", "secondaryColor"],
  ["accentColor", "accentColor"],
  ["typography", "typographyStyle"],
  ["pdfAppearance", "defaultDocumentTheme"],
  ["proposalStyle", "proposalStyle"],
  ["invoiceStyle", "invoiceStyle"],
  ["contractStyle", "contractStyle"],
  ["emailSignature", "emailSignature"],
  ["website", "websiteUrl"],
  ["phone", "phone"],
  ["licenseNumber", "licenseNumber"],
  ["address", "addressLine1"],
];

/** Only present keys map; omitted BrandProfile fields are left untouched. */
function mapSettingsToBrandProfile(
  input: UpdateOrganizationSettingsInput,
): Partial<Record<CanonicalBrandingField, string | null>> {
  const mapped: Partial<Record<CanonicalBrandingField, string | null>> = {};
  for (const [settingsKey, profileField] of SETTINGS_TO_BRAND_PROFILE) {
    if (Object.prototype.hasOwnProperty.call(input, settingsKey)) {
      mapped[profileField] = emptyToNull(input[settingsKey] as string | undefined);
    }
  }
  if (
    Object.prototype.hasOwnProperty.call(input, "insuranceProvider") ||
    Object.prototype.hasOwnProperty.call(input, "insurancePolicy")
  ) {
    mapped.insuranceSummary = combineInsuranceSummary(
      input.insuranceProvider ?? "",
      input.insurancePolicy ?? "",
    );
  }
  return mapped;
}

function resolveCanonicalBranding(
  legacy: Partial<OrganizationSettingsSnapshot>,
  organization: OrganizationBrandingShell,
  profile: BrandProfile | null | undefined
): Partial<OrganizationSettingsSnapshot> {
  const insurance = resolveInsurance(legacy, profile);
  return {
    companyName: canonicalString(profile, "companyDisplayName", legacyString(legacy, "companyName", organization.name)),
    logoUrl: canonicalString(profile, "logoUrl", legacyString(legacy, "logoUrl", organization.logoUrl ?? "")),
    darkLogoUrl: canonicalString(profile, "logoDarkUrl", legacyString(legacy, "darkLogoUrl", "")),
    iconUrl: canonicalString(profile, "iconUrl", legacyString(legacy, "iconUrl", "")),
    watermarkUrl: canonicalString(profile, "watermarkUrl", legacyString(legacy, "watermarkUrl", "")),
    brandPrimary: canonicalString(profile, "primaryColor", legacyString(legacy, "brandPrimary", "")),
    brandSecondary: canonicalString(profile, "secondaryColor", legacyString(legacy, "brandSecondary", "")),
    accentColor: canonicalString(profile, "accentColor", legacyString(legacy, "accentColor", "")),
    typography: canonicalString(profile, "typographyStyle", legacyString(legacy, "typography", "")),
    pdfAppearance: canonicalString(profile, "defaultDocumentTheme", legacyString(legacy, "pdfAppearance", "")),
    proposalStyle: canonicalString(profile, "proposalStyle", legacyString(legacy, "proposalStyle", "")),
    invoiceStyle: canonicalString(profile, "invoiceStyle", legacyString(legacy, "invoiceStyle", "")),
    contractStyle: canonicalString(profile, "contractStyle", legacyString(legacy, "contractStyle", "")),
    emailSignature: canonicalString(profile, "emailSignature", legacyString(legacy, "emailSignature", "")),
    website: canonicalString(profile, "websiteUrl", legacyString(legacy, "website", "")),
    phone: canonicalString(profile, "phone", legacyString(legacy, "phone", organization.phone ?? "")),
    licenseNumber: canonicalString(profile, "licenseNumber", legacyString(legacy, "licenseNumber", "")),
    insuranceProvider: insurance.provider,
    insurancePolicy: insurance.policy,
    address: canonicalString(profile, "addressLine1", legacyString(legacy, "address", organization.address ?? "")),
  };
}

function buildLazyBrandProfileAdoption(
  legacy: Partial<OrganizationSettingsSnapshot>,
  organization: OrganizationBrandingShell,
  profile: BrandProfile | null | undefined
): Partial<Record<CanonicalBrandingField, string | null>> | null {
  const adoption: Partial<Record<CanonicalBrandingField, string | null>> = {};
  const candidates: Array<[CanonicalBrandingField, keyof OrganizationSettingsSnapshot, string]> = [
    ["companyDisplayName", "companyName", organization.name],
    ["logoUrl", "logoUrl", organization.logoUrl ?? ""],
    ["logoDarkUrl", "darkLogoUrl", ""],
    ["iconUrl", "iconUrl", ""],
    ["watermarkUrl", "watermarkUrl", ""],
    ["primaryColor", "brandPrimary", ""],
    ["secondaryColor", "brandSecondary", ""],
    ["accentColor", "accentColor", ""],
    ["typographyStyle", "typography", ""],
    ["defaultDocumentTheme", "pdfAppearance", ""],
    ["proposalStyle", "proposalStyle", ""],
    ["invoiceStyle", "invoiceStyle", ""],
    ["contractStyle", "contractStyle", ""],
    ["emailSignature", "emailSignature", ""],
    ["websiteUrl", "website", ""],
    ["phone", "phone", organization.phone ?? ""],
    ["licenseNumber", "licenseNumber", ""],
    ["addressLine1", "address", organization.address ?? ""],
  ];

  for (const [profileField, settingsField, organizationFallback] of candidates) {
    if (profile && profile[profileField] !== null && profile[profileField] !== undefined) continue;
    const source = hasOwn(legacy, settingsField) ? legacyString(legacy, settingsField, "") : organizationFallback;
    if (source) adoption[profileField] = source;
  }

  if (!profile || profile.insuranceSummary === null || profile.insuranceSummary === undefined) {
    const provider = legacyString(legacy, "insuranceProvider", "");
    const policy = legacyString(legacy, "insurancePolicy", "");
    const summary = combineInsuranceSummary(provider, policy);
    if (summary) adoption.insuranceSummary = summary;
  }

  return Object.keys(adoption).length ? adoption : null;
}

function canonicalString(profile: BrandProfile | null | undefined, field: CanonicalBrandingField, fallback: string): string {
  const value = profile?.[field];
  return value === null || value === undefined ? fallback : value;
}

function legacyString(legacy: Partial<OrganizationSettingsSnapshot>, field: keyof OrganizationSettingsSnapshot, fallback: string): string {
  const value = legacy[field];
  return typeof value === "string" ? value : fallback;
}

function hasOwn(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function mergeSettingsJson(existing: unknown, input: UpdateOrganizationSettingsInput): Prisma.InputJsonValue {
  const previous = isRecord(existing) ? existing : {};
  return { ...previous, ...input } as Prisma.InputJsonValue;
}

const INSURANCE_SEPARATOR = " — ";

function combineInsuranceSummary(provider: string, policy: string): string | null {
  const normalizedProvider = provider.trim();
  const normalizedPolicy = policy.trim();
  if (!normalizedProvider && !normalizedPolicy) return null;
  if (!normalizedProvider) return normalizedPolicy;
  if (!normalizedPolicy) return normalizedProvider;
  return `${normalizedProvider}${INSURANCE_SEPARATOR}${normalizedPolicy}`;
}

function resolveInsurance(
  legacy: Partial<OrganizationSettingsSnapshot>,
  profile: BrandProfile | null | undefined
): { provider: string; policy: string } {
  if (profile?.insuranceSummary !== null && profile?.insuranceSummary !== undefined) {
    const [provider, ...policyParts] = profile.insuranceSummary.split(INSURANCE_SEPARATOR);
    return { provider, policy: policyParts.join(INSURANCE_SEPARATOR) };
  }
  return {
    provider: legacyString(legacy, "insuranceProvider", ""),
    policy: legacyString(legacy, "insurancePolicy", ""),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSettingsSnapshot(value: unknown): value is Partial<OrganizationSettingsSnapshot> {
  return isRecord(value);
}

function buildRoleProfiles(teamMembers: SettingsTeamMemberDTO[]): SettingsRoleProfileDTO[] {
  const roleMeta: Record<string, Pick<SettingsRoleProfileDTO, "title" | "description" | "status">> = {
    owner: {
      title: "Owner",
      description: "Full workspace control including billing, AI controls, and membership administration.",
      status: "system",
    },
    admin: {
      title: "Admin",
      description: "Operations and team administration without ownership transfer rights.",
      status: "system",
    },
    dispatcher: {
      title: "Dispatcher",
      description: "Customer operations, intake coordination, scheduling prep, and billing support.",
      status: "system",
    },
    technician: {
      title: "Technician",
      description: "Field delivery, job notes, and read access to assigned customer and project context.",
      status: "system",
    },
  };

  const profiles = canonicalRoles.map((role) => ({
    role,
    title: roleMeta[role].title,
    description: roleMeta[role].description,
    memberCount: teamMembers.filter((member) => normalizeRole(member.role) === role && member.status === "active").length,
    status: roleMeta[role].status,
  }));

  const legacyRoles = Array.from(
    new Set(teamMembers.map((member) => member.role).filter((role) => isLegacyRole(role)))
  );

  return [
    ...profiles,
    ...legacyRoles.map((role) => ({
      role,
      title: `${role[0].toUpperCase()}${role.slice(1)} (Legacy)`,
      description: `Deprecated compatibility role. Canonical beta role: ${normalizeRole(role)}.`,
      memberCount: teamMembers.filter((member) => member.role === role && member.status === "active").length,
      status: "system" as const,
    })),
  ];
}
