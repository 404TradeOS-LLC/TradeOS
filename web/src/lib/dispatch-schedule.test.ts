import test from "node:test";
import assert from "node:assert/strict";
import { groupWeekEntries, occupiedDayKeys } from "./dispatch-schedule.ts";

// Org timezone America/Indiana/Indianapolis is EST (UTC-5) in December.
const TZ = "America/Indiana/Indianapolis";
// Rolling week window Mon Dec 21 00:00 EST -> Mon Dec 28 00:00 EST (exclusive).
const RANGE_START = "2026-12-21T05:00:00.000Z";
const RANGE_END = "2026-12-28T05:00:00.000Z";

const job = (id: string, start: string | null, end: string | null) => ({
  id,
  scheduledStart: start,
  scheduledEnd: end,
});

test("3-day job spans every occupied day with day index and total", () => {
  // Mon Dec 21 8:00 AM EST -> Wed Dec 23 5:00 PM EST (demo deck job shape).
  const groups = groupWeekEntries(
    [job("deck", "2026-12-21T13:00:00.000Z", "2026-12-23T22:00:00.000Z")],
    [],
    TZ,
    RANGE_START,
    RANGE_END
  );
  assert.deepEqual(groups.map((g) => g.key), ["2026-12-21", "2026-12-22", "2026-12-23"]);
  assert.deepEqual(
    groups.map((g) => {
      const entry = g.entries[0];
      return entry.kind === "job" ? [entry.dayIndex, entry.totalDays] : null;
    }),
    [
      [1, 3],
      [2, 3],
      [3, 3],
    ]
  );
  assert.equal(groups[0].label, "Monday, Dec 21");
});

test("job crossing the week boundary is clipped with continuation flags", () => {
  // Starts Sat Dec 19, ends Tue Dec 22: only Mon/Tue visible this week.
  const groups = groupWeekEntries(
    [job("span-in", "2026-12-19T13:00:00.000Z", "2026-12-22T22:00:00.000Z")],
    [],
    TZ,
    RANGE_START,
    RANGE_END
  );
  assert.deepEqual(groups.map((g) => g.key), ["2026-12-21", "2026-12-22"]);
  const first = groups[0].entries[0];
  assert.equal(first.kind, "job");
  if (first.kind === "job") {
    assert.equal(first.continuesBefore, true);
    assert.equal(first.continuesAfter, false);
    assert.equal(first.dayIndex, 3);
    assert.equal(first.totalDays, 4);
  }

  // Starts Sun Dec 27, ends Wed Dec 30: only Sunday visible, continues after.
  const tail = groupWeekEntries(
    [job("span-out", "2026-12-27T13:00:00.000Z", "2026-12-30T22:00:00.000Z")],
    [],
    TZ,
    RANGE_START,
    RANGE_END
  );
  assert.deepEqual(tail.map((g) => g.key), ["2026-12-27"]);
  const only = tail[0].entries[0];
  assert.equal(only.kind, "job");
  if (only.kind === "job") {
    assert.equal(only.continuesBefore, false);
    assert.equal(only.continuesAfter, true);
    assert.equal(only.totalDays, 4);
  }
});

test("single-day job unchanged; midnight end does not occupy the next day", () => {
  const groups = groupWeekEntries(
    [
      job("one", "2026-12-22T13:00:00.000Z", "2026-12-22T22:00:00.000Z"),
      // Ends exactly Wed 00:00 EST: occupies Tuesday only.
      job("midnight", "2026-12-22T13:00:00.000Z", "2026-12-23T05:00:00.000Z"),
      job("no-end", "2026-12-24T13:00:00.000Z", null),
      job("unscheduled", null, null),
    ],
    [],
    TZ,
    RANGE_START,
    RANGE_END
  );
  assert.deepEqual(groups.map((g) => g.key), ["2026-12-22", "2026-12-24"]);
  assert.equal(groups[0].entries.length, 2);
  for (const entry of groups[0].entries) {
    assert.equal(entry.kind, "job");
    if (entry.kind === "job") assert.equal(entry.totalDays, 1);
  }
});

test("dated task renders on its due day alongside jobs; out-of-range and undated tasks excluded", () => {
  const groups = groupWeekEntries(
    [job("deck", "2026-12-21T13:00:00.000Z", "2026-12-23T22:00:00.000Z")],
    [
      { id: "walkthrough", dueDate: "2026-12-23T20:00:00.000Z" },
      { id: "before", dueDate: "2026-12-15T15:00:00.000Z" },
      { id: "undated", dueDate: null },
    ],
    TZ,
    RANGE_START,
    RANGE_END
  );
  const wednesday = groups.find((g) => g.key === "2026-12-23");
  assert.ok(wednesday);
  assert.deepEqual(
    wednesday.entries.map((e) => e.kind),
    ["job", "task"]
  );
  assert.equal(groups.flatMap((g) => g.entries).filter((e) => e.kind === "task").length, 1);
});

test("occupiedDayKeys respects org timezone day boundaries", () => {
  // 04:30Z is 11:30 PM EST the previous local day.
  assert.deepEqual(occupiedDayKeys("2026-12-22T04:30:00.000Z", "2026-12-22T06:30:00.000Z", TZ), [
    "2026-12-21",
    "2026-12-22",
  ]);
});
