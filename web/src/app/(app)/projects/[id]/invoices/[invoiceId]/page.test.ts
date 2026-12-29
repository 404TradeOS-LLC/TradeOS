import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The invoice detail page decides whether to render the RecordPaymentForm
// from a hardcoded role list (`canRecordPayment`) that duplicates, rather
// than imports, the backend's `billing.write` permission grant
// (app/domain/contracts.ts). The two have no shared source of truth, so a
// role change on either side silently desyncs them: showing the form to a
// role the backend will 403 (broken beta UX), or hiding it from a role the
// backend would allow (a beta contractor who can never record a payment).
// This pins today's verified-matching role sets so a future edit to either
// file fails a test instead of failing silently in production.

function readPageSource(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return fs.readFileSync(path.join(here, "page.tsx"), "utf8");
}

function readDomainContractsSource(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // web/src/app/(app)/projects/[id]/invoices/[invoiceId] -> repo root -> app/domain/contracts.ts
  return fs.readFileSync(path.join(here, "..", "..", "..", "..", "..", "..", "..", "..", "app", "domain", "contracts.ts"), "utf8");
}

function extractFrontendCanRecordPaymentRoles(): string[] {
  const source = readPageSource();
  const match = source.match(/const canRecordPayment = \[([^\]]+)\]\.includes\(settings\.currentRole\);/);
  assert.ok(match, "expected a canRecordPayment role-list guard in the invoice detail page");
  return match[1].split(",").map((role) => role.trim().replace(/^"|"$/g, "")).filter(Boolean);
}

function extractBackendBillingWriteRoles(): string[] {
  const source = readDomainContractsSource();
  const rolePermissionsStart = source.indexOf("const rolePermissions:");
  assert.notEqual(rolePermissionsStart, -1, "expected a rolePermissions map in app/domain/contracts.ts");
  const rolePermissionsEnd = source.indexOf("\n};", rolePermissionsStart);
  assert.notEqual(rolePermissionsEnd, -1, "expected the rolePermissions map to be closed with \"\\n};\"");
  const rolePermissionsSource = source.slice(rolePermissionsStart, rolePermissionsEnd);

  const roles: string[] = [];
  const roleEntryPattern = /^\s*(\w+):\s*(domainPermissions|\[[^\]]*\]),?$/gm;
  let entry: RegExpExecArray | null;
  while ((entry = roleEntryPattern.exec(rolePermissionsSource))) {
    const [, role, permissions] = entry;
    if (permissions === "domainPermissions" || permissions.includes('"billing.write"')) {
      roles.push(role);
    }
  }
  return roles;
}

test("the invoice detail page's canRecordPayment role list exactly matches the backend's billing.write grant", () => {
  const frontendRoles = extractFrontendCanRecordPaymentRoles().sort();
  const backendRoles = extractBackendBillingWriteRoles().sort();

  assert.deepEqual(
    frontendRoles,
    backendRoles,
    `canRecordPayment roles ${JSON.stringify(frontendRoles)} must match billing.write roles ${JSON.stringify(backendRoles)}`
  );
});

test("canRecordPayment excludes technician and viewer, matching their lack of billing.write", () => {
  const frontendRoles = extractFrontendCanRecordPaymentRoles();
  assert.ok(!frontendRoles.includes("technician"), "technician does not have billing.write and must not see the payment form");
  assert.ok(!frontendRoles.includes("viewer"), "viewer does not have billing.write and must not see the payment form");
});

test("the payment form is gated on billing.write, positive balance, and a payable status including partially_paid", () => {
  const source = readPageSource();
  assert.match(source, /const hasOpenBalance = invoice\.balanceDue > 0;/);
  // partially_paid (portal part-payment) must not strand the remainder:
  // payment entry and mark-paid both key off isInvoicePayableStatus.
  assert.match(source, /const canShowPaymentEntry = canRecordPayment && hasOpenBalance && isInvoicePayableStatus\(invoice\.status\);/);
  assert.match(source, /canShowPaymentEntry \? \(\s*<RecordPaymentForm/);
  assert.match(source, /const canMarkPaidWithoutPayment = canManageBilling && isInvoicePayableStatus\(invoice\.status\);/);
  // Terminal actions are role-gated and confirm-before-submit, and void
  // is withheld once a payment is recorded (backend refuses it).
  assert.match(source, /const canManageBilling = canRecordPayment;/);
  assert.match(source, /const canVoidInvoice = canManageBilling && !isPaid && !isVoided && !hasRecordedPayments;/);
  assert.match(source, /<ConfirmableInvoiceAction/);
  assert.doesNotMatch(source, /<form action=\{(sendInvoiceAction|markInvoicePaidAction|voidInvoiceAction)\}>/);
  // Staff can see each recorded payment, not only the count.
  assert.match(source, /Payment history/);
  assert.match(source, /invoice\.payments\.map/);
});

test("the invoice detail page offers an edit link only for drafts to billing.write roles", () => {
  const source = readPageSource();
  assert.match(source, /const canEditInvoice = \["owner", "admin", "dispatcher", "estimator"\]\.includes\(settings\.currentRole\);/);
  assert.match(source, /isDraft && canEditInvoice \? \(/);
  assert.match(source, /\/invoices\/\$\{invoice\.id\}\/edit/);
  assert.match(source, /Edit invoice/);
});

// F9 §11.5: a progress invoice names the estimate it bills against —
// "Progress invoice · 25% complete billed · ESTIMATE #1". The estimate
// is fetched only when the invoice links one; an unresolvable estimate
// leaves the label without the reference instead of breaking the page.
test("the invoice detail page shows the ESTIMATE # reference on progress invoices", () => {
  const source = readPageSource();
  assert.match(source, /getEstimate/);
  assert.match(source, /invoice\.type === "progress" && invoice\.estimateId/);
  assert.match(source, /\.catch\(\(\) => null\)/);
  assert.match(source, /ESTIMATE #\$\{estimate\.version\}/);
  assert.match(source, /% complete billed/);
  assert.match(source, /\$\{invoice\.percentComplete\}% complete billed/);
});

test("the invoice detail page does not fetch an estimate for full invoices", () => {
  const source = readPageSource();
  assert.match(source, /const estimate =\s*invoice\.type === "progress" && invoice\.estimateId/);
});

// Canonical Money frames 40:2 (desktop) / 42:8 (mobile) show an
// Invoice / Relationship row — Customer, Job, Estimate, Contract.
// The invoice record links estimateId/proposalId; those relations
// render as links whenever present, for full and progress invoices
// alike, without an extra fetch (the version label reuses the
// progress-only estimate read above).
test("the invoice detail page links the related estimate and proposal when present", () => {
  const source = readPageSource();
  assert.match(source, /\{invoice\.estimateId \? \(/);
  assert.match(source, /href=\{`\/projects\/\$\{projectId\}\/estimates\/\$\{invoice\.estimateId\}`\}/);
  assert.match(source, /Billed from this estimate/);
  assert.match(source, /\{invoice\.proposalId \? \(/);
  assert.match(source, /href=\{`\/projects\/\$\{projectId\}\/proposals\/\$\{invoice\.proposalId\}`\}/);
  assert.match(source, /Sent to the customer as this proposal/);
});

// Contract relation: invoices have no contract FK, so the backend
// resolves the most recent signed contract on the project. A resolved
// relation links that contract; ambiguous/none links the project's
// contracts list instead of guessing which agreement governs.
test("the invoice detail page links the resolved contract or the contracts list", () => {
  const source = readPageSource();
  assert.match(source, /invoice\.contractRelation/);
  assert.match(source, /contractRelation\?\.resolution === "resolved"/);
  assert.match(source, /href=\{`\/projects\/\$\{projectId\}\/contracts\/\$\{resolvedContractId\}`\}/);
  assert.match(source, /Signed contract/);
  assert.match(source, /href=\{`\/projects\/\$\{projectId\}\?tab=contracts`\}/);
  assert.match(source, /View project contracts/);
  assert.match(source, /Multiple signed contracts/);
  assert.match(source, /No signed contract for this job yet/);
});

// Canonical Money frame 40:2 Money Summary has four metrics; the 4th
// is Billing — Final / Full contract value, or Progress with the
// percent billed — derived from the invoice type/percentComplete
// already on the record, with no extra fetch.
test("the invoice Money Summary shows the Billing metric as its fourth metric", () => {
  const source = readPageSource();
  assert.match(source, /aria-label="Invoice financial summary"/);
  assert.match(source, /label="Billing" value=\{billingMetricValue\} helper=\{billingMetricHelper\}/);
  assert.match(source, /invoice\.type === "progress" \? "Progress" : "Final"/);
  assert.match(source, /invoice\.percentComplete != null/);
  assert.match(source, /"Full contract value"/);
  assert.match(source, /sm:grid-cols-2 lg:grid-cols-4/);
});
