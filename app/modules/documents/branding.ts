import { BrandStudioService, isTradeosDefaultUrl } from "../brand-studio/service";
import { prisma } from "../../db/client";
import type { DocumentFrameBrand } from "./frame";
import { documentEstimatorFromSettings, type ResolvedDocumentEstimator } from "./estimator";

const DEFAULT_BRAND = {
  primary: "#0f172a",
  secondary: "#f8fafc",
  accent: "#c2410c",
  typography: {
    style: "Professional",
    headingFontFamily: "\"IBM Plex Sans\", \"Inter\", \"Avenir Next\", sans-serif",
    bodyFontFamily: "\"Inter\", \"Avenir Next\", \"Segoe UI\", sans-serif",
    accentFontFamily: "\"IBM Plex Mono\", \"SFMono-Regular\", monospace",
  },
} as const;

/**
 * Resolve only the organization company name, with the same precedence
 * `getDocumentBrand` uses for the PDF header (first non-empty wins):
 *   1. an explicitly configured Brand Studio display name
 *      (`BrandProfile.companyDisplayName` — the raw row, not the profile DTO,
 *      whose display name is backfilled with the organization record name);
 *   2. a legacy stored organization-settings company name;
 *   3. a caller-supplied company name — the document's own configured name;
 *   4. the organization record name;
 *   5. "Your Company Name".
 *
 * The pure row-level form keeps the precedence in exactly one place:
 * `getDocumentBrand` calls it on the rows it already fetched, and the
 * proposal form default calls the async form. The two must never drift
 * apart (beta item #11): the form defaulted to the bare record name
 * ("404 TradeOS LLC") while the org trades under its configured name.
 * This resolver deliberately reads only the three name tables — no Brand
 * Studio profile/preview (logos, colors, typography) — because the
 * proposal create/preview path needs just the name.
 */
export function resolveCompanyNameFromRows(
  brandProfile: { companyDisplayName: string | null } | null | undefined,
  legacySettings: { settingsJson: unknown } | null | undefined,
  organization: { name: string | null } | null | undefined,
  fallbackCompanyName?: string,
): string {
  const legacy = asStringRecord(legacySettings?.settingsJson);
  return (
    firstNonEmpty(brandProfile?.companyDisplayName, legacy.companyName, fallbackCompanyName, organization?.name) ||
    "Your Company Name"
  );
}

/**
 * Include-cover org default, bound to `defaultCoverMode` (no migration):
 * "none" = cover off; editorial/minimal/photo-forward or unset = on.
 * Default ON (Billy Dec 26/27: keep the cover, option to leave it out).
 */
export function includeCoverDefaultFromCoverMode(defaultCoverMode: string | null | undefined): boolean {
  return (defaultCoverMode ?? "").trim().toLowerCase() !== "none";
}

/**
 * Cover precedence: explicit per-document input > org default > ON.
 */
export function resolveIncludeCover(
  explicit: boolean | undefined,
  brand: Pick<DocumentFrameBrand, "includeCoverDefault" | "defaultCoverMode"> | null | undefined,
): boolean {
  if (explicit !== undefined) return explicit;
  if (brand?.includeCoverDefault !== undefined) return brand.includeCoverDefault;
  if (brand?.defaultCoverMode !== undefined) return includeCoverDefaultFromCoverMode(brand.defaultCoverMode);
  return true;
}

export async function resolveOrganizationCompanyName(orgId: string, fallbackCompanyName?: string): Promise<string> {
  const [brandProfile, legacySettings, organization] = await Promise.all([
    prisma.brandProfile.findUnique({ where: { organizationId: orgId }, select: { companyDisplayName: true } }),
    prisma.organizationSettings.findUnique({ where: { orgId }, select: { settingsJson: true } }),
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } }),
  ]);
  return resolveCompanyNameFromRows(brandProfile, legacySettings, organization, fallbackCompanyName);
}

/**
 * Organization Settings estimator default only (D10) — the value frozen
 * into a proposal/contract snapshot at issue when no per-document
 * override exists. Reads only the settings row; no Brand Studio fetch.
 */
export async function getOrganizationEstimatorDefault(
  orgId?: string,
): Promise<ResolvedDocumentEstimator | null> {
  if (!orgId) return null;
  const row = await prisma.organizationSettings.findUnique({
    where: { orgId },
    select: { settingsJson: true },
  });
  return documentEstimatorFromSettings(row?.settingsJson);
}

/**
 * Resolve document branding from the authenticated organization context.
 *
 * The company name follows `resolveCompanyNameFromRows` (see above). The
 * document name outranks the bare organization record name: the record
 * name is the account name, not the contractor's configured trading name,
 * and the Brand Studio backfill used to promote it into the display-name
 * slot, silently discarding the name the user set on the document.
 * Persisted organization brand data still wins over the document name, so
 * an org rebrand propagates to older documents whose stored name was only
 * a form default.
 */
export async function getDocumentBrand(orgId?: string, fallbackCompanyName?: string): Promise<DocumentFrameBrand> {
  if (!orgId) return fromFallback(fallbackCompanyName);

  const service = new BrandStudioService();
  const [profile, settings, preview, organization, legacySettings, brandProfile] = await Promise.all([
    service.getProfile(orgId),
    service.getDocumentSettings(orgId),
    service.getPreview(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, phone: true, email: true, address: true, logoUrl: true } }),
    prisma.organizationSettings.findUnique({ where: { orgId }, select: { settingsJson: true } }),
    prisma.brandProfile.findUnique({ where: { organizationId: orgId }, select: { companyDisplayName: true } }),
  ]);
  const legacy = asStringRecord(legacySettings?.settingsJson);

  return {
    companyName: resolveCompanyNameFromRows(brandProfile, legacySettings, organization, fallbackCompanyName),
    tagline: profile.tagline,
    logoUrl: safeAssetUrl(
      resolveDocumentLogoUrl(preview.resolvedLogoUrls.logoUrl, legacy.logoUrl, organization?.logoUrl),
    ),
    colors: {
      primary: safeHex(preview.validatedColors.primary, DEFAULT_BRAND.primary),
      secondary: safeHex(preview.validatedColors.secondary, DEFAULT_BRAND.secondary),
      accent: safeHex(preview.validatedColors.accent, DEFAULT_BRAND.accent),
    },
    typography: preview.typography,
    websiteUrl: firstNonEmpty(profile.websiteUrl, legacy.website),
    phone: firstNonEmpty(profile.phone, legacy.phone, organization?.phone),
    email: firstNonEmpty(profile.email, organization?.email),
    addressLine1: firstNonEmpty(profile.addressLine1, legacy.address, organization?.address),
    addressLine2: safeText(profile.addressLine2),
    city: safeText(profile.city),
    state: safeText(profile.state),
    postalCode: safeText(profile.postalCode),
    licenseNumber: safeText(profile.licenseNumber),
    insuranceSummary: safeText(profile.insuranceSummary),
    bondingSummary: safeText(profile.bondingSummary),
    serviceAreas: profile.serviceAreas,
    certifications: profile.certifications,
    showPoweredByTradeOS: settings.showPoweredByTradeOS,
    showLicenseNumber: settings.showLicenseNumber,
    showInsuranceSummary: settings.showInsuranceSummary,
    includeCoverDefault: includeCoverDefaultFromCoverMode(settings.defaultCoverMode),
    defaultCoverMode: settings.defaultCoverMode,
    // D10: Settings estimator default rides the brand so every live
    // renderer (proposal/contract/invoice) inherits it as the lowest
    // hybrid layer. Empty settings = null = no block (dark by default).
    estimatorDefault: documentEstimatorFromSettings(legacySettings?.settingsJson),
  };
}

function fromFallback(companyName?: string): DocumentFrameBrand {
  return {
    companyName: companyName || "Your Company Name",
    tagline: "",
    logoUrl: null,
    colors: { primary: DEFAULT_BRAND.primary, secondary: DEFAULT_BRAND.secondary, accent: DEFAULT_BRAND.accent },
    typography: DEFAULT_BRAND.typography,
    websiteUrl: "",
    phone: "",
    email: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    state: "",
    postalCode: "",
    serviceAreas: [],
    certifications: [],
    licenseNumber: "",
    insuranceSummary: "",
    bondingSummary: "",
    // F9 §11.2: the "Powered by TradeOS" footer defaults ON when no
    // organization context (and no stored opt-out) exists to say otherwise.
    showPoweredByTradeOS: true,
    showLicenseNumber: true,
    showInsuranceSummary: true,
    includeCoverDefault: true,
    defaultCoverMode: "editorial",
  };
}

function safeHex(value: string, fallback: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

/**
 * A TradeOS package URL is a display fallback, not the organization's own
 * brand: a legacy stored logo outranks it, exactly as it did before the
 * master logo package landed (the resolved URL used to be empty for an
 * unbranded org, so the legacy fallbacks were reached). An explicit or
 * asset logo — anything that is not a package URL — still wins over legacy,
 * and an org with no logo anywhere still gets the package lockup.
 */
function resolveDocumentLogoUrl(
  resolved: string | null | undefined,
  legacySettingsLogo: string | undefined,
  organizationLogo: string | null | undefined,
): string | null {
  if (resolved && !isTradeosDefaultUrl(resolved)) return resolved;
  return legacySettingsLogo || organizationLogo || resolved || null;
}

function safeAssetUrl(value: string | null): string | null {
  if (!value) return null;
  if (value.startsWith("/")) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function safeText(value: string): string {
  return value.trim();
}

function firstNonEmpty(...values: Array<string | null | undefined>): string {
  return values.map((value) => (typeof value === "string" ? value.trim() : "")).find(Boolean) ?? "";
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")
  );
}
