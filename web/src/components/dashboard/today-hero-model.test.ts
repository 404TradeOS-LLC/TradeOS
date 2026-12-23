import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTodayHeroStatus } from "./today-hero-model.ts";

describe("dynamic status hero numbers", () => {
  it("counts jobs today, sums loaded balances, counts blockers", () => {
    const status = buildTodayHeroStatus(
      [{ kind: "job" }, { kind: "job" }, { kind: "task" }, { kind: "visit" }],
      [
        { priority: "urgent", balanceDue: 770 },
        { priority: "high", status: "Blocked" },
        { priority: "medium", balanceDue: 100 },
      ],
    );
    assert.deepEqual(status, { jobsToday: 2, amountDue: 870, blockers: 2 });
  });

  it("amount due is null, not $0, when no balance is loaded", () => {
    const status = buildTodayHeroStatus([], [{ priority: "high" }]);
    assert.equal(status.amountDue, null);
    assert.equal(status.jobsToday, 0);
    assert.equal(status.blockers, 0);
  });
});
