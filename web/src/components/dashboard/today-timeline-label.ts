/**
 * Time-range label for a Day timeline block (#1479).
 *
 * Blocks are duration-width with a 120px floor, so the full
 * "9:00 AM – 11:00 AM" label hard-clipped its final "M" at ~1536px.
 * When both ends share a meridiem the first one is dropped
 * ("9:00 – 11:00 AM") — the range stays unambiguous and fits the
 * floor; the CSS ellipsis on the label is the safety net for the
 * longer cross-meridiem form.
 */
export function formatTimelineTimeRange(
  start: string | null | undefined,
  end: string | null | undefined,
  timeZone: string,
): string {
  if (!start || !Number.isFinite(Date.parse(start))) return "Unscheduled";
  const startParts = timeParts(start, timeZone);
  if (!end || !Number.isFinite(Date.parse(end))) {
    return `${startParts.time} ${startParts.meridiem}`;
  }
  const endParts = timeParts(end, timeZone);
  if (startParts.meridiem === endParts.meridiem) {
    return `${startParts.time} – ${endParts.time} ${endParts.meridiem}`;
  }
  return `${startParts.time} ${startParts.meridiem} – ${endParts.time} ${endParts.meridiem}`;
}

function timeParts(value: string, timeZone: string): { time: string; meridiem: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { time: `${part("hour")}:${part("minute")}`, meridiem: part("dayPeriod") };
}
