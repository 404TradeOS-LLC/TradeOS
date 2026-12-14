import { AuthContext } from "../../backend/auth/context";

/**
 * Crew groups (beta fix-list item 16): named, persistent groups of crew
 * members that dispatch assigns to a job as one unit. Design:
 * docs/athena/roadmap/athena-scheduling-design.md section 3.2.
 */

/** A crew larger than this is a dispatch error, not a crew (design constant). */
export const MAX_CREW_MEMBERS = 12;

export interface CreateCrewGroupInput {
  orgId: string;
  actor: AuthContext;
  name: string;
  leadUserId?: string | null;
  memberUserIds?: string[];
}

export interface UpdateCrewGroupInput {
  orgId: string;
  actor: AuthContext;
  name?: string;
  leadUserId?: string | null;
  isActive?: boolean;
}

export interface CrewMemberInput {
  orgId: string;
  actor: AuthContext;
  userId: string;
}

export interface AssignCrewToJobInput {
  orgId: string;
  actor: AuthContext;
  jobId: string;
  /** Exactly one of crewGroupId / technicianIds must be provided. */
  crewGroupId?: string;
  technicianIds?: string[];
  leadUserId?: string;
  overrideConflict?: boolean;
  overrideReason?: string;
}

export interface CrewGroupMemberDTO {
  id: string;
  userId: string;
  name: string | null;
  email: string;
  role: string | null;
  isLead: boolean;
  joinedAt: string;
}

export interface AssignCrewToSiteVisitInput {
  orgId: string;
  actor: AuthContext;
  siteVisitId: string;
  /** Named crew group only: a site visit has no per-technician
   * assignment primitive for an ad-hoc set to compose. */
  crewGroupId: string;
}

export interface SiteVisitCrewAssignmentMemberDTO {
  userId: string;
  name: string | null;
  email: string;
  role: string | null;
  isLead: boolean;
}

export interface SiteVisitCrewAssignmentDTO {
  id: string;
  siteVisitId: string;
  crewGroupId: string;
  crewGroupName: string;
  assignedById: string;
  assignedAt: string;
  removedAt: string | null;
  /** Members snapshotted at assign time, resolved for display. */
  members: SiteVisitCrewAssignmentMemberDTO[];
}

export interface CrewAssignedSiteVisitDTO {
  siteVisitCrewAssignmentId: string;
  siteVisitId: string;
  projectId: string;
  projectName: string;
  scheduledAt: string | null;
  assignedAt: string;
  members: SiteVisitCrewAssignmentMemberDTO[];
}

export interface CrewAssignedJobDTO {
  jobCrewAssignmentId: string;
  jobId: string;
  jobNumber: string;
  title: string;
  status: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  assignedAt: string;
}

export interface CrewGroupDTO {
  id: string;
  orgId: string;
  name: string;
  leadUserId: string | null;
  isActive: boolean;
  members: CrewGroupMemberDTO[];
  assignedJobs: CrewAssignedJobDTO[];
  assignedSiteVisits: CrewAssignedSiteVisitDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface CrewAssignmentMemberResultDTO {
  userId: string;
  assignmentId: string;
  isLead: boolean;
  /** created/reactivated by this call, or already actively assigned. */
  outcome: "assigned" | "already_assigned";
}

export interface AssignCrewResultDTO {
  jobId: string;
  crewGroupId: string | null;
  /** job_crew_assignments row id; null for an ad-hoc technician set. */
  crewAssignmentId: string | null;
  leadUserId: string | null;
  members: CrewAssignmentMemberResultDTO[];
}

/**
 * Reference to the canonical `CrewAssigned` Athena event the service
 * published for a crew assignment (C003/C008 identity pair, same shape as
 * jobs/service.ts's AthenaJobEventRef). Present only when publishing
 * succeeded; Athena tools wrap it with eventRef() and never fabricate one.
 * The HTTP controller strips it so the crew-assignment API contract is
 * unchanged.
 */
export interface AthenaCrewEventRef {
  type: string;
  id: string;
}

export interface JobCrewAssignmentDTO {
  id: string;
  jobId: string;
  crewGroupId: string;
  crewGroupName: string;
  assignedById: string;
  assignedAt: string;
  removedAt: string | null;
  assignmentIds: string[];
}
