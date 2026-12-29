import { hasPermission, projectStatuses, type ProjectStatus } from "../../../app/domain/contracts.ts";

/**
 * Pure Projects-list filtering (search + status) so the page stays a
 * thin server component and the behavior is unit-testable without a
 * backend. Search matches the fields the list payload already carries:
 * name, site address, and job type. Customer name is not in the list
 * DTO yet, so it cannot be searched or shown here.
 */
export interface ProjectListItem {
  name: string;
  siteAddress: string | null;
  jobType: string | null;
  status: ProjectStatus;
}

export function resolveProjectStatusFilter(value?: string | null): ProjectStatus | null {
  return (projectStatuses as readonly string[]).includes(value ?? "")
    ? (value as ProjectStatus)
    : null;
}

export function filterProjects<T extends ProjectListItem>(
  projects: readonly T[],
  query: string,
  status: ProjectStatus | null
): T[] {
  const needle = query.trim().toLowerCase();
  return projects.filter((project) => {
    if (status && project.status !== status) return false;
    if (!needle) return true;
    return [project.name, project.siteAddress, project.jobType]
      .some((field) => field?.toLowerCase().includes(needle));
  });
}

export const PROJECTS_PAGE_RENDER_CAP = 100;

/** Presentation gate for Add project; backend requires crm.write. */
export function canCreateProject(role: string | null | undefined): boolean {
  return typeof role === "string" && hasPermission(role, "crm.write");
}
