/**
 * Pure presentation model for the org-wide Estimates list page
 * (pages audit Dec 27, 2026: the list only ever queried
 * `status=draft,ready`, so a sent or approved estimate vanished from
 * the one list a contractor checks — reachable only by remembering
 * its project).
 *
 * Parity with the invoices list (#1682): status tabs over the existing
 * organization queue backend (`GET /api/v1/estimates`), no new read
 * path, no money math. Every canonical estimate status
 * (`estimateStatuses` in app/domain/contracts.ts: draft, ready, sent,
 * viewed, approved, declined, expired, superseded) is covered by
 * exactly one non-"all" tab, so no status can fall out of the list
 * again when the vocabulary grows — the model test pins the union.
 */

export type EstimateListTab = "all" | "open" | "sent" | "approved" | "closed";

export const ESTIMATE_LIST_TABS: Array<{
  id: EstimateListTab;
  label: string;
  helper: string;
  /** Canonical statuses in this tab; empty means "no status filter". */
  statuses: readonly string[];
}> = [
  { id: "all", label: "All", helper: "Every estimate", statuses: [] },
  {
    id: "open",
    label: "Draft & ready",
    helper: "Still being built or ready to send",
    statuses: ["draft", "ready"],
  },
  {
    id: "sent",
    label: "Sent",
    helper: "With the customer, awaiting a decision",
    statuses: ["sent", "viewed"],
  },
  {
    id: "approved",
    label: "Approved",
    helper: "Customer said yes",
    statuses: ["approved"],
  },
  {
    id: "closed",
    label: "Closed",
    helper: "Declined, expired, or replaced",
    statuses: ["declined", "expired", "superseded"],
  },
];

export function parseEstimateListTab(
  value: string | string[] | undefined,
): EstimateListTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return ESTIMATE_LIST_TABS.some((tab) => tab.id === raw)
    ? (raw as EstimateListTab)
    : "all";
}

/**
 * Queue-backend filter per tab. "All" deliberately sends no status
 * filter: the default landing must show sent/approved work, not just
 * the old draft/ready queue.
 */
export function estimateTabQueueParams(tab: EstimateListTab): {
  status?: string;
} {
  const statuses = ESTIMATE_LIST_TABS.find((entry) => entry.id === tab)?.statuses ?? [];
  return statuses.length > 0 ? { status: statuses.join(",") } : {};
}

export function estimateTabLabel(tab: EstimateListTab): string {
  return ESTIMATE_LIST_TABS.find((entry) => entry.id === tab)?.label ?? "All";
}

/** Count line under the list heading, e.g. "3 sent estimates". */
export function estimateTabCountLabel(tab: EstimateListTab, total: number): string {
  const noun = total === 1 ? "estimate" : "estimates";
  switch (tab) {
    case "all":
      return `${total} ${noun}`;
    case "open":
      return `${total} draft or ready ${noun}`;
    case "sent":
      return `${total} sent ${noun}`;
    case "approved":
      return `${total} approved ${noun}`;
    case "closed":
      return `${total} closed ${noun}`;
  }
}
