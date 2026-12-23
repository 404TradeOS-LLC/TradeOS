import type { TodayAttentionItem, TodayWorkItem } from "@/lib/today-model";

export interface TodayHeroStatus {
  jobsToday: number;
  /** Sum of loaded overdue-invoice balances; null when no invoice
   *  balance is loaded (never presented as $0 due). */
  amountDue: number | null;
  blockers: number;
}

/** Dynamic-status hero numbers, from real loaded Today records only.
 *  Amount due is null (omitted) when no invoice balance is loaded —
 *  never a fabricated $0. Blockers are urgent items plus blocked tasks. */
export function buildTodayHeroStatus(
  work: Pick<TodayWorkItem, "kind">[],
  attention: Pick<TodayAttentionItem, "priority" | "status" | "balanceDue">[],
): TodayHeroStatus {
  const balances = attention
    .map((item) => item.balanceDue)
    .filter((value): value is number => value != null);
  return {
    jobsToday: work.filter((item) => item.kind === "job").length,
    amountDue: balances.length ? balances.reduce((sum, value) => sum + value, 0) : null,
    blockers: attention.filter(
      (item) => item.priority === "urgent" || item.status === "Blocked",
    ).length,
  };
}
