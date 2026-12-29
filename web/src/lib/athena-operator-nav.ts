// Athena operator information architecture (Dec 27, 2026 cleanup lane 3).
//
// Seven operator tabs (Overview / Approvals / Traces / Tool Health /
// Models & Cost / Events & DLQ / Operations) collapsed to four:
// Operations, Approvals, Traces, Models & Cost. Overview, Events & DLQ,
// and Tool Health are views inside Operations, beside the existing
// recovery controls — same backends, same owner/admin gate, one tab.
// The legacy /athena/ops, /athena/events, and /athena/tools routes
// redirect into the matching Operations view so bookmarks keep working.

export const ATHENA_OPERATOR_SECTIONS = [
  { key: "operations", href: "/athena/operations", label: "Operations" },
  { key: "approvals", href: "/athena/approvals", label: "Approvals" },
  { key: "traces", href: "/athena/traces", label: "Traces" },
  { key: "models", href: "/athena/models", label: "Models & Cost" },
] as const;

export type AthenaOperatorSectionKey = (typeof ATHENA_OPERATOR_SECTIONS)[number]["key"];

export const ATHENA_OPERATIONS_VIEWS = [
  { key: "overview", label: "Overview", description: "Request health, alerts, and source review status." },
  { key: "events", label: "Events & DLQ", description: "Event delivery, pending retries, and dead letters by type." },
  { key: "tools", label: "Tool health", description: "Invocation volume, success rate, and latency by tool." },
  { key: "recovery", label: "Recovery", description: "Email outbox, Athena deliveries and dead letters, and scheduled job runs." },
] as const;

export type AthenaOperationsView = (typeof ATHENA_OPERATIONS_VIEWS)[number]["key"];

/** Recovery is the default view: it is what /athena/operations has always
 *  shown, so existing links and habits land on the same controls. */
export const DEFAULT_ATHENA_OPERATIONS_VIEW: AthenaOperationsView = "recovery";

export function resolveAthenaOperationsView(value: string | string[] | undefined): AthenaOperationsView {
  const candidate = Array.isArray(value) ? value[0] : value;
  return ATHENA_OPERATIONS_VIEWS.some((view) => view.key === candidate)
    ? (candidate as AthenaOperationsView)
    : DEFAULT_ATHENA_OPERATIONS_VIEW;
}

export function athenaOperationsViewHref(view: AthenaOperationsView, windowPreset?: string): string {
  const params = new URLSearchParams();
  if (view !== DEFAULT_ATHENA_OPERATIONS_VIEW) params.set("view", view);
  if (windowPreset === "7d" || windowPreset === "30d") params.set("window", windowPreset);
  const query = params.toString();
  return query ? `/athena/operations?${query}` : "/athena/operations";
}

/** Legacy operator routes and the Operations view each one now opens. */
export const ATHENA_LEGACY_OPERATOR_ROUTES = {
  "/athena/ops": "overview",
  "/athena/events": "events",
  "/athena/tools": "tools",
} as const satisfies Record<string, AthenaOperationsView>;
