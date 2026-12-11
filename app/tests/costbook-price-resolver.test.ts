import {
  priceFreshness,
  resolvePrice,
  STALE_RETAIL_PRICE_LABEL,
  type PriceEvidenceCandidate,
} from "../modules/costbook/priceResolver";

const now = new Date("2026-10-02T12:00:00.000Z");
const base: PriceEvidenceCandidate = {
  id: "base",
  canonicalMaterialKey: "LUMBER.SPF.2X4.8FT.STUD",
  price: 4.5,
  currency: "USD",
  unit: "EACH",
  evidenceTier: "RECENT_RETAIL_VALIDATION",
  confidence: "MEDIUM",
  observedAt: new Date("2026-10-01T12:00:00.000Z"),
  tenantId: "org-a",
  supplierName: "Retail Supplier",
  marketCode: "terre-haute-in",
  city: "Terre Haute",
  state: "IN",
  postalCode: "47802",
  source: "manual_spot_check",
  verifiedVsInferred: "observed",
};

describe("Costbook PriceResolver", () => {
  it("selects a contractor actual over a cheaper retail observation", () => {
    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: base.canonicalMaterialKey,
      unit: "EACH",
      postalCode: "47802",
      now,
      candidates: [
        { ...base, id: "retail", price: 3.99 },
        {
          ...base,
          id: "actual",
          price: 4.18,
          evidenceTier: "ACTUAL_CONTRACTOR_PURCHASE",
          confidence: "HIGH",
          source: "qbo_purchase",
        },
      ],
    });
    expect(resolved).not.toBeNull();
    expect(resolved?.selectedPrice).toBe(4.18);
    expect(resolved?.evidenceTier).toBe("ACTUAL_CONTRACTOR_PURCHASE");
    expect(resolved?.oneLineProvenance).toContain("Retail Supplier");
    expect(resolved?.alternatives[0].price).toBe(3.99);
  });

  it("excludes cross-tenant, stale, and incompatible-unit evidence", () => {
    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: base.canonicalMaterialKey,
      unit: "EACH",
      now,
      candidates: [
        { ...base, id: "foreign", tenantId: "org-b", price: 1 },
        { ...base, id: "stale", observedAt: new Date("2026-01-01T00:00:00.000Z"), price: 2 },
        { ...base, id: "wrong-unit", unit: "BUNDLE", price: 3 },
        { ...base, id: "valid", price: 4.25 },
      ],
    });
    expect(resolved?.selectedPrice).toBe(4.25);
    expect(resolved?.alternatives).toHaveLength(0);
  });

  it("applies the governed freshness windows", () => {
    expect(priceFreshness("RECENT_RETAIL_VALIDATION", new Date("2026-09-10T12:00:00.000Z"), now)).toBe("current");
    expect(priceFreshness("RECENT_RETAIL_VALIDATION", new Date("2026-08-10T12:00:00.000Z"), now)).toBe("warn");
    expect(priceFreshness("RECENT_RETAIL_VALIDATION", new Date("2026-06-30T12:00:00.000Z"), now)).toBe("reject");
    expect(priceFreshness("AUTHORIZED_LOCAL_SUPPLIER_PRICE", new Date("2026-09-22T12:00:00.000Z"), now)).toBe("warn");
  });

  it("rejects future-dated evidence instead of treating it as current", () => {
    const future = new Date("2126-10-02T12:00:00.000Z");
    expect(priceFreshness("RECENT_RETAIL_VALIDATION", future, now)).toBe("reject");

    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: base.canonicalMaterialKey,
      now,
      candidates: [
        { ...base, id: "future", price: 1, observedAt: future },
        { ...base, id: "valid", price: 4.25 },
      ],
    });

    expect(resolved?.selectedPrice).toBe(4.25);
    expect(resolved?.alternatives).toHaveLength(0);
  });

  it("marks inferred selections in the trust response", () => {
    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: base.canonicalMaterialKey,
      now,
      candidates: [{
        ...base,
        id: "regional",
        tenantId: null,
        evidenceTier: "REGIONAL_MODEL",
        confidence: "LOW",
        verifiedVsInferred: "inferred",
      }],
    });
    expect(resolved?.warnings).toContain("Selected price is inferred rather than directly observed.");
  });

  it("resolves an aged-out retail baseline row as stale-labelled, not dropped or current (F3 lapse)", () => {
    // 47802 baseline shape: observed 2026-09-13, resolved after the
    // 90-day window closes (2026-12-12). Billy accepted the lapse
    // 2026-12-11 on the condition stale prices label per D2.
    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: base.canonicalMaterialKey,
      unit: "EACH",
      postalCode: "47802",
      now: new Date("2026-12-13T12:00:00.000Z"),
      candidates: [
        { ...base, id: "lapsed", price: 4.25, observedAt: new Date("2026-09-13T12:00:00.000Z") },
      ],
    });
    expect(resolved).not.toBeNull();
    expect(resolved?.selectedPrice).toBe(4.25);
    expect(resolved?.freshness).toBe("reject");
    expect(resolved?.confidence).toBe("STALE");
    expect(resolved?.warnings.join(" ")).toContain(STALE_RETAIL_PRICE_LABEL);
    expect(resolved?.warnings.join(" ")).toContain("2026-09-13");
    expect(resolved?.oneLineProvenance).toContain(STALE_RETAIL_PRICE_LABEL);
  });

  it("never lets a stale retail row compete with or shadow fresh evidence", () => {
    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: base.canonicalMaterialKey,
      unit: "EACH",
      now: new Date("2026-12-13T12:00:00.000Z"),
      candidates: [
        { ...base, id: "lapsed-cheap", price: 1, observedAt: new Date("2026-09-13T12:00:00.000Z") },
        { ...base, id: "fresh", price: 4.6, observedAt: new Date("2026-12-11T12:00:00.000Z") },
      ],
    });
    expect(resolved?.selectedPrice).toBe(4.6);
    expect(resolved?.freshness).toBe("current");
    expect(resolved?.alternatives).toHaveLength(0);
    expect(resolved?.warnings.join(" ")).not.toContain(STALE_RETAIL_PRICE_LABEL);
  });

  it("still leaves a gap for an expired negotiated price (not reference data)", () => {
    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: base.canonicalMaterialKey,
      unit: "EACH",
      now,
      candidates: [
        {
          ...base,
          id: "expired-negotiated",
          evidenceTier: "NEGOTIATED_SUPPLIER_PRICE",
          observedAt: new Date("2026-08-01T12:00:00.000Z"),
        },
      ],
    });
    expect(resolved).toBeNull();
  });

  it("preserves source location metadata on selected and alternative evidence", () => {
    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: base.canonicalMaterialKey,
      now,
      candidates: [
        { ...base, id: "a-selected", price: 4.5 },
        { ...base, id: "z-alternative", price: 4.75, marketCode: null, city: null, state: null },
      ],
    });

    expect(resolved).toMatchObject({ marketCode: "terre-haute-in", city: "Terre Haute", state: "IN" });
    expect(resolved?.alternatives[0]).toMatchObject({ marketCode: null, city: null, state: null });
  });
});
