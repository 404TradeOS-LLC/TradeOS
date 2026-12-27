import {
  ABC_PRODUCTION_ENV_NAMES,
  resolveAbcEnvironment,
} from "../modules/supplier-integration/abcEnvironment";

describe("ABC environment gate (#719)", () => {
  it("defaults to sandbox", () => {
    expect(resolveAbcEnvironment({})).toBe("sandbox");
    expect(
      resolveAbcEnvironment({ ABC_SUPPLY_PRODUCTION_ENABLED: "false" }),
    ).toBe("sandbox");
  });

  it("fails closed if production is enabled before ABC approval", () => {
    expect(() =>
      resolveAbcEnvironment({ ABC_SUPPLY_PRODUCTION_ENABLED: "true" }),
    ).toThrow(/not approved yet/);
  });

  it("names production secrets without values", () => {
    expect(ABC_PRODUCTION_ENV_NAMES).toEqual([
      "ABC_SUPPLY_PRODUCTION_CLIENT_ID",
      "ABC_SUPPLY_PRODUCTION_CLIENT_SECRET",
    ]);
  });
});
