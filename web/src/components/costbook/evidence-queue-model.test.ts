import assert from "node:assert/strict";
import test from "node:test";
import {
  D2_UNVERIFIED_LABEL,
  mergeEvidenceRows,
  normalizeEvidenceSourceFilter,
  normalizeEvidenceView,
  normalizeSourceTypeFilter,
} from "./evidence-queue-model.ts";
import type {
  CostbookResearchCandidate,
  RegionalSupplierEvidenceItem,
} from "@/lib/costbook-api";

// Synthetic fixtures only — no real customer/supplier records.
const NOW = new Date("2026-12-27T12:00:00.000Z");

function candidate(
  overrides: Partial<CostbookResearchCandidate> = {}
): CostbookResearchCandidate {
  return {
    id: "cand-1",
    orgId: "org-synthetic",
    trade: "drywall",
    category: "board",
    itemName: "Synthetic board 4x8",
    description: null,
    unitOfMeasure: "sheet",
    materialCostLow: null,
    materialCostTypical: 12.5,
    materialCostHigh: null,
    laborHours: null,
    laborRateAssumption: null,
    equipmentCost: 0,
    sourceName: "Synthetic source",
    sourceUrl: null,
    sourceIdentifier: null,
    sourceDate: "2026-12-20",
    retrievedAt: "2026-12-20T00:00:00.000Z",
    regionalBasis: "synthetic",
    confidence: "medium",
    researchNotes: null,
    provenanceStatus: "documented",
    reviewStatus: "needs-review",
    reviewedByUserId: null,
    reviewedAt: null,
    reviewNotes: null,
    promotedAt: null,
    promotedByUserId: null,
    promotedCostItemId: null,
    createdByUserId: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function observation(
  overrides: Partial<RegionalSupplierEvidenceItem> = {}
): RegionalSupplierEvidenceItem {
  return {
    id: "obs-1",
    supplierProductId: "prod-1",
    observationKey: "synthetic-obs-1",
    supplierProductKey: "synthetic-prod-1",
    supplierProductName: "Synthetic stud",
    canonicalMaterialKey: null,
    supplierId: "supplier-synthetic",
    supplierName: "Synthetic Supplier",
    marketCode: null,
    storeName: null,
    observedAt: "2026-12-26T00:00:00.000Z",
    currency: "USD",
    priceStatus: "needs-review",
    regularPrice: null,
    effectivePrice: null,
    normalizedUnitPrice: 3.25,
    normalizedUnit: "each",
    sourceFile: null,
    sourceRow: null,
    ...overrides,
  };
}

test("merged queue interleaves both sources, action-needed first then newest", () => {
  const rows = mergeEvidenceRows(
    [
      candidate({ id: "old-decided", reviewStatus: "approved", sourceDate: "2026-12-26" }),
      candidate({ id: "pending", reviewStatus: "candidate", sourceDate: "2026-12-01" }),
    ],
    [observation({ id: "obs-new", observedAt: "2026-12-26T00:00:00.000Z" })],
    "all",
    NOW
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ["supplier:obs-new", "research:pending", "research:old-decided"]
  );
  assert.equal(rows[0].href, "/costbook/supplier-evidence?observationId=obs-new&productId=prod-1");
  assert.equal(rows[1].href, "/costbook/research-review?candidateId=pending");
});

test("source filter narrows to one queue without inventing rows", () => {
  assert.equal(mergeEvidenceRows([candidate()], [observation()], "research", NOW).length, 1);
  assert.equal(mergeEvidenceRows([candidate()], [observation()], "supplier", NOW)[0].source, "supplier");
});

test("missing supplier price stays a labelled gap, never $0", () => {
  const [row] = mergeEvidenceRows(
    [],
    [observation({ normalizedUnitPrice: null, normalizedUnit: null, priceStatus: "unavailable" })],
    "all",
    NOW
  );
  assert.equal(row.priceLabel, "No normalized price — evidence gap");
  assert.doesNotMatch(row.priceLabel, /\$0/);
});

test("stale supplier evidence keeps the D2 unverified label (D1 90-day window)", () => {
  const [stale] = mergeEvidenceRows(
    [],
    [observation({ observedAt: "2026-08-01T00:00:00.000Z" })],
    "all",
    NOW
  );
  assert.match(stale.trustLabel, /^Stale \(/);
  assert.ok(stale.trustLabel.includes(D2_UNVERIFIED_LABEL));

  const [fresh] = mergeEvidenceRows([], [observation()], "all", NOW);
  assert.doesNotMatch(fresh.trustLabel, /Stale|unverified/);
});

test("placeholder / unverified-legacy research keeps its D2 label even when recent", () => {
  for (const provenanceStatus of ["placeholder", "unverified-legacy"] as const) {
    const [row] = mergeEvidenceRows([candidate({ provenanceStatus })], [], "all", NOW);
    assert.ok(row.trustLabel.includes(D2_UNVERIFIED_LABEL), provenanceStatus);
  }
  const [documented] = mergeEvidenceRows([candidate()], [], "all", NOW);
  assert.match(documented.trustLabel, /^Documented source/);
});

test("approved unpromoted candidate offers promote; decided rows need no action", () => {
  const [promotable] = mergeEvidenceRows(
    [candidate({ reviewStatus: "approved" })],
    [],
    "all",
    NOW
  );
  assert.equal(promotable.actionLabel, "Review / promote");
  assert.equal(promotable.needsAction, false);
});

test("view / filter params normalize unknown values to safe defaults", () => {
  assert.equal(normalizeEvidenceView("sources"), "sources");
  assert.equal(normalizeEvidenceView("history"), "history");
  assert.equal(normalizeEvidenceView("bogus"), "queue");
  assert.equal(normalizeEvidenceView(undefined), "queue");
  assert.equal(normalizeEvidenceSourceFilter("supplier"), "supplier");
  assert.equal(normalizeEvidenceSourceFilter("bogus"), "all");
  assert.equal(normalizeSourceTypeFilter("codes"), "codes");
  assert.equal(normalizeSourceTypeFilter(undefined), "all");
});
