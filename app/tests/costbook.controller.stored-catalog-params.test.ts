import { abcStoredItemParamsSchema } from "../backend/controllers/costbook.controller";

/**
 * Stored-catalog detail accepts the opaque item number exactly as stored
 * search returns it and the catalog importer accepts it. The sandbox
 * `abcItemParamsSchema` (alphanumerics, `_`, `-` only) stays unchanged.
 */
describe("abcStoredItemParamsSchema (#1331)", () => {
  it("accepts item numbers with dots that stored search returns", () => {
    expect(abcStoredItemParamsSchema.parse({ itemNumber: "AB.123" })).toEqual({ itemNumber: "AB.123" });
    expect(abcStoredItemParamsSchema.parse({ itemNumber: "0654210" })).toEqual({ itemNumber: "0654210" });
    expect(abcStoredItemParamsSchema.parse({ itemNumber: "ABC-123_X.9" })).toEqual({ itemNumber: "ABC-123_X.9" });
  });

  it("rejects blank or over-long item numbers", () => {
    expect(() => abcStoredItemParamsSchema.parse({ itemNumber: "" })).toThrow();
    expect(() => abcStoredItemParamsSchema.parse({ itemNumber: "   " })).toThrow();
    expect(() => abcStoredItemParamsSchema.parse({ itemNumber: "A".repeat(81) })).toThrow();
    expect(abcStoredItemParamsSchema.parse({ itemNumber: "A".repeat(80) }).itemNumber).toHaveLength(80);
  });
});
