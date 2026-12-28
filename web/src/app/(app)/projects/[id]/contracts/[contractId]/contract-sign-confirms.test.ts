import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("staff contract signing is governed in-person signing, not sign-as-customer", async () => {
  const form = await readSource("./sign-form.tsx");
  const action = await readSource("../../../../../actions/contracts.ts");

  // Explicit customer-present attestation gates the staff submit.
  assert.match(form, /name="customerPresentAttested"/);
  assert.match(form, /I attest the customer named above is present/);
  assert.match(form, /do not sign on their behalf/);
  assert.match(form, /disabled=\{isPending \|\| !staffReady\}/);
  // Typed name + drawn signature are both required for staff.
  assert.match(form, /Customer's typed name/);
  assert.match(form, /Drawn signature\{portal \? "" : " \(required\)"\}/);
  // Server action refuses staff signing without attestation/signature
  // and never sends staff IP/UA as the signer's.
  assert.match(action, /if \(!portal && !customerPresentAttested\)/);
  assert.match(action, /if \(!portal && !signatureDataUrl\)/);
  assert.match(action, /\{ customerPresentAttested: true \}/);
});

test("voiding a contract requires a confirm step with a reason", async () => {
  const form = await readSource("./void-form.tsx");
  const page = await readSource("./page.tsx");
  const action = await readSource("../../../../../actions/contracts.ts");

  assert.match(page, /<VoidContractForm contractId=\{contract\.id\} projectId=\{projectId\} \/>/);
  assert.doesNotMatch(page, /form action=\{voidContractAction\}/);
  assert.match(form, /Reason for voiding \(required\)/);
  assert.match(form, /Confirm void/);
  assert.match(form, /Keep contract/);
  assert.match(action, /reason\.length < 3/);
  assert.match(action, /body: JSON\.stringify\(\{ reason \}\)/);
});

test("removing a customer requires typing the customer name to confirm", async () => {
  const form = await readSource("../../../../customers/[id]/remove-customer-form.tsx");
  const action = await readSource("../../../../../actions/customers.ts");

  assert.match(form, /Type &ldquo;\{customerName\}&rdquo; to confirm/);
  assert.match(form, /Confirm removal/);
  assert.match(form, /disabled=\{isPending \|\| !matches\}/);
  // The typed name is re-verified against the stored record server-side.
  assert.match(action, /const customer = await getCustomer\(token \?\? "", id\)/);
  assert.match(action, /confirmName\.toLowerCase\(\) !== customer\.name\.trim\(\)\.toLowerCase\(\)/);
});
