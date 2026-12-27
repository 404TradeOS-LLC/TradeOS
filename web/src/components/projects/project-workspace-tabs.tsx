import Link from "next/link";
import { cn } from "@/lib/utils";

// Project workspace: 9 tabs (Dec 27 simplification, audit candidate 1).
// Removed tabs keep resolving through LEGACY_TAB_ALIASES below so existing
// deep links (?tab=documents, ?tab=warranty, ...) land on the merged tab
// that now owns that content instead of silently falling back.
export const PROJECT_WORKSPACE_TABS = [
  "overview",
  "estimate",
  "proposal-contract",
  "invoices",
  "expenses",
  "photos-documents",
  "tasks",
  "change-orders",
  "closeout",
] as const;

export type ProjectWorkspaceTab = (typeof PROJECT_WORKSPACE_TABS)[number];

const TAB_LABELS: Record<ProjectWorkspaceTab, string> = {
  overview: "Overview",
  estimate: "Estimate",
  "proposal-contract": "Proposal / Contract",
  invoices: "Invoices",
  expenses: "Expenses",
  "photos-documents": "Photos & Documents",
  tasks: "Tasks",
  "change-orders": "Change Orders",
  closeout: "Closeout",
};

// Pre-simplification tab ids -> the tab that now owns their content:
// estimate history lives in Estimate, proposals+contracts merged,
// photos+documents merged, warranty records/files live in Closeout, and
// timeline/activity/notes/site-visits are sections on Overview.
export const LEGACY_PROJECT_WORKSPACE_TAB_ALIASES: Record<string, ProjectWorkspaceTab> = {
  "estimate-history": "estimate",
  proposals: "proposal-contract",
  contracts: "proposal-contract",
  photos: "photos-documents",
  documents: "photos-documents",
  warranty: "closeout",
  timeline: "overview",
  activity: "overview",
  notes: "overview",
  "site-visits": "overview",
};

export function resolveProjectWorkspaceTab(value: string | undefined): ProjectWorkspaceTab {
  if (value && PROJECT_WORKSPACE_TABS.includes(value as ProjectWorkspaceTab)) {
    return value as ProjectWorkspaceTab;
  }
  if (value && value in LEGACY_PROJECT_WORKSPACE_TAB_ALIASES) {
    return LEGACY_PROJECT_WORKSPACE_TAB_ALIASES[value];
  }
  return "overview";
}

export function ProjectWorkspaceTabs({ projectId, activeTab }: { projectId: string; activeTab: ProjectWorkspaceTab }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border/70 bg-card/85 p-2">
      <nav aria-label="Project sections" className="flex min-w-max gap-2">
        {PROJECT_WORKSPACE_TABS.map((tab) => (
          <Link
            key={tab}
            href={`/projects/${projectId}?tab=${tab}`}
            aria-current={activeTab === tab ? "page" : undefined}
            className={cn(
              "rounded-xl px-4 py-2 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
              activeTab === tab ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            )}
          >
            {TAB_LABELS[tab]}
          </Link>
        ))}
      </nav>
    </div>
  );
}
