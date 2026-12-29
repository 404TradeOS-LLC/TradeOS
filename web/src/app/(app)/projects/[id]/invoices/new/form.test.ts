import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// No jest/vitest/RTL mock harness exists for `web/`'s client components (see
// actions/invoices.test.ts for the established precedent), so this pins the
// *shape* of NewInvoiceForm rather than rendering it. This is the regression
// pin for the 2026-10-31 staging finding: the new-invoice form required an
// estimate, so no manual invoice could be created through the UI.

function readNewInvoiceFormSource(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return fs.readFileSync(path.join(here, "form.tsx"), "utf8");
}

function readEstimateSelectSource(): string {
  const source = readNewInvoiceFormSource();
  const start = source.indexOf('label="Estimate"');
  assert.notEqual(start, -1, "expected an Estimate select field");
  const end = source.indexOf("</SelectField>", start);
  assert.notEqual(end, -1, "expected the Estimate select field to close");
  return source.slice(start, end);
}

test("NewInvoiceForm does not require an estimate selection", () => {
  const selectSource = readEstimateSelectSource();
  assert.ok(!selectSource.includes("required"), "the Estimate select must not carry required, or the browser blocks manual invoices");
  assert.match(readNewInvoiceFormSource(), /No estimate — manual invoice/);
});

test("NewInvoiceForm renders a manual line-item editor when no estimate is selected", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /manualMode = estimateId === ""/);
  assert.match(source, /manualMode && \(/);
  for (const field of ['name="lineCount"', "lineDescription${index}", "lineQuantity${index}", "lineUnitPrice${index}"]) {
    assert.ok(source.includes(field), `expected the form to submit ${field}`);
  }
  assert.match(source, /Add line item/);
  assert.match(source, /Remove line/);
});

test("NewInvoiceForm labels the initial submit 'Save invoice draft' and keeps 'Retry same draft' for unconfirmed saves", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /"Save invoice draft"/);
  assert.match(source, /unconfirmed \? "Retry same draft"/);
  assert.doesNotMatch(source, /"Create invoice"/);
});

test("invoice creation and editing allow typed due dates instead of browser-only date controls", () => {
  const newForm = readNewInvoiceFormSource();
  const here = path.dirname(fileURLToPath(import.meta.url));
  const editForm = fs.readFileSync(path.join(here, "../[invoiceId]/edit/form.tsx"), "utf8");
  for (const source of [newForm, editForm]) {
    assert.match(source, /name="dueDate" type="text" inputMode="text"/);
    assert.match(source, /MM\/DD\/YYYY or YYYY-MM-DD/);
    assert.doesNotMatch(source, /name="dueDate" type="date"/);
  }
});

// DES-7 (b): the design's "NOT SAVED" badge shows on the new-invoice form
// whenever the form holds unsaved changes, and clears on save.
test("NewInvoiceForm shows a NOT SAVED badge for dirty state and clears it on save", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /data-testid="not-saved-badge"/);
  assert.match(source, />\s*NOT SAVED\s*</);
  // Dirty covers every field: type, progress, due date, estimate/proposal,
  // and any manual line edit — not just a single input.
  assert.match(source, /const isDirty =/);
  assert.match(source, /type !== "full"/);
  assert.match(source, /percentComplete !== ""/);
  assert.match(source, /dueDate !== ""/);
  assert.match(source, /estimateId !== ""/);
  assert.match(source, /lines\[0\]\?\.description !== ""/);
  // The badge shows only while the draft is unsaved: never while the save
  // is pending, after it is confirmed, or while an unconfirmed save awaits
  // an explicit retry.
  assert.match(source, /const showNotSavedBadge = isDirty && !confirmed && !unconfirmed && !isPending;/);
});

// DES-7 (b) round-2: the NOT SAVED badge appears outside a live region, so
// the unsaved-state change must be announced from the persistently mounted
// role="status" region — which keeps its saving/saved messages.
test("NewInvoiceForm announces the unsaved state from the persistent status region", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /<p role="status" className="sr-only">\{isPending \? "Saving invoice draft" : confirmed \? "Invoice draft saved" : showNotSavedBadge \? "Not saved — unsaved changes" : ""\}<\/p>/);
});

// Beta fix-list item #2: the approved-change-orders notice must not break
// callers that render the form without change orders — the isolated
// component spec (tests/components/invoice-draft-recovery.spec.ts) mounts
// NewInvoiceForm with only estimates/proposals, and a required changeOrders
// prop throws during render (changeOrders.filter of undefined) so the whole
// form fails to mount. The prop defaults to [].
test("NewInvoiceForm does not require changeOrders", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /changeOrders = \[\]/);
  assert.match(source, /changeOrders\?: ChangeOrder\[\]/);
});

test("NewInvoiceForm lists approved change orders when an estimate is selected", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /const approvedChangeOrders = changeOrders\.filter\(\(changeOrder\) => changeOrder\.status === "approved"\);/);
  assert.match(source, /!\s*manualMode && approvedChangeOrders\.length > 0/);
  assert.match(source, /aria-label="Approved change orders"/);
  assert.match(source, /Added to this invoice as lines\./);
  // A progress invoice bills only percentComplete of each change order's
  // APPROVED amount, capped at the remaining amount — the preview shows
  // that charge through the shared `changeOrderPreviewCharge` rule (same
  // rule the backend bills by), never the full approved amount.
  assert.match(source, /const changeOrderScale = type === "progress" \? \(Number\(percentComplete\) \|\| 0\) \/ 100 : 1;/);
  assert.match(source, /Change order #\{changeOrder\.coNumber\} · \$\{changeOrderDisplayAmount\(changeOrder\)\}/);
  assert.match(source, /changeOrderPreviewCharge\(Number\(changeOrder\.amount\), remainingAmount\(changeOrder\), changeOrderScale\)\.toFixed\(2\)/);
});

// Option A ledger (PR #1222): an approved change order already billed on an
// earlier invoice must not preview at its full approved amount — the form
// shows the remaining amount and marks fully-billed change orders as
// excluded, so the preview matches what the next invoice will actually bill.
test("NewInvoiceForm previews remaining change-order amounts and excludes fully-billed ones", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /const remainingAmount = \(changeOrder: ChangeOrder\): number =>/);
  assert.match(source, /changeOrder\.remainingAmount \?\? Number\(changeOrder\.amount\)/);
  assert.match(source, /const billableChangeOrders = approvedChangeOrders\.filter\(\(changeOrder\) => remainingAmount\(changeOrder\) > 0\);/);
  assert.match(source, /const fullyBilledChangeOrders = approvedChangeOrders\.filter\(\(changeOrder\) => remainingAmount\(changeOrder\) <= 0\);/);
  assert.match(source, /Already billed — not added/);
});

// F9 §11.4: a rejected submission shows a real error summary — heading +
// message — and moves focus to it with a VISIBLE focus indicator. The old
// summary was a bare paragraph with a `focus-visible:`-only ring: focus
// arrives here programmatically after a pointer submit, and
// `:focus-visible` does not match script focus after pointer activation,
// so the Dec 9 staging run saw no visible indicator at all.
test("NewInvoiceForm shows a headed error summary with a visible focus ring on rejected submissions", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /data-testid="invoice-error-summary"/);
  assert.match(source, /aria-labelledby="invoice-error-summary-heading"/);
  assert.match(source, /id="invoice-error-summary-heading"/);
  assert.match(source, /Check the invoice details/);
  // role="alert" + tabIndex -1 + the focus effect are what move focus and
  // announce the summary (pinned by the Playwright recovery spec too).
  assert.match(source, /role="alert"/);
  assert.match(source, /tabIndex=\{-1\}/);
  assert.match(source, /errorContext\.current\?\.focus\(\)/);
  // The ring must show on programmatic focus: `focus:` matches script
  // focus, `focus-visible:` alone does not after a pointer submit.
  assert.match(source, /focus:ring-2 focus:ring-ring/);
});

// F9 §11.4: the rejected-submission error summary must not become an
// uncertain-save recovery — the form stays editable with values retained.
test("NewInvoiceForm keeps the rejected submission out of uncertain-save recovery", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /const unconfirmed = state && "error" in state && state\.unconfirmed;/);
  assert.match(source, /<h2 id="invoice-error-summary-heading" className="font-semibold">\s*\{unconfirmed \? "Invoice save not confirmed" : "Check the invoice details"\}\s*<\/h2>/);
});

// Cumulative billing cap (audit finding 10): the override-reason field is
// revealed only after a cap refusal — no standing clutter — and posts as
// billingCapOverrideReason so the backend can record who/why/amount.
test("NewInvoiceForm reveals the billing-cap override reason only after a cap refusal", () => {
  const source = readNewInvoiceFormSource();
  assert.match(source, /state\.billingCapExceeded/);
  assert.match(source, /\{billingCapExceeded && \(/);
  assert.match(source, /name="billingCapOverrideReason"/);
  assert.match(source, /Billing-cap override reason/);
});
