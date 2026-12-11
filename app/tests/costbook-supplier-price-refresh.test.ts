import { refreshSupplierPrice } from "../modules/costbook/supplierPriceRefresh";
import type { SupplierPriceObservation } from "../modules/costbook/supplierPrices47802";

const now = new Date("2026-12-11T12:00:00.000Z");

const jonesRow: SupplierPriceObservation = {
  supplier: "JonesAndSons",
  supplierCode: "JONES_AND_SONS",
  productKey: "JONES-BLOCK-8-3HOLE",
  productName: '8" 3 Hole Block',
  canonicalKey: "MASONRY-CMU-8IN",
  materialName: "8-inch Concrete Block",
  brand: "Jones & Sons",
  sku: "",
  price: 2.25,
  unit: "EA",
  observedAt: "2026-09-14",
  sourceUrl: "https://jonesandsons.com/products/8-3-hole-block",
};

function fetchReturning(payload: unknown, ok = true, status = 200): typeof fetch {
  return jest.fn(async () => ({
    ok,
    status,
    text: async () => JSON.stringify(payload),
  })) as unknown as typeof fetch;
}

describe("F3 supplier price refresh fetcher", () => {
  it("verifies a uniform-price Jones & Sons product with a fresh date", async () => {
    const outcome = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({
        title: '8" 3 Hole Block',
        variants: [{ title: "Default Title", price: 198, available: true }],
      }),
    });
    expect(outcome).toMatchObject({
      status: "verified",
      price: 1.98,
      unit: "EA",
      observedAt: "2026-12-11",
      provenance: "uniform_price",
      sourceUrl: "https://jonesandsons.com/products/8-3-hole-block",
    });
  });

  it("prefers the explicit Terre Haute variant over other branch prices", async () => {
    const outcome = await refreshSupplierPrice(
      { ...jonesRow, productName: "#53 Crushed Limestone", unit: "TON" },
      {
        now,
        fetchFn: fetchReturning({
          title: "#53 Crushed Limestone",
          variants: [
            { title: "Washington", price: 2395, available: true },
            { title: "Terre Haute", price: 2695, available: true },
          ],
        }),
      }
    );
    expect(outcome).toMatchObject({
      status: "verified",
      price: 26.95,
      provenance: "terre_haute_variant",
      variantTitle: "Terre Haute",
    });
  });

  it("refuses a branch-spread price with no Terre Haute variant", async () => {
    const outcome = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({
        title: '8" 3 Hole Block',
        variants: [
          { title: "Washington", price: 180, available: true },
          { title: "Vincennes", price: 210, available: true },
        ],
      }),
    });
    expect(outcome).toMatchObject({ status: "unverifiable", code: "branch_variant_required" });
  });

  it("refuses collection-page identifiers and title mismatches", async () => {
    const collection = await refreshSupplierPrice(
      { ...jonesRow, sourceUrl: "https://jonesandsons.com/collections/aggregates" },
      { now, fetchFn: fetchReturning({}) }
    );
    expect(collection).toMatchObject({ status: "unverifiable", code: "identifier_not_product_page" });

    const mismatch = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({
        title: '8" Half Corner Block',
        variants: [{ title: "Default Title", price: 155, available: true }],
      }),
    });
    expect(mismatch).toMatchObject({ status: "unverifiable", code: "title_mismatch" });
  });

  it("returns structured blocked errors for store/account sources without fetching", async () => {
    const fetchFn = jest.fn() as unknown as typeof fetch;
    const cases = [
      ["LOWES", "store_scoped_pricing_required"],
      ["HOME_DEPOT", "store_scoped_pricing_required"],
      ["MENARDS", "store_scoped_pricing_required"],
      ["NIEHAUS", "source_blocks_automated_fetch"],
      ["ABC_SUPPLY", "account_pricing_required"],
    ] as const;
    for (const [supplierCode, code] of cases) {
      const outcome = await refreshSupplierPrice(
        { ...jonesRow, supplierCode, productKey: `${supplierCode}-1` },
        { now, fetchFn }
      );
      expect(outcome).toMatchObject({ status: "blocked", code });
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("reports fetch failures honestly instead of fabricating a quote", async () => {
    const outcome = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({}, false, 503),
    });
    expect(outcome).toMatchObject({ status: "unverifiable", code: "fetch_failed" });
  });
});
