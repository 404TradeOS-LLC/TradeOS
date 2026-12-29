/**
 * Needs You — field issues (dark slice, 2026-12-26).
 *
 * Deterministic derivation only: every issue below is a pure function of
 * already-loaded Today attention items. No model call, no generated text,
 * no inferred severity beyond the loader's own priority. Titles/context
 * are copied verbatim from the source item; nothing is reworded.
 *
 * Scope guard (§12 / D2, Dec 6): stale-price and supplier issue types are
 * CONCEPT and stay CONCEPT — they are deliberately absent here. Where a
 * source item carries an unverified/stale claim, the D2 label is attached
 * verbatim and the item is never presented as quotable.
 *
 * Send gate: this surface never sends anything. Actions are links to the
 * owning record only; any customer-facing send stays behind its existing
 * proposal/invoice gates on those records.
 */
import type { TodayAttentionItem } from "./today-model.ts";

export const NEEDS_YOU_D2_LABEL =
  "unverified — reference data, confirm before quoting";

/**
 * Attention sources that describe field execution problems. These are the
 * labels `loadTodayData` (today-data.ts) actually emits on attention items
 * — "Jobs" (overdue jobs only), "Tasks" / "Job tasks" (blocked/overdue
 * tasks), and "Schedule" (scheduling conflicts) — not the loader's
 * internal source-queue ids. The lowercase queue ids are kept as legacy
 * aliases so older fixtures/callers still resolve.
 */
export const FIELD_ISSUE_SOURCES = [
  "Jobs",
  "Schedule",
  "Tasks",
  "Job tasks",
] as const;

export type FieldIssueKind =
  | "overdue-job"
  | "scheduling-conflict"
  | "schedule"
  | "task";

const KIND_BY_SOURCE: Record<string, FieldIssueKind> = {
  Jobs: "overdue-job",
  Tasks: "task",
  "Job tasks": "task",
  // Legacy queue-id aliases (pre-loader-label fixtures).
  "jobs-overdue": "overdue-job",
  conflicts: "scheduling-conflict",
  schedule: "schedule",
  tasks: "task",
};

/**
 * "Schedule" needs item-level disambiguation: the loader emits it only
 * for scheduling conflicts today (id `conflict-…`, title "… · scheduling
 * conflict"), but a generic schedule item must not be mislabelled a
 * conflict if the loader grows one.
 */
function kindForItem(item: TodayAttentionItem): FieldIssueKind | undefined {
  if (item.source === "Schedule") {
    return item.id.startsWith("conflict-") ||
      item.title.toLowerCase().includes("scheduling conflict")
      ? "scheduling-conflict"
      : "schedule";
  }
  return KIND_BY_SOURCE[item.source];
}

const KIND_RANK: Record<FieldIssueKind, number> = {
  "scheduling-conflict": 0,
  "overdue-job": 1,
  schedule: 2,
  task: 3,
};

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2 } as const;

export interface NeedsYouFieldIssue {
  id: string;
  kind: FieldIssueKind;
  title: string;
  context: string;
  priority: TodayAttentionItem["priority"];
  assignee: string | null;
  dueAt: string | null;
  /** Link to the owning record. Never a send action. */
  href: string;
  actionLabel: string;
  /** Present only when the source item is flagged unverified/stale. */
  d2Label: typeof NEEDS_YOU_D2_LABEL | null;
  sendGate: "link-only";
}

function isUnverified(item: TodayAttentionItem): boolean {
  const haystack = `${item.title} ${item.context} ${item.status ?? ""}`.toLowerCase();
  return haystack.includes("unverified") || haystack.includes("stale price");
}

/**
 * Pure and order-stable: same input set always yields the same list,
 * regardless of input order (kind, then loader priority, then due date,
 * then id). Duplicate ids collapse to the first occurrence.
 */
export function buildNeedsYouFieldIssues(
  attention: readonly TodayAttentionItem[],
): NeedsYouFieldIssue[] {
  const seen = new Set<string>();
  const issues: NeedsYouFieldIssue[] = [];
  for (const item of attention) {
    const kind = kindForItem(item);
    if (!kind || seen.has(item.id)) continue;
    seen.add(item.id);
    issues.push({
      id: item.id,
      kind,
      title: item.title,
      context: item.context,
      priority: item.priority,
      assignee: item.assignee,
      dueAt: item.dueAt,
      href: item.href,
      actionLabel: item.action,
      d2Label: isUnverified(item) ? NEEDS_YOU_D2_LABEL : null,
      sendGate: "link-only",
    });
  }
  return issues.sort(
    (a, b) =>
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999") ||
      a.id.localeCompare(b.id),
  );
}
