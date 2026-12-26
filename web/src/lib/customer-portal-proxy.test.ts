import assert from "node:assert/strict";
import test from "node:test";
import {
  customerPortalMutationCarriesSignature,
  isAllowedCustomerPortalMutation,
  shapeCustomerPortalMutationBody,
} from "./customer-portal-proxy.ts";

const ID = "123e4567-e89b-12d3-a456-426614174000";

test("allows exactly the five backend portal-session mutations", () => {
  assert.equal(isAllowedCustomerPortalMutation(["proposals", ID, "accept"]), true);
  assert.equal(isAllowedCustomerPortalMutation(["proposals", ID, "decline"]), true);
  assert.equal(isAllowedCustomerPortalMutation(["contracts", ID, "sign"]), true);
  // S103 invoice self-pay (sandbox-fenced server-side).
  assert.equal(isAllowedCustomerPortalMutation(["invoices", ID, "pay"]), true);
  assert.equal(isAllowedCustomerPortalMutation(["invoices", ID, "refund"]), false);
  // In-app project messaging (dark server-side; 404 while off).
  assert.equal(isAllowedCustomerPortalMutation(["projects", ID, "messages"]), true);
});

test("rejects every other portal POST shape (S068/S069 negatives stay 405)", () => {
  // Certified negatives: no portal change-order decision, no closeout write.
  assert.equal(isAllowedCustomerPortalMutation(["change-orders", ID, "approve"]), false);
  assert.equal(isAllowedCustomerPortalMutation(["projects", ID, "closeout", "document"]), false);
  // Staff-only and one-time-token endpoints never ride the portal cookie.
  assert.equal(isAllowedCustomerPortalMutation(["redeem"]), false);
  assert.equal(isAllowedCustomerPortalMutation(["access-tokens"]), false);
  assert.equal(isAllowedCustomerPortalMutation(["access-tokens", ID, "revoke"]), false);
  // Reads, wrong verbs, and malformed shapes.
  assert.equal(isAllowedCustomerPortalMutation(["projects"]), false);
  assert.equal(isAllowedCustomerPortalMutation(["contracts", ID, "void"]), false);
  assert.equal(isAllowedCustomerPortalMutation(["proposals", ID, "sign"]), false);
  assert.equal(isAllowedCustomerPortalMutation(["contracts", ID, "accept"]), false);
  assert.equal(isAllowedCustomerPortalMutation(["contracts", "", "sign"]), false);
  assert.equal(isAllowedCustomerPortalMutation(["contracts", ID]), false);
  assert.equal(isAllowedCustomerPortalMutation(["contracts", ID, "sign", "extra"]), false);
  assert.equal(isAllowedCustomerPortalMutation([]), false);
});

test("only accept/sign carry signature attribution", () => {
  assert.equal(customerPortalMutationCarriesSignature(["proposals", ID, "accept"]), true);
  assert.equal(customerPortalMutationCarriesSignature(["contracts", ID, "sign"]), true);
  assert.equal(customerPortalMutationCarriesSignature(["proposals", ID, "decline"]), false);
});

test("stamps server-observed attribution over client-supplied values", () => {
  const shaped = shapeCustomerPortalMutationBody(
    JSON.stringify({
      signerName: "Synthetic Customer",
      signatureIpReported: "203.0.113.99",
      signatureUserAgentReported: "spoofed-agent",
    }),
    true,
    { ip: "198.51.100.7", userAgent: "evidence-browser" },
  );
  assert.deepEqual(JSON.parse(shaped ?? "{}"), {
    signerName: "Synthetic Customer",
    signatureIpReported: "198.51.100.7",
    signatureUserAgentReported: "evidence-browser",
  });
});

test("removes client-supplied attribution when the server observed none", () => {
  const shaped = shapeCustomerPortalMutationBody(
    JSON.stringify({ signerName: "Synthetic Customer", signatureIpReported: "203.0.113.99" }),
    true,
    {},
  );
  assert.deepEqual(JSON.parse(shaped ?? "{}"), { signerName: "Synthetic Customer" });
});

test("decline bodies never gain attribution fields", () => {
  const shaped = shapeCustomerPortalMutationBody(
    JSON.stringify({ reason: "not now", signatureIpReported: "203.0.113.99" }),
    false,
    { ip: "198.51.100.7", userAgent: "evidence-browser" },
  );
  assert.deepEqual(JSON.parse(shaped ?? "{}"), { reason: "not now" });
});

test("empty body shapes to an empty object; non-object bodies are refused", () => {
  assert.equal(shapeCustomerPortalMutationBody("", false, {}), "{}");
  assert.equal(shapeCustomerPortalMutationBody("   ", true, {}), "{}");
  assert.equal(shapeCustomerPortalMutationBody("not json", true, {}), null);
  assert.equal(shapeCustomerPortalMutationBody("[1,2]", true, {}), null);
  assert.equal(shapeCustomerPortalMutationBody('"text"', true, {}), null);
  assert.equal(shapeCustomerPortalMutationBody("null", true, {}), null);
});

test("attribution is truncated to the backend schema caps", () => {
  const shaped = shapeCustomerPortalMutationBody("{}", true, {
    ip: "1".repeat(200),
    userAgent: "a".repeat(600),
  });
  const parsed = JSON.parse(shaped ?? "{}") as Record<string, string>;
  assert.equal(parsed.signatureIpReported.length, 120);
  assert.equal(parsed.signatureUserAgentReported.length, 512);
});
