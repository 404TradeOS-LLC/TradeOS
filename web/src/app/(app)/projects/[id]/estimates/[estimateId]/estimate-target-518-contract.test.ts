import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function source(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

// #518 TARGET estimate frames (mapping gate 689:10715-10868, 792:11011/11055)
// reconciled against builder code, Dec 26 2026. TARGET stays unapproved;
// these pin only behavior approved decisions already authorize.
test("mapping gate shows all five TARGET rules incl. pricing", async () => {
  const checklist = await source("../../../../../../components/costbook/mapping-resolve-checklist.tsx");
  for (const label of ["Every recipe slot is mapped", "Every mapped item is compatible", "active organization item", "Mapped cost preview resolved", "Adding keeps a price snapshot"]) {
    assert.match(checklist, new RegExp(label));
  }
  assert.match(checklist, /missing price is not zero/i);
  const builder = await source("./builder.tsx");
  assert.match(builder, /pricingReady=\{previewReady\}/);
  // Install stays gated on the same preview the checklist mirrors.
  assert.match(builder, /disabled=\{install\.isPending \|\| evidenceBlocked \|\| !mappingComplete \|\| duplicateMapping \|\| Boolean\(incompatibleComponent\) \|\| !previewReady\}/);
  assert.match(builder, /Keep draft unchanged/);
});

test("custom item previews line total and states snapshot, missing price is not zero", async () => {
  const builder = await source("./builder.tsx");
  assert.match(builder, /Line total preview:/);
  assert.match(builder, /A missing price is not zero/);
  assert.match(builder, /Adding saves this price on the estimate line/);
});

test("full review reuses read-only readiness/provenance; finalize gate unchanged", async () => {
  const builder = await source("./builder.tsx");
  const review = builder.slice(builder.indexOf('hidden={activeStage !== "review"}'), builder.indexOf('aria-label="Estimate decision support"'));
  assert.match(review, /<PriceReadinessSignals/);
  assert.match(review, /<PricingProvenanceDisclosure/);
  assert.match(review, /disabled=\{finalizePending \|\| !reviewChecklistComplete\}/);
  assert.match(builder, /const reviewChecklistComplete = estimate\.exclusionsReviewedAt != null && estimate\.priceSourcesReviewedAt != null;/);
});

test("estimate insertion stays installed-assembly only, explicit Add", async () => {
  const builder = await source("./builder.tsx");
  assert.match(builder, /Starter assemblies must be mapped before they can be added\./);
  assert.match(builder, /onInstalled=\{\(assembly\) => \{/);
  assert.doesNotMatch(builder, /starterAssemblyId/);
});
