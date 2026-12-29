import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface Breadcrumb {
  label: string;
  href?: string;
}

interface PageHeaderProps {
  title: string;
  description?: string;
  backHref?: string;
  backLabel?: string;
  /** Full ancestor trail (e.g. Project name -> ESTIMATE #2), for routes
   *  nested more than one level deep. Takes precedence over backHref/backLabel
   *  when present - the last entry (the current page) should omit href. */
  breadcrumbs?: Breadcrumb[];
  action?: ReactNode;
  className?: string;
  /** S101 tour anchor (`data-tour` word list) for coach-mark steps. */
  dataTour?: string;
}

/**
 * Standard title block for list/detail pages. Centralizes the back-link
 * pattern (previously only present on a couple of pages) so every
 * detail/sub-detail view gets a consistent way back to its parent list.
 */
export function PageHeader({ title, description, backHref, backLabel = "Back", breadcrumbs, action, className, dataTour }: PageHeaderProps) {
  return (
    <div className={cn("min-w-0 space-y-2", className)} data-tour={dataTour}>
      {breadcrumbs && breadcrumbs.length > 0 ? (
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
          {breadcrumbs.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`} className="flex items-center gap-1">
              {index > 0 ? <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" /> : null}
              {crumb.href ? (
                <Link href={crumb.href} className="truncate rounded-sm outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
                  {crumb.label}
                </Link>
              ) : (
                <span className="truncate text-foreground" aria-current="page">
                  {crumb.label}
                </span>
              )}
            </span>
          ))}
        </nav>
      ) : backHref ? (
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground rounded-sm outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {backLabel}
        </Link>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        {action ? <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">{action}</div> : null}
      </div>
      {description ? <p className="max-w-2xl text-sm text-muted-foreground">{description}</p> : null}
    </div>
  );
}
