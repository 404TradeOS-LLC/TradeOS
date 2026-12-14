import { crewGroupsController } from "../backend/controllers/crewGroups.controller";
import { CrewGroupsService } from "../modules/crew-groups/service";

jest.mock("../modules/crew-groups/service", () => ({
  CrewGroupsService: jest.fn().mockImplementation(() => ({
    listCrewGroups: jest.fn(),
    getCrewGroup: jest.fn(),
    createCrewGroup: jest.fn(),
    updateCrewGroup: jest.fn(),
    addCrewMember: jest.fn(),
    removeCrewMember: jest.fn(),
    assignCrewToJob: jest.fn(),
    listJobCrewAssignments: jest.fn(),
    removeCrewFromJob: jest.fn(),
    assignCrewToSiteVisit: jest.fn(),
    listSiteVisitCrewAssignments: jest.fn(),
    removeCrewFromSiteVisit: jest.fn(),
  })),
}));

const serviceInstance = (CrewGroupsService as jest.Mock).mock.results[0].value as Record<string, jest.Mock>;

const CREW_ID = "11111111-1111-4111-8111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";
const TECH_ID = "33333333-3333-4333-8333-333333333333";
const VISIT_ID = "44444444-4444-4444-8444-444444444444";

function requestFor(role: string | null, overrides: Record<string, unknown> = {}) {
  return {
    ...(role === null ? {} : { auth: { userId: "user-1", orgId: "org-1", role } }),
    orgId: "org-1",
    params: { crewGroupId: CREW_ID, jobId: JOB_ID, userId: TECH_ID, jobCrewAssignmentId: CREW_ID, siteVisitId: VISIT_ID, siteVisitCrewAssignmentId: CREW_ID },
    query: {},
    body: {},
    ...overrides,
  } as never;
}

function response() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn(), send: jest.fn(), setHeader: jest.fn() };
}

describe("crew groups controller authorization", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("denies unauthenticated calls with 401 before the service layer", async () => {
    await expect(crewGroupsController.listCrewGroups(requestFor(null), response() as never)).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      crewGroupsController.createCrewGroup(requestFor(null, { body: { name: "Framing crew" } }), response() as never)
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      crewGroupsController.assignCrewToJob(requestFor(null, { body: { jobId: JOB_ID, crewGroupId: CREW_ID } }), response() as never)
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(serviceInstance.listCrewGroups).not.toHaveBeenCalled();
    expect(serviceInstance.createCrewGroup).not.toHaveBeenCalled();
    await expect(
      crewGroupsController.assignCrewToSiteVisit(
        requestFor(null, { body: { siteVisitId: VISIT_ID, crewGroupId: CREW_ID } }),
        response() as never
      )
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(serviceInstance.assignCrewToJob).not.toHaveBeenCalled();
    expect(serviceInstance.assignCrewToSiteVisit).not.toHaveBeenCalled();
  });

  it("denies technicians and viewers (no dispatch.manage) with 403", async () => {
    for (const role of ["technician", "viewer"]) {
      await expect(crewGroupsController.listCrewGroups(requestFor(role), response() as never)).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        crewGroupsController.assignCrewToJob(requestFor(role, { body: { jobId: JOB_ID, crewGroupId: CREW_ID } }), response() as never)
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(crewGroupsController.removeCrewFromJob(requestFor(role), response() as never)).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        crewGroupsController.assignCrewToSiteVisit(
          requestFor(role, { body: { siteVisitId: VISIT_ID, crewGroupId: CREW_ID } }),
          response() as never
        )
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        crewGroupsController.listSiteVisitCrewAssignments(requestFor(role), response() as never)
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        crewGroupsController.removeCrewFromSiteVisit(requestFor(role), response() as never)
      ).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(serviceInstance.assignCrewToJob).not.toHaveBeenCalled();
    expect(serviceInstance.assignCrewToSiteVisit).not.toHaveBeenCalled();
  });

  it("allows dispatchers and passes org-scoped input to the service", async () => {
    serviceInstance.assignCrewToJob.mockResolvedValue({ jobId: JOB_ID, athenaEvent: { type: "CrewAssigned", id: "event-1" } });
    const res = response();
    await crewGroupsController.assignCrewToJob(
      requestFor("dispatcher", { body: { jobId: JOB_ID, crewGroupId: CREW_ID } }),
      res as never
    );
    expect(serviceInstance.assignCrewToJob).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: "org-1", jobId: JOB_ID, crewGroupId: CREW_ID })
    );
    expect(res.status).toHaveBeenCalledWith(201);
    // The canonical-event reference is for Athena tool results; the HTTP
    // contract stays the assignment DTO alone.
    expect(res.json).toHaveBeenCalledWith({ jobId: JOB_ID });
  });

  it("rejects assign-crew bodies with both or neither selector at validation", async () => {
    await expect(
      crewGroupsController.assignCrewToJob(
        requestFor("dispatcher", { body: { jobId: JOB_ID, crewGroupId: CREW_ID, technicianIds: [TECH_ID] } }),
        response() as never
      )
    ).rejects.toThrow();
    await expect(
      crewGroupsController.assignCrewToJob(requestFor("dispatcher", { body: { jobId: JOB_ID } }), response() as never)
    ).rejects.toThrow();
    expect(serviceInstance.assignCrewToJob).not.toHaveBeenCalled();
  });
});

describe("crew assignment to a site visit controller", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("allows dispatchers and passes org-scoped input to the service", async () => {
    serviceInstance.assignCrewToSiteVisit.mockResolvedValue({ id: CREW_ID, siteVisitId: VISIT_ID });
    const res = response();
    await crewGroupsController.assignCrewToSiteVisit(
      requestFor("dispatcher", { body: { siteVisitId: VISIT_ID, crewGroupId: CREW_ID } }),
      res as never
    );
    expect(serviceInstance.assignCrewToSiteVisit).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: "org-1", siteVisitId: VISIT_ID, crewGroupId: CREW_ID })
    );
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ id: CREW_ID, siteVisitId: VISIT_ID });
  });

  it("rejects non-UUID site visit / crew group ids at validation", async () => {
    await expect(
      crewGroupsController.assignCrewToSiteVisit(
        requestFor("dispatcher", { body: { siteVisitId: "not-a-uuid", crewGroupId: CREW_ID } }),
        response() as never
      )
    ).rejects.toThrow();
    await expect(
      crewGroupsController.assignCrewToSiteVisit(
        requestFor("dispatcher", { body: { siteVisitId: VISIT_ID } }),
        response() as never
      )
    ).rejects.toThrow();
    expect(serviceInstance.assignCrewToSiteVisit).not.toHaveBeenCalled();
  });

  it("lists and removes site visit crew assignments for dispatchers", async () => {
    serviceInstance.listSiteVisitCrewAssignments.mockResolvedValue([]);
    serviceInstance.removeCrewFromSiteVisit.mockResolvedValue({ id: CREW_ID, removedAt: "2026-12-14T12:00:00.000Z" });
    await crewGroupsController.listSiteVisitCrewAssignments(requestFor("dispatcher"), response() as never);
    expect(serviceInstance.listSiteVisitCrewAssignments).toHaveBeenCalledWith(
      VISIT_ID,
      "org-1",
      expect.objectContaining({ role: "dispatcher" })
    );
    await crewGroupsController.removeCrewFromSiteVisit(requestFor("dispatcher"), response() as never);
    expect(serviceInstance.removeCrewFromSiteVisit).toHaveBeenCalledWith(
      CREW_ID,
      expect.objectContaining({ orgId: "org-1" })
    );
  });
});
