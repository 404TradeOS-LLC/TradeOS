import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const tabsUrl = new URL("./project-workspace-tabs.tsx", import.meta.url);
const workspaceUrl = new URL("./project-workspace.tsx", import.meta.url);
const formsUrl = new URL("./closeout-forms.tsx", import.meta.url);
const actionsUrl = new URL("../../app/actions/closeout.ts", import.meta.url);
const pageUrl = new URL("../../app/(app)/projects/[id]/page.tsx", import.meta.url);
const typesUrl = new URL("./workspace-types.ts", import.meta.url);
const apiUrl = new URL("../../lib/api.ts", import.meta.url);

async function read(url: URL) {
  return readFile(url, "utf8");
}

test("closeout is a project workspace tab next to change orders", async () => {
  const tabs = await read(tabsUrl);
  assert.match(tabs, /"closeout",/);
  assert.match(tabs, /closeout: "Closeout",/);
  // The tab sits in the same list as the change-orders tab.
  assert.ok(tabs.indexOf('"change-orders"') < tabs.indexOf('"closeout"'));
});

test("closeout tab carries its own Closeout and warranty heading", async () => {
  const source = await read(workspaceUrl);
  // The evidence contract requires the marker on the closeout tab itself
  // (run 45553851005 failed B2/C1b/D1/E1 + all viewports on it): the
  // separate warranty tab's CardTitle does not count, so the heading must
  // live inside CloseoutTab.
  const tabStart = source.indexOf("function CloseoutTab(");
  assert.ok(tabStart >= 0, "CloseoutTab must exist");
  assert.match(source.slice(tabStart), /<h2[^>]*>Closeout and warranty<\/h2>/);
});

test("closeout tab renders status, checklist states, and the document link", async () => {
  const source = await read(workspaceUrl);
  assert.match(source, /case "closeout":/);
  assert.match(source, /Closeout status/);
  assert.match(source, /Artifact checklist/);
  // Checklist state labels come from the shared closeout-status-labels
  // module (single source for staff + portal), not per-surface literals.
  assert.match(source, /from "@\/lib\/closeout-status-labels"/);
  assert.match(source, /closeoutArtifactStateLabel\(/);
  assert.match(source, /\/api\/documents\/closeout\/projects\/\$\{project\.id\}\/closeout\/document/);
  assert.match(source, /View closeout document/);
});

test("closeout tab shows the missing list and gates mark-ready on it", async () => {
  const source = await read(workspaceUrl);
  assert.match(source, /Not ready yet — still missing:/);
  assert.match(source, /missingForReady/);
  // The missing list is the backend's own verdict (checklist.missing),
  // rendered verbatim — the tab never recomputes readiness itself.
  assert.match(source, /checklist\?\.missing/);
  assert.match(source, /MarkCloseoutReadyForm/);
  assert.match(source, /disabled=\{!checklist\.ready\}/);
  assert.match(source, /RecordCloseoutHandoffForm/);
  // Record handoff renders only once the closeout is ready.
  assert.match(source, /closeout\.status === "ready" && canManage \? \(/);
  // The four artifact rows are derived from the backend's named checks.
  assert.match(source, /buildCloseoutChecklistArtifacts\(checklist\)/);
  // The ready gate lives in the pending-aware form: it stays disabled
  // while the checklist is not ready or the request is in flight.
  const forms = await read(formsUrl);
  assert.match(forms, /MarkCloseoutReadyForm/);
  assert.match(forms, /disabled=\{disabled \|\| isPending\}/);
  assert.match(forms, /Marking ready…/);
  assert.match(forms, /Record handoff/);
  assert.match(forms, /Recording handoff…/);
});

test("closeout tab shows start-closeout when no record exists and surfaces the backend reason", async () => {
  const source = await read(workspaceUrl);
  assert.match(source, /CloseoutStartForm/);
  const forms = await read(formsUrl);
  assert.match(forms, /Start closeout/);
  assert.match(forms, /Closeout starts once a job on this project is completed/);
  const actions = await read(actionsUrl);
  assert.match(actions, /createCloseoutAction/);
  assert.match(actions, /actionErrorMessage\(err, \{ action, projectId \}\)/);
});

test("punch list renders create form and resolve/verify/reopen actions", async () => {
  const source = await read(workspaceUrl);
  assert.match(source, /Punch list/);
  assert.match(source, /PunchItemCreateForm/);
  assert.match(source, /PunchItemTransitionForm/);
  assert.match(source, /transition="resolve"/);
  assert.match(source, /transition="verify"/);
  assert.match(source, /transition="reopen"/);
  assert.match(source, /DeleteWarrantyForm/);
  const forms = await read(formsUrl);
  const actions = await read(actionsUrl);
  assert.match(forms, /Add punch item/);
  assert.match(forms, /name="title"/);
  assert.match(forms, /name="priority"/);
  assert.match(forms, /name="assignedUserId"/);
  assert.match(forms, /name="dueDate"/);
  // The transition forms carry the punch actions with pending state: the
  // button disables and shows progress until the action finishes.
  assert.match(forms, /resolvePunchItemAction/);
  assert.match(forms, /verifyPunchItemAction/);
  assert.match(forms, /reopenPunchItemAction/);
  assert.match(forms, /deleteWarrantyAction/);
  assert.match(forms, /Resolving…/);
  assert.match(forms, /Verifying…/);
  assert.match(forms, /Reopening…/);
  assert.match(forms, /Removing…/);
  assert.match(forms, /disabled=\{isPending\}/);
  assert.match(forms, /name="jobId"/);
  // The backend's punch priority vocabulary is low/medium/high only —
  // "urgent" is rejected with a 400, so the form never offers it.
  assert.doesNotMatch(forms, /urgent/i);
  assert.doesNotMatch(actions, /"urgent"/);
});

test("warranty empty state is explicit and no default terms are ever filled in", async () => {
  const source = await read(workspaceUrl);
  assert.match(source, /No warranty recorded for this project/);
  const forms = await read(formsUrl);
  assert.match(forms, /Coverage as stated in the contract — quote it, do not paraphrase or invent/);
  assert.match(forms, /Record only a warranty the contractor actually gave\. No terms or dates are filled in for you/);
  assert.match(forms, /name="startsAt"/);
  assert.match(forms, /name="endsAt"/);
  assert.doesNotMatch(forms, /1 year|12 months?|2 years?|5 years?|default warranty|warranty by default/i);
  assert.doesNotMatch(source, /1 year|12 months?|2 years?|5 years?|default warranty/i);
});

test("closeout actions call the API contract through the existing server path", async () => {
  const actions = await read(actionsUrl);
  assert.match(actions, /\/api\/v1\/closeout\/projects\/\$\{encodeURIComponent\(projectId\)\}\/closeout/);
  assert.match(actions, /\/closeout\/ready/);
  assert.match(actions, /\/closeout\/handoff/);
  assert.match(actions, /\/punch-items/);
  assert.match(actions, /\/punch-items\/\$\{encodeURIComponent\(punchItemId\)\}\/\$\{transition\}/);
  assert.match(actions, /transitionPunchItem\(prev, formData, "resolve"\)/);
  assert.match(actions, /transitionPunchItem\(prev, formData, "verify"\)/);
  assert.match(actions, /transitionPunchItem\(prev, formData, "reopen"\)/);
  // The ready, handoff, punch-transition, and warranty-deletion mutations
  // return the backend's reason to the form instead of letting the
  // rejection escape, following the creation actions' error-state pattern;
  // the success redirect stays outside the catch.
  assert.match(actions, /markCloseoutReadyAction\(_prev: FormActionState, formData: FormData\)/);
  assert.match(actions, /recordCloseoutHandoffAction\(_prev: FormActionState, formData: FormData\)/);
  assert.match(actions, /deleteWarrantyAction\(_prev: FormActionState, formData: FormData\)/);
  assert.match(actions, /return actionError\(err, "\w+", projectId\)/);
  assert.match(actions, /actionErrorMessage\(err, \{ action, projectId \}\)/);
  assert.match(actions, /\/warranties/);
  assert.match(actions, /redirect\(`\/projects\/\$\{projectId\}\?tab=closeout`\)/);
  assert.doesNotMatch(actions, /fetch\(|clientFetch/);
  assert.match(actions, /apiFetch/);
  assert.match(actions, /getSessionToken/);
  // Date inputs yield bare dates; the backend's Zod schemas require full
  // datetimes, so actions convert them (same pattern as invoice dates).
  assert.match(actions, /dueDate: dueDate \? `\$\{dueDate\}T00:00:00\.000Z` : undefined/);
  assert.match(actions, /startsAt: startsAt \? `\$\{startsAt\}T00:00:00\.000Z` : undefined/);
  assert.match(actions, /endsAt: endsAt \? `\$\{endsAt\}T00:00:00\.000Z` : undefined/);
  // The picked source record is linked through the backend's typed fields.
  assert.match(actions, /contractId: sourceId/);
  assert.match(actions, /invoiceId: sourceId/);
});

test("punch priority vocabulary matches the backend (low/medium/high only)", async () => {
  const actions = await read(actionsUrl);
  const forms = await read(formsUrl);
  const api = await read(apiUrl);
  assert.match(actions, /\["low", "medium", "high"\]/);
  assert.match(api, /export type PunchItemPriority = "low" \| "medium" \| "high"/);
  assert.doesNotMatch(actions, /urgent/);
  assert.doesNotMatch(forms, /value="urgent"/);
  // ("urgent" still exists elsewhere in the codebase as a task/dashboard
  // severity — only the punch-item path must not offer it.)
});

test("closeout API client types match the backend contract and carry no invented defaults", async () => {
  const api = await read(apiUrl);
  assert.match(api, /export type CloseoutStatus = "draft" \| "ready" \| "handed_off"/);
  assert.match(api, /export type CloseoutArtifactState = "present" \| "missing" \| "not_applicable" \| "warning"/);
  assert.match(api, /export type PunchItemStatus = "open" \| "in_progress" \| "resolved" \| "verified"/);
  assert.match(api, /export type WarrantySourceType = "contract" \| "invoice" \| "other"/);
  assert.match(api, /getProjectCloseout\(token: string, projectId: string\)/);
  assert.match(api, /listPunchItems\(token: string, projectId: string\)/);
  assert.match(api, /listWarranties\(token: string, projectId: string\)/);
  assert.match(api, /closeout\?: PortalCloseoutHandoff \| null/);
  // GET .../closeout returns { closeout, checklist } as one payload: the
  // checklist is separate from the row, with the backend's named
  // checks — completed jobs, agreement basis (no signed contract
  // required), final invoice, payment-balance warning — plus the
  // backend's own `missing` verdict. The row carries
  // no checklist and no `readyAt` (the ready timestamp is `completedAt`).
  assert.match(api, /export interface GetProjectCloseoutResult/);
  assert.match(api, /completedJobs: \{ count: number; ids: string\[\] \}/);
  assert.match(api, /signedContract: \{ present: boolean; contractId: string \| null \}/);
  assert.match(api, /agreement: \{ present: boolean; basis: CloseoutAgreementBasis \| null; sourceId: string \| null \}/);
  assert.match(api, /unpaidBalance: number/);
  assert.match(api, /warnings: CloseoutWarning\[\]/);
  assert.match(api, /acceptedProposal: \{ status: "present" \| "missing" \| "not_applicable"; proposalId: string \| null \}/);
  assert.match(api, /missing: string\[\]/);
  assert.match(api, /completedAt: string \| null/);
  assert.match(api, /export function buildCloseoutChecklistArtifacts\(checklist: CloseoutChecklist\)/);
  assert.doesNotMatch(api, /readyAt/);
  // The closeout row itself carries no checklist — it arrives alongside
  // the row in GetProjectCloseoutResult. (The portal handoff type still
  // carries its own `checklist` field; that is the handoff shape, not the row.)
  assert.doesNotMatch(api, /interface ProjectCloseout \{[^}]*checklist/s);
});

test("closeout data tracks each request's availability instead of collapsing failures to empty", async () => {
  const page = await read(pageUrl);
  const types = await read(typesUrl);
  const source = await read(workspaceUrl);
  // Only a closeout 404 means "no record yet"; any other closeout failure
  // is flagged unavailable, and the punch/warranty lists carry their own
  // flags — a failed fetch never renders as an empty list or a missing
  // record ("Start closeout" for an existing record, "No warranty
  // recorded" for a failed warranty fetch).
  assert.match(page, /err instanceof ApiClientError && err\.status === 404/);
  assert.match(page, /closeoutUnavailable/);
  assert.match(page, /punchItemsUnavailable: punchItems === null/);
  assert.match(page, /warrantiesUnavailable: warranties === null/);
  assert.match(types, /punchItemsUnavailable: boolean/);
  assert.match(types, /warrantiesUnavailable: boolean/);
  assert.match(source, /Punch items could not be loaded right now/);
  assert.match(source, /Warranties could not be loaded right now/);
  // The successful-empty states are preserved alongside the unavailable
  // ones: an empty list from a successful fetch still says so.
  assert.match(source, /No punch items yet\./);
  assert.match(source, /No warranty recorded for this project/);
});

test("unpaid balance warns with a required acknowledgement instead of blocking closeout", async () => {
  const forms = await read(formsUrl);
  const actions = await read(actionsUrl);
  const source = await read(workspaceUrl);
  const api = await read(apiUrl);
  assert.match(forms, /Unpaid balance:/);
  assert.match(forms, /name="acknowledgeUnpaidBalance" required/);
  assert.match(forms, /recorded as the override/);
  assert.match(actions, /acknowledgeUnpaidBalance/);
  assert.match(source, /unpaidBalance=\{checklist\.finalInvoice\.unpaidBalance/);
  assert.match(api, /completed_job: "Completed job — no contract on this job"/);
  assert.match(api, /state: !checklist\.finalInvoice\.present \? "not_applicable" : unpaidBalance > 0 \? "warning" : "present"/);
});
