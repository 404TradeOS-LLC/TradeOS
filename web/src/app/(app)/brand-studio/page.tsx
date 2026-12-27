import type { Metadata } from "next";
import { BrandStudioConsole } from "@/components/brand-studio/brand-studio-console";
import type { BrandStudioSettingsBundle } from "@/lib/brand-studio";
import {
  getBrandStudioAssets,
  getBrandStudioDocumentSettings,
  getBrandStudioPreview,
  getBrandStudioProfile,
  getOrganizationSettings,
} from "@/lib/api";
import { getSessionToken } from "@/lib/session";

export const metadata: Metadata = {
  title: "Brand Studio | TradeOS",
  description: "Manage the white-label identity that TradeOS uses across proposals, contracts, invoices, reports, and client-facing experiences.",
};

export default async function BrandStudioPage() {
  const token = await getSessionToken();
  if (!token) return null;

  const [profile, assets, documentSettings, preview, access] = await Promise.all([
    getBrandStudioProfile(token),
    getBrandStudioAssets(token),
    getBrandStudioDocumentSettings(token),
    getBrandStudioPreview(token),
    // Role gate: non-admins get a read-only Brand Studio instead of
    // edit-then-403. A failed lookup also fails closed to read-only, but
    // is reported separately so the banner does not blame the user's role
    // for what may be a transient request failure.
    getOrganizationSettings(token)
      .then((settings) => ({ settings, lookupFailed: false }))
      .catch(() => ({ settings: null, lookupFailed: true })),
  ]);

  const initialSettings: BrandStudioSettingsBundle = {
    profile,
    assets,
    documentSettings,
    preview,
  };

  return (
    <BrandStudioConsole
      initialSettings={initialSettings}
      canManageWorkspace={access.settings?.canManageWorkspace ?? false}
      accessLookupFailed={access.lookupFailed}
    />
  );
}
