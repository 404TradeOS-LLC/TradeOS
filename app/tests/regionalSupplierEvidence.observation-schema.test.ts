import { regionalSupplierObservationSchema } from "../backend/controllers/costbook.controller";

/**
 * A rebate is a discount amount, never a purchase price: no pricing path
 * prices from rebatePrice, so a rebate-only observation cannot be
 * "priced" — it would claim a price the stored-catalog read path can
 * never show (#1331).
 */
describe("regionalSupplierObservationSchema rebate basis", () => {
  const base = {
    observationKey: "obs-1",
    supplierProductKey: "SKU-1",
    observedAt: new Date("2026-12-01T00:00:00.000Z"),
  };

  it("rejects a priced observation whose only amount is a rebate", () => {
    expect(() =>
      regionalSupplierObservationSchema.parse({
        ...base,
        priceStatus: "priced",
        rebatePrice: 5,
      }),
    ).toThrow("Priced observations require at least one price value");
  });

  it("accepts a priced observation with a purchase price", () => {
    expect(
      regionalSupplierObservationSchema.parse({
        ...base,
        priceStatus: "priced",
        regularPrice: 44.85,
        rebatePrice: 5,
      }),
    ).toMatchObject({ priceStatus: "priced", regularPrice: 44.85, rebatePrice: 5 });
    expect(
      regionalSupplierObservationSchema.parse({
        ...base,
        priceStatus: "priced",
        normalizedUnitPrice: 3,
        normalizedUnit: "EA",
      }),
    ).toMatchObject({ priceStatus: "priced" });
  });

  it("accepts a non-priced observation with only a rebate", () => {
    expect(
      regionalSupplierObservationSchema.parse({
        ...base,
        priceStatus: "unavailable",
        rebatePrice: 5,
      }),
    ).toMatchObject({ priceStatus: "unavailable" });
  });
});
