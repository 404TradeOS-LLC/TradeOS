import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("merged evidence queue loads both sources and merges them into one list", async () => {
  const page = await readSource("./page.tsx");
  assert.match(page, /title: "Pricing evidence \| Costbook \| TradeOS"/);
  assert.match(page, /listCostbookCandidates\(token,/);
  assert.match(page, /listRegionalSupplierEvidence\(token,/);
  assert.match(page, /mergeEvidenceRows\(candidates, observations, source\)/);
  assert.match(page, /Filter by evidence source/);
  // Partial failure is disclosed; the surviving source still renders.
  assert.match(page, /Promise\.allSettled/);
  assert.match(page, /no placeholder evidence was generated/);
  // Evidence-is-not-pricing and ABC sandbox labelling survive the merge.
  assert.match(page, /Evidence is not the current price/);
  assert.match(page, /ABC sandbox catalog — no prices/);
  // Decisions stay on the governed detail surfaces; this page posts nothing.
  assert.doesNotMatch(page, /<form action=\{[^"]+\}/);
  assert.doesNotMatch(page, /reviewCostbookCandidateAction|promoteCostbookCandidateAction|reviewSupplierCanonicalMatchAction/);
});

test("sources view merges references and codes behind one type filter", async () => {
  const page = await readSource("./page.tsx");
  assert.match(page, /getCostbookDocumentReferences\(token, \{ q \}\)/);
  assert.match(page, /getCostbookCodeReferences\(token, \{ state: "IN", q \}\)/);
  assert.match(page, /Filter by source type/);
  // Freshness/stale labels and applicability honesty are preserved.
  assert.match(page, /item\.freshness\.label/);
  assert.match(page, /applicability\s*\n?\s*unverified/);
  assert.match(page, /absence here does not mean no requirement exists/);
});

test("price history tab is manager-only and gated before fetching", async () => {
  const page = await readSource("./page.tsx");
  assert.match(page, /\{canManage \? \(\s*\n?\s*<ViewTab view="history"/);
  const gate = page.indexOf("if (!canManage)");
  const fetchAt = page.indexOf("getCostbookPriceHistory(token");
  assert.ok(gate > -1 && fetchAt > gate, "history fetch must follow the manage gate");
  assert.match(page, /Material price audit history is restricted to Costbook managers/);
});
