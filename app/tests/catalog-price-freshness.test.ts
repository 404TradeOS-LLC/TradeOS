import {
  deriveCatalogPriceFreshness,
  STALE_PRICE_LABEL,
  UNVERIFIED_PRICE_LABEL,
} from "../modules/costbook/catalogPriceFreshness";

const NOW = new Date("2026-12-25T00:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

describe("catalog price freshness (D1/D2, #518)", () => {
  it("supplier price is current at 90 days and stale past it, D2-labelled", () => {
    const current = deriveCatalogPriceFreshness(
      { hasMaterialPrice: true, materialLastPriceUpdate: daysAgo(90), laborRateUpdatedAt: null },
      NOW,
    );
    expect(current).toMatchObject({ state: "current", supplierPriceAgeDays: 90 });

    const stale = deriveCatalogPriceFreshness(
      { hasMaterialPrice: true, materialLastPriceUpdate: daysAgo(91), laborRateUpdatedAt: null },
      NOW,
    );
    expect(stale).toMatchObject({ state: "stale", supplierPriceAgeDays: 91, label: STALE_PRICE_LABEL });
    expect(stale?.label).toContain("confirm before quoting");
  });

  it("labor rate is current at 12 months and stale past it", () => {
    expect(
      deriveCatalogPriceFreshness(
        { hasMaterialPrice: false, materialLastPriceUpdate: null, laborRateUpdatedAt: daysAgo(365) },
        NOW,
      ),
    ).toMatchObject({ state: "current", laborRateAgeDays: 365 });
    expect(
      deriveCatalogPriceFreshness(
        { hasMaterialPrice: false, materialLastPriceUpdate: null, laborRateUpdatedAt: daysAgo(366) },
        NOW,
      ),
    ).toMatchObject({ state: "stale", laborRateAgeDays: 366, label: STALE_PRICE_LABEL });
  });

  it("undated or future-dated material price is unverified, never current", () => {
    expect(
      deriveCatalogPriceFreshness(
        { hasMaterialPrice: true, materialLastPriceUpdate: null, laborRateUpdatedAt: null },
        NOW,
      ),
    ).toMatchObject({ state: "unverified", label: UNVERIFIED_PRICE_LABEL, supplierPriceAgeDays: null });
    expect(
      deriveCatalogPriceFreshness(
        { hasMaterialPrice: true, materialLastPriceUpdate: daysAgo(-1), laborRateUpdatedAt: null },
        NOW,
      )?.state,
    ).toBe("unverified");
  });

  it("worst leg wins: stale labor beats unverified material and vice versa", () => {
    expect(
      deriveCatalogPriceFreshness(
        { hasMaterialPrice: true, materialLastPriceUpdate: null, laborRateUpdatedAt: daysAgo(400) },
        NOW,
      )?.state,
    ).toBe("stale");
    expect(
      deriveCatalogPriceFreshness(
        { hasMaterialPrice: true, materialLastPriceUpdate: daysAgo(10), laborRateUpdatedAt: daysAgo(400) },
        NOW,
      )?.state,
    ).toBe("stale");
  });

  it("no dated price backs the item: null signal, nothing invented", () => {
    expect(
      deriveCatalogPriceFreshness(
        { hasMaterialPrice: false, materialLastPriceUpdate: null, laborRateUpdatedAt: null },
        NOW,
      ),
    ).toBeNull();
  });
});
