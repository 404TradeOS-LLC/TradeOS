import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Settings opens on Company with seven real sections in one list (Lane F)", async () => {
  const source = await readSource("./settings-console.tsx");
  const schema = await readSource("./settings-schema.tsx");

  assert.match(source, /useState\("company"\)/);
  assert.match(source, /const sectionOrderIds = \["company", "brand-documents", "costbook", "team", "ai", "account", "personal"\]/);
  assert.doesNotMatch(source, /Advanced \/ admin/);
  assert.equal((schema.match(/^    id: "/gm) ?? []).length, 7);
  assert.doesNotMatch(source, /selectedSection\.stats\.map/);
  // Non-admins are read-only, never edit-then-403.
  assert.match(source, /Read-only: workspace settings can be changed by an owner or admin/);
  assert.match(source, /if \(!canManageWorkspace\) return;/);
});

test("Settings labels match the canonical contractor language", async () => {
  const schema = await readSource("./settings-schema.tsx");

  assert.match(schema, /id: "costbook",\n\s+title: "Pricing"/);
  assert.match(schema, /id: "team",\n\s+title: "Team & Access"/);
  assert.match(schema, /id: "brand-documents",\n\s+title: "Brand & Documents"/);
  assert.match(schema, /id: "ai",\n\s+title: "Athena"/);
  assert.match(schema, /href: "\/brand-studio"/);
  assert.match(schema, /label: "TradeOS subscription"/);
  assert.match(schema, /label: "Customer card payments"/);
  // Write-only controls are cut from the UI (stored values retained).
  for (const key of ["emailNotifications", "smsNotifications", "pushNotifications", "proposalTemplate", "passwordPolicy", "mfaRequired", "apiTokenPolicy", "overheadPercent", "crmPipelineMode", "estimateApprovalFlow", "brandPrimary", "logoUrl"]) {
    assert.ok(!schema.includes(`key: "${key}"`), `${key} must not be editable in Settings`);
  }
  assert.doesNotMatch(schema, /id: "(templates|integrations|billing|backups|audit-log|notifications|documents|branding|developer|api-keys|security|general|estimating|crm|knowledge-engine)"/);
});

test("Settings negotiates the write payload with the authenticated API response", async () => {
  const source = await readSource("./settings-console.tsx");
  const page = await readSource("../../app/(app)/settings/page.tsx");

  assert.match(page, /settingsWriteContractVersion=\{persisted\?\.writeContractVersion\}/);
  assert.match(source, /body: JSON\.stringify\(buildOrganizationSettingsWrite\(draft, savedDraft, settingsWriteContractVersion\)\)/);
  assert.match(source, /setPersistedKeys\(new Set\(Object\.keys\(result\.settings\)\)\)/);
});

test("organization-specific fallback values are blank rather than fabricated business facts", async () => {
  const settings = await readSource("../../lib/settings.ts");

  assert.match(settings, /companyName: ""/);
  assert.match(settings, /address: ""/);
  assert.match(settings, /licenseNumber: ""/);
  assert.match(settings, /costRegion: ""/);
  assert.match(settings, /laborRate: ""/);
  assert.match(settings, /supplierPreference: ""/);
  assert.match(settings, /aiMonthlyBudget: ""/);
  assert.doesNotMatch(settings, /TradeOS Roofing & Exteriors|742 Market Street|Builders Mutual|Beacon \+ ABC Supply|1800/);
  assert.match(settings, /timezone: "America\/Indiana\/Indianapolis"/);
});

test("missing persisted settings are disclosed as product defaults", async () => {
  const source = await readSource("./settings-console.tsx");
  const page = await readSource("../../app/(app)/settings/page.tsx");

  assert.match(page, /persistedSettingKeys=\{Object\.keys\(persisted\?\.settings \?\? \{\}\)\}/);
  assert.match(source, /Product default; not yet saved for this organization/);
  assert.match(source, /persistedKeys\.has\(String\(item\.key\)\)/);
});

test("Pricing preserves Costbook provenance boundaries and does not invent trust", async () => {
  const source = await readSource("./settings-console.tsx");

  assert.match(source, /Costbook provenance still governs actual price trust/);
  assert.match(source, /never turn stale, placeholder, or unverified supplier pricing into trusted precision/);
  assert.match(source, /href="\/costbook"/);
  // Payment-default edits live in the form's local state; it stays mounted
  // (hidden) across section switches instead of unmounting and losing them.
  assert.match(source, /<div hidden=\{selectedSection\.id !== "costbook"\}>\{paymentTermsForm\}<\/div>/);
  assert.doesNotMatch(source, /selectedSection\.id === "costbook" \? paymentTermsForm : null/);
});

test("Settings has no developer section claiming live health or hidden inventory", async () => {
  const page = await readSource("../../app/(app)/settings/page.tsx");
  const source = await readSource("./settings-console.tsx");
  const schema = await readSource("./settings-schema.tsx");

  assert.doesNotMatch(schema, /id: "developer"/);
  assert.doesNotMatch(page, /developerMeta/);
  assert.doesNotMatch(source, /sampleData: true/);
  assert.doesNotMatch(page, /healthStatus: "Nominal"/);
});

test("ABC error explanations are server-filtered, nullable and do not update prices", async () => {
  const source = await readSource("../costbook/abc-supplier-panel.tsx");
  assert.match(source, /providerStatusMessage: result\.providerStatusMessage \?\? null/);
  assert.match(source, /ABC response: \$\{abcProbe\.providerStatusMessage\}/);
  assert.match(source, /ABC did not provide a safe item-level explanation/);
  assert.match(source, /No price was saved or approved/);
});

test("ABC account selection stays read-only and only uses the authenticated same-origin API", async () => {
  const source = await readSource("../costbook/abc-supplier-panel.tsx");
  assert.match(source, /clientFetch<\{ accounts: AbcShipToAccountOption\[\] \}>/);
  assert.match(source, /"\/api\/v1\/supplier-integrations\/abc\/accounts"/);
  assert.match(source, /ABC Supply accounts and branches/);
  assert.match(source, /Find ABC accounts/);
  assert.match(source, /id="abc-shipto-account"/);
  assert.match(source, /id="abc-branch"/);
  assert.match(source, /setSelectedAbcBranch\(""\)/);
  assert.match(source, /Selection is temporary and read-only/);
  assert.match(source, /the ABC price test still uses its separately configured sandbox account/);
  assert.match(source, /abcAccountDiscovery\.state === "needs-authorization"/);
  assert.doesNotMatch(source, /localStorage\.setItem\("abc/);
});

test("selected ABC quote is explicit, account/branch bound, and no-write", async () => {
  const source = await readSource("../costbook/abc-supplier-panel.tsx");
  assert.match(source, /"\/api\/v1\/supplier-integrations\/abc\/selected-price-probe"/);
  assert.match(source, /shipToNumber: selectedAbcAccount\.number/);
  assert.match(source, /branchNumber: selectedAbcBranch/);
  assert.match(source, /Test selected ABC price/);
  assert.match(source, /02GASTZ3WW/);
  assert.match(source, /result\.materialCreated \|\| result\.priceApplied \|\| result\.accountPreferenceSaved/);
  assert.match(source, /Material unit mapping was not verified/);
  assert.match(source, /setAbcSelectedQuote\(\{ state: "idle" \}\)/);
  assert.doesNotMatch(source, /localStorage\.setItem\("abc/);
});

test("ABC selected quote aborts stale requests when account, branch, or SKU changes", async () => {
  const source = await readSource("../costbook/abc-supplier-panel.tsx");
  assert.match(source, /const abcQuoteVersion = useRef\(0\)/);
  assert.match(source, /abcQuoteAbortRef\.current\?\.abort\(\)/);
  assert.match(source, /if \(version !== abcQuoteVersion\.current\) return/);
  assert.match(source, /signal: controller\.signal/);
  assert.match(source, /resetAbcSelectedQuote\(\)/);
});

test("selected sandbox diagnostics show only server-screened failed-line explanations", async () => {
  const source = await readSource("../costbook/abc-supplier-panel.tsx");
  assert.match(source, /providerStatusMessage: string \| null/);
  assert.match(source, /providerStatusMessage: result\.providerStatusMessage/);
  assert.match(source, /ABC says:/);
  assert.match(source, /No price or account preference was saved/);
});

test("Add member uses the session subject as the sign-in ID, not the application user UUID", async () => {
  const page = await readSource("../../app/(app)/settings/page.tsx");
  const consoleSource = await readSource("./settings-console.tsx");
  const form = await readSource("./add-member-form.tsx");

  // The page derives the displayed ID from the verified session subject —
  // the authentication subject the backend looks members up by — and never
  // from the application user UUID.
  assert.match(page, /const session = await getSession\(\);/);
  assert.match(page, /const authSubject = session\?\.sub \?\? null;/);
  assert.match(page, /authSubject=\{authSubject\}/);
  assert.doesNotMatch(page, /authSubject=\{.*currentUserId/);
  assert.match(consoleSource, /authSubject: string \| null;/);
  assert.match(consoleSource, /Your TradeOS sign-in ID/);
  assert.match(consoleSource, /it is not the application user UUID shown under Supplier workflow IDs/);
  assert.match(consoleSource, /selectedSection\.id === "team" && authSubject/);
  // The form must point the owner at the sign-in ID, never at the Supplier
  // workflow IDs card that shows the application user UUID.
  assert.match(form, /TradeOS sign-in ID/);
  assert.match(form, /Your TradeOS\s+sign-in ID/);
  assert.match(form, /Do not use the application user UUID under Supplier workflow IDs/);
  assert.doesNotMatch(form, /shown on the person.*under Supplier workflow IDs/);
});

test("Send invite is owner-only, invites only technician/dispatcher, and never handles the raw token", async () => {
  const consoleSource = await readSource("./settings-console.tsx");
  const form = await readSource("./send-invite-form.tsx");
  const lib = await readSource("../../lib/send-invite.ts");

  // The console shows the form only to owners: the invite endpoint is
  // owner-only (requireRoles ["owner"]), while Add member is offered to
  // owner/admin via canManageWorkspace. An admin must never see a form
  // that would 403 on submit.
  assert.match(consoleSource, /import { SendInviteForm } from "\.\/send-invite-form";/);
  assert.match(
    consoleSource,
    /selectedSection\.id === "team" && initialWorkspaceData\.currentRole === "owner"/
  );
  assert.match(consoleSource, /<SendInviteForm \/>/);
  // The form is the invite counterpart to Add member: it emails a person
  // with no account yet, it does not attach an existing sign-in.
  assert.match(form, /does not have a TradeOS account yet/);
  assert.match(form, /submitSendInvite/);
  assert.match(form, /useState<SendInviteRole>\("technician"\)/);
  assert.match(form, /expire in 7 days/);
  assert.match(form, /not listed in the team directory/);
  assert.match(form, /Invite created for/);
  assert.match(form, /scheduled for delivery/);
  assert.match(form, /Could not send invite:/);
  // A 201 means the invite was created and the email scheduled — not that
  // it was delivered (production delivery silently fails until #872 is
  // fixed). The copy must never promise the recipient will get the email.
  assert.doesNotMatch(form, /Invite sent to/);
  assert.doesNotMatch(form, /get an email|will receive email/);
  // The raw invitation token is a non-production server extra: neither the
  // form nor the helper may name it, render it, or return it.
  assert.doesNotMatch(form, /inviteToken/);
  assert.doesNotMatch(lib, /inviteToken/);
  assert.match(lib, /method: "POST"/);
  assert.match(lib, /"\/api\/v1\/account\/invites"/);
  assert.match(lib, /sendInviteRoles = \["technician", "dispatcher"\]/);
});

test("Settings draft is initialized once from props and never re-synced — the shell remount is what discards it", async () => {
  const source = await readSource("./settings-console.tsx");

  // useState takes the initial draft only on mount. A workspace switch that
  // re-renders the page with the next workspace's settings passes a new
  // initialDraft prop, but this component keeps the old draft — and Save
  // PATCHes that draft under the current session. The (app) shell's
  // workspace key must therefore remount this component on every switch;
  // no prop-sync effect here may silently "fix" it by discarding edits.
  assert.match(source, /const \[draft, setDraft\] = useState\(initialDraft\);/);
  assert.match(source, /const \[savedDraft, setSavedDraft\] = useState\(initialDraft\);/);
  assert.doesNotMatch(source, /setDraft\(initialDraft\)/);
});

test("disconnected Athena settings have no editable controls", async () => {
  const schema = await readSource("./settings-schema.tsx");
  const athena = schema.split('id: "ai",')[1].split('id: "account",')[0];

  for (const key of [
    "aiProvider", "defaultModel", "temperature", "aiMonthlyBudget", "promptTemplate",
    "aiPermissions", "voiceTranscription", "ocrEnabled", "autoEstimate",
    "embeddingsModel", "cachePolicy",
  ]) {
    assert.ok(!schema.includes(`key: "${key}"`), `${key} must not be editable`);
  }
  assert.match(athena, /value: "Unavailable"/);
  assert.match(athena, /Previously saved values are retained/);
});

test("the Athena settings panel derives draft status from the authenticated capability read", async () => {
  const page = await readSource("../../app/(app)/settings/page.tsx");
  const source = await readSource("./settings-console.tsx");

  assert.match(page, /getCachedAthenaCapabilities\(token, AbortSignal\.timeout\(ATHENA_CAPABILITY_TIMEOUT_MS\)\)/);
  assert.match(page, /athenaDraftStatus=\{getAthenaDraftStatus\(athenaCapabilities\?\.draftConfiguration\)\}/);
  assert.match(source, /selectedSection\.id === "ai"[\s\S]*?<StatusGrid items=\{\[athenaDraftStatus\]\} \/>/);
});

test("Knowledge Engine shows live read-only counts without sample runtime statistics", async () => {
  const schema = await readSource("./settings-schema.tsx");
  const knowledge = schema.split('id: "ai",')[1].split('id: "account",')[0];
  const consoleSource = await readSource("./settings-console.tsx");
  const panel = await readSource("./knowledge-engine-panel.tsx");
  const statsClient = await readSource("../../lib/knowledge-engine-stats.ts");

  assert.doesNotMatch(knowledge, /sampleData: true|98\.7%|81%|Last sync 17 min ago|12,418 SKUs/);
  assert.doesNotMatch(knowledge, /key: "(embeddingsModel|cachePolicy)"/);
  // Embeddings/cache controls still do not exist; diagnostics are now
  // the live panel, not an "Unavailable" scaffold.
  assert.match(knowledge, /label: "Provider, model, and budget controls", value: "Unavailable"/);
  assert.doesNotMatch(knowledge, /label: "Knowledge diagnostics", value: "Unavailable"/);
  assert.match(consoleSource, /selectedSection\.id === "ai"[\s\S]*?<KnowledgeEnginePanel/);
  assert.match(statsClient, /clientFetch<unknown>\("\/knowledge\/documents\/stats"\)/);
  // Counts are measured, never hardcoded into the UI.
  assert.doesNotMatch(panel, /9,?222|8,?080/);
  assert.doesNotMatch(statsClient, /9,?222|8,?080/);
  // A failed read is unavailable with a retry, never zeros; withdrawn
  // material is stated as not visible rather than counted.
  assert.match(panel, /Live counts are unavailable right now/);
  assert.match(panel, /Withdrawn and unapproved material is not visible/);
  assert.match(panel, /href="\/costbook\/references"/);
  // Stale visibility: stale/unverified counts, the next recheck
  // deadline, freshness notices, and the per-authority breakdown
  // all render from the measured payload — no hardcoded cohort
  // counts or dates in the UI, and the D2 reference-data label is
  // never used for the stale state.
  assert.match(panel, /label: "Stale passages"/);
  assert.match(panel, /label: "Unverified passages"/);
  assert.match(panel, /label: "Next recheck deadline"/);
  assert.match(panel, /knowledgeFreshnessNotices\(stats\)/);
  assert.match(panel, /Freshness by authority kind/);
  assert.doesNotMatch(panel, /confirm before quoting/);
  assert.doesNotMatch(statsClient, /confirm before quoting/);
  assert.doesNotMatch(panel, /2027-01-02|2026-12-03/);
  assert.match(statsClient, /Stale — last verified/);
});

test("workspace administrators can reach existing Athena diagnostics and usage from Settings", async () => {
  const consoleSource = await readSource("./settings-console.tsx");

  assert.match(consoleSource, /initialWorkspaceData\.canManageWorkspace && selectedSection\.id === "ai"/);
  assert.match(consoleSource, /href="\/athena\/ops"/);
  assert.match(consoleSource, /href="\/athena\/models"/);
});

test("Athena observability identifies estimated cost as an estimate", async () => {
  const ops = await readSource("../../app/(app)/athena/ops/page.tsx");
  const models = await readSource("../../app/(app)/athena/models/page.tsx");

  assert.match(ops, /label="Estimated cost" value=\{formatAthenaUsd\(overview\.totalCostUsd\)\}/);
  assert.match(models, /label="Estimated cost" value=\{formatAthenaUsd\(cost\.totalEstimatedUsd\)\}/);
});

test("Athena diagnostics links protect unsaved Settings changes", async () => {
  const source = await readSource("./settings-console.tsx");

  assert.match(source, /if \(dirty && !window\.confirm\("Leave Settings and discard unsaved changes\?"\)\) \{/);
  assert.match(source, /href="\/athena\/ops" onNavigate=\{confirmSettingsNavigation\}/);
  assert.match(source, /href="\/athena\/models" onNavigate=\{confirmSettingsNavigation\}/);
});

test("Athena Models shows the current UTC spend guard separately from history", async () => {
  const page = await readSource("../../app/(app)/athena/models/page.tsx");

  assert.match(page, /getAthenaDailySpend\(token\)\.catch\(\(\) => null\)/);
  assert.match(page, /Daily Gemini circuit breaker/);
  assert.match(page, /Recorded spend today/);
  assert.match(page, /active\.state === "reached"/);
  assert.match(page, /Daily spend status unavailable/);
  assert.match(page, /In-flight requests may add spend/);
});

test("only workspace managers see the revisioned Athena organization policy control", async () => {
  const consoleSource = await readSource("./settings-console.tsx");
  const form = await readSource("./athena-organization-policy.tsx");

  assert.match(consoleSource, /selectedSection\.id === "ai" && initialWorkspaceData\.canManageWorkspace[\s\S]*?<AthenaOrganizationPolicy\s*\/>/);
  assert.match(form, /"\/api\/v1\/athena\/organization-policy"/);
  assert.match(form, /expectedRevision: policy\.revision/);
  assert.match(form, /error\.status === 409/);
  assert.match(form, /role="alert"/);
});

test("Athena Models loads monthly estimates independently from historical metrics", async () => {
  const page = await readSource("../../app/(app)/athena/models/page.tsx");
  assert.match(page, /<Suspense[\s\S]*?<MonthlySpendPanel token=\{token\}/);
  assert.match(page, /getAthenaMonthlySpend\(token\)\.catch\(\(\) => null\)/);
  assert.match(page, /Estimated spend this month/);
  assert.match(page, /Monthly spending limit is unconfigured/);
});

test("Settings shows no sample-data sections or invented records", async () => {
  const schema = await readSource("./settings-schema.tsx");
  const source = await readSource("./settings-console.tsx");
  assert.doesNotMatch(schema, /sampleData: true/);
  assert.doesNotMatch(schema, /Maya Chen|Chris Romero|RC1 Pro|Storm restoration|Estimate Engine Worker|Nightly workspace snapshot/);
  assert.doesNotMatch(source, /"(templates|integrations|billing|backups|audit-log)"/);
  // Live controls survive: ABC status link under Pricing (cluster lives
  // in Costbook, Lane F stack 2); security is a link to the
  // real TOTP page, not policy theatre.
  assert.match(schema, /href: "\/settings\/security"/);
  assert.doesNotMatch(schema, /id: "api-policy"|id: "security-policies"/);
  assert.match(source, /selectedSection\.id === "costbook"/);
  assert.match(source, /href="\/costbook#abc-supplier"/);
  assert.doesNotMatch(source, /selected-price-probe|price-probe|Find ABC accounts/);
});

test("Push stays disabled and honest until a delivery path exists", async () => {
  const schema = await readSource("./settings-schema.tsx");
  const source = await readSource("./settings-console.tsx");
  const push = schema.split('key: "pushNotifications",')[1].split("}),")[0];

  // No service worker / web-push / VAPID path exists in web or app, so
  // the toggle must not accept a preference nothing can deliver.
  assert.match(push, /label: "Push \(not available yet\)"/);
  assert.match(push, /No push delivery is connected yet, so this stays off/);
  assert.match(push, /disabled: true/);
  assert.doesNotMatch(schema, /Browser or future mobile push notifications/);
  assert.match(source, /disabled=\{field\.disabled\}/);
});

test("Pricing policy empty state explains the legacy suggestion mapping", async () => {
  const panel = await readSource("./pricing-policy-panel.tsx");

  assert.match(panel, /new estimates still start\s+at 0% until you apply it/);
  assert.match(panel, /legacy suggestion carries 0%\s+overhead/);
  assert.match(panel, /its percentage becomes the\s+estimate&apos;s profit percentage/);
  assert.match(panel, /confirm the\s+mapping before copying the pricing defaults/);
});
