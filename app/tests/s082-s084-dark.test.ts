import {
  catalogOnlyObservationViolation,
  supplierEvidenceHandling,
} from "../modules/regional-supplier-evidence/catalogOnly";
import {
  isGovernedSupplierSkuMatchingEnabled,
  matchGovernedSupplierSku,
  normalizeSupplierSku,
  type GovernedSupplierIdentity,
  type SupplierConnectorIdentityRow,
} from "../modules/costbook/governedSupplierSkuMatching";
import {
  buildCostbookKnowledgeExport,
  isCostbookKnowledgeExportEnabled,
  type CostbookKnowledgeExportRecordInput,
} from "../modules/costbook/costbookKnowledgeExport";
import { D2_UNVERIFIED_LABEL } from "../modules/costbook/sourceUpdateGate";

const SKU_ON = { COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED: "true" };
const EXPORT_ON = { COSTBOOK_KNOWLEDGE_EXPORT_ENABLED: "true" };

describe("S082 Carter catalog-only handling", () => {
  it("classifies Carter as catalog-only and never auto-promoting", () => {
    const verdict = supplierEvidenceHandling("Carter Lumber");
    expect(verdict).toMatchObject({
      handling: "catalog-only",
      catalogOnly: true,
      pricePromotion: "never-auto-promote",
    });
    expect(supplierEvidenceHandling("Carteret Building Supply").catalogOnly).toBe(false);
    expect(supplierEvidenceHandling("Jones & Sons").handling).toBe("priced-evidence");
    expect(supplierEvidenceHandling(null).catalogOnly).toBe(false);
  });

  it("rejects priced Carter observations and any Carter price component", () => {
    expect(catalogOnlyObservationViolation("Carter Lumber", {
      observationKey: "carter-1", priceStatus: "priced", effectivePrice: 12.5,
    })).toMatch(/catalog-only/);
    expect(catalogOnlyObservationViolation("Carter Lumber", {
      observationKey: "carter-2", priceStatus: "unavailable", normalizedUnitPrice: 1,
    })).toMatch(/normalizedUnitPrice/);
    expect(catalogOnlyObservationViolation("Carter Lumber", {
      observationKey: "carter-3", priceStatus: "unavailable",
    })).toBeNull();
    expect(catalogOnlyObservationViolation("Jones & Sons", {
      observationKey: "jones-1", priceStatus: "priced", effectivePrice: 12.5,
    })).toBeNull();
  });
});

describe("S083 governed supplier SKU matching (dark)", () => {
  const row: SupplierConnectorIdentityRow = {
    orgId: "org-a",
    supplierId: "supplier-a",
    supplierProductKey: "row-1",
    name: "2x4 stud",
    sku: " abc-1 ",
  };
  const identities: GovernedSupplierIdentity[] = [
    { orgId: "org-a", supplierId: "supplier-a", sku: "ABC-1", canonicalMaterialKey: "LUMBER.SPF.2X4.8FT.STUD" },
  ];

  it("is dark by default and fenced out of production", () => {
    expect(isGovernedSupplierSkuMatchingEnabled({})).toBe(false);
    expect(isGovernedSupplierSkuMatchingEnabled({ ...SKU_ON, VERCEL_ENV: "production" })).toBe(false);
    const result = matchGovernedSupplierSku(row, identities, { env: {} });
    expect(result.verdict).toBe("rejected-identity");
    expect(result.priceApplication).toBe("never-auto-apply");
  });

  it("matches exact SKU only inside the same tenant and supplier, with explanation", () => {
    const result = matchGovernedSupplierSku(row, [
      ...identities,
      { orgId: "org-b", supplierId: "supplier-a", sku: "ABC-1", canonicalMaterialKey: "OTHER.TENANT" },
      { orgId: "org-a", supplierId: "supplier-b", sku: "ABC-1", canonicalMaterialKey: "OTHER.SUPPLIER" },
    ], { env: SKU_ON });
    expect(result).toMatchObject({
      verdict: "matched",
      confidence: 1,
      canonicalMaterialKey: "LUMBER.SPF.2X4.8FT.STUD",
      requiresHumanResolution: false,
      priceApplication: "never-auto-apply",
    });
    expect(result.explanation).toMatch(/Exact SKU match/);
    expect(result.excludedCandidates.map((c) => c.reason)).toEqual([
      "cross-tenant identity excluded",
      "different supplier: SKU identity is supplier-scoped",
    ]);
  });

  it("routes ambiguity to human resolution and never guesses", () => {
    const ambiguous = matchGovernedSupplierSku(
      { ...row, manufacturerPartNumber: "MPN-9" },
      [
        ...identities,
        { orgId: "org-a", supplierId: "supplier-a", manufacturerPartNumber: "MPN-9", canonicalMaterialKey: "OTHER.KEY" },
      ],
      { env: SKU_ON },
    );
    expect(ambiguous.verdict).toBe("ambiguous-human-resolution");
    expect(ambiguous.canonicalMaterialKey).toBeNull();
    expect(ambiguous.contendingCanonicalMaterialKeys).toEqual(["LUMBER.SPF.2X4.8FT.STUD", "OTHER.KEY"]);
    expect(ambiguous.requiresHumanResolution).toBe(true);
  });

  it("no identity evidence means new candidate, and separators stay identity-bearing", () => {
    expect(normalizeSupplierSku(" abc-1 ")).toBe("ABC-1");
    expect(normalizeSupplierSku("ABC1")).not.toBe(normalizeSupplierSku("ABC-1"));
    const noMatch = matchGovernedSupplierSku({ ...row, sku: "ZZZ-9" }, identities, { env: SKU_ON });
    expect(noMatch.verdict).toBe("no-match-new-candidate");
    const noIdentity = matchGovernedSupplierSku({ ...row, sku: null }, identities, { env: SKU_ON });
    expect(noIdentity.verdict).toBe("no-match-new-candidate");
    expect(noIdentity.explanation).toMatch(/neither SKU nor/);
  });
});

describe("S084 governed Costbook-to-Knowledge export (dark)", () => {
  const record = (overrides: Partial<CostbookKnowledgeExportRecordInput> = {}): CostbookKnowledgeExportRecordInput => ({
    id: "item-1",
    orgId: "org-a",
    kind: "item",
    name: "Example material",
    unitOfMeasure: "EACH",
    priceCents: 1250,
    reviewStatus: "approved",
    reviewedBy: "Named Reviewer",
    reviewedAt: "2026-12-31T00:00:00.000Z",
    provenanceStatus: "documented",
    sourceName: "Example source",
    sourceUrl: "https://example.test/item-1",
    sourceDate: "2026-12-01",
    retrievedAt: "2026-12-02T00:00:00.000Z",
    regionalBasis: "Terre Haute, IN",
    confidence: "high",
    ...overrides,
  });

  it("is dark by default: exports nothing while the flag is off", () => {
    expect(isCostbookKnowledgeExportEnabled({})).toBe(false);
    expect(isCostbookKnowledgeExportEnabled({ ...EXPORT_ON, TRADEOS_ENVIRONMENT: "production" })).toBe(false);
    const result = buildCostbookKnowledgeExport("org-a", [record()], { env: {} });
    expect(result.enabled).toBe(false);
    expect(result.records).toEqual([]);
    expect(result.blockers.join(" ")).toMatch(/dark/);
  });

  it("is deterministic regardless of input order and preserves provenance + D2", () => {
    const a = record();
    const b = record({ id: "item-2", provenanceStatus: "unverified-legacy", sourceUrl: undefined, sourceIdentifier: "src-2" });
    const first = buildCostbookKnowledgeExport("org-a", [b, a], { env: EXPORT_ON });
    const second = buildCostbookKnowledgeExport("org-a", [a, b], { env: EXPORT_ON });
    expect(first.contentHash).toBe(second.contentHash);
    expect(first.records.map((r) => r.id)).toEqual(["item-1", "item-2"]);
    expect(first.records[0]).toMatchObject({ d2Label: null, sourceUrl: "https://example.test/item-1", reviewedBy: "Named Reviewer" });
    expect(first.records[1].d2Label).toBe(D2_UNVERIFIED_LABEL);
    expect(first.exportVersion).toBe(1);
  });

  it("excludes unapproved, cross-tenant, placeholder, zero-price, and duplicate records with reasons", () => {
    const result = buildCostbookKnowledgeExport("org-a", [
      record(),
      record({ id: "item-2", reviewStatus: "needs-review" }),
      record({ id: "item-3", orgId: "org-b" }),
      record({ id: "item-4", provenanceStatus: "placeholder" }),
      record({ id: "item-5", priceCents: 0 }),
      record({ id: "item-6" }),
      record({ id: "item-6" }),
    ], { env: EXPORT_ON });
    expect(result.records.map((r) => r.id)).toEqual(["item-1"]);
    const reasons = Object.fromEntries(result.excluded.map((e) => [e.id, e.reasons.join(" ")]));
    expect(reasons["item-2"]).toMatch(/approved/);
    expect(reasons["item-3"]).toMatch(/cross-tenant/);
    expect(reasons["item-4"]).toMatch(/placeholder/);
    expect(reasons["item-5"]).toMatch(/zero is never/);
    expect(reasons["item-6"]).toMatch(/duplicate/);
  });

  it("diffs against the previous export and names the rollback hash", () => {
    const first = buildCostbookKnowledgeExport("org-a", [record(), record({ id: "item-2" })], { env: EXPORT_ON });
    const previous = {
      contentHash: first.contentHash,
      recordHashes: Object.fromEntries(first.records.map((r) => [r.id, r.recordHash])),
    };
    const next = buildCostbookKnowledgeExport("org-a", [
      record({ priceCents: 1300 }),
      record({ id: "item-3" }),
    ], { env: EXPORT_ON, previous });
    expect(next.diff).toEqual({ added: ["item-3"], changed: ["item-1"], removed: ["item-2"] });
    expect(next.rollback.restoreContentHash).toBe(first.contentHash);
    expect(next.contentHash).not.toBe(first.contentHash);
  });
});
