import test from "node:test";
import assert from "node:assert/strict";
import { groupWeekEntries, occupiedDayKeys, taskDueDateKey, taskDueWindow } from "./dispatch-schedule.ts";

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

test("date-only task due dates keep their calendar day west of UTC", () => {
  // Stored form of a task entered as due Dec 23 (UTC midnight). In
  // Indianapolis that instant is Dec 22 7:00 PM EST; the task must still
  // render under Dec 23, and one due on the first visible date (Dec 21)
  // must not be dropped.
  const groups = groupWeekEntries(
    [],
    [
      { id: "first-day", dueDate: "2026-12-21T00:00:00.000Z" },
      { id: "entered-dec-23", dueDate: "2026-12-23T00:00:00.000Z" },
      { id: "last-day", dueDate: "2026-12-27T00:00:00.000Z" },
      { id: "after", dueDate: "2026-12-28T00:00:00.000Z" },
    ],
    TZ,
    RANGE_START,
    RANGE_END
  );
  assert.deepEqual(groups.map((g) => g.key), ["2026-12-21", "2026-12-23", "2026-12-27"]);
  assert.equal(taskDueDateKey("2026-12-23T00:00:00.000Z"), "2026-12-23");
  assert.equal(taskDueDateKey("not-a-date"), null);
});

test("task due window covers the visible local dates in stored date-only form", () => {
  // First visible date Dec 21 stored as Dec 21T00:00Z precedes the
  // Dec 21T05:00Z instant range start; the window must still include it,
  // and include the last visible date Dec 27 while excluding Dec 28.
  assert.deepEqual(taskDueWindow(RANGE_START, RANGE_END, TZ), {
    dueFrom: "2026-12-21T00:00:00.000Z",
    dueTo: "2026-12-27T23:59:59.999Z",
  });
});

test("job longer than 62 days still occupies every visible day", () => {
  // Oct 1 2026 -> Jan 1 2027 (93 occupied days): the Dec 21-27 window is
  // deep inside the span and must render all seven days with uncapped
  // day indices and total.
  const groups = groupWeekEntries(
    [job("long", "2026-10-01T12:00:00.000Z", "2027-01-01T22:00:00.000Z")],
    [],
    TZ,
    RANGE_START,
    RANGE_END
  );
  assert.deepEqual(groups.map((g) => g.key), [
    "2026-12-21",
    "2026-12-22",
    "2026-12-23",
    "2026-12-24",
    "2026-12-25",
    "2026-12-26",
    "2026-12-27",
  ]);
  const first = groups[0].entries[0];
  assert.equal(first.kind, "job");
  if (first.kind === "job") {
    assert.equal(first.dayIndex, 82);
    assert.equal(first.totalDays, 93);
    assert.equal(first.continuesBefore, true);
    assert.equal(first.continuesAfter, true);
  }
  const last = groups[6].entries[0];
  assert.equal(last.kind, "job");
  if (last.kind === "job") assert.equal(last.dayIndex, 88);
});

test("occupiedDayKeys clips to the visible window before expanding", () => {
  assert.deepEqual(
    occupiedDayKeys("2026-10-01T12:00:00.000Z", "2027-01-01T22:00:00.000Z", TZ, {
      firstKey: "2026-12-21",
      lastKey: "2026-12-27",
    }),
    ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]
  );
  // Entirely outside the window: no expansion at all.
  assert.deepEqual(
    occupiedDayKeys("2026-10-01T12:00:00.000Z", "2026-10-03T22:00:00.000Z", TZ, {
      firstKey: "2026-12-21",
      lastKey: "2026-12-27",
    }),
    []
  );
});

test("week with a multi-day job, a dated task, and a scheduled site visit (#1401)", () => {
  const groups = groupWeekEntries(
    // Mon Dec 21 8:00 AM EST -> Wed Dec 23 5:00 PM EST.
    [job("deck", "2026-12-21T13:00:00.000Z", "2026-12-23T22:00:00.000Z")],
    [{ id: "permit", dueDate: "2026-12-23T00:00:00.000Z" }],
    TZ,
    RANGE_START,
    RANGE_END,
    // Wed Dec 23 10:00 AM EST.
    [{ id: "walkthrough", scheduledAt: "2026-12-23T15:00:00.000Z" }]
  );
  assert.deepEqual(groups.map((g) => g.key), ["2026-12-21", "2026-12-22", "2026-12-23"]);
  const wednesday = groups.find((g) => g.key === "2026-12-23");
  assert.ok(wednesday);
  assert.deepEqual(
    wednesday.entries.map((e) => e.kind),
    ["job", "site-visit", "task"]
  );
  const visit = wednesday.entries[1];
  assert.equal(visit.kind, "site-visit");
  if (visit.kind === "site-visit") assert.equal(visit.visit.id, "walkthrough");
});

test("scheduled site visits use org-local day and range boundaries (#1401)", () => {
  const groups = groupWeekEntries([], [], TZ, RANGE_START, RANGE_END, [
    // Exactly at the range start (Mon 00:00 EST): included, first day.
    { id: "at-start", scheduledAt: RANGE_START },
    // 04:30Z Tue is 11:30 PM EST Monday: org-local day wins over UTC day.
    { id: "late-monday", scheduledAt: "2026-12-22T04:30:00.000Z" },
    // Last millisecond of the window (Sun 11:59:59.999 PM EST): included.
    { id: "at-end-minus-1ms", scheduledAt: "2026-12-28T04:59:59.999Z" },
    // Exactly at the exclusive range end: excluded, like jobs/tasks.
    { id: "at-exclusive-end", scheduledAt: RANGE_END },
    { id: "before", scheduledAt: "2026-12-20T15:00:00.000Z" },
    { id: "unscheduled", scheduledAt: null },
    { id: "invalid", scheduledAt: "not-a-date" },
  ]);
  assert.deepEqual(groups.map((g) => g.key), ["2026-12-21", "2026-12-27"]);
  assert.deepEqual(
    groups.flatMap((g) => g.entries).map((e) => (e.kind === "site-visit" ? e.visit.id : e.kind)),
    ["at-start", "late-monday", "at-end-minus-1ms"]
  );
});
