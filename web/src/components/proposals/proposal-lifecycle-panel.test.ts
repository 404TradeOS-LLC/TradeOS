import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const panel = readFileSync(new URL("./proposal-lifecycle-panel.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("../../app/actions/proposals.ts", import.meta.url), "utf8");
const timeline = readFileSync(new URL("../../lib/document-workflow.ts", import.meta.url), "utf8");
const page = readFileSync(
  new URL("../../app/(app)/projects/[id]/proposals/[proposalId]/page.tsx", import.meta.url),
  "utf8",
);

test("draft proposals expose a separate confirmed offline acceptance form", () => {
  assert.match(panel, /proposal.status === "draft" && \(\s*<form action=\{offlineFormAction\}/);
  assert.match(panel, /name="channel"/);
  assert.match(panel, /name="note"/);
  assert.match(panel, /name="confirmed" value="true" required/);
  assert.match(panel, /Record offline acceptance/);
  assert.match(panel, /does not email the proposal or create a customer signature/);
});

test("offline approval posts to its dedicated endpoint, not the send or portal acceptance endpoint", () => {
  assert.match(actions, /export async function acceptOfflineProposalAction/);
  assert.match(actions, /\/accept-offline/);
  assert.match(actions, /JSON.stringify\(\{ channel, note, confirmed, expectedUpdatedAt: lifecycleRevision\(formData\) \}\)/);
  assert.match(actions, /if \(!confirmed \|\|/);
});

test("offline approval is distinguished from delivery in the proposal timeline", () => {
  assert.match(timeline, /staff_recorded_offline/);
  assert.match(timeline, /Proposal accepted offline/);
});

// Beta fix-list item #6: a proposal must never flip to "sent" with no
// recipient. The panel receives the project's linked customer, blocks Send
// without one (or without an email), and confirms the recipient first.
test("send is disabled without a linked customer and points at Edit project", () => {
  assert.match(panel, /customer: \{ name: string; email: string \| null \} \| null/);
  assert.match(panel, /const recipientEmail = customer\?\.email\?\.trim\(\) \|\| null/);
  assert.match(panel, /<Button type="submit" className="w-full" disabled>\s*Send to customer/);
  assert.match(panel, /Link a customer first/);
  assert.match(panel, /Link a customer in Edit project/);
  assert.match(panel, /href=\{`\/projects\/\$\{projectId\}\/edit`\}/);
});

test("send shows the recipient and asks for confirmation before submitting", () => {
  assert.match(panel, /Sends to \{recipient\.name\} \(\{recipient\.email\}\)/);
  assert.match(panel, /<Button type="button" className="w-full" disabled=\{isPending\} onClick=\{\(\) => setConfirmingSend\(true\)\}>/);
  assert.match(panel, /Send this proposal to/);
  assert.match(panel, /\{recipient\.name\}/);
  assert.match(panel, /\{recipient\.email\}/);
  assert.match(panel, /Confirm send/);
  assert.match(panel, /onClick=\{\(\) => setConfirmingSend\(false\)\}>/);
});

test("resend is disabled without a recipient and names the recipient otherwise", () => {
  assert.match(panel, /Resends to \{recipient\.name\} \(\{recipient\.email\}\)/);
  assert.match(panel, /disabled=\{isPending \|\| !recipient\}>/);
  assert.match(panel, /link a customer with an email before resending/);
});

test("staff proposal page passes the project's linked customer to the panel", () => {
  assert.match(page, /<ProposalLifecyclePanel projectId=\{projectId\} proposal=\{proposal\} customer=\{project\.customer\} \/>/);
});

test("sent/viewed proposals record acceptance with signer name and drawn signature, not a one-click button", () => {
  assert.match(panel, /import \{ StaffProposalAcceptanceForm \} from "@\/components\/proposals\/staff-proposal-acceptance-form"/);
  assert.match(panel, /<StaffProposalAcceptanceForm projectId=\{projectId\} proposalId=\{proposal\.id\} \/>/);
  assert.doesNotMatch(panel, /Mark accepted/);
  assert.doesNotMatch(panel, /acceptProposalAction/);
});

test("lifecycle actions present the pinned revision and reconcile the result (#1728)", () => {
  // Panel + staff acceptance form render inside the shared provider and
  // run through the reconciling wrapper, so send/resend/decline/accept
  // advance the editor token instead of leaving it stale for a 409.
  for (const action of ["sendProposalAction", "resendProposalAction", "acceptOfflineProposalAction", "rejectProposalAction"]) {
    assert.match(panel, new RegExp(`useReconcilingProposalAction\\(${action}\\)`));
  }
  assert.match(panel, /const \{ revision \} = useProposalRevision\(\);/);
  assert.match(panel, /name="expectedUpdatedAt" value=\{expectedUpdatedAt\}/);
  assert.match(actions, /function reconcileLifecycle\(/);
  assert.match(actions, /return \{ proposalUpdatedAt: updated\.updatedAt \};/);
  // The provider wraps the lifecycle panel (before it in the page), not
  // only the editor column.
  assert.ok(
    page.indexOf("<ProposalRevisionProvider") < page.indexOf("<ProposalLifecyclePanel"),
    "provider must wrap the lifecycle panel",
  );
});
