import { COSTBOOK_REFRESH_BASKET_JAN2, COSTBOOK_REFRESH_BASKET_JAN2_GAPS } from "../modules/costbook/costbookRefreshBasketJan2";
describe("costbook refresh basket jan2", () => {
  it("dated, sourced, positive, store-unverified", () => {
    expect(COSTBOOK_REFRESH_BASKET_JAN2.length).toBe(33);
    for (const r of COSTBOOK_REFRESH_BASKET_JAN2) {
      expect(r.price).toBeGreaterThan(0); expect(r.observedAt).toBe("2027-01-02");
      expect(r.sourceUrl).toMatch(/^https:\/\/www\.lowes\.com\//); expect(r.storeVerified).toBe(false);
    }
    expect(COSTBOOK_REFRESH_BASKET_JAN2_GAPS.length).toBeGreaterThan(0);
  });
});
