import Link from "next/link";
import { cn } from "@/lib/utils";

export const PROJECT_WORKSPACE_TABS = [
  "overview",
  "estimate-history",
  "proposals",
  "contracts",
  "invoices",
  "expenses",
  "photos",
  "documents",
  "site-visits",
  "tasks",
  "change-orders",
  "closeout",
  "timeline",
  "warranty",
  "notes",
  "activity",
] as const;

export type ProjectWorkspaceTab = (typeof PROJECT_WORKSPACE_TABS)[number];

const TAB_LABELS: Record<ProjectWorkspaceTab, string> = {
  overview: "Overview",
  "estimate-history": "Estimate History",
  proposals: "Proposals",
  contracts: "Contracts",
  invoices: "Invoices",
  expenses: "Expenses",
  photos: "Photos",
  documents: "Documents",
  "site-visits": "Site Visits",
  tasks: "Tasks",
  "change-orders": "Change Orders",
  closeout: "Closeout",
  timeline: "Timeline",
  warranty: "Warranty",
  notes: "Notes",
  activity: "Activity",
};

export function resolveProjectWorkspaceTab(value: string | undefined): ProjectWorkspaceTab {
  return PROJECT_WORKSPACE_TABS.includes(value as ProjectWorkspaceTab) ? (value as ProjectWorkspaceTab) : "overview";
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
