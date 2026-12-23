const mockDb = {
  project: { findFirst: jest.fn() },
  estimate: { findFirst: jest.fn() },
  assembly: { findFirst: jest.fn() },
  projectTakeoff: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  projectTakeoffRevision: { create: jest.fn() },
  projectTakeoffApplication: { create: jest.fn() },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
};

const mockAddLineItem = jest.fn();

jest.mock("../db/client", () => ({ prisma: mockDb, basePrisma: {} }));
jest.mock("../db/requestSession", () => ({
  runInDatabaseTransaction: jest.fn((_client: unknown, operation: () => unknown) => operation()),
}));
jest.mock("../modules/estimate-engine/service", () => ({
  EstimateEngineService: jest.fn().mockImplementation(() => ({ addLineItem: mockAddLineItem })),
}));

import { ProjectTakeoffService } from "../modules/project-takeoff/service";
import { calculateTakeoffRevision } from "../modules/project-takeoff/calculation";

const now = new Date("2026-12-22T12:00:00.000Z");
const actor = { orgId: "org-1", userId: "user-1" };
const projectId = "project-1";
const takeoffId = "takeoff-1";
const assemblyId = "assembly-1";
const estimateId = "estimate-1";

function storedLines() {
  const calculated = calculateTakeoffRevision([
    {
      key: "kitchen-floor",
      label: "Kitchen floor",
      method: "area_rect",
      inputs: { lengthFt: 12, widthFt: 10 },
      assemblyId,
    },
  ]);
  if (!calculated.ok) throw new Error("fixture failed");
  return calculated.lines;
}

function takeoffRow(overrides: Record<string, unknown> = {}) {
  return {
    id: takeoffId,
    orgId: "org-1",
    projectId,
    name: "Kitchen takeoff",
    status: "reviewed",
    currentRevision: 1,
    createdById: "user-1",
    createdAt: now,
    updatedAt: now,
    revisions: [
      {
        id: "revision-1",
        revision: 1,
        lines: storedLines(),
        note: null,
        createdById: "user-1",
        createdAt: now,
      },
    ],
    applications: [],
    ...overrides,
  };
}

describe("S065 ProjectTakeoffService", () => {
  const service = new ProjectTakeoffService();

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb.project.findFirst.mockResolvedValue({ id: projectId });
    mockDb.assembly.findFirst.mockResolvedValue({ id: assemblyId, unitOfMeasure: "SF" });
    mockDb.estimate.findFirst.mockResolvedValue({ id: estimateId });
  });

  it("creates revision 1 with server-calculated quantities, scoped to the org project", async () => {
    mockDb.projectTakeoff.create.mockResolvedValue({ id: takeoffId });
    mockDb.projectTakeoffRevision.create.mockResolvedValue({ id: "revision-1" });
    mockDb.projectTakeoff.findFirst.mockResolvedValue(takeoffRow({ status: "draft" }));

    const takeoff = await service.create(actor, projectId, {
      name: "Kitchen takeoff",
      lines: [
        {
          key: "kitchen-floor",
          label: "Kitchen floor",
          method: "area_rect",
          inputs: { lengthFt: 12, widthFt: 10 },
          assemblyId,
        },
      ],
    });

    expect(mockDb.project.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: projectId, orgId: "org-1" } }),
    );
    const revisionData = mockDb.projectTakeoffRevision.create.mock.calls[0][0].data;
    expect(revisionData.revision).toBe(1);
    expect(revisionData.lines[0].quantity).toBe(120);
    expect(revisionData.lines[0].formula).toBe("12 ft × 10 ft = 120 SF");
    expect(takeoff.status).toBe("draft");
  });

  it("rejects a takeoff for a foreign-org project and an unmapped-family assembly", async () => {
    mockDb.project.findFirst.mockResolvedValue(null);
    await expect(
      service.create(actor, projectId, {
        name: "Nope",
        lines: [{ key: "a", label: "A", method: "count", inputs: { quantity: 1 } }],
      }),
    ).rejects.toMatchObject({ statusCode: 404 });

    mockDb.project.findFirst.mockResolvedValue({ id: projectId });
    mockDb.assembly.findFirst.mockResolvedValue({ id: assemblyId, unitOfMeasure: "LF" });
    await expect(
      service.create(actor, projectId, {
        name: "Mismatch",
        lines: [
          {
            key: "floor",
            label: "Floor",
            method: "area_rect",
            inputs: { lengthFt: 10, widthFt: 10 },
            assemblyId,
          },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mockDb.projectTakeoff.create).not.toHaveBeenCalled();
  });

  it("editing appends a new revision and returns the takeoff to draft", async () => {
    mockDb.projectTakeoff.findFirst
      .mockResolvedValueOnce({ ...takeoffRow(), revisions: undefined, applications: undefined })
      .mockResolvedValueOnce({ currentRevision: 1 })
      .mockResolvedValueOnce(
        takeoffRow({
          status: "draft",
          currentRevision: 2,
          revisions: [
            ...takeoffRow().revisions,
            {
              id: "revision-2",
              revision: 2,
              lines: storedLines(),
              note: "Re-measured",
              createdById: "user-1",
              createdAt: now,
            },
          ],
        }),
      );
    mockDb.projectTakeoffRevision.create.mockResolvedValue({ id: "revision-2" });
    mockDb.projectTakeoff.update.mockResolvedValue({});

    const takeoff = await service.addRevision(actor, projectId, takeoffId, {
      lines: [
        {
          key: "kitchen-floor",
          label: "Kitchen floor",
          method: "area_rect",
          inputs: { lengthFt: 12, widthFt: 10 },
          assemblyId,
        },
      ],
      note: "Re-measured",
    });

    expect(mockDb.projectTakeoffRevision.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ revision: 2 }) }),
    );
    expect(mockDb.projectTakeoff.update).toHaveBeenCalledWith({
      where: { id: takeoffId },
      data: { currentRevision: 2, status: "draft" },
    });
    expect(takeoff.revisions.map((revision) => revision.revision)).toEqual([1, 2]);
  });

  it("refuses to apply a draft takeoff — review is required first", async () => {
    mockDb.projectTakeoff.findFirst.mockResolvedValue(takeoffRow({ status: "draft" }));
    await expect(service.applyToEstimate(actor, projectId, takeoffId, { estimateId })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(mockAddLineItem).not.toHaveBeenCalled();
  });

  it("applies a reviewed revision through the Estimate Engine with provenance", async () => {
    mockDb.projectTakeoff.findFirst.mockResolvedValue(takeoffRow());
    mockAddLineItem.mockResolvedValue({ id: "line-item-1" });
    mockDb.projectTakeoffApplication.create.mockResolvedValue({ id: "application-1", createdAt: now });

    const application = await service.applyToEstimate(actor, projectId, takeoffId, { estimateId });

    expect(mockAddLineItem).toHaveBeenCalledWith({
      estimateId,
      orgId: "org-1",
      assemblyId,
      quantity: 120,
      description: "Kitchen floor",
      sourceKey: `takeoff:${takeoffId}:r1:kitchen-floor`,
    });
    expect(application.lineResults[0]).toMatchObject({
      lineKey: "kitchen-floor",
      takeoffQuantity: 120,
      takeoffUnit: "SF",
      assemblyQuantity: 120,
      assemblyUnit: "SF",
      estimateLineItemId: "line-item-1",
    });
    expect(mockDb.projectTakeoffApplication.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ revision: 1, estimateId, appliedById: "user-1" }),
      }),
    );
  });

  it("converts area units through the measurement contract (SF takeoff to SQ assembly)", async () => {
    mockDb.projectTakeoff.findFirst.mockResolvedValue(takeoffRow());
    mockDb.assembly.findFirst.mockResolvedValue({ id: assemblyId, unitOfMeasure: "SQ" });
    mockAddLineItem.mockResolvedValue({ id: "line-item-1" });
    mockDb.projectTakeoffApplication.create.mockResolvedValue({ id: "application-1", createdAt: now });

    await service.applyToEstimate(actor, projectId, takeoffId, { estimateId });
    expect(mockAddLineItem).toHaveBeenCalledWith(expect.objectContaining({ quantity: 1.2 }));
  });

  it("is idempotent for the same revision and estimate", async () => {
    mockDb.projectTakeoff.findFirst.mockResolvedValue(
      takeoffRow({
        applications: [
          {
            id: "application-1",
            takeoffId,
            revision: 1,
            estimateId,
            lineResults: [],
            appliedById: "user-1",
            createdAt: now,
          },
        ],
      }),
    );
    const application = await service.applyToEstimate(actor, projectId, takeoffId, { estimateId });
    expect(application.id).toBe("application-1");
    expect(mockAddLineItem).not.toHaveBeenCalled();
  });

  it("refuses a foreign-org estimate and drifted stored quantities", async () => {
    mockDb.projectTakeoff.findFirst.mockResolvedValue(takeoffRow());
    mockDb.estimate.findFirst.mockResolvedValue(null);
    await expect(service.applyToEstimate(actor, projectId, takeoffId, { estimateId })).rejects.toMatchObject({
      statusCode: 404,
    });

    mockDb.estimate.findFirst.mockResolvedValue({ id: estimateId });
    const drifted = takeoffRow();
    drifted.revisions[0].lines = storedLines().map((line) => ({ ...line, quantity: 999 }));
    mockDb.projectTakeoff.findFirst.mockResolvedValue(drifted);
    await expect(service.applyToEstimate(actor, projectId, takeoffId, { estimateId })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(mockAddLineItem).not.toHaveBeenCalled();
  });
});
