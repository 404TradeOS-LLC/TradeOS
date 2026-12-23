import type { TodayAttentionItem, TodaySource, TodayWorkItem } from "@/lib/today-model";

export interface TodayHeroStatus {
  /** Jobs scheduled today; null when coverage is incomplete and no job
   *  loaded — never a fabricated "0 jobs today" after a failed read. */
  jobsToday: number | null;
  /** True when the schedule read was truncated: jobsToday is a floor. */
  jobsTodayIncomplete: boolean;
  /** Sum of loaded overdue-invoice balances; null when no invoice
   *  balance is loaded (never presented as $0 due). */
  amountDue: number | null;
  /** True when invoice coverage was partial: amountDue is a floor. */
  amountDueIncomplete: boolean;
  /** Urgent items plus blocked tasks; null when a contributing source
   *  failed or truncated and none loaded — never a false "0 blockers". */
  blockers: number | null;
  /** True when a blocker source was partial/unavailable: floor count. */
  blockersIncomplete: boolean;
}

/**
 * Coverage for one hero number: incomplete when any contributing source
 * is unavailable or partial (including its `-coverage` truncation row).
 * Restricted sources are out of the viewer's scope by design — the same
 * convention as the attention stat — so they do not mark incompleteness.
 * No sources supplied (legacy callers/tests) means complete coverage.
 */
function coverageIncomplete(sources: readonly TodaySource[] | undefined, ids: readonly string[]): boolean {
  if (!sources) return false;
  return sources.some(
    (source) =>
      (ids.includes(source.id) || ids.some((id) => source.id === `${id}-coverage`)) &&
      (source.state === "unavailable" || source.state === "partial"),
  );
}

/** A count under incomplete coverage: a loaded count is a labelled
 *  floor; zero loaded is unknown (null), never presented as true zero.
 *  Under complete coverage the count — including true zero — stands. */
function coveredCount(count: number, incomplete: boolean): number | null {
  return incomplete && count === 0 ? null : count;
}

/** Dynamic-status hero numbers, from real loaded Today records only,
 *  carrying source coverage so failed/truncated reads never render as
 *  false zeroes. Amount due is null (omitted) when no invoice balance
 *  is loaded — never a fabricated $0. Blockers are urgent items plus
 *  blocked tasks (tasks, approvals and conflicts are their sources). */
export function buildTodayHeroStatus(
  work: Pick<TodayWorkItem, "kind">[],
  attention: Pick<TodayAttentionItem, "priority" | "status" | "balanceDue">[],
  sources?: readonly TodaySource[],
): TodayHeroStatus {
  const balances = attention
    .map((item) => item.balanceDue)
    .filter((value): value is number => value != null);
  const jobsIncomplete = coverageIncomplete(sources, ["schedule"]);
  const invoicesIncomplete = coverageIncomplete(sources, ["invoices"]);
  const blockersIncomplete = coverageIncomplete(sources, ["tasks", "approvals", "conflicts"]);
  const jobs = work.filter((item) => item.kind === "job").length;
  const blockers = attention.filter(
    (item) => item.priority === "urgent" || item.status === "Blocked",
  ).length;
  return {
    jobsToday: coveredCount(jobs, jobsIncomplete),
    jobsTodayIncomplete: jobsIncomplete,
    amountDue: balances.length ? balances.reduce((sum, value) => sum + value, 0) : null,
    amountDueIncomplete: invoicesIncomplete && balances.length > 0,
    blockers: coveredCount(blockers, blockersIncomplete),
    blockersIncomplete,
  };
}
