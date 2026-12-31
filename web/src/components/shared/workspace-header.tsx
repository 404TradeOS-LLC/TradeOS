import type { ReactNode } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { cn } from "@/lib/utils";

interface WorkspaceHeaderProps {
  title: string;
  description?: string;
  /** Small uppercase context line above the title (e.g. workspace/record kind). */
  eyebrow?: string;
  /** Status chip slot rendered beside the eyebrow (e.g. StatusBadge). */
  status?: ReactNode;
  backHref?: string;
  backLabel?: string;
  breadcrumbs?: { label: string; href?: string }[];
  action?: ReactNode;
  className?: string;
  dataTour?: string;
}

/**
 * Figma `WorkspaceHeader` (15:32) — named code counterpart, built dark
 * 2026-12-29; adopted 2026-12-31 by the projects list (no eyebrow/status
 * yet, so rendering is PageHeader verbatim inside the wrapper).
 *
 * `PageHeader` already owns the standard title block (breadcrumbs/back,
 * title, description, action), so this wrapper only adds the two slots
 * PageHeader lacks — eyebrow and status — and delegates everything else.
 * Adopting it is a rename-plus-slots migration per surface, not a second
 * header system.
 */
export function WorkspaceHeader({
  title,
  description,
  eyebrow,
  status,
  backHref,
  backLabel,
  breadcrumbs,
  action,
  className,
  dataTour,
}: WorkspaceHeaderProps) {
  return (
    <div data-slot="workspace-header" className={cn("min-w-0 space-y-2", className)}>
      {eyebrow || status ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {eyebrow ? (
            <p className="truncate text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {eyebrow}
            </p>
          ) : null}
          {status}
        </div>
      ) : null}
      <PageHeader
        title={title}
        description={description}
        backHref={backHref}
        backLabel={backLabel}
        breadcrumbs={breadcrumbs}
        action={action}
        dataTour={dataTour}
      />
    </div>
  );
}
