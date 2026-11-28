import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Price stage discloses pricing provenance from the readiness summary (DES-10)", async () => {
  const builder = await readSource("./builder.tsx");

  // One disclosure, in the Price stage directly after the readiness
  // signals, fed by the saved lines — no new fetch, no invented source
  // trail.
  const priceStage = builder.slice(
    builder.indexOf('<div hidden={activeStage !== "price"}'),
    builder.indexOf('<div hidden={activeStage !== "review"}'),
  );
  assert.equal((priceStage.match(/<PricingProvenanceDisclosure/g) ?? []).length, 1);
  assert.match(priceStage, /<PricingProvenanceDisclosure\s*\n\s*lineItems=\{estimate\.lineItems\}\s*\n\s*onReviewPrices=\{\(\) => void goToStage\("items"\)\}/);
  assert.ok(priceStage.indexOf("<PricingProvenanceDisclosure") > priceStage.indexOf("<PriceReadinessSignals"));

  const disclosure = builder.slice(builder.indexOf("function PricingProvenanceDisclosure"), builder.indexOf("function EstimateOfflineNotice"));
  assert.match(disclosure, /<section aria-label="Pricing provenance"/);
  assert.match(disclosure, /Pricing provenance/);
  assert.match(disclosure, /What backs the saved prices on this estimate\./);
  // Counts come from the extended readiness summary — current supplier
  // prices and lines with no supplier evidence, which the readiness
  // chips never name — plus the per-line source identity Items already
  // shows. Null readiness asserts no regional basis: a null line may be
  // a manually priced custom line or one whose source was deleted.
  assert.match(disclosure, /summary\.supplierCurrent/);
  assert.match(disclosure, /summary\.noSupplierEvidence/);
  assert.match(disclosure, /current supplier/);
  assert.match(disclosure, /with no supplier evidence/);
  assert.doesNotMatch(disclosure, /regionalBasis|regional-basis/);
  assert.match(disclosure, /line\.costItemId !== null/);
  assert.match(disclosure, /line\.assemblyId !== null/);
  assert.match(disclosure, /Sources: \{costbook\} Costbook · \{assemblies\} assembly · \{custom\} custom\./);
  // Figma doctrine copy, and the honest limit: per-line supplier name
  // and price date are not attached to estimate lines.
  assert.match(disclosure, /Source, region and freshness stay visible\. Athena never marks a price verified without evidence\./);
  assert.match(disclosure, /Per-line supplier name and price date are not attached to estimate lines/);
  assert.match(disclosure, /source identity is shown per line in Items/);
  assert.match(disclosure, /Review in Items/);
  assert.match(disclosure, /Add priced items in Items to see pricing provenance\./);
  // No verified-price claim anywhere in the disclosure.
  assert.doesNotMatch(disclosure, /is verified|Verified/);
});

test("estimate builder shows a builder-wide offline notice while offline (DES-10)", async () => {
  const builder = await readSource("./builder.tsx");

  // Rendered once, at the top of the workflow section above the stage
  // nav, so it shows on every stage — not scoped to the Price stage.
  const workflow = builder.slice(
    builder.indexOf('<section className="space-y-4" aria-label="Estimate workflow">'),
    builder.indexOf('<nav aria-label="Estimate stages">'),
  );
  assert.equal((workflow.match(/<EstimateOfflineNotice \/>/g) ?? []).length, 1);

  // Follows the Today / Field pattern: navigator.onLine plus online /
  // offline listeners with cleanup, initial state online so the first
  // render matches the server.
  const notice = builder.slice(builder.indexOf("function EstimateOfflineNotice"), builder.indexOf("function EstimateDirectCostBreakdown"));
  assert.match(notice, /const \[online, setOnline\] = useState\(true\);/);
  assert.match(notice, /const update = \(\) => setOnline\(navigator\.onLine\);/);
  assert.match(notice, /window\.addEventListener\("online", update\);/);
  assert.match(notice, /window\.addEventListener\("offline", update\);/);
  assert.match(notice, /window\.removeEventListener\("online", update\);/);
  assert.match(notice, /window\.removeEventListener\("offline", update\);/);
  assert.match(notice, /if \(online\) return null;/);
  assert.match(notice, /<p role="status" className="rounded-lg border border-warning\/40 bg-warning\/10 p-3 text-sm text-warning">/);
  // The honest offline truth: the builder's saves use TanStack Query's
  // default mutation network mode, which pauses a save attempted
  // offline and sends it on reconnect while the page stays open — so
  // the notice tells the contractor to keep the page open, never that
  // nothing is queued.
  assert.match(notice, /You&apos;re offline\. Saves are held until you reconnect — keep this page open so they can send\./);
  assert.doesNotMatch(notice, /no changes are queued offline/);
});

test("offline notice pattern matches the shipped Today / Field listeners", async () => {
  const builder = await readSource("./builder.tsx");
  const today = await readSource("../../../../../../components/dashboard/today-experience.tsx");
  const field = await readSource("../../../../../../components/field/field-task-status-editor.tsx");

  assert.match(today, /window\.addEventListener\("online", connection\); window\.addEventListener\("offline", connection\);/);
  assert.match(field, /window\.addEventListener\("online", update\); window\.addEventListener\("offline", update\);/);
  assert.match(builder, /window\.addEventListener\("online", update\);/);
  assert.match(builder, /window\.addEventListener\("offline", update\);/);
  // Same listener pattern as the task editor — but deliberately NOT the
  // editor's "no changes are queued offline" copy: the builder's
  // mutations pause offline and resume on reconnect, so that claim
  // would be false here. The editor keeps its own copy.
  const editor = await readSource("../../../../../../components/dashboard/today-task-editor.tsx");
  assert.match(editor, /Reconnect before saving\. No changes are queued offline\./);
});
