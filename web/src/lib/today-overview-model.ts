import type { TodayAttentionItem, TodayData, TodayWorkItem } from "./today-model";

/**
 * Overview de-duplication for the simplified Today page (13 blocks -> 6).
 *
 * The same record used to render up to five times on one screen: hero
 * next-action, Needs You row, Today's Work row, day-map pin/list, and
 * timeline lane (plus Athena start-here chips). The overview now renders
 * each record once: Needs You is the canonical rendering for the
 * attention items it shows, and every later section (schedule list /
 * map / timeline, Coming up, Continue working) excludes records already
 * shown. Full subpages (/dashboard/needs-you, /dashboard/work) are not
 * de-duplicated against each other — each is the complete queue.
 */

type TodayRecord = Pick<TodayAttentionItem, "id" | "href" | "task"> &
  Partial<Pick<TodayWorkItem, "jobId">>;

/**
 * Canonical identity for a Today record across sections. Loader id
 * shapes: `job-overdue-<jobId>` (attention) vs `job-<jobId>` (work) vs
 * `upcoming-<jobId>`; tasks share `task-<taskId>` in both queues and
 * also carry the task target; conflicts embed the conflicting job id.
 */
export function todayRecordKey(item: TodayRecord): string {
  if (item.task?.taskId) return `task:${item.task.taskId}`;
  if (item.jobId) return `job:${item.jobId}`;
  const id = item.id;
  for (const prefix of ["job-overdue-", "upcoming-", "job-"]) {
    if (id.startsWith(prefix)) return `job:${id.slice(prefix.length)}`;
  }
  if (id.startsWith("conflict-")) {
    // conflict-<technicianId>:<conflictingJobId>:<scheduledStart>
    const jobId = id.slice("conflict-".length).split(":")[1];
    if (jobId) return `job:${jobId}`;
  }
  for (const prefix of ["task-", "estimate-", "proposal-", "invoice-", "billing-milestone-", "approval-"]) {
    if (id.startsWith(prefix)) return `${prefix.slice(0, -1)}:${id.slice(prefix.length)}`;
  }
  return `id:${id}`;
}

export interface TodayOverviewSections {
  /** Needs You rows shown on the overview (canonical rendering). */
  attention: TodayAttentionItem[];
  /** Schedule rows not already shown in Needs You. */
  schedule: TodayWorkItem[];
  /** Coming-up rows not already shown above. */
  upcoming: TodayWorkItem[];
  /** Continue-working rows not already shown above. */
  progress: TodayAttentionItem[];
}

export const TODAY_OVERVIEW_ATTENTION_LIMIT = 4;
export const TODAY_OVERVIEW_SCHEDULE_LIMIT = 6;
export const TODAY_OVERVIEW_UPCOMING_LIMIT = 6;
export const TODAY_OVERVIEW_PROGRESS_LIMIT = 4;

export function selectTodayOverviewSections(
  data: Pick<TodayData, "attention" | "work" | "upcoming" | "progress">,
): TodayOverviewSections {
  const shown = new Set<string>();
  const take = <T extends TodayRecord>(items: readonly T[], limit: number): T[] => {
    const picked: T[] = [];
    for (const item of items) {
      if (picked.length >= limit) break;
      const key = todayRecordKey(item);
      if (shown.has(key)) continue;
      shown.add(key);
      picked.push(item);
    }
    return picked;
  };
  const attention = take(data.attention, TODAY_OVERVIEW_ATTENTION_LIMIT);
  // The schedule section can switch between list, map, and timeline;
  // every mode renders from this same de-duplicated set, so a record in
  // Needs You never reappears as a row, pin, or lane. The list slices
  // for display, but identity reservation covers the whole set the
  // toggle can show.
  const schedule = take(data.work, Number.POSITIVE_INFINITY);
  const upcoming = take(data.upcoming ?? [], TODAY_OVERVIEW_UPCOMING_LIMIT);
  const progress = take(data.progress, TODAY_OVERVIEW_PROGRESS_LIMIT);
  return { attention, schedule, upcoming, progress };
}
