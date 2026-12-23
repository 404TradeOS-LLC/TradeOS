import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTodayHeroStatus } from "./today-hero-model.ts";
import type { TodaySource } from "../../lib/today-model.ts";

const source = (id: string, state: TodaySource["state"]): TodaySource => ({ id, label: id, state });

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
    assert.deepEqual(status, {
      jobsToday: 2, jobsTodayIncomplete: false,
      amountDue: 870, amountDueIncomplete: false,
      blockers: 2, blockersIncomplete: false,
    });
  });

  it("amount due is null, not $0, when no balance is loaded", () => {
    const status = buildTodayHeroStatus([], [{ priority: "high" }]);
    assert.equal(status.amountDue, null);
    assert.equal(status.jobsToday, 0);
    assert.equal(status.blockers, 0);
  });

  it("preserves true zero when every contributing source loaded", () => {
    const status = buildTodayHeroStatus([], [], [
      source("schedule", "ready"), source("tasks", "ready"),
      source("approvals", "ready"), source("conflicts", "ready"),
      source("invoices", "ready"),
    ]);
    assert.equal(status.jobsToday, 0);
    assert.equal(status.jobsTodayIncomplete, false);
    assert.equal(status.blockers, 0);
    assert.equal(status.blockersIncomplete, false);
  });

  it("failed schedule read renders jobs unavailable, never 0 jobs today", () => {
    const status = buildTodayHeroStatus([{ kind: "task" }], [], [source("schedule", "unavailable")]);
    assert.equal(status.jobsToday, null);
    assert.equal(status.jobsTodayIncomplete, true);
  });

  it("truncated schedule labels the loaded job count incomplete (floor)", () => {
    const status = buildTodayHeroStatus(
      [{ kind: "job" }, { kind: "job" }], [],
      [source("schedule", "ready"), source("schedule-coverage", "partial")],
    );
    assert.equal(status.jobsToday, 2);
    assert.equal(status.jobsTodayIncomplete, true);
  });

  it("failed blocker source with none loaded renders blockers unavailable", () => {
    for (const failed of ["tasks", "approvals", "conflicts"]) {
      const status = buildTodayHeroStatus([], [{ priority: "high" }], [source(failed, "unavailable")]);
      assert.equal(status.blockers, null, failed);
      assert.equal(status.blockersIncomplete, true, failed);
    }
  });

  it("partial blocker coverage keeps loaded blockers as a labelled floor", () => {
    const status = buildTodayHeroStatus(
      [], [{ priority: "urgent" }],
      [source("tasks", "ready"), source("tasks-coverage", "partial")],
    );
    assert.equal(status.blockers, 1);
    assert.equal(status.blockersIncomplete, true);
  });

  it("restricted sources are out of scope, not incomplete coverage", () => {
    const status = buildTodayHeroStatus([], [], [
      source("schedule", "ready"), source("approvals", "restricted"),
      source("conflicts", "restricted"), source("commercial", "restricted"),
    ]);
    assert.equal(status.jobsToday, 0);
    assert.equal(status.blockers, 0);
    assert.equal(status.blockersIncomplete, false);
  });

  it("partial invoice coverage labels amount due incomplete; failed invoices omit it", () => {
    const partial = buildTodayHeroStatus(
      [], [{ priority: "high", balanceDue: 200 }],
      [source("invoices", "ready"), source("invoices-coverage", "partial")],
    );
    assert.equal(partial.amountDue, 200);
    assert.equal(partial.amountDueIncomplete, true);
    const failed = buildTodayHeroStatus([], [], [source("invoices", "unavailable")]);
    assert.equal(failed.amountDue, null);
    assert.equal(failed.amountDueIncomplete, false);
  });
});
