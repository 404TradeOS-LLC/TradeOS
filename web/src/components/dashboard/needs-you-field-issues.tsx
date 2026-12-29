import Link from "next/link";
import type { NeedsYouFieldIssue } from "@/lib/needs-you-field-issues";

const KIND_LABEL: Record<NeedsYouFieldIssue["kind"], string> = {
  "scheduling-conflict": "Scheduling conflict",
  "overdue-job": "Overdue job",
  schedule: "Schedule",
  task: "Task",
};

/**
 * Dark Needs You field-issue list (2026-12-26). Presentational only:
 * deterministic issues from buildNeedsYouFieldIssues, link-only actions,
 * no send, no generated text. Mounted only behind
 * NEEDS_YOU_FIELD_ISSUES_ENABLED outside production.
 */
export function NeedsYouFieldIssues({ issues }: { issues: NeedsYouFieldIssue[] }) {
  return (
    <section aria-label="Field issues" className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
      <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        Field issues
      </h2>
      {issues.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          No field issues in the loaded queues.
        </p>
      ) : (
        <ul className="mt-2 grid gap-2">
          {issues.map((issue) => (
            <li
              key={issue.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/70 bg-background/75 p-3"
            >
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {KIND_LABEL[issue.kind]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{issue.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{issue.context}</span>
                {issue.d2Label ? (
                  <span className="mt-0.5 block text-xs font-medium text-amber-700 dark:text-amber-400">
                    {issue.d2Label}
                  </span>
                ) : null}
              </span>
              <Link
                href={issue.href}
                className="text-sm font-medium text-accent-foreground underline-offset-4 hover:underline"
              >
                {issue.actionLabel}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
