import assert from "node:assert/strict";
import test from "node:test";
import { formatTimelineTimeRange } from "./today-timeline-label.ts";

// 2026-12-21 in America/Indianapolis is EST (UTC-5), so 14:00Z is 9:00 AM.
const TZ = "America/Indianapolis";

test("same-meridiem range drops the first meridiem so the label fits the block floor (#1479)", () => {
  // The reported clip: both 9:00-11:00 AM blocks read "9:00 AM – 11:00 A".
  assert.equal(
    formatTimelineTimeRange("2026-12-21T14:00:00Z", "2026-12-21T16:00:00Z", TZ),
    "9:00 – 11:00 AM",
  );
  assert.equal(
    formatTimelineTimeRange("2026-12-21T15:00:00Z", "2026-12-21T16:30:00Z", TZ),
    "10:00 – 11:30 AM",
  );
  assert.equal(
    formatTimelineTimeRange("2026-12-21T18:00:00Z", "2026-12-21T20:00:00Z", TZ),
    "1:00 – 3:00 PM",
  );
});

test("cross-meridiem range keeps both meridiems", () => {
  assert.equal(
    formatTimelineTimeRange("2026-12-21T16:00:00Z", "2026-12-21T18:00:00Z", TZ),
    "11:00 AM – 1:00 PM",
  );
  // Noon and midnight boundaries keep their own meridiem.
  assert.equal(
    formatTimelineTimeRange("2026-12-21T17:00:00Z", "2026-12-21T18:00:00Z", TZ),
    "12:00 – 1:00 PM",
  );
  assert.equal(
    formatTimelineTimeRange("2026-12-21T05:00:00Z", "2026-12-21T06:00:00Z", TZ),
    "12:00 – 1:00 AM",
  );
});

test("missing or invalid end shows the start alone; invalid start is Unscheduled", () => {
  assert.equal(formatTimelineTimeRange("2026-12-21T14:00:00Z", null, TZ), "9:00 AM");
  assert.equal(formatTimelineTimeRange("2026-12-21T14:00:00Z", "not-a-date", TZ), "9:00 AM");
  assert.equal(formatTimelineTimeRange(null, "2026-12-21T16:00:00Z", TZ), "Unscheduled");
  assert.equal(formatTimelineTimeRange("not-a-date", null, TZ), "Unscheduled");
});
