const mockDb = {
  crewGroup: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  crewGroupMember: { create: jest.fn(), createMany: jest.fn(), update: jest.fn() },
  jobCrewAssignment: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
  siteVisitCrewAssignment: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
  siteVisit: { findFirst: jest.fn() },
  job: { findFirst: jest.fn() },
  jobAssignment: { findMany: jest.fn(), findFirst: jest.fn() },
  organizationMembership: { findMany: jest.fn() },
  activityEvent: { create: jest.fn() },
};

const mockPublish = jest.fn();

jest.mock("../db/client", () => ({ prisma: mockDb, basePrisma: {} }));
jest.mock("../modules/athena-events/service", () => ({
  getDefaultAthenaEventService: () => ({ publish: mockPublish }),
}));
jest.mock("../db/requestSession", () => ({
  getRequestDatabaseClient: jest.fn(),
  runInDatabaseTransaction: jest.fn((_client: unknown, operation: (tx: unknown) => unknown) => operation(mockDb)),
}));

import { CrewGroupsService } from "../modules/crew-groups/service";

const now = new Date("2026-12-14T12:00:00.000Z");
const dispatcher = { userId: "dispatcher-1", orgId: "org-1", role: "dispatcher" as const };
const technician = { userId: "tech-1", orgId: "org-1", role: "technician" as const };

function user(id: string) {
  return { id, email: `${id}@example.com`, fullName: `User ${id}`, isActive: true };
}

function memberRow(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `member-${userId}`,
    orgId: "org-1",
    crewGroupId: "crew-1",
    userId,
    joinedAt: now,
    removedAt: null,
    createdAt: now,
    updatedAt: now,
    user: user(userId),
    ...overrides,
  };
}

function groupRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "crew-1",
    orgId: "org-1",
    name: "Framing crew",
    leadUserId: "tech-1",
    isActive: true,
    createdById: "dispatcher-1",
    createdAt: now,
    updatedAt: now,
    members: [memberRow("tech-1"), memberRow("tech-2")],
    jobAssignments: [],
    siteVisitAssignments: [],
    ...overrides,
  };
}

function membership(userId: string, role = "technician") {
  return { id: `membership-${userId}`, orgId: "org-1", userId, role, status: "active", user: user(userId) };
}

function jobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    orgId: "org-1",
    jobNumber: "JOB-2026-000001",
    title: "Frame garage",
    status: "scheduled",
    scheduledStart: now,
    scheduledEnd: new Date(now.getTime() + 4 * 60 * 60 * 1000),
    archivedAt: null,
    ...overrides,
  };
}

const jobsStub = {
  addAssignment: jest.fn(),
  updateAssignment: jest.fn(),
  removeAssignment: jest.fn(),
};

function service() {
  return new CrewGroupsService(mockDb as never, jobsStub as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.organizationMembership.findMany.mockImplementation(async ({ where }: never) => {
    const ids = (where as { userId: { in: string[] } }).userId.in;
    return ids.map((id) => membership(id));
  });
  mockDb.activityEvent.create.mockResolvedValue({});
  jobsStub.addAssignment.mockImplementation(async (_jobId: string, input: { userId: string; isLead?: boolean }) => ({
    id: `assignment-${input.userId}`,
    userId: input.userId,
    isLead: Boolean(input.isLead),
    assignedAt: now.toISOString(),
  }));
  jobsStub.updateAssignment.mockResolvedValue({});
  jobsStub.removeAssignment.mockResolvedValue(undefined);
  mockPublish.mockImplementation(async (input: { type: string }) => ({
    event: { type: input.type, id: "event-crew-1" },
  }));
});

describe("crew groups service authorization and tenant isolation", () => {
  it("refuses technicians for reads and writes", async () => {
    await expect(service().listCrewGroups("org-1", technician)).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      service().createCrewGroup({ orgId: "org-1", actor: technician, name: "Crew" })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      service().assignCrewToJob({ orgId: "org-1", actor: technician, jobId: "job-1", technicianIds: ["tech-1"] })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      service().assignCrewToSiteVisit({ orgId: "org-1", actor: technician, siteVisitId: "visit-1", crewGroupId: "crew-1" })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(service().listSiteVisitCrewAssignments("visit-1", "org-1", technician)).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(mockDb.crewGroup.create).not.toHaveBeenCalled();
    expect(mockDb.siteVisitCrewAssignment.create).not.toHaveBeenCalled();
  });

  it("scopes group reads to the caller's org and 404s cross-org ids", async () => {
    mockDb.crewGroup.findFirst.mockResolvedValue(null);
    await expect(service().getCrewGroup("crew-other-org", "org-1", dispatcher)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockDb.crewGroup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "crew-other-org", orgId: "org-1" } })
    );
  });
});

describe("createCrewGroup", () => {
  it("creates a group with members and a lead", async () => {
    mockDb.crewGroup.findFirst
      .mockResolvedValueOnce(null) // name availability
      .mockResolvedValueOnce(groupRow()); // getCrewGroup after create
    mockDb.crewGroup.create.mockResolvedValue({ id: "crew-1" });
    mockDb.crewGroupMember.createMany.mockResolvedValue({ count: 2 });

    const result = await service().createCrewGroup({
      orgId: "org-1",
      actor: dispatcher,
      name: "  Framing crew  ",
      leadUserId: "tech-1",
      memberUserIds: ["tech-1", "tech-2"],
    });

    expect(mockDb.crewGroup.create).toHaveBeenCalledWith({
      data: { orgId: "org-1", name: "Framing crew", leadUserId: "tech-1", createdById: "dispatcher-1" },
    });
    expect(result.members.map((member) => member.userId)).toEqual(["tech-1", "tech-2"]);
    expect(result.members.map((member) => member.isLead)).toEqual([true, false]);
    expect(result.members[0].isLead).toBe(true);
  });

  it("refuses a duplicate active name, a non-member lead, and non-assignable members", async () => {
    mockDb.crewGroup.findFirst.mockResolvedValue({ id: "crew-9" });
    await expect(
      service().createCrewGroup({ orgId: "org-1", actor: dispatcher, name: "Framing crew" })
    ).rejects.toMatchObject({ statusCode: 409 });

    await expect(
      service().createCrewGroup({
        orgId: "org-1",
        actor: dispatcher,
        name: "Roofing crew",
        leadUserId: "tech-9",
        memberUserIds: ["tech-1"],
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    mockDb.organizationMembership.findMany.mockResolvedValue([membership("tech-1", "dispatcher")]);
    await expect(
      service().createCrewGroup({ orgId: "org-1", actor: dispatcher, name: "Roofing crew", memberUserIds: ["tech-1"] })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("assignCrewToJob", () => {
  beforeEach(() => {
    mockDb.job.findFirst.mockResolvedValue(jobRow());
    mockDb.jobAssignment.findMany.mockResolvedValue([]);
    mockDb.jobCrewAssignment.findFirst.mockResolvedValue(null);
    mockDb.jobCrewAssignment.create.mockResolvedValue({ id: "crew-assignment-1" });
  });

  it("assigns every group member as one unit with the group lead leading", async () => {
    mockDb.crewGroup.findFirst.mockResolvedValue({
      ...groupRow(),
      members: [{ userId: "tech-1" }, { userId: "tech-2" }],
    });

    const result = await service().assignCrewToJob({
      orgId: "org-1",
      actor: dispatcher,
      jobId: "job-1",
      crewGroupId: "crew-1",
    });

    expect(jobsStub.addAssignment).toHaveBeenCalledTimes(2);
    expect(jobsStub.addAssignment).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({ userId: "tech-1", assignmentRole: "lead", isLead: true })
    );
    expect(jobsStub.addAssignment).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({ userId: "tech-2", assignmentRole: "technician", isLead: false })
    );
    expect(mockDb.jobCrewAssignment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: "org-1",
        jobId: "job-1",
        crewGroupId: "crew-1",
        assignmentIds: ["assignment-tech-1", "assignment-tech-2"],
        // Incarnation snapshot, index-aligned with assignmentIds.
        assignmentAssignedAts: [now, now],
      }),
    });
    expect(result).toMatchObject({ crewGroupId: "crew-1", crewAssignmentId: "crew-assignment-1", leadUserId: "tech-1" });
    expect(mockDb.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ eventType: "job.crew_assigned", entityId: "job-1" }),
    });
    // One canonical CrewAssigned event for the crew-level fact, keyed to
    // this assignment incarnation so a re-assignment after removal is a
    // new event, not a dedupe into this one.
    expect(result.athenaEvent).toEqual({ type: "CrewAssigned", id: "event-crew-1" });
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockPublish).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        type: "CrewAssigned",
        version: "1.0.0",
        entity: { type: "job", id: "job-1" },
        actor: { type: "user", id: "dispatcher-1" },
        idempotencyKey: "job:job-1:crew-assigned:crew-assignment-1:v1",
        payload: expect.objectContaining({
          jobId: "job-1",
          crewGroupId: "crew-1",
          crewGroupName: "Framing crew",
          crewAssignmentId: "crew-assignment-1",
          leadUserId: "tech-1",
        }),
      })
    );
  });

  it("publishes CrewAssigned for an ad-hoc set with a member-assignment hash key", async () => {
    const result = await service().assignCrewToJob({
      orgId: "org-1",
      actor: dispatcher,
      jobId: "job-1",
      technicianIds: ["tech-1", "tech-2"],
    });
    expect(result.athenaEvent).toEqual({ type: "CrewAssigned", id: "event-crew-1" });
    expect(mockPublish).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "CrewAssigned",
        idempotencyKey: expect.stringMatching(/^job:job-1:crew-assigned:[0-9a-f]{32}:v1$/),
        payload: expect.objectContaining({ crewGroupId: null, crewGroupName: null, crewAssignmentId: null }),
      })
    );
  });

  it("publishes a new CrewAssigned event when a declined ad-hoc member is re-assigned", async () => {
    // Regression: addAssignment reactivates a declined row in place —
    // same assignment id, refreshed assignedAt. Hashing assignment ids
    // alone reproduced the original idempotency key, so the event repo
    // returned the stale first event and subscribers never saw the
    // re-assignment. The key must include each member's incarnation
    // timestamp.
    const input = { orgId: "org-1", actor: dispatcher, jobId: "job-1", technicianIds: ["tech-1", "tech-2"] };
    await service().assignCrewToJob(input);
    const firstKey = mockPublish.mock.calls[0][0].idempotencyKey;

    // tech-1 declined; tech-2 is still actively assigned, unchanged.
    // Re-assigning the same ad-hoc crew reactivates tech-1's row under
    // the same id with a fresh assignedAt.
    const reactivatedAt = new Date(now.getTime() + 60 * 60 * 1000);
    mockDb.jobAssignment.findMany.mockResolvedValue([
      { id: "assignment-tech-2", userId: "tech-2", isLead: false, assignedAt: now, user: user("tech-2") },
    ]);
    jobsStub.addAssignment.mockResolvedValue({
      id: "assignment-tech-1",
      userId: "tech-1",
      isLead: true,
      assignedAt: reactivatedAt.toISOString(),
    });

    const result = await service().assignCrewToJob(input);

    expect(result.members).toContainEqual(
      expect.objectContaining({ userId: "tech-1", assignmentId: "assignment-tech-1", outcome: "assigned" })
    );
    expect(mockPublish).toHaveBeenCalledTimes(2);
    expect(mockPublish.mock.calls[1][0].idempotencyKey).toMatch(/^job:job-1:crew-assigned:[0-9a-f]{32}:v1$/);
    expect(mockPublish.mock.calls[1][0].idempotencyKey).not.toBe(firstKey);
  });

  it("dedupes an unchanged ad-hoc retry to the same CrewAssigned key", async () => {
    // The counterpart of the decline regression: re-assigning the
    // identical still-active set (same assignment ids, same
    // assignedAts) is a genuine retry and must keep the original key so
    // the event repo dedupes it instead of notifying twice.
    const input = { orgId: "org-1", actor: dispatcher, jobId: "job-1", technicianIds: ["tech-1", "tech-2"] };
    await service().assignCrewToJob(input);
    const firstKey = mockPublish.mock.calls[0][0].idempotencyKey;

    mockDb.jobAssignment.findMany.mockResolvedValue([
      { id: "assignment-tech-1", userId: "tech-1", isLead: true, assignedAt: now, user: user("tech-1") },
      { id: "assignment-tech-2", userId: "tech-2", isLead: false, assignedAt: now, user: user("tech-2") },
    ]);
    jobsStub.addAssignment.mockClear();

    const result = await service().assignCrewToJob(input);

    expect(jobsStub.addAssignment).not.toHaveBeenCalled();
    expect(result.members.every((member) => member.outcome === "already_assigned")).toBe(true);
    expect(mockPublish).toHaveBeenCalledTimes(2);
    expect(mockPublish.mock.calls[1][0].idempotencyKey).toBe(firstKey);
  });

  it("keys a re-assigned crew group to its new crew-assignment row, not the removed one", async () => {
    // Crew removal only stamps removedAt; re-assigning creates a fresh
    // job_crew_assignments row with a new id, so the crew-group key is
    // already incarnation-scoped and needs no timestamp.
    mockDb.crewGroup.findFirst.mockResolvedValue({
      ...groupRow(),
      members: [{ userId: "tech-1" }, { userId: "tech-2" }],
    });
    mockDb.jobCrewAssignment.create
      .mockResolvedValueOnce({ id: "crew-assignment-1" })
      .mockResolvedValueOnce({ id: "crew-assignment-2" });
    const input = { orgId: "org-1", actor: dispatcher, jobId: "job-1", crewGroupId: "crew-1" };

    await service().assignCrewToJob(input);
    await service().assignCrewToJob(input);

    expect(mockPublish.mock.calls[0][0].idempotencyKey).toBe("job:job-1:crew-assigned:crew-assignment-1:v1");
    expect(mockPublish.mock.calls[1][0].idempotencyKey).toBe("job:job-1:crew-assigned:crew-assignment-2:v1");
  });

  it("keeps the assignment and returns no event ref when CrewAssigned publishing fails", async () => {
    // Plain-path posture matches JobsService.publishJobEvent; the Athena
    // transactional wrapper is what turns this failure into a rollback.
    mockPublish.mockRejectedValue(new Error("event store unavailable"));
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await service().assignCrewToJob({
        orgId: "org-1",
        actor: dispatcher,
        jobId: "job-1",
        technicianIds: ["tech-1"],
      });
      expect(result.members).toHaveLength(1);
      expect(result.athenaEvent).toBeUndefined();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("skips members already actively assigned instead of duplicating them", async () => {
    mockDb.crewGroup.findFirst.mockResolvedValue({
      ...groupRow(),
      members: [{ userId: "tech-1" }, { userId: "tech-2" }],
    });
    mockDb.jobAssignment.findMany.mockResolvedValue([
      { id: "assignment-existing", userId: "tech-2", isLead: false, user: user("tech-2") },
    ]);

    const result = await service().assignCrewToJob({
      orgId: "org-1",
      actor: dispatcher,
      jobId: "job-1",
      crewGroupId: "crew-1",
    });

    expect(jobsStub.addAssignment).toHaveBeenCalledTimes(1);
    expect(result.members).toContainEqual(
      expect.objectContaining({ userId: "tech-2", outcome: "already_assigned", assignmentId: "assignment-existing" })
    );
    // The snapshot holds only rows this call created, so crew removal can
    // never remove the individually-added assignment.
    expect(mockDb.jobCrewAssignment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ assignmentIds: ["assignment-tech-1"] }),
    });
  });

  it("refuses both/neither crew selectors, empty groups, and repeat crew assignment", async () => {
    await expect(
      service().assignCrewToJob({ orgId: "org-1", actor: dispatcher, jobId: "job-1" })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      service().assignCrewToJob({
        orgId: "org-1",
        actor: dispatcher,
        jobId: "job-1",
        crewGroupId: "crew-1",
        technicianIds: ["tech-1"],
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    mockDb.crewGroup.findFirst.mockResolvedValue({ ...groupRow(), members: [] });
    await expect(
      service().assignCrewToJob({ orgId: "org-1", actor: dispatcher, jobId: "job-1", crewGroupId: "crew-1" })
    ).rejects.toMatchObject({ statusCode: 409, message: "Crew group has no active members" });

    mockDb.crewGroup.findFirst.mockResolvedValue({ ...groupRow(), members: [{ userId: "tech-1" }] });
    mockDb.jobCrewAssignment.findFirst.mockResolvedValue({ id: "crew-assignment-1" });
    await expect(
      service().assignCrewToJob({ orgId: "org-1", actor: dispatcher, jobId: "job-1", crewGroupId: "crew-1" })
    ).rejects.toMatchObject({ statusCode: 409, message: "Crew already assigned to this job" });
    expect(jobsStub.addAssignment).not.toHaveBeenCalled();
  });

  it("404s a cross-org job or group without leaking existence", async () => {
    mockDb.job.findFirst.mockResolvedValue(null);
    await expect(
      service().assignCrewToJob({ orgId: "org-1", actor: dispatcher, jobId: "job-other", technicianIds: ["tech-1"] })
    ).rejects.toMatchObject({ statusCode: 404 });

    mockDb.job.findFirst.mockResolvedValue(jobRow());
    mockDb.crewGroup.findFirst.mockResolvedValue(null);
    await expect(
      service().assignCrewToJob({ orgId: "org-1", actor: dispatcher, jobId: "job-1", crewGroupId: "crew-other" })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses an explicit lead that differs from the job's existing lead", async () => {
    mockDb.jobAssignment.findMany.mockResolvedValue([
      { id: "assignment-lead", userId: "tech-9", isLead: true, user: user("tech-9") },
    ]);
    await expect(
      service().assignCrewToJob({
        orgId: "org-1",
        actor: dispatcher,
        jobId: "job-1",
        technicianIds: ["tech-1", "tech-2"],
        leadUserId: "tech-1",
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(jobsStub.addAssignment).not.toHaveBeenCalled();
  });

  it("assigns an ad-hoc set with no crew row and first member leading", async () => {
    const result = await service().assignCrewToJob({
      orgId: "org-1",
      actor: dispatcher,
      jobId: "job-1",
      technicianIds: ["tech-2", "tech-1", "tech-2"],
    });
    expect(result.crewGroupId).toBeNull();
    expect(result.crewAssignmentId).toBeNull();
    expect(result.leadUserId).toBe("tech-2");
    expect(mockDb.jobCrewAssignment.create).not.toHaveBeenCalled();
  });

  it("processes members in sorted userId order so concurrent crews cannot deadlock on schedule locks", async () => {
    // addAssignment takes a per-technician advisory lock; two crews with
    // the same technicians in opposite orders must acquire them in the
    // same (sorted) order. Lead designation and result order still
    // follow the caller's member order.
    const result = await service().assignCrewToJob({
      orgId: "org-1",
      actor: dispatcher,
      jobId: "job-1",
      technicianIds: ["tech-2", "tech-1"],
    });
    expect(jobsStub.addAssignment.mock.calls.map((call) => (call[1] as { userId: string }).userId)).toEqual([
      "tech-1",
      "tech-2",
    ]);
    expect(result.leadUserId).toBe("tech-2");
    expect(result.members.map((member) => member.userId)).toEqual(["tech-2", "tech-1"]);
    expect(result.members[0].isLead).toBe(true);
  });

  it("propagates a member conflict so the transaction assigns nobody", async () => {
    jobsStub.addAssignment
      .mockResolvedValueOnce({ id: "assignment-tech-1", userId: "tech-1", isLead: true, assignedAt: now.toISOString() })
      .mockRejectedValueOnce(Object.assign(new Error("Schedule conflict detected"), { statusCode: 409 }));
    await expect(
      service().assignCrewToJob({
        orgId: "org-1",
        actor: dispatcher,
        jobId: "job-1",
        technicianIds: ["tech-1", "tech-2"],
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockDb.activityEvent.create).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });
});

describe("removeCrewFromJob", () => {
  it("removes only the snapshotted assignments and marks the crew row removed", async () => {
    mockDb.jobCrewAssignment.findFirst.mockResolvedValue({
      id: "crew-assignment-1",
      orgId: "org-1",
      jobId: "job-1",
      crewGroupId: "crew-1",
      assignedById: "dispatcher-1",
      assignedAt: now,
      removedAt: null,
      assignmentIds: ["assignment-tech-1", "assignment-gone"],
      assignmentAssignedAts: [now, now],
      crewGroup: { name: "Framing crew" },
      job: jobRow(),
    });
    mockDb.jobAssignment.findFirst
      .mockResolvedValueOnce({ id: "assignment-tech-1", assignedAt: now })
      .mockResolvedValueOnce(null);
    mockDb.jobCrewAssignment.update.mockResolvedValue({
      id: "crew-assignment-1",
      jobId: "job-1",
      crewGroupId: "crew-1",
      assignedById: "dispatcher-1",
      assignedAt: now,
      removedAt: now,
      assignmentIds: ["assignment-tech-1", "assignment-gone"],
      crewGroup: { name: "Framing crew" },
    });

    const result = await service().removeCrewFromJob("crew-assignment-1", { orgId: "org-1", actor: dispatcher });

    expect(jobsStub.removeAssignment).toHaveBeenCalledTimes(1);
    expect(jobsStub.removeAssignment).toHaveBeenCalledWith("job-1", "assignment-tech-1", expect.anything());
    expect(result.removedAt).not.toBeNull();
    expect(mockDb.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ eventType: "job.crew_removed" }),
    });
  });

  it("preserves an assignment reactivated after decline under the same id", async () => {
    // Decline -> individual reactivation reuses the assignment id with a
    // fresh assignedAt. The crew snapshot still names that id, but the
    // live row is a newer incarnation the crew does not own: crew
    // removal must remove only the still-owned incarnation.
    const reactivatedAt = new Date(now.getTime() + 60 * 60 * 1000);
    mockDb.jobCrewAssignment.findFirst.mockResolvedValue({
      id: "crew-assignment-1",
      orgId: "org-1",
      jobId: "job-1",
      crewGroupId: "crew-1",
      assignedById: "dispatcher-1",
      assignedAt: now,
      removedAt: null,
      assignmentIds: ["assignment-tech-1", "assignment-tech-2"],
      assignmentAssignedAts: [now, now],
      crewGroup: { name: "Framing crew" },
      job: jobRow(),
    });
    mockDb.jobAssignment.findFirst
      .mockResolvedValueOnce({ id: "assignment-tech-1", assignedAt: now, declinedAt: null })
      .mockResolvedValueOnce({ id: "assignment-tech-2", assignedAt: reactivatedAt, declinedAt: null });
    mockDb.jobCrewAssignment.update.mockResolvedValue({
      id: "crew-assignment-1",
      jobId: "job-1",
      crewGroupId: "crew-1",
      assignedById: "dispatcher-1",
      assignedAt: now,
      removedAt: now,
      assignmentIds: ["assignment-tech-1", "assignment-tech-2"],
      crewGroup: { name: "Framing crew" },
    });

    await service().removeCrewFromJob("crew-assignment-1", { orgId: "org-1", actor: dispatcher });

    expect(jobsStub.removeAssignment).toHaveBeenCalledTimes(1);
    expect(jobsStub.removeAssignment).toHaveBeenCalledWith("job-1", "assignment-tech-1", expect.anything());
    expect(jobsStub.removeAssignment).not.toHaveBeenCalledWith("job-1", "assignment-tech-2", expect.anything());
  });
});

describe("membership management", () => {
  it("removing the lead clears the group lead", async () => {
    mockDb.crewGroup.findFirst
      .mockResolvedValueOnce(groupRow())
      .mockResolvedValueOnce(groupRow({ leadUserId: null, members: [memberRow("tech-2")] }));
    mockDb.crewGroupMember.update.mockResolvedValue({});
    mockDb.crewGroup.update.mockResolvedValue({});

    const result = await service().removeCrewMember("crew-1", { orgId: "org-1", actor: dispatcher, userId: "tech-1" });

    expect(mockDb.crewGroup.update).toHaveBeenCalledWith({ where: { id: "crew-1" }, data: { leadUserId: null } });
    expect(result.leadUserId).toBeNull();
  });

  it("refuses adding an existing member", async () => {
    mockDb.crewGroup.findFirst.mockResolvedValue(groupRow());
    await expect(
      service().addCrewMember("crew-1", { orgId: "org-1", actor: dispatcher, userId: "tech-1" })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("assignCrewToSiteVisit", () => {
  const visitRow = {
    id: "visit-1",
    projectId: "project-1",
    scheduledAt: now,
    project: { id: "project-1", orgId: "org-1", name: "Garage addition" },
  };
  const input = { orgId: "org-1", actor: dispatcher, siteVisitId: "visit-1", crewGroupId: "crew-1" };

  beforeEach(() => {
    mockDb.siteVisit.findFirst.mockResolvedValue(visitRow);
    mockDb.siteVisitCrewAssignment.findFirst.mockResolvedValue(null);
    mockDb.crewGroup.findFirst.mockResolvedValue({
      ...groupRow(),
      members: [{ userId: "tech-1" }, { userId: "tech-2" }],
    });
    mockDb.siteVisitCrewAssignment.create.mockImplementation(async ({ data }: never) => ({
      id: "visit-crew-1",
      assignedAt: now,
      removedAt: null,
      ...(data as object),
      crewGroup: { name: "Framing crew", leadUserId: "tech-2" },
    }));
  });

  it("assigns the named crew as one unit, snapshotting members with resolved display data", async () => {
    const result = await service().assignCrewToSiteVisit(input);

    // Visit org scope comes through the project join (site visits have
    // no org_id of their own).
    expect(mockDb.siteVisit.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "visit-1", project: { orgId: "org-1" } } })
    );
    expect(mockDb.siteVisitCrewAssignment.create).toHaveBeenCalledWith({
      data: {
        orgId: "org-1",
        siteVisitId: "visit-1",
        crewGroupId: "crew-1",
        assignedById: "dispatcher-1",
        memberUserIds: ["tech-1", "tech-2"],
        leadUserId: "tech-1",
      },
      include: { crewGroup: true },
    });
    expect(result).toMatchObject({
      id: "visit-crew-1",
      siteVisitId: "visit-1",
      crewGroupId: "crew-1",
      crewGroupName: "Framing crew",
      removedAt: null,
    });
    expect(result.members).toEqual([
      { userId: "tech-1", name: "User tech-1", email: "tech-1@example.com", role: "technician", isLead: true },
      { userId: "tech-2", name: "User tech-2", email: "tech-2@example.com", role: "technician", isLead: false },
    ]);
    expect(mockDb.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ eventType: "site_visit.crew_assigned", entityType: "project", entityId: "project-1" }),
    });
    // No job assignment primitive is composed for a site visit.
    expect(jobsStub.addAssignment).not.toHaveBeenCalled();
  });

  it("404s a cross-org visit or group without leaking existence", async () => {
    mockDb.siteVisit.findFirst.mockResolvedValue(null);
    await expect(service().assignCrewToSiteVisit(input)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockDb.siteVisitCrewAssignment.create).not.toHaveBeenCalled();

    mockDb.siteVisit.findFirst.mockResolvedValue(visitRow);
    mockDb.crewGroup.findFirst.mockResolvedValue(null);
    await expect(service().assignCrewToSiteVisit(input)).rejects.toMatchObject({ statusCode: 404 });

    mockDb.crewGroup.findFirst.mockResolvedValue({ ...groupRow(), isActive: false, members: [{ userId: "tech-1" }] });
    await expect(service().assignCrewToSiteVisit(input)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses an empty group, a repeat assignment, and non-assignable members", async () => {
    mockDb.crewGroup.findFirst.mockResolvedValue({ ...groupRow(), members: [] });
    await expect(service().assignCrewToSiteVisit(input)).rejects.toMatchObject({
      statusCode: 409,
      message: "Crew group has no active members",
    });

    mockDb.crewGroup.findFirst.mockResolvedValue({ ...groupRow(), members: [{ userId: "tech-1" }] });
    mockDb.siteVisitCrewAssignment.findFirst.mockResolvedValue({ id: "visit-crew-1" });
    await expect(service().assignCrewToSiteVisit(input)).rejects.toMatchObject({
      statusCode: 409,
      message: "Crew already assigned to this site visit",
    });
    expect(mockDb.siteVisitCrewAssignment.create).not.toHaveBeenCalled();

    // All-or-nothing: a member who is no longer assignable crew refuses
    // the whole assignment before any row is created.
    mockDb.siteVisitCrewAssignment.findFirst.mockResolvedValue(null);
    mockDb.organizationMembership.findMany.mockResolvedValue([membership("tech-1", "dispatcher")]);
    await expect(service().assignCrewToSiteVisit(input)).rejects.toMatchObject({ statusCode: 409 });
    expect(mockDb.siteVisitCrewAssignment.create).not.toHaveBeenCalled();
  });

  it("maps a concurrent duplicate (unique active index) to 409", async () => {
    mockDb.siteVisitCrewAssignment.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    await expect(service().assignCrewToSiteVisit(input)).rejects.toMatchObject({
      statusCode: 409,
      message: "Crew already assigned to this site visit",
    });
    expect(mockDb.activityEvent.create).not.toHaveBeenCalled();
  });

  it("lists active assignments for a visit and 404s a cross-org visit", async () => {
    mockDb.siteVisitCrewAssignment.findMany.mockResolvedValue([
      {
        id: "visit-crew-1",
        siteVisitId: "visit-1",
        crewGroupId: "crew-1",
        assignedById: "dispatcher-1",
        assignedAt: now,
        removedAt: null,
        memberUserIds: ["tech-1", "tech-2"],
        leadUserId: "tech-1",
        // Live group lead changed to tech-2 after assignment; the DTO
        // must keep the snapshotted lead.
        crewGroup: { name: "Framing crew", leadUserId: "tech-2" },
      },
    ]);
    const result = await service().listSiteVisitCrewAssignments("visit-1", "org-1", dispatcher);
    expect(mockDb.siteVisitCrewAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orgId: "org-1", siteVisitId: "visit-1", removedAt: null } })
    );
    expect(result[0].members).toEqual([
      { userId: "tech-1", name: "User tech-1", email: "tech-1@example.com", role: "technician", isLead: true },
      { userId: "tech-2", name: "User tech-2", email: "tech-2@example.com", role: "technician", isLead: false },
    ]);

    mockDb.siteVisit.findFirst.mockResolvedValue(null);
    await expect(service().listSiteVisitCrewAssignments("visit-other", "org-1", dispatcher)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("removes a crew from a site visit and 404s an unknown or cross-org assignment", async () => {
    mockDb.siteVisitCrewAssignment.findFirst.mockResolvedValue({
      id: "visit-crew-1",
      orgId: "org-1",
      siteVisitId: "visit-1",
      crewGroupId: "crew-1",
      assignedById: "dispatcher-1",
      assignedAt: now,
      removedAt: null,
      memberUserIds: ["tech-1", "tech-2"],
      leadUserId: "tech-1",
      crewGroup: { name: "Framing crew", leadUserId: null },
      siteVisit: visitRow,
    });
    mockDb.siteVisitCrewAssignment.update.mockResolvedValue({
      id: "visit-crew-1",
      siteVisitId: "visit-1",
      crewGroupId: "crew-1",
      assignedById: "dispatcher-1",
      assignedAt: now,
      removedAt: now,
      memberUserIds: ["tech-1", "tech-2"],
      leadUserId: "tech-1",
      crewGroup: { name: "Framing crew", leadUserId: null },
    });

    const result = await service().removeCrewFromSiteVisit("visit-crew-1", { orgId: "org-1", actor: dispatcher });
    expect(result.removedAt).not.toBeNull();
    expect(result.members.map((member) => member.userId)).toEqual(["tech-1", "tech-2"]);
    expect(mockDb.activityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ eventType: "site_visit.crew_removed", entityId: "project-1" }),
    });

    mockDb.siteVisitCrewAssignment.findFirst.mockResolvedValue(null);
    await expect(
      service().removeCrewFromSiteVisit("visit-crew-other", { orgId: "org-1", actor: dispatcher })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("keeps the snapshotted lead after the group lead is changed or removed", async () => {
    // Assigned when tech-1 led the crew; the group lead was then
    // changed to tech-2 and later removed from the group entirely
    // (removeCrewMember clears CrewGroup.leadUserId). Neither edit
    // rewrites the assignment's lead in assignedSiteVisits.
    const assignment = {
      id: "visit-crew-1",
      siteVisitId: "visit-1",
      assignedAt: now,
      memberUserIds: ["tech-1", "tech-2"],
      leadUserId: "tech-1",
      siteVisit: { projectId: "project-1", scheduledAt: now, project: { name: "Garage addition" } },
    };
    for (const liveLeadUserId of ["tech-2", null]) {
      mockDb.crewGroup.findFirst.mockResolvedValue(
        groupRow({ leadUserId: liveLeadUserId, siteVisitAssignments: [assignment] })
      );
      const group = await service().getCrewGroup("crew-1", "org-1", dispatcher);
      expect(group.assignedSiteVisits[0].members.map((member) => [member.userId, member.isLead])).toEqual([
        ["tech-1", true],
        ["tech-2", false],
      ]);
    }
  });

  it("snapshots a null lead when the group lead is not an active member", async () => {
    mockDb.crewGroup.findFirst.mockResolvedValue({
      ...groupRow({ leadUserId: "tech-9" }),
      members: [{ userId: "tech-1" }, { userId: "tech-2" }],
    });
    const result = await service().assignCrewToSiteVisit(input);
    expect(mockDb.siteVisitCrewAssignment.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ leadUserId: null }) })
    );
    expect(result.members.every((member) => !member.isLead)).toBe(true);
  });
});
