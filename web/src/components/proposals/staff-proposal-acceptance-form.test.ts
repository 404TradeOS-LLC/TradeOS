import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const form = readFileSync(new URL("./staff-proposal-acceptance-form.tsx", import.meta.url), "utf8");
const panel = readFileSync(new URL("./proposal-lifecycle-panel.tsx", import.meta.url), "utf8");
const portalActions = readFileSync(new URL("./customer-portal-proposal-actions.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("../../app/actions/proposals.ts", import.meta.url), "utf8");

test("staff acceptance requires printed name, drawn signature, and customer-provided confirmation", () => {
  assert.match(form, /Customer full name/);
  assert.match(form, /name="signerName"/);
  assert.match(form, /Drawn signature/);
  assert.match(form, /SignaturePad inputName="signatureDataUrl" onSignatureChange=\{setHasSignature\}/);
  assert.match(form, /name="confirmed"\s+value="true"/);
  assert.match(form, /The customer provided this name and signature\./);
  assert.match(form, /const canAccept = signerName\.trim\(\)\.length > 0 && hasSignature && confirmed/);
  assert.match(form, /disabled=\{!canAccept\}/);
});

test("a typed name alone cannot submit: the server action re-checks the drawn signature", () => {
  assert.match(actions, /export async function acceptProposalAction/);
  assert.match(actions, /formData\.get\("signerName"\)/);
  assert.match(actions, /formData\.get\("signatureDataUrl"\)/);
  assert.match(actions, /formData\.get\("confirmed"\) === "true"/);
  assert.match(actions, /!signatureDataUrl\.startsWith\("data:image\/"\)/);
  assert.match(actions, /isValidSignatureDataUrl\(signatureDataUrl\)/);
  assert.match(actions, /body: JSON\.stringify\(\{ signerName, signatureDataUrl \}\)/);
  assert.match(actions, /Enter the customer's full name, capture their drawn signature, and confirm the customer provided it\./);
});

test("the signer email is never taken from the staff form: it is resolved server-side", () => {
  assert.doesNotMatch(form, /signerEmail/);
  assert.doesNotMatch(actions, /formData\.get\("signerEmail"\)/);
});

test("the staff form posts through the staff accept endpoint, never the portal endpoints", () => {
  assert.match(form, /acceptProposalAction/);
  assert.doesNotMatch(form, /customerPortalApiFetch/);
  assert.match(form, /\{portal \? <input type="hidden" name="portal" value="true" \/> : null\}/);
});

test("both staff accept surfaces use the shared form instead of a one-click button", () => {
  assert.match(panel, /import \{ StaffProposalAcceptanceForm \} from "@\/components\/proposals\/staff-proposal-acceptance-form"/);
  assert.match(panel, /<StaffProposalAcceptanceForm projectId=\{projectId\} proposalId=\{proposal\.id\} \/>/);
  assert.doesNotMatch(panel, /acceptProposalAction/);
  assert.doesNotMatch(panel, /action=\{acceptFormAction\}/);
  assert.match(portalActions, /import \{ StaffProposalAcceptanceForm \} from "@\/components\/proposals\/staff-proposal-acceptance-form"/);
  assert.match(portalActions, /<StaffProposalAcceptanceForm projectId=\{projectId\} proposalId=\{proposal\.id\} portal submitLabel="Accept proposal" \/>/);
  assert.doesNotMatch(portalActions, /acceptProposalAction/);
  assert.doesNotMatch(portalActions, /action=\{acceptAction\}/);
});
