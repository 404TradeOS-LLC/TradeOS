// S094 round 3 pool selectors: per-request auth resolution round-robins
// across two dedicated auth pools, and allowlisted read fan-out cycles
// across the shared pool plus two fan-out pools, so one Today load's
// ~14 authenticated requests do not serialize their resolution or
// handler transactions on a single connection. Constructing the lazy
// clients opens no connection, so these tests never touch a database.
import {
  basePrisma,
  getAuthClient,
  getAuthFanoutClient,
  getFanoutClient,
  getSecondFanoutClient,
  nextAuthPoolClient,
  nextFanoutPoolClient,
} from "../db/client";

describe("S094 round 3 pool round-robin selectors", () => {
  it("auth resolution alternates between the two auth pools", () => {
    const picks = Array.from({ length: 4 }, () => nextAuthPoolClient());
    expect(picks.filter((client) => client === getAuthClient())).toHaveLength(2);
    expect(picks.filter((client) => client === getAuthFanoutClient())).toHaveLength(2);
    expect(getAuthFanoutClient()).not.toBe(getAuthClient());
    expect(getAuthFanoutClient()).not.toBe(basePrisma);
    // Consecutive resolutions never land on the same connection twice.
    for (let index = 1; index < picks.length; index += 1) {
      expect(picks[index]).not.toBe(picks[index - 1]);
    }
  });

  it("read fan-out cycles shared, fan-out, and second fan-out pools", () => {
    const picks = Array.from({ length: 6 }, () => nextFanoutPoolClient());
    expect(picks.filter((client) => client === basePrisma)).toHaveLength(2);
    expect(picks.filter((client) => client === getFanoutClient())).toHaveLength(2);
    expect(picks.filter((client) => client === getSecondFanoutClient())).toHaveLength(2);
    expect(getSecondFanoutClient()).not.toBe(getFanoutClient());
    for (let index = 1; index < picks.length; index += 1) {
      expect(picks[index]).not.toBe(picks[index - 1]);
    }
  });

  it("lazy pool clients are cached across calls", () => {
    expect(getAuthFanoutClient()).toBe(getAuthFanoutClient());
    expect(getSecondFanoutClient()).toBe(getSecondFanoutClient());
  });
});
