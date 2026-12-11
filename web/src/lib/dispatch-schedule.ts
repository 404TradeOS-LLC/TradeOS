/**
 * Pure grouping logic for the Dispatch week board (#1396).
 *
 * A multi-day job must appear on every local calendar day it occupies, not
 * only its start day, and dated tasks belong on the same calendar. This
 * module is deliberately structural (no api.ts import — that module is
 * server-only) so the day math is unit-testable with node:test.
 */

export interface SchedulableJob {
  id: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
}

export interface DatedTask {
  id: string;
  dueDate: string | null;
}

export interface JobDayEntry<J extends SchedulableJob> {
  kind: "job";
  job: J;
  dayKey: string;
  /** 1-based position of this day within the job's full occupied span. */
  dayIndex: number;
  /** Total local days the job occupies (unclipped by the visible range). */
  totalDays: number;
  /** The job started before the visible range; this entry is clipped. */
  continuesBefore: boolean;
  /** The job ends after the visible range; this entry is clipped. */
  continuesAfter: boolean;
}

export interface TaskDayEntry<T extends DatedTask> {
  kind: "task";
  task: T;
  dayKey: string;
}

export type WeekEntry<J extends SchedulableJob, T extends DatedTask> =
  | JobDayEntry<J>
  | TaskDayEntry<T>;

export interface WeekDayGroup<J extends SchedulableJob, T extends DatedTask> {
  key: string;
  label: string;
  entries: WeekEntry<J, T>[];
}

/** Local calendar date (YYYY-MM-DD) of an instant in the org timezone. */
export function localDateKey(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function shiftDateKey(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * 86_400_000);
  return shifted.toISOString().slice(0, 10);
}

function dayKeyDistance(fromKey: string, toKey: string): number {
  const parse = (key: string) => {
    const [year, month, day] = key.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((parse(toKey) - parse(fromKey)) / 86_400_000);
}

/** "Monday, Dec 21" for a local calendar date key. */
export function dayKeyLabel(dayKey: string): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

/**
 * Every local day a job occupies. A job ending exactly at local midnight
 * does not occupy the day that midnight starts, so the last occupied day is
 * derived from (end - 1ms). A missing/invalid end means a single-day job.
 */
export function occupiedDayKeys(
  scheduledStart: string,
  scheduledEnd: string | null,
  timezone: string
): string[] {
  const startKey = localDateKey(scheduledStart, timezone);
  if (!scheduledEnd) return [startKey];
  const endMs = new Date(scheduledEnd).getTime();
  const startMs = new Date(scheduledStart).getTime();
  if (!Number.isFinite(endMs) || endMs <= startMs) return [startKey];
  const lastKey = localDateKey(new Date(endMs - 1).toISOString(), timezone);
  const span = dayKeyDistance(startKey, lastKey);
  // Safety cap: a corrupt far-future end must not explode the board.
  const cappedSpan = Math.min(span, 61);
  return Array.from({ length: cappedSpan + 1 }, (_, index) => shiftDateKey(startKey, index));
}

/**
 * Group jobs (expanded across every occupied day, clipped to the visible
 * range) and dated tasks into ordered local-day groups for the week board.
 * `rangeEndIso` is the exclusive range end (start of the day after the
 * window), matching DispatchSummary's weekRangeUtc contract.
 */
export function groupWeekEntries<J extends SchedulableJob, T extends DatedTask>(
  jobs: J[],
  tasks: T[],
  timezone: string,
  rangeStartIso: string,
  rangeEndIso: string
): WeekDayGroup<J, T>[] {
  const firstVisibleKey = localDateKey(rangeStartIso, timezone);
  const lastVisibleKey = shiftDateKey(localDateKey(rangeEndIso, timezone), -1);

  const groups = new Map<string, WeekEntry<J, T>[]>();
  const push = (dayKey: string, entry: WeekEntry<J, T>) => {
    const current = groups.get(dayKey) ?? [];
    current.push(entry);
    groups.set(dayKey, current);
  };

  const sortedJobs = [...jobs].sort((a, b) =>
    (a.scheduledStart ?? "").localeCompare(b.scheduledStart ?? "")
  );
  for (const job of sortedJobs) {
    if (!job.scheduledStart) continue;
    const occupied = occupiedDayKeys(job.scheduledStart, job.scheduledEnd, timezone);
    occupied.forEach((dayKey, index) => {
      if (dayKey < firstVisibleKey || dayKey > lastVisibleKey) return;
      push(dayKey, {
        kind: "job",
        job,
        dayKey,
        dayIndex: index + 1,
        totalDays: occupied.length,
        continuesBefore: occupied[0] < firstVisibleKey,
        continuesAfter: occupied[occupied.length - 1] > lastVisibleKey,
      });
    });
  }

  const sortedTasks = [...tasks].sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  for (const task of sortedTasks) {
    if (!task.dueDate) continue;
    const dayKey = localDateKey(task.dueDate, timezone);
    if (dayKey < firstVisibleKey || dayKey > lastVisibleKey) continue;
    push(dayKey, { kind: "task", task, dayKey });
  }

  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entries]) => ({ key, label: dayKeyLabel(key), entries }));
}
