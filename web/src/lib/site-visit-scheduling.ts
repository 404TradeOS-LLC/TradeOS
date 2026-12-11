import type { SiteVisit } from "@/lib/api";

const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

export function isValidTimeZone(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

/**
 * Parses an <input type="datetime-local"> value as wall time in the
 * organization timezone and returns the corresponding UTC ISO instant.
 *
 * The components are validated and round-tripped instead of trusting
 * `new Date(value)`: impossible dates (Feb 30), corrupted years, and
 * nonexistent DST-gap wall times return null so callers can show an inline
 * error rather than silently storing a different instant.
 */
export function parseZonedDateTimeLocal(value: string, timeZone: string): string | null {
  const match = LOCAL_DATE_TIME_PATTERN.exec(value.trim());
  if (!match || !isValidTimeZone(timeZone)) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText = "0"] = match;
  const wanted = {
    year: Number(yearText),
    month: Number(monthText),
    day: Number(dayText),
    hour: Number(hourText),
    minute: Number(minuteText),
    second: Number(secondText),
  };
  if (
    wanted.month < 1 || wanted.month > 12 ||
    wanted.day < 1 || wanted.day > 31 ||
    wanted.hour > 23 || wanted.minute > 59 || wanted.second > 59
  ) {
    return null;
  }

  const wallAsUtc = Date.UTC(wanted.year, wanted.month - 1, wanted.day, wanted.hour, wanted.minute, wanted.second);
  const normalized = new Date(wallAsUtc);
  if (
    normalized.getUTCFullYear() !== wanted.year ||
    normalized.getUTCMonth() !== wanted.month - 1 ||
    normalized.getUTCDate() !== wanted.day
  ) {
    return null;
  }

  // Iteratively solve for the UTC instant whose zoned wall-clock parts equal
  // the entered components. Two passes cover ordinary offsets and DST edges;
  // the final round-trip rejects wall times inside a spring-forward gap.
  let candidate = wallAsUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const actual = zonedParts(new Date(candidate), timeZone);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    const delta = wallAsUtc - actualAsUtc;
    if (delta === 0) break;
    candidate += delta;
  }

  const roundTrip = zonedParts(new Date(candidate), timeZone);
  if (
    roundTrip.year !== wanted.year ||
    roundTrip.month !== wanted.month ||
    roundTrip.day !== wanted.day ||
    roundTrip.hour !== wanted.hour ||
    roundTrip.minute !== wanted.minute ||
    roundTrip.second !== wanted.second
  ) {
    return null;
  }
  return new Date(candidate).toISOString();
}

/** Converts a stored UTC instant to a datetime-local value in the org zone. */
export function toZonedDateTimeLocalValue(iso: string | null | undefined, timeZone: string): string {
  if (!iso || !isValidTimeZone(timeZone)) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = zonedParts(date, timeZone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${String(parts.year).padStart(4, "0")}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

export function isCapturedSiteVisit(visit: SiteVisit): boolean {
  // Completion is persisted state (capturedAt), never the clock: an overdue
  // appointment with prep notes is still pending until Finish Visit stamps it.
  if (visit.capturedAt) return true;
  if (visit.detailsJson?.arrivalAt || visit.detailsJson?.departureAt || visit.transcript?.trim()) return true;
  if (visit.measurementsJson && Object.values(visit.measurementsJson).some((value) => value !== null && value !== undefined && value !== "")) {
    return true;
  }
  if (visit.confidenceScore != null || visit.intakeResultJson) return true;
  // Legacy rows from an API that predates capturedAt: notes/photos-only
  // captures have no schedule. A scheduled record's notes are prep notes
  // until completion is persisted, however far past the appointment it is.
  if (visit.capturedAt === undefined && !visit.scheduledAt) return Boolean(visit.notes?.trim());
  return false;
}

export function latestCapturedSiteVisit(visits: SiteVisit[], jobId?: string | null): SiteVisit | null {
  return visits.find((visit) => isCapturedSiteVisit(visit) && (!jobId || visit.jobId === jobId)) ?? null;
}

/**
 * The unfinished appointment to capture next, earliest first. Overdue
 * appointments stay selectable: arriving at or after the scheduled time must
 * complete the scheduled record, not POST a duplicate visit.
 */
export function nextScheduledSiteVisit(visits: SiteVisit[]): SiteVisit | null {
  return visits
    .filter((visit) => visit.scheduledAt && !isCapturedSiteVisit(visit))
    .sort((left, right) => Date.parse(left.scheduledAt!) - Date.parse(right.scheduledAt!))[0] ?? null;
}
