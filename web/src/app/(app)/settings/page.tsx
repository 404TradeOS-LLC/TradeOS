import type { Metadata } from "next";
import { SettingsConsole } from "@/components/settings/settings-console";
import { TodayHeroStylePicker } from "@/components/settings/today-hero-style-picker";
import { TourRelaunchButton } from "@/components/tour/tour-relaunch-button";
import { getAthenaDraftStatus } from "@/components/settings/athena-draft-status";
import { ATHENA_CAPABILITY_TIMEOUT_MS, getCachedAthenaCapabilities, getCachedOrganizationSettings } from "@/lib/cached-org-reads";
import { getPaymentTermsDefaults } from "@/lib/api";
import { PaymentTermsDefaultsForm } from "@/components/settings/payment-terms-defaults-form";
import { mergeTradeOsSettingsDraft } from "@/lib/settings";
import { resolveSupplierWorkflowIdentity } from "@/lib/supplierWorkflowIdentity";
import { getSession, getSessionToken } from "@/lib/session";

export const metadata: Metadata = {
  title: "Settings | TradeOS",
  description: "Company, brand, pricing, team, Athena, account, and personal settings.",
};

export default async function SettingsPage() {
  const token = await getSessionToken();
  const [persisted, athenaCapabilities, paymentTermsDefaultsResult] = token
    ? await Promise.all([
      getCachedOrganizationSettings(token),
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

  return (
    <>
      {/* S101 D5: Help home for re-launching the guided tour. */}
      <section
        aria-labelledby="settings-help-heading"
        className="mx-auto mb-4 flex w-full max-w-7xl flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-(--elev-1)"
      >
        <div className="min-w-0 flex-1">
          <h2 id="settings-help-heading" className="text-sm font-semibold text-foreground">
            Help
          </h2>
          <p className="text-sm text-muted-foreground">
            Replay the 90-second guided tour of estimate → proposal → invoice → job. Look only — nothing gets created or sent.
          </p>
        </div>
        <TourRelaunchButton />
      </section>
      <SettingsConsole
        supplierWorkflowIdentity={supplierWorkflowIdentity}
        authSubject={authSubject}
        athenaDraftStatus={getAthenaDraftStatus(athenaCapabilities?.draftConfiguration)}
        initialDraft={mergeTradeOsSettingsDraft(persisted?.settings)}
        settingsWriteContractVersion={persisted?.writeContractVersion}
        persistedSettingKeys={Object.keys(persisted?.settings ?? {})}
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
