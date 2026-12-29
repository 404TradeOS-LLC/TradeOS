/**
 * Organization-timezone wall-clock conversion for schedule entry.
 *
 * The schedule board displays job times in the organization timezone, so
 * the datetime-local inputs that edit them must also interpret and render
 * wall-clock time in that zone — never the browser/device zone. Using
 * `new Date(value)` / `getTimezoneOffset()` here silently shifts a job
 * whenever the device zone differs from the org zone (audit Dec 27,
 * Schedule trap §5.2).
 *
 * Both directions are pure functions of (value, IANA zone): the host
 * process/browser timezone cannot affect the result.
 */

const INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function isValidZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function resolveZone(timezone: string): string {
  return timezone && isValidZone(timezone) ? timezone : "UTC";
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function zonedParts(instantMs: number, timezone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instantMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    // Some ICU builds emit "24" for midnight under h23; normalize.
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

/** Offset (zoned wall clock minus UTC) in ms at the given instant. */
function zoneOffsetMs(instantMs: number, timezone: string): number {
  const parts = zonedParts(instantMs, timezone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  // Truncate the instant to whole seconds: formatToParts has no ms field,
  // so an untruncated instant would leak its ms into the offset.
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Render an ISO instant as a `datetime-local` input value
 * (`YYYY-MM-DDTHH:mm`) in the organization timezone.
 */
export function toZonedInputValue(iso: string | null, timezone: string): string {
  if (!iso) return "";
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "";
  const parts = zonedParts(instant.getTime(), resolveZone(timezone));
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/**
 * Interpret a `datetime-local` input value as wall-clock time in the
 * organization timezone and return the ISO instant, or null if invalid.
 *
 * DST edge cases are deterministic:
 * - Ambiguous wall clock (fall-back repeated hour) resolves to the first
 *   (earlier, pre-transition) occurrence.
 * - Nonexistent wall clock (spring-forward gap) resolves by shifting
 *   forward past the gap, matching how the board would display the
 *   resulting instant.
 */
export function zonedInputToIso(value: string, timezone: string): string | null {
  const match = INPUT_PATTERN.exec(value.trim());
  if (!match) return null;
  const zone = resolveZone(timezone);
  const [, year, month, day, hour, minute, second] = match;
  const wallAsUtc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second ?? "0")
  );
  // Reject overflowed fields (e.g. month 13 rolling into next year).
  const check = new Date(wallAsUtc);
  if (
    check.getUTCFullYear() !== Number(year) ||
    check.getUTCMonth() !== Number(month) - 1 ||
    check.getUTCDate() !== Number(day) ||
    check.getUTCHours() !== Number(hour) ||
    check.getUTCMinutes() !== Number(minute)
  ) {
    return null;
  }

  // Two-pass offset resolution: guess with the offset at the wall time
  // read as UTC, then refine with the offset at the guessed instant.
  // Around a transition the two offsets differ; taking the earlier of
  // the candidate instants that round-trips to the requested wall clock
  // gives the first occurrence for ambiguous times.
  const candidates = new Set<number>();
  // Seed from offsets on both sides of any nearby transition: iteration
  // from the wall time alone can converge on the later occurrence of a
  // repeated hour (e.g. Europe/London fall-back) and never see the first.
  for (const deltaHours of [-48, -24, -12, -6, -3, 0, 3, 6, 12, 24, 48]) {
    candidates.add(wallAsUtc - zoneOffsetMs(wallAsUtc + deltaHours * 3600000, zone));
  }
  let guess = wallAsUtc - zoneOffsetMs(wallAsUtc, zone);
  candidates.add(guess);
  for (let i = 0; i < 3; i += 1) {
    guess = wallAsUtc - zoneOffsetMs(guess, zone);
    candidates.add(guess);
  }
  const roundTrips = [...candidates]
    .filter((candidate) => {
      const parts = zonedParts(candidate, zone);
      return (
        Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) === wallAsUtc
      );
    })
    .sort((a, b) => a - b);
  if (roundTrips.length > 0) return new Date(roundTrips[0]).toISOString();

  // Nonexistent wall clock (spring-forward gap): no candidate
  // round-trips. Shift forward by the gap: the latest candidate lands
  // after the transition and displays as wall clock + gap length.
  const shifted = Math.max(...candidates);
  return new Date(shifted).toISOString();
}
