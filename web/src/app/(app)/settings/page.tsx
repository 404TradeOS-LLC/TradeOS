import type { Metadata } from "next";
import { SettingsConsole } from "@/components/settings/settings-console";
import { TodayHeroStylePicker } from "@/components/settings/today-hero-style-picker";
import { getAthenaDraftStatus } from "@/components/settings/athena-draft-status";
import { ATHENA_CAPABILITY_TIMEOUT_MS, getCachedAthenaCapabilities } from "@/lib/cached-org-reads";
import { getOrganizationSettings, getPaymentTermsDefaults } from "@/lib/api";
import { PaymentTermsDefaultsForm } from "@/components/settings/payment-terms-defaults-form";
import { mergeTradeOsSettingsDraft } from "@/lib/settings";
import { resolveSupplierWorkflowIdentity } from "@/lib/supplierWorkflowIdentity";
import { getSession, getSessionToken } from "@/lib/session";

export const metadata: Metadata = {
  title: "Settings | TradeOS",
  description: "Company, brand, pricing, team, Athena, account, and personal settings.",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ abc_oauth?: string | string[] }>;
}) {
  const token = await getSessionToken();
  const [persisted, athenaCapabilities, paymentTermsDefaultsResult] = token
    ? await Promise.all([
      getOrganizationSettings(token),
      getCachedAthenaCapabilities(token, AbortSignal.timeout(ATHENA_CAPABILITY_TIMEOUT_MS)).catch(() => null),
      // S102 D5 defaults; null when none saved or API predates S102.
      // Operational failures surface as unavailable, never as "none saved".
      getPaymentTermsDefaults(token)
        .then((defaults) => ({ defaults, unavailable: false }))
        .catch(() => ({ defaults: null, unavailable: true })),
    ])
    : [null, null, { defaults: null, unavailable: false }];
  const supplierWorkflowIdentity = resolveSupplierWorkflowIdentity(persisted);
  // The session subject IS the authentication subject: bootstrap stores
  // claims.sub as AppUser.authSubject, local tokens sign sub as the auth
  // subject, and resolveAuthContext matches on it. It is not the application
  // user UUID (AppUser.id) shown under Supplier workflow IDs — the Add
  // member form needs this value, so the console shows it as the person's
  // sign-in ID for them to share with a workspace owner.
  const session = await getSession();
  const authSubject = session?.sub ?? null;
  // Server-read OAuth result flag: passed as a prop so the server render and
  // the client hydration agree (reading window.location in the client would
  // produce a hydration mismatch).
  const rawAbcOAuth = (await searchParams).abc_oauth;
  const initialAbcOAuthResult =
    rawAbcOAuth === "success" || rawAbcOAuth === "error" ? rawAbcOAuth : null;

  return (
    <>
      <SettingsConsole
        supplierWorkflowIdentity={supplierWorkflowIdentity}
        authSubject={authSubject}
        athenaDraftStatus={getAthenaDraftStatus(athenaCapabilities?.draftConfiguration)}
        initialDraft={mergeTradeOsSettingsDraft(persisted?.settings)}
        settingsWriteContractVersion={persisted?.writeContractVersion}
        persistedSettingKeys={Object.keys(persisted?.settings ?? {})}
        initialAbcOAuthResult={initialAbcOAuthResult}
        initialWorkspaceData={{
          currentRole: persisted?.currentRole ?? "technician",
          canManageWorkspace: persisted?.canManageWorkspace ?? false,
          teamMembers: persisted?.teamMembers ?? [],
          roleProfiles: persisted?.roleProfiles ?? [],
        }}
        paymentTermsForm={
          <PaymentTermsDefaultsForm defaults={paymentTermsDefaultsResult.defaults} unavailable={paymentTermsDefaultsResult.unavailable} readOnly={!(persisted?.canManageWorkspace ?? false)} />
        }
        heroStylePicker={<TodayHeroStylePicker userScope={persisted?.currentUserId ?? null} />}
      />
    </>
  );
}
