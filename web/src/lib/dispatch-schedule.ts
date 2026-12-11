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

export interface ScheduledSiteVisit {
  id: string;
  scheduledAt: string | null;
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

export interface SiteVisitDayEntry<V extends ScheduledSiteVisit> {
  kind: "site-visit";
  visit: V;
  dayKey: string;
}

export type WeekEntry<
  J extends SchedulableJob,
  T extends DatedTask,
  V extends ScheduledSiteVisit = ScheduledSiteVisit,
> = JobDayEntry<J> | TaskDayEntry<T> | SiteVisitDayEntry<V>;

export interface WeekDayGroup<
  J extends SchedulableJob,
  T extends DatedTask,
  V extends ScheduledSiteVisit = ScheduledSiteVisit,
> {
  key: string;
  label: string;
  entries: WeekEntry<J, T, V>[];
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
 * Calendar date (YYYY-MM-DD) a task is due. Task due dates are date-only
 * values stored at UTC midnight (the form serializes the date input with
 * `new Date(dueDate).toISOString()`), so the stored UTC date IS the due
 * day in every timezone — converting through the org timezone would shift
 * it a day early west of UTC. Same semantics as today-model's
 * taskDueBucket and the CRM task list's UTC formatting.
 */
export function taskDueDateKey(dueDate: string): string | null {
  const parsed = new Date(dueDate);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * Inclusive due-date query window matching the visible local-day range,
 * expressed in the stored date-only (UTC-midnight) representation: tasks
 * due on the first or last visible local date are inside the window even
 * though their stored instant precedes the local-midnight range start.
 */
export function taskDueWindow(
  rangeStartIso: string,
  rangeEndIso: string,
  timezone: string
): { dueFrom: string; dueTo: string } {
  const firstVisibleKey = localDateKey(rangeStartIso, timezone);
  const lastVisibleKey = shiftDateKey(localDateKey(rangeEndIso, timezone), -1);
  return {
    dueFrom: `${firstVisibleKey}T00:00:00.000Z`,
    dueTo: `${lastVisibleKey}T23:59:59.999Z`,
  };
}

/**
 * First/last local day a job occupies and its full occupied-day count. A
 * job ending exactly at local midnight does not occupy the day that
 * midnight starts, so the last occupied day is derived from (end - 1ms).
 * A missing/invalid end means a single-day job. Endpoints are never
 * capped: a >62-day job still reports its true span.
 */
export function jobOccupiedSpan(
  scheduledStart: string,
  scheduledEnd: string | null,
  timezone: string
): { firstKey: string; lastKey: string; totalDays: number } {
  const firstKey = localDateKey(scheduledStart, timezone);
  if (!scheduledEnd) return { firstKey, lastKey: firstKey, totalDays: 1 };
  const endMs = new Date(scheduledEnd).getTime();
  const startMs = new Date(scheduledStart).getTime();
  if (!Number.isFinite(endMs) || endMs <= startMs) {
    return { firstKey, lastKey: firstKey, totalDays: 1 };
  }
  const lastKey = localDateKey(new Date(endMs - 1).toISOString(), timezone);
  return { firstKey, lastKey, totalDays: dayKeyDistance(firstKey, lastKey) + 1 };
}

/**
 * Every local day a job occupies, optionally clipped to a visible window
 * BEFORE expansion so a long-running (or corrupt far-future) job only ever
 * materializes the days actually being rendered.
 */
export function occupiedDayKeys(
  scheduledStart: string,
  scheduledEnd: string | null,
  timezone: string,
  clip?: { firstKey: string; lastKey: string }
): string[] {
  const span = jobOccupiedSpan(scheduledStart, scheduledEnd, timezone);
  const fromKey = clip && clip.firstKey > span.firstKey ? clip.firstKey : span.firstKey;
  const toKey = clip && clip.lastKey < span.lastKey ? clip.lastKey : span.lastKey;
  if (fromKey > toKey) return [];
  const count = dayKeyDistance(fromKey, toKey) + 1;
  return Array.from({ length: count }, (_, index) => shiftDateKey(fromKey, index));
}

/**
 * Group jobs (expanded across every occupied day, clipped to the visible
 * range), scheduled site visits, and dated tasks into ordered local-day
 * groups for the week board. `rangeEndIso` is the exclusive range end
 * (start of the day after the window), matching DispatchSummary's
 * weekRangeUtc contract. Within a day, entries render jobs first, then
 * site visits (by scheduled time), then tasks.
 */
export function groupWeekEntries<
  J extends SchedulableJob,
  T extends DatedTask,
  V extends ScheduledSiteVisit = ScheduledSiteVisit,
>(
  jobs: J[],
  tasks: T[],
  timezone: string,
  rangeStartIso: string,
  rangeEndIso: string,
  siteVisits: V[] = []
): WeekDayGroup<J, T, V>[] {
  const firstVisibleKey = localDateKey(rangeStartIso, timezone);
  const lastVisibleKey = shiftDateKey(localDateKey(rangeEndIso, timezone), -1);

  const groups = new Map<string, WeekEntry<J, T, V>[]>();
  const push = (dayKey: string, entry: WeekEntry<J, T, V>) => {
    const current = groups.get(dayKey) ?? [];
    current.push(entry);
    groups.set(dayKey, current);
  };

  const sortedJobs = [...jobs].sort((a, b) =>
    (a.scheduledStart ?? "").localeCompare(b.scheduledStart ?? "")
  );
  for (const job of sortedJobs) {
    if (!job.scheduledStart) continue;
    // Clip the true span to the visible window before expanding, so a job
    // running longer than the window (however long) still occupies every
    // visible day; dayIndex/totalDays come from the uncapped endpoints.
    const span = jobOccupiedSpan(job.scheduledStart, job.scheduledEnd, timezone);
    const visible = occupiedDayKeys(job.scheduledStart, job.scheduledEnd, timezone, {
      firstKey: firstVisibleKey,
      lastKey: lastVisibleKey,
    });
    for (const dayKey of visible) {
      push(dayKey, {
        kind: "job",
        job,
        dayKey,
        dayIndex: dayKeyDistance(span.firstKey, dayKey) + 1,
        totalDays: span.totalDays,
        continuesBefore: span.firstKey < firstVisibleKey,
        continuesAfter: span.lastKey > lastVisibleKey,
      });
    }
  }

  const sortedVisits = [...siteVisits].sort((a, b) =>
    (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? "")
  );
  for (const visit of sortedVisits) {
    if (!visit.scheduledAt) continue;
    // scheduledAt is a true instant (unlike date-only task due dates), so
    // the org-local calendar day decides placement. A visit exactly at the
    // exclusive range end lands on the first day after the window and is
    // excluded, matching jobs/tasks boundary behavior.
    if (!Number.isFinite(new Date(visit.scheduledAt).getTime())) continue;
    const dayKey = localDateKey(visit.scheduledAt, timezone);
    if (dayKey < firstVisibleKey || dayKey > lastVisibleKey) continue;
    push(dayKey, { kind: "site-visit", visit, dayKey });
  }

  const sortedTasks = [...tasks].sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  for (const task of sortedTasks) {
    if (!task.dueDate) continue;
    // Date-only semantics: the stored UTC date is the due day (see
    // taskDueDateKey), never timezone-shifted.
    const dayKey = taskDueDateKey(task.dueDate);
    if (!dayKey || dayKey < firstVisibleKey || dayKey > lastVisibleKey) continue;
    push(dayKey, { kind: "task", task, dayKey });
  }

  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entries]) => ({ key, label: dayKeyLabel(key), entries }));
}
