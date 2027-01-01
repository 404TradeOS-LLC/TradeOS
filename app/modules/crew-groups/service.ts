import { createHash, randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "../../generated/prisma/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import { prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { getDefaultAthenaEventService } from "../athena-events/service";
import { JobsService } from "../jobs/service";
import {
  AssignCrewResultDTO,
  AssignCrewToJobInput,
  AssignCrewToSiteVisitInput,
  AthenaCrewEventRef,
  CreateCrewGroupInput,
  CrewGroupDTO,
  CrewMemberInput,
  JobCrewAssignmentDTO,
  MAX_CREW_MEMBERS,
  SiteVisitCrewAssignmentDTO,
  SiteVisitCrewAssignmentMemberDTO,
  UpdateCrewGroupInput,
} from "./types";

// Same manager gate as JobsService.assertManager: crew management and crew
// assignment are dispatch work (dispatch.manage holders). Technicians and
// viewers are refused here as defense in depth behind the controller's
// permission check.
const MANAGER_ROLES = new Set(["owner", "admin", "dispatcher"]);
// Mirrors JobsService ASSIGNABLE_CREW_ROLES: crew assignment is field work,
// not a job title, so an owner/admin who works the job is assignable;
// dispatcher stays office-only.
const ASSIGNABLE_CREW_ROLES = new Set(["technician", "owner", "admin"]);

const crewGroupInclude = {
  members: {
    where: { removedAt: null },
    include: { user: true },
    orderBy: [{ joinedAt: "asc" }, { createdAt: "asc" }],
  },
  jobAssignments: {
    where: { removedAt: null },
    include: { job: true },
    orderBy: [{ assignedAt: "desc" }],
  },
  siteVisitAssignments: {
    where: { removedAt: null },
    include: { siteVisit: { include: { project: true } } },
    orderBy: [{ assignedAt: "desc" }],
  },
} satisfies Prisma.CrewGroupInclude;

type CrewGroupRow = Prisma.CrewGroupGetPayload<{ include: typeof crewGroupInclude }>;

/**
 * Crew groups (beta fix-list item 16). A crew group is a named set of crew
 * members dispatch assigns to a job as one unit. Assignment composes the
 * existing single-technician primitive (JobsService.addAssignment) inside
 * one transaction: conflict detection, assignable-role validation, and
 * declined-assignment reactivation keep exactly one implementation, and a
 * failure for any member assigns nobody. Design:
 * docs/athena/roadmap/athena-scheduling-design.md section 3.2.
 */
export class CrewGroupsService {
  constructor(
    private readonly db: PrismaClient = prisma,
    private readonly jobs: Pick<JobsService, "addAssignment" | "updateAssignment" | "removeAssignment"> = new JobsService(db)
  ) {}

  async listCrewGroups(orgId: string, actor: { role: string }, options: { includeInactive?: boolean } = {}): Promise<CrewGroupDTO[]> {
    assertManager(actor.role);
    const rows = await this.db.crewGroup.findMany({
      where: { orgId, ...(options.includeInactive ? {} : { isActive: true }) },
      include: crewGroupInclude,
      orderBy: [{ name: "asc" }],
    });
    const roles = await this.memberRoles(orgId, rows.flatMap((row) => row.members.map((member) => member.userId)));
    const snapshotMembers = await this.resolveSnapshotMembers(
      orgId,
      rows.flatMap((row) => row.siteVisitAssignments.flatMap((assignment) => assignment.memberUserIds))
    );
    return rows.map((row) => toCrewGroupDTO(row, roles, snapshotMembers));
  }

  /** Org members who can be crew (assignable roles), for the member picker. */
  async listAssignableMembers(orgId: string, actor: { role: string }) {
    assertManager(actor.role);
    const rows = await this.db.organizationMembership.findMany({
      where: { orgId, status: "active", role: { in: [...ASSIGNABLE_CREW_ROLES] } },
      include: { user: true },
      orderBy: [{ createdAt: "asc" }],
    });
    return rows
      .filter((row) => row.user.isActive)
      .map((row) => ({
        userId: row.userId,
        name: row.user.fullName,
        email: row.user.email,
        role: row.role,
      }));
  }

  async getCrewGroup(crewGroupId: string, orgId: string, actor: { role: string }): Promise<CrewGroupDTO> {
    assertManager(actor.role);
    const row = await this.findGroupOrThrow(this.db, crewGroupId, orgId);
    const roles = await this.memberRoles(orgId, row.members.map((member) => member.userId));
    const snapshotMembers = await this.resolveSnapshotMembers(
      orgId,
      row.siteVisitAssignments.flatMap((assignment) => assignment.memberUserIds)
    );
    return toCrewGroupDTO(row, roles, snapshotMembers);
  }

  async createCrewGroup(input: CreateCrewGroupInput): Promise<CrewGroupDTO> {
    assertManager(input.actor.role);
    const name = validateName(input.name);
    const memberUserIds = uniqueValues(input.memberUserIds ?? []);
    if (memberUserIds.length > MAX_CREW_MEMBERS) {
      throw new ApiError(400, `A crew group can have at most ${MAX_CREW_MEMBERS} members`);
    }
    const leadUserId = input.leadUserId ?? null;
    if (leadUserId && memberUserIds.length > 0 && !memberUserIds.includes(leadUserId)) {
      throw new ApiError(400, "The crew lead must be a member of the crew group");
    }
    try {
      const groupId = await runInDatabaseTransaction(this.db, async (tx) => {
        await this.assertAssignableCrew(tx, input.orgId, uniqueValues([...memberUserIds, ...(leadUserId ? [leadUserId] : [])]));
        await this.assertNameAvailable(tx, input.orgId, name);
        const group = await tx.crewGroup.create({
          data: { orgId: input.orgId, name, leadUserId, createdById: input.actor.userId },
        });
        if (memberUserIds.length > 0) {
          await tx.crewGroupMember.createMany({
            data: memberUserIds.map((userId) => ({ orgId: input.orgId, crewGroupId: group.id, userId })),
          });
        }
        return group.id;
      });
      return this.getCrewGroup(groupId, input.orgId, input.actor);
    } catch (error) {
      throw mapCrewGroupConstraintError(error, name);
    }
  }

  async updateCrewGroup(crewGroupId: string, input: UpdateCrewGroupInput): Promise<CrewGroupDTO> {
    assertManager(input.actor.role);
    const name = input.name === undefined ? undefined : validateName(input.name);
    try {
      await runInDatabaseTransaction(this.db, async (tx) => {
        const group = await this.findGroupOrThrow(tx, crewGroupId, input.orgId);
        if (name !== undefined && name.toLowerCase() !== group.name.toLowerCase()) {
          await this.assertNameAvailable(tx, input.orgId, name, crewGroupId);
        }
        if (input.leadUserId) {
          const isMember = group.members.some((member) => member.userId === input.leadUserId);
          if (!isMember) throw new ApiError(400, "The crew lead must be a member of the crew group");
        }
        await tx.crewGroup.update({
          where: { id: group.id },
          data: {
            ...(name !== undefined ? { name } : {}),
            ...(input.leadUserId !== undefined ? { leadUserId: input.leadUserId } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        });
      });
      return this.getCrewGroup(crewGroupId, input.orgId, input.actor);
    } catch (error) {
      throw mapCrewGroupConstraintError(error, name ?? "");
    }
  }

  async addCrewMember(crewGroupId: string, input: CrewMemberInput): Promise<CrewGroupDTO> {
    assertManager(input.actor.role);
    try {
      await runInDatabaseTransaction(this.db, async (tx) => {
        const group = await this.findGroupOrThrow(tx, crewGroupId, input.orgId);
        if (!group.isActive) throw new ApiError(409, "This crew group is inactive");
        if (group.members.some((member) => member.userId === input.userId)) {
          throw new ApiError(409, "This user is already a member of the crew group");
        }
        if (group.members.length >= MAX_CREW_MEMBERS) {
          throw new ApiError(409, `A crew group can have at most ${MAX_CREW_MEMBERS} members`);
        }
        await this.assertAssignableCrew(tx, input.orgId, [input.userId]);
        await tx.crewGroupMember.create({
          data: { orgId: input.orgId, crewGroupId: group.id, userId: input.userId },
        });
      });
      return this.getCrewGroup(crewGroupId, input.orgId, input.actor);
    } catch (error) {
      throw mapCrewGroupConstraintError(error, "");
    }
  }

  async removeCrewMember(crewGroupId: string, input: CrewMemberInput): Promise<CrewGroupDTO> {
    assertManager(input.actor.role);
    await runInDatabaseTransaction(this.db, async (tx) => {
      const group = await this.findGroupOrThrow(tx, crewGroupId, input.orgId);
      const member = group.members.find((row) => row.userId === input.userId);
      if (!member) throw new ApiError(404, "This user is not an active member of the crew group");
      await tx.crewGroupMember.update({ where: { id: member.id }, data: { removedAt: new Date() } });
      if (group.leadUserId === input.userId) {
        await tx.crewGroup.update({ where: { id: group.id }, data: { leadUserId: null } });
      }
    });
    return this.getCrewGroup(crewGroupId, input.orgId, input.actor);
  }

  /**
   * Assign a crew (named group or ad-hoc technician set) to a job,
   * atomically. Members already actively assigned are skipped, not
   * duplicated; a declined assignment is reactivated by addAssignment.
   * The whole call runs in one transaction, so one conflicted or invalid
   * member assigns nobody.
   */
  async assignCrewToJob(
    input: AssignCrewToJobInput
  ): Promise<AssignCrewResultDTO & { athenaEvent?: AthenaCrewEventRef }> {
    assertManager(input.actor.role);
    if (Boolean(input.crewGroupId) === Boolean(input.technicianIds?.length)) {
      throw new ApiError(400, "Provide exactly one of crewGroupId or technicianIds");
    }
    const adHocIds = uniqueValues(input.technicianIds ?? []);
    if (adHocIds.length > MAX_CREW_MEMBERS) {
      throw new ApiError(400, `A crew can have at most ${MAX_CREW_MEMBERS} members`);
    }

    const assigned = await runInDatabaseTransaction(this.db, async (tx) => {
      const job = await tx.job.findFirst({ where: { id: input.jobId, orgId: input.orgId } });
      if (!job) throw new ApiError(404, `Job ${input.jobId} not found`);
      if (job.archivedAt) throw new ApiError(409, `Job ${input.jobId} is archived`);

      let crewGroupId: string | null = null;
      let crewGroupName: string | null = null;
      let groupLeadUserId: string | null = null;
      let memberUserIds: string[];
      if (input.crewGroupId) {
        const group = await tx.crewGroup.findFirst({
          where: { id: input.crewGroupId, orgId: input.orgId },
          include: { members: { where: { removedAt: null }, orderBy: [{ joinedAt: "asc" }, { createdAt: "asc" }] } },
        });
        if (!group || !group.isActive) throw new ApiError(404, `Crew group ${input.crewGroupId} not found`);
        crewGroupId = group.id;
        crewGroupName = group.name;
        groupLeadUserId = group.leadUserId;
        memberUserIds = group.members.map((member) => member.userId);
        if (memberUserIds.length === 0) throw new ApiError(409, "Crew group has no active members");
        if (memberUserIds.length > MAX_CREW_MEMBERS) {
          throw new ApiError(409, `A crew can have at most ${MAX_CREW_MEMBERS} members`);
        }
        const existingCrew = await tx.jobCrewAssignment.findFirst({
          where: { orgId: input.orgId, jobId: job.id, crewGroupId: group.id, removedAt: null },
        });
        if (existingCrew) throw new ApiError(409, "Crew already assigned to this job");
      } else {
        memberUserIds = adHocIds;
      }

      if (input.leadUserId && !memberUserIds.includes(input.leadUserId)) {
        throw new ApiError(400, "The crew lead must be a member of the crew");
      }

      const existingAssignments = await tx.jobAssignment.findMany({
        where: { orgId: input.orgId, jobId: job.id, removedAt: null, declinedAt: null },
        include: { user: true },
      });
      const existingByUserId = new Map(existingAssignments.map((row) => [row.userId, row]));
      const existingLead = existingAssignments.find((row) => row.isLead) ?? null;

      // Lead rule: an explicitly named lead that differs from the job's
      // existing lead is refused, never silently demoting the lead. With
      // no explicit lead, the group lead (or first member) leads only when
      // the job has no lead yet.
      let designatedLeadUserId: string | null = null;
      if (input.leadUserId) {
        if (existingLead && existingLead.userId !== input.leadUserId) {
          throw new ApiError(
            409,
            `Job ${job.jobNumber} already has a lead (${existingLead.user.fullName ?? existingLead.user.email}); remove or change the lead before assigning a different crew lead`
          );
        }
        designatedLeadUserId = input.leadUserId;
      } else if (!existingLead) {
        designatedLeadUserId =
          groupLeadUserId && memberUserIds.includes(groupLeadUserId) ? groupLeadUserId : memberUserIds[0];
      }

      // Process members in stable sorted userId order, not caller/group
      // order: addAssignment/updateAssignment take a per-technician
      // advisory schedule lock, so two concurrent crew assignments with
      // the same technicians in different orders would otherwise acquire
      // those locks in opposite orders and deadlock. Lead designation
      // above and the result order below keep the original member order.
      const memberResults = new Map<string, AssignCrewResultDTO["members"][number]>();
      const createdAssignments: Array<{ id: string; assignedAt: Date }> = [];
      // Per-member assignment incarnation (`id@assignedAt`) for the
      // CrewAssigned idempotency key: a declined assignment is reactivated
      // in place under the same id with a fresh assignedAt, so the id
      // alone cannot distinguish the re-assignment from the original.
      const incarnationByUserId = new Map<string, string>();
      for (const userId of [...memberUserIds].sort()) {
        const existing = existingByUserId.get(userId);
        if (existing) {
          incarnationByUserId.set(userId, `${existing.id}@${incarnationTimestamp(existing.assignedAt)}`);
          if (designatedLeadUserId === userId && !existing.isLead) {
            await this.jobs.updateAssignment(job.id, existing.id, {
              orgId: input.orgId,
              actor: input.actor,
              assignmentRole: "lead",
              isLead: true,
              overrideConflict: input.overrideConflict,
              overrideReason: input.overrideReason,
            });
          }
          memberResults.set(userId, { userId, assignmentId: existing.id, isLead: existing.isLead || designatedLeadUserId === userId, outcome: "already_assigned" });
          continue;
        }
        const isLead = designatedLeadUserId === userId;
        const assignment = await this.jobs.addAssignment(job.id, {
          orgId: input.orgId,
          actor: input.actor,
          userId,
          assignmentRole: isLead ? "lead" : "technician",
          isLead,
          overrideConflict: input.overrideConflict,
          overrideReason: input.overrideReason,
        });
        // Snapshot the assignment incarnation (id + assignedAt), not just
        // the id: a declined assignment is reactivated in place under the
        // same id with a fresh assignedAt, and crew removal must not
        // remove that newer incarnation (see removeCrewFromJob).
        createdAssignments.push({ id: assignment.id, assignedAt: new Date(assignment.assignedAt) });
        incarnationByUserId.set(userId, `${assignment.id}@${incarnationTimestamp(assignment.assignedAt)}`);
        memberResults.set(userId, { userId, assignmentId: assignment.id, isLead, outcome: "assigned" });
      }
      const members = memberUserIds.map((userId) => memberResults.get(userId)!);

      let crewAssignmentId: string | null = null;
      if (crewGroupId) {
        try {
          const row = await tx.jobCrewAssignment.create({
            data: {
              orgId: input.orgId,
              jobId: job.id,
              crewGroupId,
              assignedById: input.actor.userId,
              assignmentIds: createdAssignments.map((assignment) => assignment.id),
              assignmentAssignedAts: createdAssignments.map((assignment) => assignment.assignedAt),
            },
          });
          crewAssignmentId = row.id;
        } catch (error) {
          if (isUniqueConstraintViolation(error)) throw new ApiError(409, "Crew already assigned to this job");
          throw error;
        }
      }

      await tx.activityEvent.create({
        data: {
          orgId: input.orgId,
          entityType: "job",
          entityId: job.id,
          eventType: "job.crew_assigned",
          title: crewGroupName ? `Crew ${crewGroupName} assigned to ${job.jobNumber}` : `Crew assigned to ${job.jobNumber}`,
          actorUserId: input.actor.userId,
          metadataJson: {
            crewGroupId,
            crewAssignmentId,
            leadUserId: designatedLeadUserId ?? existingLead?.userId ?? null,
            members: members.map((member) => ({ ...member })),
          } as Prisma.InputJsonValue,
          occurredAt: new Date(),
        },
      });

      return {
        jobId: job.id,
        crewGroupId,
        crewGroupName,
        crewAssignmentId,
        leadUserId: designatedLeadUserId ?? existingLead?.userId ?? null,
        members,
        memberIncarnations: memberUserIds.map((userId) => incarnationByUserId.get(userId)!),
      };
    });

    // Canonical CrewAssigned event (docs/athena/roadmap/
    // athena-scheduling-design.md section 3.2), published by this service
    // after the assignment transaction - the same publisher posture as
    // JobsService.publishJobEvent: a publish failure never rolls back the
    // committed assignment on the plain (HTTP) path, while the Athena
    // path's TransactionalCrewGroupsService wrapper records the failure
    // and rolls its transaction back, so the tool never reports success
    // without the event. Per-member TechnicianAssigned events are
    // published by addAssignment as before; CrewAssigned is the one
    // crew-level fact on top of them.
    const { crewGroupName, memberIncarnations, ...result } = assigned;
    const athenaEvent = await this.publishCrewAssignedEvent(input, result, crewGroupName, memberIncarnations);
    return { ...result, athenaEvent };
  }

  private async publishCrewAssignedEvent(
    input: AssignCrewToJobInput,
    result: AssignCrewResultDTO,
    crewGroupName: string | null,
    memberIncarnations: string[]
  ): Promise<AthenaCrewEventRef | undefined> {
    // Idempotency key is scoped to this assignment incarnation, not just
    // the crew: the design's `job:{jobId}:crew-assigned:{crewGroupId}:v1`
    // would dedupe a crew re-assigned after removal into the first
    // event, so subscribers would never see the second assignment and
    // the tool would wrap a stale event id. The job_crew_assignments row
    // is created fresh (new uuid) on every crew assignment and removal
    // only stamps removedAt, so its id is unique per incarnation. An
    // ad-hoc set has no crew row, so it hashes each member assignment's
    // incarnation (`id@assignedAt`): addAssignment reactivates a
    // declined row in place under the same id with a refreshed
    // assignedAt, so hashing ids alone would reproduce the original
    // key after a decline -> re-assign and dedupe the new assignment
    // into the stale event. With the timestamp included, that
    // re-assignment is a new event, while re-assigning the identical
    // still-active set (same ids, same assignedAts) stays a deduped
    // no-op.
    const incarnation =
      result.crewAssignmentId ??
      createHash("sha256").update([...memberIncarnations].sort().join(",")).digest("hex").slice(0, 32);
    try {
      const { event } = await getDefaultAthenaEventService().publish({
        orgId: input.orgId,
        type: "CrewAssigned",
        version: "1.0.0",
        entity: { type: "job", id: result.jobId },
        actor: { type: "user", id: input.actor.userId },
        payload: {
          jobId: result.jobId,
          crewGroupId: result.crewGroupId,
          crewGroupName,
          crewAssignmentId: result.crewAssignmentId,
          leadUserId: result.leadUserId,
          members: result.members,
        },
        correlationId: randomUUID(),
        idempotencyKey: `job:${result.jobId}:crew-assigned:${incarnation}:v1`,
      });
      return { type: event.type, id: event.id };
    } catch (error) {
      console.error("[athena-events] failed to publish CrewAssigned event", error);
      return undefined;
    }
  }

  /**
   * Compensating action for assignCrewToJob: removes exactly the
   * job_assignments incarnations the crew assignment created or
   * reactivated (snapshotted as assignmentIds + assignmentAssignedAts),
   * never an individually-added assignment for the same person. The
   * assignedAt check matters because a declined assignment is
   * reactivated in place under the same id with a fresh assignedAt: if
   * the row's assignedAt no longer matches the snapshot, the live row is
   * a newer incarnation owned by whoever reactivated it, and removing
   * this crew must leave it alone.
   */
  async removeCrewFromJob(jobCrewAssignmentId: string, input: { orgId: string; actor: AssignCrewToJobInput["actor"] }): Promise<JobCrewAssignmentDTO> {
    assertManager(input.actor.role);
    return runInDatabaseTransaction(this.db, async (tx) => {
      const row = await tx.jobCrewAssignment.findFirst({
        where: { id: jobCrewAssignmentId, orgId: input.orgId, removedAt: null },
        include: { crewGroup: true, job: true },
      });
      if (!row) throw new ApiError(404, `Job crew assignment ${jobCrewAssignmentId} not found`);
      for (const [index, assignmentId] of row.assignmentIds.entries()) {
        const snapshotAssignedAt = row.assignmentAssignedAts[index];
        // No incarnation snapshot means ownership cannot be proven;
        // never remove a row that might be a newer incarnation.
        if (!snapshotAssignedAt) continue;
        const assignment = await tx.jobAssignment.findFirst({
          where: { id: assignmentId, orgId: input.orgId, jobId: row.jobId, removedAt: null },
        });
        if (assignment && assignment.assignedAt.getTime() === snapshotAssignedAt.getTime()) {
          await this.jobs.removeAssignment(row.jobId, assignmentId, { orgId: input.orgId, actor: input.actor });
        }
      }
      const updated = await tx.jobCrewAssignment.update({
        where: { id: row.id },
        data: { removedAt: new Date() },
        include: { crewGroup: true },
      });
      await tx.activityEvent.create({
        data: {
          orgId: input.orgId,
          entityType: "job",
          entityId: row.jobId,
          eventType: "job.crew_removed",
          title: `Crew ${row.crewGroup.name} removed from ${row.job.jobNumber}`,
          actorUserId: input.actor.userId,
          metadataJson: { crewGroupId: row.crewGroupId, crewAssignmentId: row.id } as Prisma.InputJsonValue,
          occurredAt: new Date(),
        },
      });
      return toJobCrewAssignmentDTO(updated);
    });
  }

  async listJobCrewAssignments(jobId: string, orgId: string, actor: { role: string }): Promise<JobCrewAssignmentDTO[]> {
    assertManager(actor.role);
    const job = await this.db.job.findFirst({ where: { id: jobId, orgId }, select: { id: true } });
    if (!job) throw new ApiError(404, `Job ${jobId} not found`);
    const rows = await this.db.jobCrewAssignment.findMany({
      where: { orgId, jobId, removedAt: null },
      include: { crewGroup: true },
      orderBy: [{ assignedAt: "asc" }],
    });
    return rows.map(toJobCrewAssignmentDTO);
  }

  /**
   * Assign a named crew group to a scheduled site visit, atomically.
   * Unlike a job, a site visit has no per-technician assignment
   * primitive to compose, so the site_visit_crew_assignments row is
   * the assignment and snapshots the group's active members and lead:
   * later membership or lead changes do not rewrite who was sent or
   * who led them. Duplicate active
   * assignment is a 409, matching assignCrewToJob; members must all be
   * assignable crew or nobody is assigned (one transaction).
   */
  async assignCrewToSiteVisit(input: AssignCrewToSiteVisitInput): Promise<SiteVisitCrewAssignmentDTO> {
    assertManager(input.actor.role);
    const created = await runInDatabaseTransaction(this.db, async (tx) => {
      const visit = await tx.siteVisit.findFirst({
        where: { id: input.siteVisitId, project: { orgId: input.orgId } },
        include: { project: true },
      });
      if (!visit) throw new ApiError(404, `Site visit ${input.siteVisitId} not found`);

      const group = await tx.crewGroup.findFirst({
        where: { id: input.crewGroupId, orgId: input.orgId },
        include: { members: { where: { removedAt: null }, orderBy: [{ joinedAt: "asc" }, { createdAt: "asc" }] } },
      });
      if (!group || !group.isActive) throw new ApiError(404, `Crew group ${input.crewGroupId} not found`);
      const memberUserIds = group.members.map((member) => member.userId);
      if (memberUserIds.length === 0) throw new ApiError(409, "Crew group has no active members");
      if (memberUserIds.length > MAX_CREW_MEMBERS) {
        throw new ApiError(409, `A crew can have at most ${MAX_CREW_MEMBERS} members`);
      }
      const existingCrew = await tx.siteVisitCrewAssignment.findFirst({
        where: { orgId: input.orgId, siteVisitId: visit.id, crewGroupId: group.id, removedAt: null },
      });
      if (existingCrew) throw new ApiError(409, "Crew already assigned to this site visit");
      await this.assertAssignableCrew(tx, input.orgId, memberUserIds);
      // Snapshot the lead alongside the members: later group edits
      // (lead changed, or lead removed from the group, which clears
      // CrewGroup.leadUserId) must not relabel or strip this
      // assignment's lead. A group lead who is not an active member
      // snapshots as null — nobody in the sent crew is marked lead.
      const leadUserId =
        group.leadUserId && memberUserIds.includes(group.leadUserId) ? group.leadUserId : null;

      let row;
      try {
        row = await tx.siteVisitCrewAssignment.create({
          data: {
            orgId: input.orgId,
            siteVisitId: visit.id,
            crewGroupId: group.id,
            assignedById: input.actor.userId,
            memberUserIds,
            leadUserId,
          },
          include: { crewGroup: true },
        });
      } catch (error) {
        if (isUniqueConstraintViolation(error)) throw new ApiError(409, "Crew already assigned to this site visit");
        throw error;
      }

      await tx.activityEvent.create({
        data: {
          orgId: input.orgId,
          entityType: "project",
          entityId: visit.projectId,
          eventType: "site_visit.crew_assigned",
          title: `Crew ${group.name} assigned to site visit for ${visit.project.name}`,
          actorUserId: input.actor.userId,
          metadataJson: {
            siteVisitId: visit.id,
            crewGroupId: group.id,
            crewAssignmentId: row.id,
            leadUserId,
            memberUserIds,
          } as Prisma.InputJsonValue,
          occurredAt: new Date(),
        },
      });
      return row;
    });
    const resolved = await this.resolveSnapshotMembers(input.orgId, created.memberUserIds);
    return toSiteVisitCrewAssignmentDTO(created, resolved);
  }

  async listSiteVisitCrewAssignments(
    siteVisitId: string,
    orgId: string,
    actor: { role: string }
  ): Promise<SiteVisitCrewAssignmentDTO[]> {
    assertManager(actor.role);
    const visit = await this.db.siteVisit.findFirst({
      where: { id: siteVisitId, project: { orgId } },
      select: { id: true },
    });
    if (!visit) throw new ApiError(404, `Site visit ${siteVisitId} not found`);
    const rows = await this.db.siteVisitCrewAssignment.findMany({
      where: { orgId, siteVisitId, removedAt: null },
      include: { crewGroup: true },
      orderBy: [{ assignedAt: "asc" }],
    });
    const resolved = await this.resolveSnapshotMembers(orgId, rows.flatMap((row) => row.memberUserIds));
    return rows.map((row) => toSiteVisitCrewAssignmentDTO(row, resolved));
  }

  /** Compensating action for assignCrewToSiteVisit: soft-removes the row. */
  async removeCrewFromSiteVisit(
    siteVisitCrewAssignmentId: string,
    input: { orgId: string; actor: AssignCrewToSiteVisitInput["actor"] }
  ): Promise<SiteVisitCrewAssignmentDTO> {
    assertManager(input.actor.role);
    const updated = await runInDatabaseTransaction(this.db, async (tx) => {
      const row = await tx.siteVisitCrewAssignment.findFirst({
        where: { id: siteVisitCrewAssignmentId, orgId: input.orgId, removedAt: null },
        include: { crewGroup: true, siteVisit: { include: { project: true } } },
      });
      if (!row) throw new ApiError(404, `Site visit crew assignment ${siteVisitCrewAssignmentId} not found`);
      const removed = await tx.siteVisitCrewAssignment.update({
        where: { id: row.id },
        data: { removedAt: new Date() },
        include: { crewGroup: true },
      });
      await tx.activityEvent.create({
        data: {
          orgId: input.orgId,
          entityType: "project",
          entityId: row.siteVisit.projectId,
          eventType: "site_visit.crew_removed",
          title: `Crew ${row.crewGroup.name} removed from site visit for ${row.siteVisit.project.name}`,
          actorUserId: input.actor.userId,
          metadataJson: {
            siteVisitId: row.siteVisitId,
            crewGroupId: row.crewGroupId,
            crewAssignmentId: row.id,
          } as Prisma.InputJsonValue,
          occurredAt: new Date(),
        },
      });
      return removed;
    });
    const resolved = await this.resolveSnapshotMembers(input.orgId, updated.memberUserIds);
    return toSiteVisitCrewAssignmentDTO(updated, resolved);
  }

  /**
   * Resolve snapshotted member ids for display (name/email/role) via
   * org memberships, the same read listAssignableMembers uses. A
   * snapshot id that no longer resolves (membership deleted) is kept
   * with null name/role rather than dropped: the snapshot is the
   * record of who was sent.
   */
  private async resolveSnapshotMembers(
    orgId: string,
    userIds: string[]
  ): Promise<Map<string, { name: string | null; email: string; role: string | null }>> {
    const ids = uniqueValues(userIds);
    if (ids.length === 0) return new Map();
    const rows = await this.db.organizationMembership.findMany({
      where: { orgId, userId: { in: ids } },
      include: { user: true },
    });
    return new Map(
      rows.map((row) => [row.userId, { name: row.user.fullName, email: row.user.email, role: row.role }])
    );
  }

  private async findGroupOrThrow(
    db: PrismaClient | Prisma.TransactionClient,
    crewGroupId: string,
    orgId: string
  ): Promise<CrewGroupRow> {
    const row = await db.crewGroup.findFirst({ where: { id: crewGroupId, orgId }, include: crewGroupInclude });
    if (!row) throw new ApiError(404, `Crew group ${crewGroupId} not found`);
    return row;
  }

  private async assertNameAvailable(
    tx: Prisma.TransactionClient,
    orgId: string,
    name: string,
    excludeGroupId?: string
  ): Promise<void> {
    const existing = await tx.crewGroup.findFirst({
      where: {
        orgId,
        isActive: true,
        name: { equals: name, mode: "insensitive" },
        ...(excludeGroupId ? { id: { not: excludeGroupId } } : {}),
      },
      select: { id: true },
    });
    if (existing) throw new ApiError(409, `An active crew group named "${name}" already exists`);
  }

  private async assertAssignableCrew(tx: Prisma.TransactionClient, orgId: string, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    const rows = await tx.organizationMembership.findMany({
      where: { orgId, userId: { in: userIds }, status: "active" },
      include: { user: true },
    });
    if (rows.length !== userIds.length || !rows.every((row) => row.user.isActive)) {
      throw new ApiError(409, "Crew members must be active members of this organization");
    }
    const ineligible = rows.find((row) => !ASSIGNABLE_CREW_ROLES.has(row.role));
    if (ineligible) {
      throw new ApiError(
        409,
        `User ${ineligible.userId} has the ${ineligible.role} role and cannot be assigned as crew; assignable roles are technician, owner, and admin`
      );
    }
  }

  private async memberRoles(orgId: string, userIds: string[]): Promise<Map<string, string>> {
    const ids = uniqueValues(userIds);
    if (ids.length === 0) return new Map();
    const rows = await this.db.organizationMembership.findMany({
      where: { orgId, userId: { in: ids } },
      select: { userId: true, role: true },
    });
    return new Map(rows.map((row) => [row.userId, row.role]));
  }
}

function assertManager(role: string) {
  if (!MANAGER_ROLES.has(role)) {
    throw new ApiError(403, "You do not have permission to perform this action");
  }
}

function validateName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new ApiError(400, "Crew group name is required");
  if (trimmed.length > 120) throw new ApiError(400, "Crew group name must be 120 characters or fewer");
  return trimmed;
}

function uniqueValues(values: string[]): string[] {
  return [...new Set(values)];
}

/** Normalize an assignment's assignedAt (Prisma Date or DTO ISO string). */
function incarnationTimestamp(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");
}

function mapCrewGroupConstraintError(error: unknown, name: string): Error {
  if (error instanceof ApiError) return error;
  if (isUniqueConstraintViolation(error)) {
    return new ApiError(409, name ? `An active crew group named "${name}" already exists` : "Crew group membership already exists");
  }
  return error as Error;
}

function toCrewGroupDTO(
  row: CrewGroupRow,
  roles: Map<string, string>,
  snapshotMembers: Map<string, { name: string | null; email: string; role: string | null }>
): CrewGroupDTO {
  return {
    id: row.id,
    orgId: row.orgId,
    name: row.name,
    leadUserId: row.leadUserId,
    isActive: row.isActive,
    members: row.members.map((member) => ({
      id: member.id,
      userId: member.userId,
      name: member.user.fullName,
      email: member.user.email,
      role: roles.get(member.userId) ?? null,
      isLead: row.leadUserId === member.userId,
      joinedAt: member.joinedAt.toISOString(),
    })),
    assignedJobs: row.jobAssignments.map((assignment) => ({
      jobCrewAssignmentId: assignment.id,
      jobId: assignment.jobId,
      jobNumber: assignment.job.jobNumber,
      title: assignment.job.title,
      status: assignment.job.status,
      scheduledStart: assignment.job.scheduledStart?.toISOString() ?? null,
      scheduledEnd: assignment.job.scheduledEnd?.toISOString() ?? null,
      assignedAt: assignment.assignedAt.toISOString(),
    })),
    assignedSiteVisits: row.siteVisitAssignments.map((assignment) => ({
      siteVisitCrewAssignmentId: assignment.id,
      siteVisitId: assignment.siteVisitId,
      projectId: assignment.siteVisit.projectId,
      projectName: assignment.siteVisit.project.name,
      scheduledAt: assignment.siteVisit.scheduledAt?.toISOString() ?? null,
      assignedAt: assignment.assignedAt.toISOString(),
      members: toSnapshotMemberDTOs(assignment.memberUserIds, assignment.leadUserId, snapshotMembers),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toJobCrewAssignmentDTO(row: {
  id: string;
  jobId: string;
  crewGroupId: string;
  crewGroup: { name: string };
  assignedById: string;
  assignedAt: Date;
  removedAt: Date | null;
  assignmentIds: string[];
}): JobCrewAssignmentDTO {
  return {
    id: row.id,
    jobId: row.jobId,
    crewGroupId: row.crewGroupId,
    crewGroupName: row.crewGroup.name,
    assignedById: row.assignedById,
    assignedAt: row.assignedAt.toISOString(),
    removedAt: row.removedAt?.toISOString() ?? null,
    assignmentIds: row.assignmentIds,
  };
}

function toSnapshotMemberDTOs(
  memberUserIds: string[],
  leadUserId: string | null,
  resolved: Map<string, { name: string | null; email: string; role: string | null }>
): SiteVisitCrewAssignmentMemberDTO[] {
  return memberUserIds.map((userId) => {
    const member = resolved.get(userId);
    return {
      userId,
      name: member?.name ?? null,
      email: member?.email ?? "",
      role: member?.role ?? null,
      isLead: leadUserId === userId,
    };
  });
}

function toSiteVisitCrewAssignmentDTO(
  row: {
    id: string;
    siteVisitId: string;
    crewGroupId: string;
    crewGroup: { name: string };
    assignedById: string;
    assignedAt: Date;
    removedAt: Date | null;
    memberUserIds: string[];
    leadUserId: string | null;
  },
  resolved: Map<string, { name: string | null; email: string; role: string | null }>
): SiteVisitCrewAssignmentDTO {
  return {
    id: row.id,
    siteVisitId: row.siteVisitId,
    crewGroupId: row.crewGroupId,
    crewGroupName: row.crewGroup.name,
    assignedById: row.assignedById,
    assignedAt: row.assignedAt.toISOString(),
    removedAt: row.removedAt?.toISOString() ?? null,
    members: toSnapshotMemberDTOs(row.memberUserIds, row.leadUserId, resolved),
  };
}
