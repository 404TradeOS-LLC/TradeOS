import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("invoice workspace leads with canonical financial truth", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, /label="Invoice total"/);
  assert.match(source, /value=\{formatInvoiceCurrency\(invoice\.amount\)\}/);
  assert.match(source, /label="Paid"/);
  assert.match(source, /value=\{formatInvoiceCurrency\(invoice\.paidAmount\)\}/);
  assert.match(source, /label="Balance due"/);
  assert.match(source, /value=\{formatInvoiceCurrency\(invoice\.balanceDue\)\}/);
  assert.doesNotMatch(source, /getInvoiceRunningBalance/);
});

test("invoice workspace keeps Record Payment as the primary open-balance action", async () => {
  const source = await readSource("./page.tsx");
  const form = await readSource("./record-payment-form.tsx");

  assert.match(source, /<CardTitle className="text-base">Next action<\/CardTitle>/);
  assert.match(source, /<RecordPaymentForm projectId=\{projectId\} invoiceId=\{invoice\.id\} balanceDue=\{invoice\.balanceDue\} createRequestKey=\{randomUUID\(\)\} confirmedPaymentKey=\{confirmedPaymentKey\} \/>/);
  assert.match(form, />Record Payment<\/h3>/);
  assert.match(form, /money you have already received/);
  assert.match(form, /pending \? "Recording…" : "Record Payment"/);
});

// Tier-1 item 4: the payment idempotency key must stay stable across
// retries until confirmed. The page seed regenerates per render and the
// action revalidates on failure/unconfirmed, so the form resolves the
// persisted attempt key into the hidden input and refuses React's form
// reset (which reverted the key to the fresh seed and let a retry
// double-record). Only the confirmed landing rotates the key.
test("record payment keeps one idempotency key across retries until confirmed", async () => {
  const source = await readSource("./page.tsx");
  const form = await readSource("./record-payment-form.tsx");

  assert.match(form, /resolvePaymentIdempotencyKey\(invoiceId, createRequestKey, getIdempotencyKeyStorage\(\), confirmedPaymentKey\)/);
  assert.match(form, /keyInputRef\.current\.value = key/);
  assert.match(form, /onReset=\{\(event\) => event\.preventDefault\(\)\}/);
  assert.match(source, /paymentRecorded === "1" && confirmedPaymentKeyParam \? confirmedPaymentKeyParam : null/);
  assert.match(source, /<ClearPaymentAttemptKey invoiceId=\{invoice\.id\} confirmedKey=\{confirmedPaymentKey\} \/>/);
});

test("payment recording is explicitly distinct from payment processing", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, /Record Payment tracks money received/);
  assert.match(source, /It does not mean TradeOS processed the customer&apos;s payment/);
  assert.doesNotMatch(source, /Pay Now|checkout|paymentIntent|Stripe/);
});

test("manual close and void actions are progressively disclosed", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, /<details className=/);
  assert.match(source, />More billing actions<\/summary>/);
  assert.match(source, /Mark paid without recording a payment/);
  assert.match(source, /Void invoice/);
});

test("invoice document actions use the real PDF destination and no legacy staff portal", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, /\/api\/documents\/invoices\/\$\{invoice\.id\}\/pdf/);
  assert.doesNotMatch(source, /\/portal\/invoices\//);
  assert.match(source, /Open PDF/);
  assert.doesNotMatch(source, /Customer Portal/);
  // DES-7 (c): the portal view is now recorded — the "not recorded" copy is
  // gone; the page shows the viewed time, or that it has not been viewed yet.
  assert.doesNotMatch(source, /Customer-view telemetry is not currently recorded/);
  assert.match(source, /Viewed by the customer \{formatDateTime\(invoice\.viewedAt\)\}\./);
  assert.match(source, /Not viewed by the customer yet/);
});

// DES-7 (a): Send + Open PDF sit near the top on mobile (390px). The top
// action row renders only below `xl`; the aside copies are hidden below
// `xl` so the actions are never rendered twice on the same screen.
test("mobile draft detail leads with Send invoice and Open PDF near the top", async () => {
  const source = await readSource("./page.tsx");
  const topActions = await readSource("./top-actions.tsx");

  assert.match(source, /<InvoiceTopActions\s+isDraft=\{isDraft\}\s+canSend=\{canManageBilling\}/);
  assert.match(topActions, /isDraft && canSend/);
  assert.match(topActions, /<ConfirmableInvoiceAction/);
  assert.match(topActions, /aria-label="Invoice actions"/);
  assert.match(topActions, /className="grid gap-2 sm:grid-cols-2 xl:hidden"/);
  assert.match(topActions, /Send invoice/);
  assert.match(topActions, /Open PDF/);
  assert.match(topActions, /\/api\/documents\/invoices\/\$\{invoiceId\}\/pdf/);
  // The top row comes before the financial summary in source order.
  assert.ok(source.indexOf("<InvoiceTopActions") < source.indexOf('aria-label="Invoice financial summary"'));
  // The aside keeps the same actions for desktop only.
  assert.match(source, /<div className="max-xl:hidden">\s*<ConfirmableInvoiceAction/);
  assert.match(source, /buttonVariants\(\{ variant: "outline", className: "max-xl:hidden" \}\)/);
});

// DES-7 (c): the Viewed state surfaces on the draft detail page once the
// customer has opened the invoice in the portal.
test("viewed invoices surface their viewed time on the detail page", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, /invoice\.viewedAt \? \(/);
  assert.match(source, /Viewed \{formatDateTime\(invoice\.viewedAt\)\}/);
});

// DES-7 (d): a failed manual record-payment attempt is the Payment Failure
// state, shown with the recorded reason instead of silently keeping the
// prior state.
test("a failed manual record-payment attempt shows Payment Failure with its reason", async () => {
  const source = await readSource("./page.tsx");
  const form = await readSource("./record-payment-form.tsx");

  assert.match(source, /getLatestPaymentFailure\(invoice\)/);
  assert.match(source, /role="alert"/);
  assert.match(source, />Payment Failure</);
  assert.match(source, /The last attempt to record a payment failed/);
  assert.match(source, /latestPaymentFailure\.reason/);
  assert.match(form, />Payment Failure</);
  // DES-7 (d) round-2: the alert shows only the error reason. The old
  // "balance is unchanged / failure is recorded" sentence is not
  // guaranteed on every error path (the failure post is best-effort, and
  // unconfirmed attempts record no failure at all).
  assert.doesNotMatch(form, /The invoice balance is unchanged/);
  assert.doesNotMatch(form, /the failure is recorded on this invoice/);
  assert.match(form, /\{state\.error\}/);
});

test("invoice workspace keeps work performed and activity as the production record surface", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, />Work performed<\/CardTitle>/);
  assert.match(source, /invoice\.lineItems\.map/);
  assert.match(source, /<ActivityTimeline title="Invoice activity" items=\{timeline\} \/>/);
  assert.doesNotMatch(source, /Invoice center|Billing summary|Running balance/);
});


test("zero-dollar drafts keep Send invoice reachable independent of balance", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, /const showNextActionPanel = isDraft \|\| \(hasOpenBalance && !isPaid && !isVoided\);/);
  // The aside Send form is desktop-only (the mobile top row carries it
  // below `xl`); the zero-dollar draft still reaches Send either way.
  assert.match(source, /\{isDraft && canManageBilling \? \(\s*<div className="max-xl:hidden">\s*<ConfirmableInvoiceAction/);
  assert.match(source, /Zero-dollar drafts can still be sent/);
});

test("voided invoices never present a collection next action", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, /const isVoided = invoice\.status === "voided";/);
  assert.match(source, /showNextActionPanel = isDraft \|\| \(hasOpenBalance && !isPaid && !isVoided\)/);
  assert.match(source, /Invoice voided/);
  assert.match(source, /not presented as money that still needs collection/);
});

// DES-7 mobile Balance Due hero: with an open balance, phone width leads
// the financial summary with Balance due, larger than the other metrics;
// `sm` and up restore the three-column order and size, so desktop is
// unchanged. A zero/paid balance gets no hero, and neither does a voided
// invoice — its retained balanceDue is not money awaiting collection.
test("mobile invoice detail leads with an open Balance due hero", async () => {
  const source = await readSource("./page.tsx");

  assert.match(source, /mobileHero=\{hasOpenBalance && !isVoided\}/);
  assert.match(source, /order-first rounded-xl border border-primary\/40 bg-primary\/10 p-5 sm:order-none/);
  assert.match(source, /mobileHero \? "text-4xl sm:text-2xl" : "text-2xl"/);
  // Hero styling is scoped to the metric that opts in; the summary grid
  // composition itself is owned by the Money Summary metrics.
  assert.match(source, /aria-label="Invoice financial summary"/);
});
