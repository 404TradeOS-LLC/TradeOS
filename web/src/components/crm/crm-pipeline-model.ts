/**
 * Canonical CRM proposal-pipeline mapping (#1397).
 *
 * The pipeline is a pre-job view: only projects whose status is `lead`,
 * `estimating`, or `awarded` occupy a lane, and each such project occupies
 * exactly one. Lane counts therefore reconcile with the projects list —
 * the sum of all lanes equals the number of lead + estimating + awarded
 * projects in the same organization read.
 *
 * Post-pipeline statuses (`active`, `on_hold`, `completed`, `archived`)
 * never enter a lane, even when a stale sent/viewed proposal still exists
 * for the project. Before #1397 the sent-proposal check ran before the
 * status checks, so completed/archived/active projects with an old sent
 * proposal leaked into "Proposal Sent" and the counts could not be
 * reconciled against project statuses.
 *
 * Within the pre-job statuses, milestones refine the lane, furthest
 * milestone first:
 * - a sent/viewed proposal (the newest one for the project) means the
 *   ball is in the customer's court: "Proposal Sent";
 * - a captured site visit with no proposal yet means "Ready to Estimate";
 * - a lead stamped qualified (`qualifiedAt`, see the Lead qualification
 *   slice) with no captured visit yet means "Qualified" — budget,
 *   timeline, source, and fit are recorded, the Site Visit is next;
 * - otherwise the project sits in its status lane ("Lead" / "Estimating"
 *   / "Awarded"). An accepted/declined/draft proposal does not move the
 *   lane by itself — the project status is the oracle, matching the
 *   projects list. Estimating outranks Qualified: once estimate work has
 *   started the Project is past the qualification milestone, so a
 *   qualified estimating Project with no visit/proposal stays in
 *   "Estimating", and a qualified lead whose proposal was declined falls
 *   back to "Qualified" (rework), not to "Lead".
 */

export type PipelineStage = "lead" | "qualified" | "ready" | "estimating" | "proposal" | "awarded";

export const PIPELINE_STAGES: Array<{ id: PipelineStage; label: string; helper: string }> = [
  { id: "lead", label: "Lead", helper: "New lead · not qualified yet" },
  { id: "qualified", label: "Qualified", helper: "Qualified · Site Visit next" },
  { id: "ready", label: "Ready to Estimate", helper: "Site visit captured · no proposal yet" },
  { id: "estimating", label: "Estimating", helper: "Estimating · proposal not sent" },
  { id: "proposal", label: "Proposal Sent", helper: "Proposal sent / viewed" },
  { id: "awarded", label: "Awarded", helper: "Project awarded" },
];

/** Project statuses that belong to the pre-job pipeline. */
export const PIPELINE_PROJECT_STATUSES = ["lead", "estimating", "awarded"] as const;

export function pipelineStageFor(input: {
  projectStatus: string;
  /** Status of the project's newest proposal, if any. */
  proposalStatus?: string | null;
  hasSiteVisit: boolean;
  /** Server-stamped qualification moment; null/absent = not qualified. */
  qualifiedAt?: string | null;
}): PipelineStage | null {
  const { projectStatus, proposalStatus, hasSiteVisit, qualifiedAt } = input;

  if (projectStatus === "awarded") return "awarded";
  if (projectStatus !== "lead" && projectStatus !== "estimating") return null;

  if (proposalStatus === "sent" || proposalStatus === "viewed") return "proposal";
  if (hasSiteVisit && !proposalStatus) return "ready";
  if (projectStatus === "lead" && qualifiedAt) return "qualified";
  return projectStatus;
}

export interface PipelineProjectRef {
  id: string;
  status: string;
  qualifiedAt?: string | null;
}

export interface PipelineProposalRef {
  projectId: string;
  status: string;
  updatedAt: string;
}

/** Newest proposal per project, by updatedAt (ties keep the first seen). */
export function newestProposalByProject<T extends PipelineProposalRef>(proposals: T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const proposal of [...proposals].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    if (!map.has(proposal.projectId)) map.set(proposal.projectId, proposal);
  }
  return map;
}

export function buildPipelineLanes<P extends PipelineProjectRef, T extends PipelineProposalRef>(
  projects: P[],
  proposals: T[],
  siteVisitProjectIds: ReadonlySet<string>
): Map<PipelineStage, P[]> {
  const proposalsByProject = newestProposalByProject(proposals);
  const lanes = new Map<PipelineStage, P[]>(PIPELINE_STAGES.map((stage) => [stage.id, []]));
  for (const project of projects) {
    const stage = pipelineStageFor({
      projectStatus: project.status,
      proposalStatus: proposalsByProject.get(project.id)?.status ?? null,
      hasSiteVisit: siteVisitProjectIds.has(project.id),
      qualifiedAt: project.qualifiedAt ?? null,
    });
    if (stage) lanes.get(stage)?.push(project);
  }
  return lanes;
}
