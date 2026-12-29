import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("field workspace is a server-authenticated technician surface over named job contracts", async () => {
  const page = await readSource("../../app/(app)/field/page.tsx");
  const actions = await readSource("../../app/actions/field.ts");
  const proxy = await readSource("../../proxy.ts");

  assert.match(page, /getSessionToken/);
  assert.match(page, /!\["technician", "owner", "admin", "dispatcher"\]\.includes\(settings\.currentRole\)/);
  assert.match(page, /prioritizeFieldJobs\(await listFieldJobs\(token, summary\.todayRangeUtc\)\)/);
  assert.match(page, /on_site: 0,[\s\S]*traveling: 1,[\s\S]*paused: 2,[\s\S]*dispatched: 3,[\s\S]*completed: 6,[\s\S]*cancelled: 7/);
  assert.match(page, /getFieldJob\(token, selectedId\)/);
  assert.match(page, /aria-label="Field jobs"/);
  assert.match(page, /id="current-job-heading"/);
  assert.match(page, /<section aria-labelledby="current-job-heading"/);
  assert.doesNotMatch(page, /<main aria-labelledby="current-job-heading"/);
  assert.match(page, /Open directions/);
  assert.match(page, /Work briefing/);
  assert.match(page, /Report back/);
  assert.match(page, /Recent notes/);
  assert.match(page, /Field complete/);
  assert.match(page, /Ready for invoice is a separate office handoff/);
  assert.match(actions, /start-travel/);
  assert.match(actions, /TRANSITIONS\[transition\]/);
  assert.match(actions, /\/api\/v1\/jobs/);
  assert.match(actions, /notes/);
  assert.match(proxy, /"\/field\/:path\*"/);
});

test("field page delegates direct-link and degraded-list decisions to tested helpers", async () => {
  const page = await readSource("../../app/(app)/field/page.tsx");

  assert.match(page, /resolveRequestedFieldJobId\(query\.job\)/);
  assert.match(page, /resolveSelectedFieldJobId\(query\.job, jobs\)/);
  assert.match(page, /resolveFieldJobLoad/);
  assert.match(page, /resolveFieldJobMembership/);
  assert.match(page, /getFieldWorkspaceLabels/);
  assert.match(page, /This assigned job is outside today’s list/);
  assert.match(page, /Today’s assigned job list couldn’t load/);
  assert.match(page, /visibleJobs\.map/);
});

test("project Job rows use the tested Field-link eligibility helper", async () => {
  const projectPage = await readSource("../../app/(app)/projects/[id]/page.tsx");
  const workspace = await readSource("../projects/project-workspace.tsx");

  assert.match(projectPage, /currentRole=\{settings\.currentRole\}/);
  assert.match(workspace, /currentRole: string/);
  assert.match(workspace, /getProjectFieldJobHref\(currentRole, job\)/);
  assert.match(workspace, /Open field job/);
});

test("field action controls remain bounded to the existing lifecycle transitions", async () => {
  const actions = await readSource("./field-job-actions.tsx");

  assert.match(actions, /startTravel/);
  assert.match(actions, /arrive/);
  assert.match(actions, /pause/);
  assert.match(actions, /resume/);
  assert.match(actions, /complete/);
  assert.match(actions, /fixed inset-x-4 bottom-\[var\(--control-dock-clearance\)\]/);
  assert.match(actions, /Completes field work\. Invoice handoff stays separate\./);
  assert.doesNotMatch(actions, /["'](?:schedule|assign|delete)["']/i);
});

test("canonical field workspace does not advertise unconnected field capabilities", async () => {
  const page = await readSource("../../app/(app)/field/page.tsx");

  assert.doesNotMatch(page, /Take photo/i);
  assert.doesNotMatch(page, /Create issue/i);
  assert.doesNotMatch(page, /Record change/i);
  // Dark offline slice (2026-12-26): the page may reference the gated
  // outbox, but only behind the server-resolved gate that stays off in
  // production — never as an unconditional advertised capability.
  assert.match(page, /isFieldOfflineQueueEnabled\(\) && Boolean\(settings\.currentUserId\)/);
  assert.match(
    page,
    /offlineQueueEnabled \? \(\s*<>\s*<FieldServiceWorkerRegistration \/>\s*<FieldConnectivityNotice/,
  );
  assert.doesNotMatch(page, /inventory/i);
  assert.doesNotMatch(page, /create or send an invoice.*button/i);
});


test("field mutations fail closed on missing auth, invalid transitions, and missing pause reasons", async () => {
  const actions = await readSource("../../app/actions/field.ts");
  assert.match(actions, /if \(!token\) return \{ error: "Authentication is required\." \}/);
  assert.match(actions, /if \(!jobId \|\| !\(transition in TRANSITIONS\)\)/);
  assert.match(actions, /transition === "pause" && !reason/);
  assert.match(actions, /if \(!jobId \|\| !body\)/);
  assert.match(actions, /body\.length > 5_000/);
  assert.match(actions, /catch \(error\) \{[\s\S]*?Unable to update this job/);
  assert.match(actions, /catch \(error\) \{[\s\S]*?Unable to save this note/);
  assert.match(actions, /revalidatePath\("\/field"\)/);
  assert.match(actions, /redirect\(`\/field\?job=/);
});

test("field job actions do not optimistically claim completion or billing handoff", async () => {
  const controls = await readSource("./field-job-actions.tsx");
  const note = await readSource("./field-note-form.tsx");
  assert.match(controls, /disabled=\{pending \|\| offlineBlocked\}/);
  assert.match(controls, /offlineBlocked = offlineQueueEnabled && !online/);
  assert.match(controls, /state\?\.error/);
  assert.match(controls, /job\.status === "on_site"/);
  assert.match(controls, /\["completed", "cancelled"\]\.includes\(job\.status\)/);
  assert.match(note, /disabled=\{pending\}/);
  assert.match(note, /maxLength=\{5000\}/);
  assert.doesNotMatch(controls, /Pay now|Invoice paid|Payment complete/i);
});

test("field route never trusts a caller-provided tenant or unscoped job list", async () => {
  const page = await readSource("../../app/(app)/field/page.tsx");
  const actions = await readSource("../../app/actions/field.ts");
  assert.match(page, /!\["technician", "owner", "admin", "dispatcher"\]\.includes\(settings\.currentRole\)/);
  assert.match(page, /getFieldJob\(token, selectedId\)/);
  assert.match(page, /resolveFieldJobMembership/);
  assert.doesNotMatch(actions, /orgId\s*=\s*String\(formData/);
  assert.doesNotMatch(actions, /organizationId\s*=\s*String\(formData/);
});


test("all field transition forms submit the displayed Job revision", async () => {
  const controls = await readSource("./field-job-actions.tsx");
  const action = await readSource("../../app/actions/field.ts");
  assert.equal((controls.match(/name="expectedUpdatedAt" value=\{job.updatedAt \?\? ""\}/g) ?? []).length, 2);
  assert.match(action, /withJobRevision\(formData.get\("expectedUpdatedAt"\)/);
  assert.match(action, /body: JSON.stringify\(payload\)/);
});

test("field transition error stays visible beside the fixed primary action below 1900px", async () => {
  const controls = await readSource("./field-job-actions.tsx");
  // In-flow copy only where the action shell is static (>=1900px); below
  // that the error renders inside the fixed shell so a failed submit from
  // the bottom of a long page cannot hide it above the viewport.
  assert.match(controls, /renderError\("hidden min-\[1900px\]:block"\)/);
  const fixedShell = controls.indexOf("fixed inset-x-4 bottom-[var(--control-dock-clearance)]");
  const fixedError = controls.indexOf('renderError("mb-2 min-[1900px]:hidden")');
  assert.ok(fixedShell >= 0, "fixed primary action shell present");
  assert.ok(fixedError > fixedShell, "error renders inside the fixed shell, above the button");
});

test("dark offline slice queues notes only and states its limits honestly", async () => {
  const notice = await readSource("./field-connectivity-notice.tsx");
  const note = await readSource("./field-note-form.tsx");
  const config = await readSource("../../lib/field-offline-config.ts");
  const actions = await readSource("../../app/actions/field.ts");

  // Gate: explicit opt-in, never production.
  assert.match(config, /FIELD_OFFLINE_QUEUE_ENABLED !== "true"/);
  assert.match(config, /VERCEL_ENV === "production"/);
  // Notes queue only when the device already knows it is offline, so a
  // queued note can never duplicate one the server already accepted.
  assert.match(note, /if \(!offlineQueueEnabled \|\| navigator\.onLine\) return;/);
  assert.match(note, /Saved on this device\. It will send when you reconnect\./);
  // Banner copy must not claim transitions/expenses/photos queue.
  assert.match(notice, /Job actions, task updates, expenses, and photos still need a connection\./);
  assert.doesNotMatch(notice, /everything (?:is|will be) (?:saved|queued)/i);
  // Flush uses the same gated server action path, without a redirect
  // that would hijack the page mid-flush.
  // Shell worker registers only from the gated page render, and its
  // script route serves the kill switch whenever the gate is off.
  const registration = await readSource("./field-service-worker-registration.tsx");
  assert.match(registration, /navigator\.serviceWorker/);
  assert.match(registration, /scope: FIELD_SERVICE_WORKER_SCOPE/);
  const swRoute = await readSource("../../app/field-sw.js/route.ts");
  assert.match(swRoute, /isFieldOfflineQueueEnabled\(\)/);
  assert.match(swRoute, /buildFieldServiceWorkerKillSwitchSource/);
  assert.match(swRoute, /"Service-Worker-Allowed": FIELD_SERVICE_WORKER_SCOPE/);
  assert.match(actions, /export async function flushFieldJobNoteAction/);
  assert.match(notice, /flushFieldJobNoteAction\(entry\.jobId, entry\.body, entry\.clientMutationId\)/);
  // #1732 late-bot P2: a transport-failure retry only increments
  // attempts (entries.length is unchanged), so the flush effect does
  // not re-run — the component must schedule the next attempt itself,
  // bounded by the existing backoff, and clear it on unmount.
  assert.match(notice, /fieldOutboxRetryDelayMs\(retryAttempts\)/);
  assert.match(notice, /retryTimer\.current = setTimeout/);
  assert.match(notice, /clearTimeout\(retryTimer\.current\)/);
});
