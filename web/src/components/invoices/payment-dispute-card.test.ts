import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// S103 dispute card contract (design approved 2026-12-26, Figma frames
// 1474:45031/45059/45085/45108/45124, AS-BUILT DARK, sandbox-only).
// House pattern: web tests run under `node --test 'src/**/*.test.ts'`,
// so this is a source-contract test. The previous
// payment-dispute-card.test.tsx used Jest globals and a .tsx extension
// that the web test glob never matched — it never ran in CI.
async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("all five dispute presentation states are reachable in the card", async () => {
  const card = await readSource("./payment-dispute-card.tsx");
  for (const state of ["action_needed", "under_review", "won", "lost", "closed_other"]) {
    assert.match(card, new RegExp(`${state}: \\{`), `missing STATE_COPY for ${state}`);
  }
  assert.match(card, /Payment disputed — evidence needed in Stripe/);
  assert.match(card, /Payment disputed — bank is reviewing/);
  assert.match(card, /Dispute won/);
  assert.match(card, /Dispute lost — balance reopened/);
  assert.match(card, /Dispute closed/);
});

test("open dispute: banner, Stripe link-out, portal-silent copy, no re-request", async () => {
  const card = await readSource("./payment-dispute-card.tsx");
  assert.match(card, /data-testid="payment-dispute-banner"/);
  assert.match(card, /respond in Stripe before the evidence deadline/);
  assert.match(card, /customer portal stays silent/);
  assert.match(card, /Respond in Stripe/);
  assert.match(card, /visible to owners and admins only/);
  // Stripe link-out only while open; re-request form only when lost.
  assert.match(card, /\{dispute\.open \? \(/);
  assert.match(card, /dispute\.state === "lost" && !dispute\.reRequestedAt && dispute\.reRequest\.ok/);
});

test("lost dispute: gated re-request records confirmation and sends nothing", async () => {
  const card = await readSource("./payment-dispute-card.tsx");
  assert.match(card, /Nothing has been sent to the customer/);
  assert.match(card, /type="checkbox" name="confirm" value="true" required/);
  assert.match(card, /Confirm re-request \(sends nothing\)/);
  assert.match(card, /Re-request confirmed/);
});

test("won/closed disputes offer no actions (actions are state-gated)", async () => {
  const card = await readSource("./payment-dispute-card.tsx");
  // The only two forms are the open-only Stripe link and the lost-only
  // re-request; won/closed_other render copy + facts only.
  assert.equal(card.match(/<form action=/g)?.length, 2);
  assert.doesNotMatch(card, /state === "won" &&/);
  assert.doesNotMatch(card, /state === "closed_other" &&/);
});

test("open card is responsive: stacked on mobile, three facts on desktop", async () => {
  const card = await readSource("./payment-dispute-card.tsx");
  assert.match(card, /grid gap-3 sm:grid-cols-3/);
  assert.match(card, /flex flex-wrap items-start justify-between gap-3/);
  // Full-width tap targets on mobile, auto width from sm up.
  assert.equal(card.match(/className="w-full sm:w-auto"/g)?.length, 2);
});

test("invoice page wires banner + cards and hides them while the fence is off", async () => {
  const page = await readSource(
    "../../app/(app)/projects/[id]/invoices/[invoiceId]/page.tsx",
  );
  assert.match(page, /PaymentDisputeBanner disputes=\{disputes\}/);
  assert.match(page, /<PaymentDisputeCard/);
  // API returns enabled:false while the livemode fence is off; the page
  // renders no dispute UI then (dark).
  assert.match(page, /disputeResult\?\.enabled \? disputeResult\.disputes : \[\]/);
});
