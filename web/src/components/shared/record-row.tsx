import type { ReactNode } from "react";
import { ListRowLink } from "@/components/shared/list-row-link";
import { cn } from "@/lib/utils";

interface RecordRowProps {
  title: string;
  subtitle?: string;
  /** When present the row is a link (delegates to ListRowLink); otherwise a
   *  static row with the same geometry, for rows whose actions live in
   *  `trailing` instead of whole-row navigation. */
  href?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}

/**
 * Figma `RecordRow` (1463:43086) — named code counterpart, built dark
 * 2026-12-29; adopted 2026-12-31 by the projects list, customer detail,
 * and recent-documents card (linked rows, no leading slot).
 *
 * The Dec 29 component-gaps assessment found the link-row job already owned
 * by `ListRowLink` (and the Needs You queue row by `AttentionItem`), so this
 * is a thin named wrapper, not a competing row system: linked rows delegate
 * to `ListRowLink` verbatim; only the static (non-link) variant is new, and
 * it mirrors ListRowLink's border/padding/overflow treatment so linked and
 * static rows align in one list.
 */
export function RecordRow({ title, subtitle, href, leading, trailing, className }: RecordRowProps) {
  if (href && !leading) {
    return (
      <ListRowLink href={href} title={title} subtitle={subtitle} trailing={trailing} className={className} />
    );
  }

  const body = (
    <>
      {leading ? <span className="flex shrink-0 items-center">{leading}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{title}</span>
        {subtitle ? <span className="truncate text-muted-foreground">{subtitle}</span> : null}
      </span>
      {trailing ? <span className="flex shrink-0 items-center gap-2">{trailing}</span> : null}
    </>
  );
  const rowClassName = cn(
    "flex items-center justify-between gap-3 rounded-lg border border-border/60 p-3 text-sm",
    className
  );

  if (href) {
    return (
      <a
        href={href}
        data-slot="record-row"
        className={cn(
          rowClassName,
          "outline-none transition-colors hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
        )}
      >
        {body}
      </a>
    );
  }
  return (
    <div data-slot="record-row" className={rowClassName}>
      {body}
    </div>
  );
}
