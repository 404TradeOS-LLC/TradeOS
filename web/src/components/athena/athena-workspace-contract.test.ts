import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import type { AthenaKernelResult } from "../../lib/athena-client";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("root Athena route is the contractor workspace and operator observability lives in four tabs", async () => {
  const rootPage = await readSource("../../app/(app)/athena/page.tsx");
  const operationsPage = await readSource("../../app/(app)/athena/operations/page.tsx");
  const overviewSection = await readSource("./athena-overview-section.tsx");
  const legacyOpsPage = await readSource("../../app/(app)/athena/ops/page.tsx");
  const nav = await readSource("../../lib/athena-operator-nav.ts");

  assert.match(rootPage, /AthenaWorkspace/);
  assert.doesNotMatch(rootPage, /getAthenaObservabilityOverview|SummaryMetricCard|AthenaWindowSwitcher/);
  // One owner/admin gate on the Operations tab; sections receive the token.
  assert.match(operationsPage, /getAthenaOperatorContext/);
  assert.match(operationsPage, /AthenaSectionTabs active="operations"/);
  assert.match(operationsPage, /AthenaOperationsViewTabs active=\{view\}/);
  assert.match(overviewSection, /getAthenaObservabilityOverview/);
  assert.match(overviewSection, /Promise\.allSettled/);
  assert.match(overviewSection, /alertsLoadState/);
  // Seven tabs collapsed to four; legacy /athena/ops redirects to the view.
  assert.match(nav, /label: "Operations"/);
  assert.match(nav, /label: "Approvals"/);
  assert.match(nav, /label: "Traces"/);
  assert.match(nav, /label: "Models & Cost"/);
  assert.match(legacyOpsPage, /redirect\(athenaOperationsViewHref\("overview", query\.window\)\)/);
});

test("Athena kernel client preserves typed terminal envelopes through the authenticated proxy", async () => {
  const client = await readSource("../../lib/athena-client.ts");

  assert.match(client, /fetch\("\/api\/proxy\/athena\/chat"/);
  assert.match(client, /if \(isAthenaKernelResult\(body\)\) return body/);
  assert.match(client, /selectedScope: input\.selectedScope/);
  assert.match(client, /conversationId: input\.conversationId/);
  assert.match(client, /idempotencyKey: input\.idempotencyKey/);
  assert.match(client, /channel: input\.channel \?\? "text"/);
  assert.match(client, /platform: "web"/);
  assert.doesNotMatch(client, /clientFetch<AthenaKernelResult>/);
  assert.doesNotMatch(client, /\/api\/v1\/(jobs|projects|estimates|invoices|customers)\//);
});

test("Athena workspace renders truthful kernel states without inventing context or approval execution", async () => {
  const workspace = await readSource("./athena-workspace.tsx");

  assert.match(workspace, /"needs_clarification"/);
  assert.match(workspace, /followUp\.kind === "question"\)\.slice\(0, 1\)/);
  assert.match(workspace, /"awaiting_approval"/);
  assert.match(workspace, /"degraded"/);
  assert.match(workspace, /"denied"/);
  // DES-4: the contractor confirmation card IS connected now. Awaiting
  // approval routes to the real approvals queue, and a job-scoped succeeded
  // result can be saved as a job note only after the contractor confirms it
  // in the card. The old dead-end copy must not come back.
  assert.doesNotMatch(workspace, /The contractor confirmation card is not connected in this workspace yet/);
  assert.match(workspace, /AthenaConfirmationCard/);
  assert.match(workspace, /Save as job note/);
  assert.match(workspace, /jobWriteTarget/);
  assert.match(workspace, /onSaveJobNote/);
  assert.match(workspace, /Nothing is written until you confirm it/);
  // Dark transport slice: conversationId/dictation ride only behind the
  // capabilities flags (default off = legacy independent submissions).
  assert.match(workspace, /conversationId: activeConversationId/);
  assert.match(workspace, /transport\.conversationsEnabled/);
  assert.match(workspace, /channel: dictation \? "voice" : "text"/);
  assert.match(workspace, /\/api\/v1\/athena\/capabilities/);
  // Conversation list/resume/archive/delete: capabilities-gated, full
  // workspace only, archived view-only.
  assert.match(workspace, /aria-label="Conversations"/);
  assert.match(workspace, /transport\.conversationsEnabled && !compact/);
  assert.match(workspace, /viewingArchivedId/);
  assert.match(workspace, /parseConversationList/);
  assert.match(workspace, /Business changes remain behind registered Athena tools and existing service permissions/);
  assert.doesNotMatch(workspace, /result\.error\?\.retryable/);
  assert.match(workspace, /server outcome is genuinely ambiguous/);
  // Codex P2 1 (this PR): a retry replays the original operation, so it
  // must reuse the scope the failed request was submitted with — not the
  // picker's current state, which may have changed after the failure.
  assert.match(workspace, /selectedScope\?: AthenaSelectedScope;/);
  assert.match(workspace, /setRetrySubmission\(\{ message: trimmed, idempotencyKey, selectedScope: submittedScope, photo: options\.photo, dictation, conversationId: activeConversationId \}\)/);
  assert.match(workspace, /selectedScope: retrySubmission\.selectedScope/);
  assert.match(workspace, /const submittedScope = options\.selectedScope \?\? effectiveScope/);
  assert.match(workspace, /selectedScope: submittedScope,/);
  assert.match(workspace, /idempotencyKey: retrySubmission\.idempotencyKey/);
  assert.match(workspace, /addUserTurn: false/);
  assert.match(workspace, /Retry safely/);
  assert.doesNotMatch(workspace, /<main className=/);
  // 2026-12-02: the compact composer has no visible heading (Today's
  // greeting is the page title), so it carries an accessible name instead
  // of pointing at the non-compact heading.
  assert.match(workspace, /aria-label=\{compact \? "Ask Athena" : undefined\} aria-labelledby=\{compact \? undefined : "athena-workspace-heading"\}/);
  assert.match(workspace, /\/brand\/mark-copper-1024\.png/);
  assert.match(workspace, /Add photo/);
  assert.match(workspace, /Add scope/);
  // Codex P2 2 (this PR): the scope picker is a Today control — it renders
  // only when the caller supplies scopeOptions. The job sheet passes a
  // fixed job scope and no scopeOptions, so "Whole business" must never
  // appear there claiming no record is attached while the job still applies.
  assert.match(workspace, /const canOfferScope = scopeOptions !== undefined/);
  assert.match(workspace, /\{canOfferScope \? \(/);
  assert.match(workspace, /photo: options.photo/);
  assert.match(workspace, /scopeOverride/);
  assert.match(workspace, /Sent to Gemini for photo analysis/);
  assert.doesNotMatch(workspace, /clientFetch\(|fetch\("\/api\/v1\/(jobs|projects|estimates|invoices|customers)/);
});

test("DES-4 displays the latest response's context in the desktop rail and compact job sheet", async () => {
  const workspace = await readSource("./athena-workspace.tsx");
  const jobWorkspace = await readSource("../../app/(app)/projects/[id]/jobs/[jobId]/athena/job-athena-workspace.tsx");
  const jobSheet = await readSource("../../app/(app)/projects/[id]/jobs/[jobId]/athena/job-athena-sheet.tsx");

  assert.match(workspace, /const latestResult = turns\[turns\.length - 1\]\?\.result/);
  assert.match(workspace, /Selected context[\s\S]*scoped\.map[\s\S]*<AthenaContextUsed result=\{latestResult\}/);
  assert.match(workspace, /compact && effectiveScope\?\.jobId \? <AthenaContextUsed result=\{latestResult\}/);
  assert.match(workspace, /label: "Job"[\s\S]*label: "Customer"[\s\S]*label: "Change order"[\s\S]*label: "Estimate"/);
  assert.match(jobWorkspace, /<AthenaWorkspace[\s\S]*selectedScope=\{\{ jobId, projectId, customerId, estimateId \}\}/);
  // Codex P2 2 (this PR): the job wrapper supplies a fixed job scope and
  // no scopeOptions, so the Today scope picker cannot appear in the sheet.
  assert.doesNotMatch(jobWorkspace, /scopeOptions/);
  assert.doesNotMatch(jobSheet, /scopeOptions/);
  assert.match(jobSheet, /<JobAthenaWorkspace[\s\S]*\bcompact\b/);
});

test("Chat puts evidence warnings and operational notices under separate headings", async () => {
  const workspace = await readSource("./athena-workspace.tsx");
  const source = ts.createSourceFile("athena-workspace.tsx", workspace, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const resultCard = source.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "ResultCard"
  );
  assert.ok(resultCard);
  const compiled = ts.transpileModule(`export ${resultCard.getText(source)}`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  type Props = { result: AthenaKernelResult };
  const exports: { ResultCard?: (props: Props) => ReturnType<typeof createElement> } = {};
  vm.runInNewContext(compiled, {
    exports,
    require(specifier: string) {
      assert.equal(specifier, "react/jsx-runtime");
      return jsxRuntime;
    },
    statePresentation: () => ({ icon: () => null, label: "Complete", className: "" }),
    cn: (...values: string[]) => values.join(" "),
  });
  const { ResultCard } = exports;
  assert.ok(ResultCard);
  const render = (
    warnings: AthenaKernelResult["warnings"],
    draftEvidence?: AthenaKernelResult["draftEvidence"],
  ) => renderToStaticMarkup(createElement(ResultCard, {
    result: {
      success: true,
      executionId: "execution-test",
      traceId: "trace-test",
      state: "succeeded",
      summary: "Fixture response",
      message: null,
      warnings,
      ...(draftEvidence ? { draftEvidence, message: "Here is the draft." } : {}),
      followUps: [],
      telemetry: { traceId: "trace-test", executionId: "execution-test" },
    },
  }));
  const budget = { code: "athena_daily_spend_cap_reached", message: "The daily budget has been reached." };
  const stale = { code: "truth_protocol_stale_claim", message: "The pricing source is stale." };
  const review = { code: "truth_protocol_reviewed_label", message: "The contractor reviewed this line." };
  const future = { code: "unknown_future_notice", message: "The request used a fallback." };

  const mixed = render([budget, stale, future, review]);
  const evidenceList = mixed.match(/Evidence notes<\/h3>([\s\S]*?)<\/ul>/)?.[1] ?? "";
  const noticeList = mixed.match(/Request notices<\/h3>([\s\S]*?)<\/ul>/)?.[1] ?? "";
  assert.match(evidenceList, /pricing source is stale[\s\S]*contractor reviewed this line/);
  assert.doesNotMatch(evidenceList, /daily budget|used a fallback/);
  assert.match(noticeList, /daily budget has been reached[\s\S]*request used a fallback/);
  assert.doesNotMatch(noticeList, /pricing source is stale|reviewed this line/);
  assert.doesNotMatch(render([budget]), /Evidence notes/);
  assert.doesNotMatch(render([stale]), /Request notices/);
  assert.doesNotMatch(render([]), /Evidence notes|Request notices|Claims checked in this draft/);
  const reviewed = render([stale], { verified: 2, unverified: 0, stale: 1 });
  assert.match(reviewed, /Claims checked in this draft<\/h3>/);
  assert.match(reviewed, /2 verified/);
  assert.match(reviewed, /1 stale/);
  assert.doesNotMatch(reviewed, /0 unverified/);
  assert.doesNotMatch(render([], { verified: 0, unverified: 0, stale: 0 }), /Claims checked in this draft/);
});

test("Context used renders ordered labels and counts and handles empty and older responses", async () => {
  const source = await readSource("./athena-context-used.tsx");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  type Props = { result?: Pick<AthenaKernelResult, "contextUsed"> };
  const exports: { AthenaContextUsed?: (props: Props) => ReturnType<typeof createElement> } = {};
  vm.runInNewContext(compiled, {
    exports,
    require(specifier: string) {
      assert.equal(specifier, "react/jsx-runtime");
      return jsxRuntime;
    },
  });

  const { AthenaContextUsed } = exports;
  assert.ok(AthenaContextUsed);
  const render = (props: Props) => renderToStaticMarkup(createElement(AthenaContextUsed, props));
  const markup = render({ result: { contextUsed: [
    { providerId: "tradeos.athena.context.estimates", label: "Estimate Context", itemCount: 1 },
    { providerId: "tradeos.athena.context.customers", label: "Customer Context", itemCount: 2 },
    { providerId: "tradeos.athena.context.mobile-field", label: "Mobile Field Context", itemCount: 3 },
  ] } });
  assert.match(markup, /Context used<\/h3>/);
  assert.match(markup, /<ul[^>]*>[\s\S]*Mobile Field Context[\s\S]*3 items[\s\S]*Customer Context[\s\S]*2 items[\s\S]*Estimate Context[\s\S]*1 item<\/span>/);
  assert.doesNotMatch(markup, /No additional context used/);
  const withheld = render({ result: { contextUsed: [
    { providerId: "tradeos.athena.context.costbook", label: "Costbook Context", itemCount: 8, modelInput: "withheld-budget" },
  ] } });
  assert.match(withheld, /Omitted from model input to fit the context budget/);
  assert.doesNotMatch(withheld, /8 items/);
  for (const props of [{ result: { contextUsed: [] } }, { result: {} }, {}]) {
    const empty = render(props);
    assert.match(empty, /<p[^>]*>No additional context used<\/p>/);
    assert.doesNotMatch(empty, /<ul\b/);
  }
});

test("Athena navigation is feature-gated and retries one transient capability failure", async () => {
  const nav = await readSource("../shared/app-nav.tsx");
  const layout = await readSource("../../app/(app)/layout.tsx");

  assert.match(nav, /href: "\/athena"/);
  assert.match(nav, /athenaEnabled = false/);
  assert.match(nav, /athenaCapabilityRetryKey = null/);
  assert.match(nav, /clientFetch<\{ kernelEnabled\?: unknown \}>\("\/api\/v1\/athena\/capabilities"/);
  assert.match(nav, /const effectiveAthenaEnabled = athenaCapabilityRetryKey/);
  assert.match(nav, /clientAthenaCapability\?\.key === athenaCapabilityRetryKey/);
  assert.match(nav, /ATHENA_CAPABILITY_RETRY_TIMEOUT_MS/);
  // The 1500ms retry aborted on the same slow production API that aborted
  // the server lookup (2026-11-25), so the retry never got its chance to
  // recover Athena. The retry budget must match the layout's advisory
  // budgets (5000ms).
  const retryBudget = nav.match(/ATHENA_CAPABILITY_RETRY_TIMEOUT_MS = (\d+)/);
  assert.ok(retryBudget, "app-nav must define the capability retry timeout");
  assert.ok(Number(retryBudget[1]) >= 5000, `capability retry timeout must be >= 5000ms, got ${retryBudget[1]}`);
  assert.match(nav, /setClientAthenaCapability\(\{ key: retryKey, enabled:/);
  // The layout resolves capabilities through the request-cached getter
  // (Fluid plan 2.2) so the shell and Today share one backend call.
  assert.match(layout, /getCachedAthenaCapabilities/);
  assert.match(layout, /return \{ enabled: capabilities\.kernelEnabled === true, retryOnClient: false \}/);
  assert.match(layout, /return \{ enabled: false, retryOnClient: true \}/);
  assert.match(layout, /athenaCapability\.retryOnClient \? randomUUID\(\) : null/);
  const athenaResolver = layout.match(/async function resolveAthenaEnabled[\s\S]*?(?=\nasync function|\nexport default)/)?.[0];
  assert.ok(athenaResolver);
  assert.doesNotMatch(athenaResolver, /getOrganizationSettings|currentRole/);
  assert.doesNotMatch(layout, /isAthenaOperatorRole|canViewAthena/);
});

test("Athena root scope normalizes repeated query params and never blocks on operator discovery", async () => {
  const rootPage = await readSource("../../app/(app)/athena/page.tsx");

  assert.match(rootPage, /type SearchParamValue = string \| string\[\] \| undefined/);
  assert.match(rootPage, /function firstQueryValue\(value: SearchParamValue\)/);
  assert.match(rootPage, /Array\.isArray\(value\) \? value\[0\] : value/);
  assert.match(rootPage, /UUID_PATTERN/);
  assert.match(rootPage, /customerId: validUuid\(query\.customerId\)/);
  assert.match(rootPage, /projectId: validUuid\(query\.projectId\)/);
  assert.match(rootPage, /jobId: validUuid\(query\.jobId\)/);
  assert.match(rootPage, /estimateId: validUuid\(query\.estimateId\)/);
  assert.match(rootPage, /invoiceId: validUuid\(query\.invoiceId\)/);
  assert.match(rootPage, /firstQueryValue\(query\.page\)\?\.trim\(\)\.slice\(0, 200\)/);
  assert.doesNotMatch(rootPage, /getAthenaOperatorContext/);
  assert.match(rootPage, /selectedScope=\{buildSelectedScope\(query\)\}/);
  assert.match(rootPage, /getAthenaEstimateHandoffAuth\(\)/);
  assert.match(rootPage, /estimateHandoffIdentity=\{handoff\.identity\}/);
  assert.match(rootPage, /canCreateEstimate=\{handoff\.canCreateEstimate\}/);
});


test("authenticated app header exposes one-tap, feature-gated Athena access at phone widths", async () => {
  const nav = await readSource("../shared/app-nav.tsx");
  assert.match(nav, /\{effectiveAthenaEnabled \? \(\s*<Link/);
  assert.match(nav, /href=\{buildUniversalCreateHref\("athena", pathname\)\}/);
  assert.match(nav, /aria-label="Ask Athena"/);
  assert.match(nav, /min-h-11 min-w-11/);
  assert.match(nav, /aria-current=\{pathname === "\/athena" \? "page" : undefined\}/);
});

test("job-scoped Athena route gates by DES-4 roles and wires Confirm Write to the Job note service", async () => {
  const routePage = await readSource("../../app/(app)/projects/[id]/jobs/[jobId]/athena/page.tsx");
  const wrapper = await readSource("../../app/(app)/projects/[id]/jobs/[jobId]/athena/job-athena-workspace.tsx");
  const access = await readSource("../../lib/athena-job-access.ts");
  const jobPage = await readSource("../../app/(app)/projects/[id]/jobs/[jobId]/page.tsx");
  const fieldPage = await readSource("../../app/(app)/field/page.tsx");

  // The route decides access with the DES-4 role table, never with the
  // operator-only gate that owns /athena.
  assert.match(routePage, /canUseJobAthena/);
  assert.match(routePage, /getFieldJob/);
  assert.match(routePage, /job\.assignedTechnicians/);
  assert.match(routePage, /technician_not_assigned/);
  assert.match(routePage, /\/field\?job=/);
  // DES-4 D2: a job invisible to the actor (scoped API 404) must route
  // through the designed denied redirect, not throw to the error boundary.
  assert.match(routePage, /jobAthenaNotVisibleRedirect/);
  assert.match(routePage, /error\.status === 404/);
  assert.match(routePage, /canReviewAthenaApprovals/);
  assert.match(routePage, /JobAthenaWorkspace/);
  assert.doesNotMatch(routePage, /getAthenaOperatorContext|getAthenaObservabilityOverview/);

  // The write goes through the existing Job note service via the
  // authenticated proxy; the workspace itself never fetches.
  assert.match(wrapper, /clientFetch\(`\/api\/v1\/jobs\/\$\{jobId\}\/notes`/);
  assert.match(wrapper, /method: "POST"/);
  assert.match(wrapper, /router\.refresh\(\)/);
  assert.match(wrapper, /jobWriteTarget/);
  assert.match(wrapper, /onSaveJobNote/);
  assert.doesNotMatch(wrapper, /\/api\/v1\/athena/);

  // DES-4 roles: owner/admin/dispatcher for any job, technician only when
  // assigned; the approvals-queue link is owner/admin only.
  assert.match(access, /"owner", "admin", "dispatcher"/);
  assert.match(access, /role === "technician"/);
  assert.match(access, /assignedTechnicianUserIds\.includes\(currentUserId\)/);
  assert.match(access, /technician_not_assigned/);
  assert.match(access, /canReviewAthenaApprovals/);

  // Both entry points link to the route.
  assert.match(jobPage, /\/projects\/\$\{projectId\}\/jobs\/\$\{jobId\}\/athena/);
  assert.match(fieldPage, /\/projects\/\$\{selectedJob\.project\.id\}\/jobs\/\$\{selectedJob\.id\}\/athena/);

  // Capability gate (Codex review on this PR): the entry points and the
  // route follow the app-shell navigation's getAthenaCapabilities gate — no
  // link advertises a workspace the kernel cannot serve, and direct route
  // access renders an unavailable state when the kernel is disabled.
  assert.match(routePage, /getCachedAthenaCapabilities/);
  assert.match(routePage, /kernelEnabled === false/);
  assert.match(routePage, /Athena isn't enabled for this workspace yet/);
  assert.match(routePage, /EmptyState/);
  assert.match(jobPage, /getCachedAthenaCapabilities/);
  assert.match(jobPage, /athenaEnabled/);
  assert.match(fieldPage, /getCachedAthenaCapabilities/);
  assert.match(fieldPage, /athenaEnabled/);

  // CodeRabbit Minor 1 (this PR): the accepted-baseline Estimate detail only
  // renders when the scope carries the estimate id, so the route passes the
  // baseline's estimate id through to the workspace scope.
  assert.match(routePage, /estimateId=\{approved\?\.estimateId \?\? undefined\}/);
  assert.match(wrapper, /selectedScope=\{\{ jobId, projectId, customerId, estimateId \}\}/);

  // Canonical context rail (Figma 289:2): the project's latest change order
  // rides in the selected-context rows with the job, customer, and estimate.
  // The route lists the project's change orders (fail-soft) and describes
  // the latest; the workspace renders the row only when a detail is
  // supplied, in rail order after Customer and before Estimate.
  assert.match(routePage, /listChangeOrdersByProject/);
  assert.match(routePage, /describeLatestChangeOrder/);
  assert.match(routePage, /"Change order"/);
  const workspace = await readSource("./athena-workspace.tsx");
  assert.match(workspace, /details\?\.\["Change order"\]/);
});

test("Athena confirmation card covers the BUILD READY write states without fetching", async () => {
  const card = await readSource("./athena-confirmation-card.tsx");

  assert.match(card, /Confirm & save/);
  assert.match(card, /Edit/);
  assert.match(card, /Not now/);
  assert.match(card, /Saving/);
  assert.match(card, /Saved to the job notes/);
  assert.match(card, /Could not save/);
  assert.match(card, /Retry/);
  assert.match(card, /mode: "confirm-write"/);
  assert.match(card, /mode: "awaiting-approval"/);
  assert.match(card, /\/athena\/approvals/);
  assert.match(card, /MAX_NOTE_LENGTH = 5_000/);
  assert.match(card, /onConfirm: \(body: string\) => Promise<SaveJobNoteResult>/);
  assert.doesNotMatch(card, /clientFetch\(|fetch\(/);
  // CodeRabbit Minor 2 (this PR): the 5,000-character cap is enforced before
  // saving, not just by the textarea's maxLength — an oversized summary
  // returns to editing instead of posting above the cap.
  assert.match(card, /body\.length > MAX_NOTE_LENGTH/);
  assert.match(card, /Keep notes to 5,000 characters or fewer\./);
});

test("Athena workspace keeps an in-flight note save visible until it completes", async () => {
  const workspace = await readSource("./athena-workspace.tsx");

  // CodeRabbit Minor 3 (this PR): a new chat request must not replace the
  // confirmation card while its note POST is in flight — the composer stays
  // disabled until the save completes, then normal replacement resumes.
  assert.match(workspace, /isSavingNote/);
  assert.match(workspace, /if \(!trimmed \|\| isSending \|\| isSavingNote \|\| dictating \|\| photoBusy\) return;/);
  assert.match(workspace, /disabled=\{isSending \|\| isSavingNote \|\| photoBusy \|\| dictating \|\| talkthroughBusy \|\| \(!photo && !draft\.trim\(\)\)\}/);
  assert.match(workspace, /onConfirm=\{saveJobNote\}/);
});

test("DES-4 D4: Confirm Write card is never split around the sticky composer", async () => {
  const workspace = await readSource("./athena-workspace.tsx");
  const card = await readSource("./athena-confirmation-card.tsx");

  // Staging acceptance (2026-12-11) showed the card top above the sticky
  // composer with its actions below it, partly under the Control Dock.
  // While a confirmation is open the composer yields its stickiness, so the
  // card and composer stay in flow and can never overlap.
  assert.match(workspace, /!compact && !pendingNote && "sticky bottom-\[var\(--control-dock-clearance\)\]/);
  assert.match(workspace, /compact && stickyComposer && !pendingNote && "sticky bottom-0 backdrop-blur"/);
  // Opening the card brings its actions into view above the dock instead of
  // leaving them below the fold for the contractor to hunt for.
  assert.match(card, /scroll-mb-\[var\(--control-dock-clearance\)\]/);
  assert.match(card, /scrollIntoView\(\{ block: "end", behavior: "instant" \}\)/);
});

test("talk-through estimate is capability-gated dark and never sends", async () => {
  const workspace = await readSource("./athena-workspace.tsx");
  const dictation = await readSource("./athena-dictation.tsx");

  // Affordance renders only while the server capability flag is on
  // (ATHENA_TALKTHROUGH_ESTIMATE_ENABLED defaults OFF); dictation lands
  // in the same composer so dictated scope takes the typed path.
  assert.match(workspace, /talkthroughEnabled = false/);
  assert.match(workspace, /\{talkthroughEnabled \? \(/);
  assert.match(workspace, /sendTalkthroughTurns/);
  assert.match(workspace, /Nothing is sent to the customer here; sending stays yours/);
  assert.match(workspace, /Stated-total discounts/);
  // Honest iPhone/browser fallback: keyboard microphone, no claim that
  // in-browser Web Speech dictation works on the device.
  assert.match(dictation, /tap the microphone on your keyboard to dictate/);
});

test("trust rail is capability-gated dark and renders only response metadata", async () => {
  const workspace = await readSource("./athena-workspace.tsx");
  const page = await readSource("../../app/(app)/athena/page.tsx");
  const api = await readSource("../../lib/api.ts");

  // Default off everywhere: prop, page capability, API type. While off
  // the two-column layout and left-rail Context used are unchanged.
  assert.match(workspace, /trustRailEnabled = false/);
  assert.match(workspace, /xl:grid-cols-\[220px_minmax\(0,1fr\)_260px\]/);
  assert.match(workspace, /\{!trustRailEnabled \? <AthenaContextUsed result=\{latestResult\} \/> : null\}/);
  assert.match(workspace, /<AthenaTrustRail result=\{latestResult\} \/>/);
  assert.match(page, /trustRailEnabled=\{capabilities\?\.transport\?\.trustRailEnabled === true\}/);
  assert.match(api, /trustRailEnabled\?: boolean/);

  const source = await readSource("./athena-context-used.tsx");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  type Props = { result?: Pick<AthenaKernelResult, "contextUsed" | "draftEvidence"> };
  const exports: { AthenaTrustRail?: (props: Props) => ReturnType<typeof createElement> } = {};
  vm.runInNewContext(compiled, {
    exports,
    require(specifier: string) {
      assert.equal(specifier, "react/jsx-runtime");
      return jsxRuntime;
    },
  });
  const { AthenaTrustRail } = exports;
  assert.ok(AthenaTrustRail);
  const render = (props: Props) => renderToStaticMarkup(createElement(AthenaTrustRail, props));

  // Full metadata: used providers, draft-evidence trust counts, and the
  // budget-withheld provider under Not in this response (not as used).
  const full = render({ result: {
    contextUsed: [
      { providerId: "tradeos.athena.context.customers", label: "Customer Context", itemCount: 2 },
      { providerId: "tradeos.athena.context.costbook", label: "Costbook Context", itemCount: 8, modelInput: "withheld-budget" },
    ],
    draftEvidence: { verified: 3, unverified: 1, stale: 0 },
  } });
  assert.match(full, /Context used<\/h3>[\s\S]*Customer Context[\s\S]*2 items/);
  assert.match(full, /Trust<\/h3>[\s\S]*3 verified[\s\S]*1 unverified/);
  assert.doesNotMatch(full, /0 stale/);
  assert.match(full, /Not in this response<\/h3>[\s\S]*Costbook Context[\s\S]*Omitted from model input/);
  const usedSection = full.match(/Context used<\/h3>([\s\S]*?)Trust<\/h3>/)?.[1] ?? "";
  assert.doesNotMatch(usedSection, /Costbook Context/);
  // Canonical example exclusions have no metadata and must not appear.
  assert.doesNotMatch(full, /Inventory|Live location/);

  // No draft evidence: trust falls back to per-provider claim states.
  const claims = render({ result: { contextUsed: [
    { providerId: "tradeos.athena.context.knowledge-engine", label: "Knowledge Context", itemCount: 4,
      claims: [
        { claimId: "a", state: "verified" },
        { claimId: "b", state: "stale" },
        { claimId: "c", state: "conflicting" },
      ] },
  ] } });
  assert.match(claims, /Trust<\/h3>[\s\S]*1 verified[\s\S]*1 stale[\s\S]*1 conflicting/);
  assert.doesNotMatch(claims, /Not in this response/);

  // Absent metadata hides Trust and Not in this response gracefully;
  // Context used keeps its existing empty state.
  for (const props of [{ result: { contextUsed: [] } }, { result: {} }, {}]) {
    const empty = render(props);
    assert.match(empty, /No additional context used/);
    assert.doesNotMatch(empty, /Trust<\/h3>|Not in this response/);
  }
  // All-zero draft evidence is not a trust verdict.
  const zero = render({ result: { contextUsed: [], draftEvidence: { verified: 0, unverified: 0, stale: 0 } } });
  assert.doesNotMatch(zero, /Trust<\/h3>/);
});
