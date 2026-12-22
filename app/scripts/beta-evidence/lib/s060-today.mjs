// Pure helpers for the bounded S060 Today command board scenario.
// Kept separate so the date/count truth rules are unit-testable without
// a browser: Today task due dates are stored calendar dates in the
// organization timezone, and a stat that cannot know its total must
// render "—" (null), never a fabricated zero or a partial count
// presented as complete.

/** Calendar date key (YYYY-MM-DD) for an instant in the org timezone. */
export function orgDateKey(instantMs, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instantMs));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Shift a YYYY-MM-DD calendar key by whole days (DST-safe: UTC math). */
export function shiftDateKey(dateKey, days) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/**
 * A rendered stat is truthful when it is either the exact expected
 * number, or the unavailable marker "—" while a source notice explains
 * why the total is unknown. A different number, or "—" with no notice,
 * is a stale/fabricated count.
 */
export function statIsTruthful(rendered, expected, noticePresent) {
  if (rendered === "—") return noticePresent === true;
  const value = Number(rendered);
  return Number.isInteger(value) && value === expected;
}

/**
 * Seeded Needs-you delta: overdue task + blocked task + overdue
 * invoice = 3, plus the seeded today Job's overdue-work attention row
 * once its scheduled start has passed (isJobOverdue: in-progress
 * status with start < now). The conflict-free window search starts at
 * org midnight, so the job is usually already overdue when stats are
 * read — run 51029851349 proved +4, not +3.
 */
export function needsYouSeededDelta(todayJobStartMs, nowMs) {
  return 3 + (todayJobStartMs < nowMs ? 1 : 0);
}

/** Baseline-relative delta truth, same unavailable-marker rule. */
export function statDeltaIsTruthful(beforeRendered, afterRendered, expectedDelta, noticePresent) {
  if (afterRendered === "—" || beforeRendered === "—") {
    return afterRendered === "—" && noticePresent === true;
  }
  const before = Number(beforeRendered);
  const after = Number(afterRendered);
  return Number.isInteger(before) && Number.isInteger(after) && after - before === expectedDelta;
}
