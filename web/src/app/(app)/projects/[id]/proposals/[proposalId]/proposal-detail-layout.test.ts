import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Pages audit §2.4/§8: Send was ~8 cards down on a phone and the editor
// rendered identically for every status. The lifecycle panel leads the
// page; the editor is open for draft/declined, collapsed behind the
// resend warning for sent/viewed, and absent once accepted.
test("proposal detail leads with lifecycle actions and a status-aware editor", async () => {
  const page = await readFile(new URL("./page.tsx", import.meta.url), "utf8");
  const lifecycleIndex = page.indexOf("<ProposalLifecyclePanel");
  const editorIndex = page.indexOf("<ProposalReviewForm");
  assert.ok(lifecycleIndex !== -1 && editorIndex !== -1 && lifecycleIndex < editorIndex);
  assert.equal(page.match(/<ProposalLifecyclePanel/g)?.length, 1);
  assert.match(page, /const editorOpen = proposal\.status === "draft" \|\| proposal\.status === "declined";/);
  assert.match(page, /const editorCollapsed = proposal\.status === "sent" \|\| proposal\.status === "viewed";/);
  assert.match(page, /Edit proposal — changes reach the customer only after you resend/);
  assert.match(page, /proposal\.status === "accepted"/);
  // Staff snapshot metrics read each frozen field directly (a single
  // range endpoint is not a final price).
  assert.match(page, /proposal\.sendSnapshot\.priceLow/);
  assert.match(page, /proposal\.sendSnapshot\.priceHigh/);
  assert.match(page, /proposal\.sendSnapshot\.finalPrice/);
});
