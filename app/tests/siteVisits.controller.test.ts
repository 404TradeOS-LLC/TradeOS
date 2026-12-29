import { Request, Response } from "express";

const mockPrisma = {
  activityEvent: {
    create: jest.fn(),
  },
  project: {
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  siteVisit: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));

import { siteVisitsController } from "../backend/controllers/projects.controller";

function mockReqRes(orgId: string, params: Record<string, string>, body: unknown = {}) {
  const req = {
    orgId,
    params,
    body,
    auth: {
      userId: "user-1",
      orgId,
      role: "owner",
      email: "owner@tradeos.test",
    },
  } as unknown as Request;
  const res = { status: jest.fn(), json: jest.fn() } as unknown as Response;
  (res.status as jest.Mock).mockReturnValue(res);
  return { req, res };
}

describe("siteVisitsController.create", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.siteVisit.create.mockImplementation(({ data }) => Promise.resolve({ id: "visit-1", ...data }));
    mockPrisma.activityEvent.create.mockImplementation(({ data }) =>
      Promise.resolve({
        id: "activity-1",
        createdAt: new Date("2026-07-05T12:00:00.000Z"),
        ...data,
      })
    );
  });

  it("classifies the project's scope and persists the full IntakeResult against the site visit", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      name: "Smith Residence",
      simpleScope: "Build a 16x20 treated deck with stairs.",
      jobType: null,
      siteAddress: "123 Main St",
      status: "lead",
    });

    const { req, res } = mockReqRes("org-1", { id: "project-1" }, {});
    await siteVisitsController.create(req, res);

    expect(mockPrisma.siteVisit.create).toHaveBeenCalledTimes(1);
    const data = mockPrisma.siteVisit.create.mock.calls[0][0].data;

    expect(data.confidenceScore).toBe(data.intakeResultJson.confidenceScore.score);
    expect(Array.isArray(data.aiQuestionsJson)).toBe(true);
    expect(data.aiQuestionsJson.length).toBeGreaterThan(0);
    expect(Array.isArray(data.missingInfoJson)).toBe(true);
    expect(typeof data.missingInfoJson[0]).toBe("string");
    expect(data.missingInfoJson).toEqual(data.intakeResultJson.missingInformation.map((item: { reason: string }) => item.reason));
    expect(data.capturedAt).toBeInstanceOf(Date);
    expect(data.intakeResultJson).toMatchObject({
      trade: "Deck",
      projectType: "Outdoor Structure",
      category: "Exterior Improvements",
    });
    expect(data.intakeResultJson.missingInformation[0]).toHaveProperty("field");
    expect(data.intakeResultJson.missingInformation[0]).toHaveProperty("importance");
  });

  it("sets the project's jobType from the classified trade and advances status from lead", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      name: "Smith Residence",
      simpleScope: "Build a 16x20 treated deck with stairs.",
      jobType: null,
      siteAddress: "123 Main St",
      status: "lead",
    });

    const { req, res } = mockReqRes("org-1", { id: "project-1" }, {});
    await siteVisitsController.create(req, res);

    expect(mockPrisma.project.update).toHaveBeenCalledWith({
      where: { id: "project-1" },
      data: { jobType: "Deck", status: "estimating" },
    });
  });

  it("does not overwrite an already-set jobType, but still advances status from lead", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      name: "Smith Residence",
      simpleScope: "Build a 16x20 treated deck with stairs.",
      jobType: "Custom Deck Work",
      siteAddress: "123 Main St",
      status: "lead",
    });

    const { req, res } = mockReqRes("org-1", { id: "project-1" }, {});
    await siteVisitsController.create(req, res);

    expect(mockPrisma.project.update).toHaveBeenCalledWith({
      where: { id: "project-1" },
      data: { status: "estimating" },
    });
  });

  it("classifies from notes/transcript when the project has no simpleScope", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      name: "Jones Residence",
      simpleScope: null,
      jobType: null,
      siteAddress: null,
      status: "lead",
    });

    const { req, res } = mockReqRes("org-1", { id: "project-1" }, { notes: "Replace a 32 square architectural shingle roof." });
    await siteVisitsController.create(req, res);

    const data = mockPrisma.siteVisit.create.mock.calls[0][0].data;
    expect(data.intakeResultJson.trade).toBe("Roofing");
  });

  it("schedules a future visit without advancing the lead or fabricating intake analysis", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      name: "Thompson Residence",
      simpleScope: "Paint the whole home interior.",
      jobType: null,
      siteAddress: "123 Main St",
      status: "lead",
    });
    const scheduledAt = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString();

    const { req, res } = mockReqRes("org-1", { id: "project-1" }, {
      scheduledAt,
      notes: "Gate code confirmed with homeowner.",
    });
    await siteVisitsController.create(req, res);

    const data = mockPrisma.siteVisit.create.mock.calls[0][0].data;
    expect(data.scheduledAt.toISOString()).toBe(scheduledAt);
    expect(data.capturedAt).toBeNull();
    expect(data.aiQuestionsJson).toBeUndefined();
    expect(data.missingInfoJson).toBeUndefined();
    expect(data.confidenceScore).toBeUndefined();
    expect(data.intakeResultJson).toBeUndefined();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
    expect(mockPrisma.activityEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: "site_visit.scheduled", title: "Site visit scheduled" }),
    }));
  });

it("reuses the saved visit on a capture retry with the same captureRequestKey", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1", orgId: "org-1", name: "Lee Residence",
      simpleScope: "Kitchen remodel.", jobType: "Kitchen Remodel",
      siteAddress: null, status: "estimating",
    });
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-saved",
      projectId: "project-1",
      jobId: null,
      notes: "Custom cabinets confirmed on-site.",
      transcript: null,
      detailsJson: { punchList: ["Confirm cabinet count"], captureRequestKey: "capture-key-123" },
      measurementsJson: null,
      confidenceScore: 80,
    });
    mockPrisma.siteVisit.update.mockImplementation(({ data }) => Promise.resolve({ id: "visit-saved", ...data }));

    const { req, res } = mockReqRes("org-1", { id: "project-1" }, {
      complete: true,
      notes: "Custom cabinets confirmed on-site.",
      detailsJson: { punchList: ["Confirm cabinet count"], captureRequestKey: "capture-key-123" },
    });
    await siteVisitsController.create(req, res);

    // No duplicate visit, no second captured activity — the retry updates
    // and returns the already-saved visit.
    expect(mockPrisma.siteVisit.create).not.toHaveBeenCalled();
    expect(mockPrisma.activityEvent.create).not.toHaveBeenCalled();
    expect(mockPrisma.siteVisit.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        projectId: "project-1",
        detailsJson: { path: ["captureRequestKey"], equals: "capture-key-123" },
      }),
    }));
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: "visit-saved" }));
  });

  it("rejects departure before arrival", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1", orgId: "org-1", name: "Smith Residence", simpleScope: null,
      jobType: null, siteAddress: null, status: "lead",
    });
    const { req, res } = mockReqRes("org-1", { id: "project-1" }, {
      detailsJson: {
        arrivalAt: "2026-12-15T15:00:00.000Z",
        departureAt: "2026-12-15T14:00:00.000Z",
      },
    });

    await expect(siteVisitsController.create(req, res)).rejects.toThrow();
    expect(mockPrisma.siteVisit.create).not.toHaveBeenCalled();
  });

  it("does not touch project.jobType/status when the scope is unrecognized", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      name: "Doe Residence",
      simpleScope: "Need someone to take a look at some general property work.",
      jobType: null,
      siteAddress: null,
      status: "lead",
    });

    const { req, res } = mockReqRes("org-1", { id: "project-1" }, {});
    await siteVisitsController.create(req, res);

    const data = mockPrisma.siteVisit.create.mock.calls[0][0].data;
    expect(data.intakeResultJson.trade).toBeNull();
    expect(mockPrisma.project.update).toHaveBeenCalledWith({
      where: { id: "project-1" },
      data: { status: "estimating" },
    });
  });
});

describe("siteVisitsController.update", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.siteVisit.update.mockImplementation(({ data }) => Promise.resolve({ id: "visit-1", ...data }));
  });

  it("re-classifies using merged notes/transcript and persists the refreshed IntakeResult", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      notes: null,
      transcript: null,
      measurementsJson: null,
      project: { simpleScope: "Kitchen remodel.", jobType: "Kitchen Remodel", siteAddress: null, name: "Lee Residence", orgId: "org-1" },
    });

    const { req, res } = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, { notes: "Custom cabinets and new countertops confirmed on-site." });
    await siteVisitsController.update(req, res);

    expect(mockPrisma.siteVisit.update).toHaveBeenCalledTimes(1);
    const data = mockPrisma.siteVisit.update.mock.calls[0][0].data;
    expect(data.intakeResultJson.trade).toBe("Kitchen Remodel");
    expect(data.intakeResultJson.missingInformation.map((m: { field: string }) => m.field)).not.toContain("cabinet scope");
    expect(data.confidenceScore).toBe(data.intakeResultJson.confidenceScore.score);
  });

  it("does not mutate the project (update never touches jobType/status)", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      notes: "Build a 16x20 treated deck with stairs.",
      transcript: null,
      measurementsJson: null,
      project: { simpleScope: null, jobType: null, siteAddress: null, name: "Lee Residence", orgId: "org-1" },
    });

    const { req, res } = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, {});
    await siteVisitsController.update(req, res);

    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("reschedules and clears a future visit without replacing intake analysis", async () => {
    const original = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const moved = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      projectId: "project-1",
      scheduledAt: original,
      notes: "Prep notes",
      transcript: null,
      detailsJson: null,
      measurementsJson: null,
      project: { simpleScope: "Kitchen remodel.", jobType: null, siteAddress: null, name: "Lee Residence", orgId: "org-1" },
    });

    const movedReq = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, { scheduledAt: moved.toISOString() });
    await siteVisitsController.update(movedReq.req, movedReq.res);
    let data = mockPrisma.siteVisit.update.mock.calls[0][0].data;
    expect(data.scheduledAt.toISOString()).toBe(moved.toISOString());
    expect(data).not.toHaveProperty("intakeResultJson");
    expect(mockPrisma.siteVisit.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: "visit-1", projectId: "project-1", project: { orgId: "org-1" } }),
    }));

    jest.clearAllMocks();
    mockPrisma.siteVisit.update.mockImplementation(({ data }) => Promise.resolve({ id: "visit-1", ...data }));
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1", projectId: "project-1", scheduledAt: moved, notes: "Prep notes", transcript: null,
      detailsJson: null, measurementsJson: null,
      project: { simpleScope: "Kitchen remodel.", jobType: null, siteAddress: null, name: "Lee Residence", orgId: "org-1" },
    });
    const clearReq = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, { scheduledAt: null });
    await siteVisitsController.update(clearReq.req, clearReq.res);
    data = mockPrisma.siteVisit.update.mock.calls[0][0].data;
    expect(data.scheduledAt).toBeNull();
  });

  it("capturing a scheduled visit advances the lead and emits the captured milestone", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      projectId: "project-1",
      scheduledAt: new Date(Date.now() - 60_000),
      notes: "Prep notes",
      transcript: null,
      detailsJson: null,
      measurementsJson: null,
      project: { simpleScope: "Kitchen remodel.", jobType: null, siteAddress: null, name: "Lee Residence", orgId: "org-1", status: "lead" },
    });
    const { req, res } = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, {
      notes: "Custom cabinets confirmed on-site.",
      detailsJson: { arrivalAt: new Date().toISOString() },
    });
    await siteVisitsController.update(req, res);

    expect(mockPrisma.project.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "project-1" },
      data: expect.objectContaining({ status: "estimating" }),
    }));
    expect(mockPrisma.activityEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: "site_visit.created", title: "Site visit captured" }),
    }));
  });

  it("notes-only explicit Finish Visit completes a future scheduled visit early", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      projectId: "project-1",
      scheduledAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      capturedAt: null,
      notes: "Prep notes",
      transcript: null,
      detailsJson: null,
      measurementsJson: null,
      confidenceScore: null,
      intakeResultJson: null,
      project: { simpleScope: "Kitchen remodel.", jobType: null, siteAddress: null, name: "Lee Residence", orgId: "org-1", status: "lead" },
    });
    const { req, res } = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, {
      complete: true,
      notes: "Custom cabinets confirmed on-site.",
    });
    await siteVisitsController.update(req, res);

    const data = mockPrisma.siteVisit.update.mock.calls[0][0].data;
    expect(data.capturedAt).toBeInstanceOf(Date);
    expect(data.intakeResultJson.trade).toBe("Kitchen Remodel");
    expect(mockPrisma.project.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "project-1" },
      data: expect.objectContaining({ status: "estimating" }),
    }));
    expect(mockPrisma.activityEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: "site_visit.created", title: "Site visit captured" }),
    }));
  });

  it("prep-notes edit without explicit completion leaves an overdue visit pending", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      projectId: "project-1",
      scheduledAt: new Date(Date.now() - 60_000),
      capturedAt: null,
      notes: "Prep notes",
      transcript: null,
      detailsJson: null,
      measurementsJson: null,
      confidenceScore: null,
      intakeResultJson: null,
      project: { simpleScope: "Kitchen remodel.", jobType: null, siteAddress: null, name: "Lee Residence", orgId: "org-1", status: "lead" },
    });
    const { req, res } = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, {
      notes: "Updated prep notes: bring ladder.",
    });
    await siteVisitsController.update(req, res);

    const data = mockPrisma.siteVisit.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("capturedAt");
    expect(data).not.toHaveProperty("intakeResultJson");
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
    expect(mockPrisma.activityEvent.create).not.toHaveBeenCalled();
  });

it("capture completion preserves schedule prep notes and merges stored details/measurements", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      projectId: "project-1",
      scheduledAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      capturedAt: null,
      notes: "Prep: gate code confirmed, bring ladder.",
      transcript: null,
      detailsJson: { customerNotes: "Dog in yard", gps: "39.46, -87.41", safetyNotes: ["Steep rear access"] },
      measurementsJson: null,
      confidenceScore: null,
      intakeResultJson: null,
      project: { simpleScope: "Kitchen remodel.", jobType: null, siteAddress: null, name: "Lee Residence", orgId: "org-1", status: "lead" },
    });
    const { req, res } = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, {
      complete: true,
      notes: "Custom cabinets confirmed on-site.",
      detailsJson: { punchList: ["Confirm cabinet count"], materialsNeeded: [] },
    });
    await siteVisitsController.update(req, res);

    const data = mockPrisma.siteVisit.update.mock.calls[0][0].data;
    expect(data.notes).toBe("Custom cabinets confirmed on-site.");
    // Prep notes survive in detailsJson; fields the simplified form no
    // longer sends stay readable; measurements are not erased.
    expect(data.detailsJson.prepNotes).toBe("Prep: gate code confirmed, bring ladder.");
    expect(data.detailsJson.customerNotes).toBe("Dog in yard");
    expect(data.detailsJson.gps).toBe("39.46, -87.41");
    expect(data.detailsJson.safetyNotes).toEqual(["Steep rear access"]);
    expect(data.detailsJson.punchList).toEqual(["Confirm cabinet count"]);
  });

  it("photo linking unions photoFileIds without dropping earlier links or details", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      projectId: "project-1",
      scheduledAt: null,
      capturedAt: new Date(),
      notes: "Scope notes.",
      transcript: null,
      detailsJson: { prepNotes: "Prep", photoFileIds: ["11111111-1111-4111-8111-111111111111"] },
      measurementsJson: { squareFeet: 1400 },
      confidenceScore: 80,
      intakeResultJson: { trade: "Kitchen Remodel" },
      project: { simpleScope: "Kitchen remodel.", jobType: "Kitchen Remodel", siteAddress: null, name: "Lee Residence", orgId: "org-1", status: "estimating" },
    });
    const { req, res } = mockReqRes("org-1", { id: "project-1", siteVisitId: "visit-1" }, {
      detailsJson: { photoFileIds: ["22222222-2222-4222-8222-222222222222", "11111111-1111-4111-8111-111111111111"] },
    });
    await siteVisitsController.update(req, res);

    const data = mockPrisma.siteVisit.update.mock.calls[0][0].data;
    expect(data.detailsJson.photoFileIds).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ]);
    expect(data.detailsJson.prepNotes).toBe("Prep");
    expect(data.notes).toBe("Scope notes.");
    // An edit that omits measurements does not erase the stored ones.
    expect(data.measurementsJson).toEqual({ squareFeet: 1400 });
  });

  it("returns 404 when the visit belongs to another project or tenant scope", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue(null);
    const { req, res } = mockReqRes("org-2", { id: "project-foreign", siteVisitId: "visit-1" }, {
      scheduledAt: new Date(Date.now() + 60_000).toISOString(),
    });

    await expect(siteVisitsController.update(req, res)).rejects.toThrow("Site visit visit-1 not found");
    expect(mockPrisma.siteVisit.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: "visit-1", projectId: "project-foreign", project: { orgId: "org-2" } }),
    }));
    expect(mockPrisma.siteVisit.update).not.toHaveBeenCalled();
  });
});

describe("siteVisitsController.listByOrganization", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  function listReqRes(query: Record<string, string>) {
    const { req, res } = mockReqRes("org-1", {});
    (req as unknown as { query: Record<string, string> }).query = query;
    return { req, res };
  }

  it("returns scheduled visits in the inclusive window, org-scoped, with project/job context (#1401)", async () => {
    mockPrisma.siteVisit.findMany.mockResolvedValue([
      {
        id: "visit-1",
        projectId: "project-1",
        jobId: "job-1",
        scheduledAt: new Date("2026-12-23T15:00:00.000Z"),
        capturedAt: null,
        project: { id: "project-1", name: "Smith Residence", status: "lead", customer: { name: "Smith" } },
        job: { id: "job-1", title: "Deck build" },
      },
    ]);
    const { req, res } = listReqRes({
      limit: "100",
      scheduledFrom: "2026-12-21T05:00:00.000Z",
      scheduledTo: "2026-12-28T04:59:59.999Z",
    });

    await siteVisitsController.listByOrganization(req, res);

    expect(mockPrisma.siteVisit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          project: { orgId: "org-1" },
          scheduledAt: {
            not: null,
            gte: new Date("2026-12-21T05:00:00.000Z"),
            lte: new Date("2026-12-28T04:59:59.999Z"),
          },
        },
        orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
        take: 100,
      })
    );
    expect(res.json).toHaveBeenCalledWith([
      {
        id: "visit-1",
        projectId: "project-1",
        jobId: "job-1",
        scheduledAt: "2026-12-23T15:00:00.000Z",
        capturedAt: null,
        projectName: "Smith Residence",
        projectStatus: "lead",
        customerName: "Smith",
        jobTitle: "Deck build",
      },
    ]);
  });

  it("defaults to a bounded scheduled-only feed without a window", async () => {
    mockPrisma.siteVisit.findMany.mockResolvedValue([]);
    const { req, res } = listReqRes({});

    await siteVisitsController.listByOrganization(req, res);

    expect(mockPrisma.siteVisit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { project: { orgId: "org-1" }, scheduledAt: { not: null } },
        take: 100,
      })
    );
    expect(res.json).toHaveBeenCalledWith([]);
  });

  it("rejects an inverted scheduled window", async () => {
    const { req, res } = listReqRes({
      scheduledFrom: "2026-12-28T05:00:00.000Z",
      scheduledTo: "2026-12-21T05:00:00.000Z",
    });

    await expect(siteVisitsController.listByOrganization(req, res)).rejects.toThrow(
      "scheduledTo must be at or after scheduledFrom"
    );
    expect(mockPrisma.siteVisit.findMany).not.toHaveBeenCalled();
  });
});
