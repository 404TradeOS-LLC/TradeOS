import type { AthenaSelectedScope } from "./athena-client";
import type { TodayAttentionItem, TodayWorkItem } from "./today-model";

export type AthenaScopeKind = "job" | "customer" | "project" | "estimate" | "invoice";

export interface AthenaScopeOption {
  kind: AthenaScopeKind;
  id: string;
  label: string;
  detail: string;
  scope: AthenaSelectedScope;
}

/** The picker is for today's work, not a directory search — cap the list so
 *  a week of scheduled jobs never becomes an unusable wall of rows. */
export const ATHENA_SCOPE_OPTION_LIMIT = 12;

const KIND_ORDER: AthenaScopeKind[] = ["job", "project", "customer", "estimate", "invoice"];

const ESTIMATE_HREF = /^\/projects\/([^/?#]+)\/estimates\/([^/?#]+)/;
const INVOICE_HREF = /^\/projects\/([^/?#]+)\/invoices\/([^/?#]+)/;

function isId(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function buildAthenaScopeOptions(data: {
  work: TodayWorkItem[];
  attention: TodayAttentionItem[];
  progress: TodayAttentionItem[];
  upcoming?: TodayWorkItem[];
}): AthenaScopeOption[] {
  const seen = new Set<string>();
  const push = (option: AthenaScopeOption | null) => {
    if (!option) return;
    const key = `${option.kind}:${option.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    collected.push(option);
  };
  const collected: AthenaScopeOption[] = [];

  // Today's scheduled jobs (and the week's upcoming jobs) carry their
  // record ids on the item — job, owning project, and customer all come
  // from the loader, never parsed out of a display string.
  for (const item of [...data.work, ...(data.upcoming ?? [])]) {
    if (item.kind !== "job") continue;
    if (isId(item.jobId)) {
      push({
        kind: "job",
        id: item.jobId,
        label: item.title,
        detail: item.context,
        scope: {
          jobId: item.jobId,
          ...(isId(item.projectId) ? { projectId: item.projectId } : {}),
          ...(isId(item.customerId) ? { customerId: item.customerId } : {}),
        },
      });
    }
    if (isId(item.projectId) && isId(item.projectName)) {
      push({
        kind: "project",
        id: item.projectId,
        label: item.projectName,
        detail: `Via ${item.title}`,
        scope: { projectId: item.projectId },
      });
    }
    if (isId(item.customerId) && isId(item.customerName)) {
      push({
        kind: "customer",
        id: item.customerId,
        label: item.customerName,
        detail: `Via ${item.title}`,
        scope: { customerId: item.customerId },
      });
    }
  }

  // Tasks carry no job id outside field mode, but their project id is
  // real. The project name rides on the task target — never parsed out of
  // the display context, which is "projectName · jobTitle" in field mode
  // (and just the job title when the project has no name), and which
  // truncates names that contain " · " themselves.
  for (const item of data.work) {
    if (item.kind !== "task" || !item.task) continue;
    if (!isId(item.task.projectId)) continue;
    const projectName = item.task.projectName?.trim();
    // No name, no project option: a missing name must never fall back to
    // the job title (the old context-parse did exactly that). The job
    // option still carries the project id where the loader has one.
    if (!projectName) continue;
    push({
      kind: "project",
      id: item.task.projectId,
      label: projectName,
      detail: `Via task ${item.title}`,
      scope: { projectId: item.task.projectId },
    });
  }

  // Estimates and invoices arrive on attention/progress items with record
  // hrefs — the ids come from the path, never from titles.
  for (const item of [...data.progress, ...data.attention]) {
    const estimate = ESTIMATE_HREF.exec(item.href);
    if (estimate) {
      push({
        kind: "estimate",
        id: estimate[2],
        label: item.title,
        detail: item.context || "Estimate",
        scope: { estimateId: estimate[2], projectId: estimate[1] },
      });
      continue;
    }
    const invoice = INVOICE_HREF.exec(item.href);
    if (invoice) {
      push({
        kind: "invoice",
        id: invoice[2],
        label: item.title,
        detail: item.context || "Invoice",
        scope: { invoiceId: invoice[2], projectId: invoice[1] },
      });
    }
  }

  collected.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  return collected.slice(0, ATHENA_SCOPE_OPTION_LIMIT);
}
