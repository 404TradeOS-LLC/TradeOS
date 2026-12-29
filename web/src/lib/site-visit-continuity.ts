import { hasPermission } from "../../../app/domain/contracts.ts";

export interface SiteVisitJobCandidate {
  id: string;
  archivedAt: string | null;
}

export function firstSiteVisitSearchParam(value: string | string[] | undefined): string | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate?.trim() || null;
}

export function resolveSiteVisitJob<T extends SiteVisitJobCandidate>(
  jobs: ReadonlyArray<T>,
  value: string | string[] | undefined
): T | null {
  const jobId = firstSiteVisitSearchParam(value);
  if (!jobId) return null;
  return jobs.find((job) => job.id === jobId && !job.archivedAt) ?? null;
}

/**
 * Capture/schedule/reschedule gate mirroring the backend exactly: every
 * site-visit write requires `crm.write` (projects.controller). That includes
 * the legacy estimator role and excludes technician/viewer, so the form is
 * never rendered for a role that would only learn on submit via 403.
 */
export function canCaptureSiteVisit(role: string): boolean {
  return hasPermission(role, "crm.write");
}

export function buildSiteVisitCaptureHref(projectId: string, jobId: string, visitId?: string): string {
  const visit = visitId ? `&visit=${encodeURIComponent(visitId)}` : "";
  return `/projects/${encodeURIComponent(projectId)}/intake?job=${encodeURIComponent(jobId)}${visit}`;
}

export interface SiteVisitCandidate { id: string; scheduledAt: string | null; capturedAt?: string | null; }

/** Explicit ?visit= selection wins; caller passes pending scheduled candidates only. */
export function resolveSelectedSiteVisit<T extends SiteVisitCandidate>(visits: ReadonlyArray<T>, value: string | string[] | undefined): T | null {
  const visitId = firstSiteVisitSearchParam(value);
  if (!visitId) return null;
  return visits.find((v) => v.id === visitId) ?? null;
}
