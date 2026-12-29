import Link from "next/link";
import {
  ATHENA_OPERATIONS_VIEWS,
  ATHENA_OPERATOR_SECTIONS,
  athenaOperationsViewHref,
  type AthenaOperationsView,
  type AthenaOperatorSectionKey,
} from "@/lib/athena-operator-nav";
import { cn } from "@/lib/utils";

// Four operator tabs (Dec 27 cleanup): Operations, Approvals, Traces,
// Models & Cost. Overview / Events & DLQ / Tool Health used to be tabs of
// their own; they are now views inside Operations (see
// AthenaOperationsViewTabs below and @/lib/athena-operator-nav). Each tab
// is still its own real sub-route with its own loading.tsx.
export function AthenaSectionTabs({ active }: { active: AthenaOperatorSectionKey }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border/70 bg-card/85 p-2">
      <nav className="flex min-w-max gap-2" aria-label="Athena operator sections">
        {ATHENA_OPERATOR_SECTIONS.map((section) => (
          <Link
            key={section.key}
            href={section.href}
            aria-current={active === section.key ? "page" : undefined}
            className={cn(
              "rounded-xl px-4 py-2 text-sm font-medium transition-colors",
              active === section.key ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            )}
          >
            {section.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/** View switcher inside the Operations tab: Overview, Events & DLQ, Tool
 *  health, and the Recovery controls /athena/operations has always shown.
 *  Plain links — the active view lives in ?view= so it is shareable and
 *  only the selected view's data is fetched server-side. */
export function AthenaOperationsViewTabs({ active }: { active: AthenaOperationsView }) {
  const activeView = ATHENA_OPERATIONS_VIEWS.find((view) => view.key === active);
  return (
    <div className="grid gap-2">
      <nav className="flex flex-wrap gap-1.5" aria-label="Operations views">
        {ATHENA_OPERATIONS_VIEWS.map((view) => (
          <Link
            key={view.key}
            href={athenaOperationsViewHref(view.key)}
            aria-current={active === view.key ? "page" : undefined}
            className={cn(
              "inline-flex min-h-9 items-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
              active === view.key
                ? "border-foreground bg-foreground text-background"
                : "border-border/70 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            )}
          >
            {view.label}
          </Link>
        ))}
      </nav>
      {activeView ? <p className="text-xs leading-5 text-muted-foreground">{activeView.description}</p> : null}
    </div>
  );
}
