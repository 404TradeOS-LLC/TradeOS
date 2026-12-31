import Link from "next/link";
import { BriefcaseBusiness } from "lucide-react";
import { getOrganizationSettings, listProjects, type Project } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select-field";
import { RecordRow } from "@/components/shared/record-row";
import { WorkspaceHeader } from "@/components/shared/workspace-header";
import { formatStatusLabel, StatusBadge } from "@/components/shared/status-badge";
import { projectStatuses } from "@/domain";
import {
  canCreateProject as roleCanCreateProject,
  filterProjects,
  PROJECTS_PAGE_RENDER_CAP,
  resolveProjectStatusFilter,
} from "@/lib/projects-list";
import {
  buildProjectIntentDestination,
  PROJECT_CREATE_INTENT_COPY,
  resolveProjectCreateIntent,
  type ProjectCreateIntent,
} from "@/lib/universal-create";

// Header create path for every mode (previously invoice/change-order/task
// pickers had no header action once projects existed).
const INTENT_HEADER_ACTION: Record<ProjectCreateIntent, { href: string; label: string }> = {
  job: { href: "/projects/new?intent=job", label: "New project for job" },
  invoice: { href: "/projects/new?intent=estimate#simpleScope", label: "Start with an estimate" },
  "change-order": { href: "/projects/new", label: "Create the project first" },
  task: { href: "/projects/new?intent=task", label: "Create a project for tasks" },
};

function projectSubtitle(project: Project, rowHelper?: string): string {
  const facts = [project.siteAddress, project.jobType].filter(Boolean).join(" · ");
  if (rowHelper && facts) return `${facts} — ${rowHelper}`;
  return facts || rowHelper || `Created ${new Date(project.createdAt).toLocaleDateString("en-US")}`;
}

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ intent?: string; q?: string; status?: string; show?: string }>;
}) {
  const [token, query] = await Promise.all([getSessionToken(), searchParams]);
  const intent = resolveProjectCreateIntent(query.intent);
  const intentCopy = intent ? PROJECT_CREATE_INTENT_COPY[intent] : null;
  const search = query.q?.trim() ?? "";
  const statusFilter = resolveProjectStatusFilter(query.status);
  const isFiltered = Boolean(search || statusFilter);

  // Distinct states: signed-out, load failure, genuinely empty, and
  // filtered-empty must never collapse into "No projects yet".
  let projects: Project[] = [];
  let loadError: string | null = null;
  let canCreateProject = false;
  if (token) {
    try {
      const [loaded, settings] = await Promise.all([
        listProjects(token),
        getOrganizationSettings(token).catch(() => null),
      ]);
      projects = loaded;
      // Presentation gate only; the backend independently requires
      // crm.write to create a project.
      canCreateProject = roleCanCreateProject(settings?.currentRole);
    } catch {
      loadError = "Projects could not be loaded. Check your connection and try again.";
    }
  }

  const filtered = filterProjects(projects, search, statusFilter);
  const showAll = query.show === "all";
  const visible = showAll ? filtered : filtered.slice(0, PROJECTS_PAGE_RENDER_CAP);

  const headerAction = !canCreateProject ? undefined : intent ? (
    <Link href={INTENT_HEADER_ACTION[intent].href} className={buttonVariants()}>
      {INTENT_HEADER_ACTION[intent].label}
    </Link>
  ) : (
    <Link href="/projects/new" className={buttonVariants()}>
      Add project
    </Link>
  );

  const emptyAction = !canCreateProject ? undefined : intent === "job" ? (
      <Link href="/projects/new?intent=job" className={buttonVariants()}>
        Create project for job
      </Link>
    ) : intent === "invoice" ? (
      <Link href="/projects/new?intent=estimate#simpleScope" className={buttonVariants()}>
        Start with an estimate
      </Link>
    ) : intent === "change-order" ? (
      <Link href="/projects/new" className={buttonVariants()}>
        Create the project first
      </Link>
    ) : intent === "task" ? (
      <Link href="/projects/new?intent=task" className={buttonVariants()}>
        Create a project for tasks
      </Link>
    ) : (
      <Link href="/projects/new" className={buttonVariants()}>
        Add first project
      </Link>
    );

  const emptyDescription =
    intent === "invoice"
      ? "Invoices require an existing Project with an eligible non-draft Estimate. Start the estimate workflow first."
      : intent === "change-order"
        ? "A change order belongs to an existing Project whose scope is changing. Create the Project before recording the change."
        : intent === "job"
          ? "A field Job belongs to a Project and Customer. Create that Project first, then TradeOS will continue directly into Job creation."
          : intent === "task"
            ? "Tasks belong to a Project. Create a Project, then TradeOS will open its task form without creating a Task automatically."
          : "Create the first Project so TradeOS can carry the work from field intake through estimating, proposal, contract, invoicing, and closeout.";

  const clearFiltersHref = intent ? `/projects?intent=${intent}` : "/projects";
  const showAllParams = new URLSearchParams();
  if (intent) showAllParams.set("intent", intent);
  if (search) showAllParams.set("q", search);
  if (statusFilter) showAllParams.set("status", statusFilter);
  showAllParams.set("show", "all");

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHeader
        dataTour="tour-project tour-proposal-send tour-deposit-schedule tour-invoice-payments"
        title={intentCopy?.title ?? "Projects"}
        description={
          intentCopy?.description ??
          "Each Project keeps the site visit, estimate, proposal, contract, and invoice work tied to one customer job."
        }
        action={headerAction}
      />

      {intentCopy ? (
        <p className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm text-foreground" role="status">
          Picker mode: tapping a project starts “{intentCopy.rowAction.toLowerCase()}” for it.{" "}
          <Link href="/projects" className="font-medium text-accent-foreground underline underline-offset-4">
            View all projects instead
          </Link>
        </p>
      ) : null}

      {!token ? (
        <EmptyState
          icon={BriefcaseBusiness}
          title="Sign in to see projects"
          description="You need to be signed in to view this organization's projects."
        />
      ) : loadError ? (
        <EmptyState
          icon={BriefcaseBusiness}
          title="Couldn't load projects"
          description={loadError}
          action={
            <Link href={clearFiltersHref} className={buttonVariants({ variant: "outline" })}>
              Try again
            </Link>
          }
        />
      ) : projects.length === 0 ? (
        <EmptyState
          icon={BriefcaseBusiness}
          title={intentCopy ? `No Projects available for ${intentCopy.title.toLowerCase()}` : "No projects yet"}
          description={
            canCreateProject
              ? emptyDescription
              : "No projects exist yet, and your role can't create one. Ask an owner or admin to add the first project."
          }
          action={emptyAction}
        />
      ) : (
        <>
          <form method="get" className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
            {intent ? <input type="hidden" name="intent" value={intent} /> : null}
            <div className="flex flex-col gap-2">
              <label htmlFor="projects-search" className="text-sm font-medium text-foreground">
                Search projects
              </label>
              <Input
                id="projects-search"
                name="q"
                type="search"
                defaultValue={search}
                placeholder="Name, address, or job type…"
              />
            </div>
            <SelectField label="Status" name="status" defaultValue={statusFilter ?? ""}>
              <option value="">All statuses</option>
              {projectStatuses.map((status) => (
                <option key={status} value={status}>
                  {formatStatusLabel(status)}
                </option>
              ))}
            </SelectField>
            <div className="flex items-center gap-3">
              <button type="submit" className={buttonVariants()}>
                Apply
              </button>
              {isFiltered ? (
                <Link href={clearFiltersHref} className="text-sm font-medium text-muted-foreground underline underline-offset-4">
                  Clear
                </Link>
              ) : null}
            </div>
          </form>

          <p className="text-sm text-muted-foreground" role="status">
            {filtered.length} of {projects.length} project{projects.length === 1 ? "" : "s"}
            {isFiltered ? " match" : ""}
            {!canCreateProject ? " · Your role can view projects but not add them." : ""}
          </p>

          {filtered.length === 0 ? (
            <EmptyState
              icon={BriefcaseBusiness}
              title="No projects match"
              description="Try a different search term or clear the status filter."
              action={
                <Link href={clearFiltersHref} className={buttonVariants({ variant: "outline" })}>
                  Clear search and filters
                </Link>
              }
            />
          ) : (
            <>
              <ul className="flex flex-col gap-2">
                {visible.map((project) => (
                  <li key={project.id}>
                    <RecordRow
                      href={intent ? buildProjectIntentDestination(project.id, intent) : `/projects/${project.id}`}
                      title={project.name}
                      subtitle={projectSubtitle(project, intentCopy?.rowHelper)}
                      trailing={
                        <>
                          <StatusBadge status={project.status} />
                          {intentCopy ? <span className="text-xs font-medium text-accent-foreground">{intentCopy.rowAction}</span> : null}
                        </>
                      }
                    />
                  </li>
                ))}
              </ul>
              {!showAll && filtered.length > visible.length ? (
                <p className="text-sm text-muted-foreground">
                  Showing first {visible.length} of {filtered.length}.{" "}
                  <Link href={`/projects?${showAllParams.toString()}`} className="font-medium text-accent-foreground underline underline-offset-4">
                    Show all
                  </Link>
                </p>
              ) : null}
            </>
          )}
        </>
      )}
    </div>
  );
}
