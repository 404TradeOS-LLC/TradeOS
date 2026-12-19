import { Request, Response } from "express";

const mockPrisma = {
  project: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  customer: {
    findFirst: jest.fn(),
  },
  // getById also loads per-change-order billed/remaining amounts through
  // InvoicesService (Option A ledger preview data).
  changeOrder: {
    findMany: jest.fn(),
  },
  changeOrderBilling: {
    groupBy: jest.fn(),
  },
  projectFile: {
    create: jest.fn(),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
const recordActivityMock = jest.fn();
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({ record: recordActivityMock })),
}));

import { projectFilesController, projectsController } from "../backend/controllers/projects.controller";

function mockReqRes(orgId: string, id: string) {
  const req = {
    orgId,
    params: { id },
    auth: { userId: "user-1", orgId, role: "dispatcher", canonicalRole: "dispatcher" },
  } as unknown as Request;
  const res = { json: jest.fn() } as unknown as Response;
  return { req, res };
}

describe("projectsController.list", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  function mockListReqRes(orgId: string, query: Record<string, unknown> = {}) {
    const req = {
      orgId,
      params: {},
      query,
      auth: { userId: "user-1", orgId, role: "dispatcher", canonicalRole: "dispatcher" },
    } as unknown as Request;
    const res = { json: jest.fn() } as unknown as Response;
    return { req, res };
  }

  it("bounds the existence read with take: limit when ?limit= is given", async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: "project-1", orgId: "org-1", status: "lead" }]);

    const { req, res } = mockListReqRes("org-1", { limit: "1" });
    await projectsController.list(req, res);

    expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orgId: "org-1" }, take: 1 }),
    );
    expect((res.json as jest.Mock).mock.calls[0][0]).toHaveLength(1);
  });

  it("returns every project when no limit is given (backward compatible)", async () => {
    mockPrisma.project.findMany.mockResolvedValue([
      { id: "project-1", orgId: "org-1", status: "lead" },
      { id: "project-2", orgId: "org-1", status: "lead" },
    ]);

    const { req, res } = mockListReqRes("org-1");
    await projectsController.list(req, res);

    const call = (mockPrisma.project.findMany as jest.Mock).mock.calls[0][0];
    expect(call).not.toHaveProperty("take");
    expect((res.json as jest.Mock).mock.calls[0][0]).toHaveLength(2);
  });

  it("rejects an out-of-range limit", async () => {
    const { req, res } = mockListReqRes("org-1", { limit: "0" });
    await expect(projectsController.list(req, res)).rejects.toThrow();
    expect(mockPrisma.project.findMany).not.toHaveBeenCalled();
  });
});

describe("projectsController.getById", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("normalizes Decimal fields on nested estimates to numbers", async () => {
    // Prisma serializes Decimal fields (e.g. totalPrice) as Decimal-like
    // objects whose JSON form is a string, not a plain number — a raw
    // passthrough of the Prisma row would break any consumer calling
    // `.toFixed()` on them. This guards the fix in projects.controller.ts.
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      customer: null,
      estimates: [
        {
          id: "estimate-1",
          orgId: "org-1",
          projectId: "project-1",
          version: 1,
          status: "draft",
          overheadPct: "10.00",
          profitPct: "20.00",
          targetMarginPct: null,
          subtotalCost: "100.00",
          totalPrice: "132.00",
        },
      ],
    });

    const { req, res } = mockReqRes("org-1", "project-1");
    mockPrisma.changeOrder.findMany.mockResolvedValue([]);
    mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([]);
    await projectsController.getById(req, res);

    const payload = (res.json as jest.Mock).mock.calls[0][0];
    expect(typeof payload.estimates[0].totalPrice).toBe("number");
    expect(payload.estimates[0].totalPrice).toBe(132);
    expect(typeof payload.estimates[0].subtotalCost).toBe("number");
  });
});


describe("projectsController customer association and scope persistence", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("persists selected customer, site address and plain-language scope in the authenticated organization", async () => {
    const body = {
      name: "Deck repair",
      customerId: "22222222-2222-4222-8222-222222222222",
      siteAddress: "12 Main St",
      simpleScope: "Replace rotted deck boards",
    };
    mockPrisma.project.create.mockResolvedValue({ id: "project-1", orgId: "org-1", ...body, status: "lead" });
    mockPrisma.customer.findFirst.mockResolvedValue({ id: body.customerId, orgId: "org-1" });
    recordActivityMock.mockResolvedValue({});
    const { req, res } = mockReqRes("org-1", "project-1");
    req.body = body;
    res.status = jest.fn().mockReturnValue(res);

    await projectsController.create(req, res);

    expect(mockPrisma.project.create).toHaveBeenCalledWith({ data: { ...body, orgId: "org-1" } });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: body.customerId, siteAddress: body.siteAddress, simpleScope: body.simpleScope })
    );
  });

  it("scopes project update and persists changed site address and scope", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.project.update.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      siteAddress: "14 Main St",
      simpleScope: "Add stairs",
    });
    const { req, res } = mockReqRes("org-1", "project-1");
    req.body = { siteAddress: "14 Main St", simpleScope: "Add stairs" };

    await projectsController.update(req, res);

    expect(mockPrisma.project.findFirst).toHaveBeenCalledWith({ where: { id: "project-1", orgId: "org-1" } });
    expect(mockPrisma.project.update).toHaveBeenCalledWith({ where: { id: "project-1" }, data: req.body });
  });

  it("links a same-organization customer on update after verifying it exists", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.customer.findFirst.mockResolvedValue({ id: "22222222-2222-4222-8222-222222222222", orgId: "org-1" });
    mockPrisma.project.update.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      customerId: "22222222-2222-4222-8222-222222222222",
    });
    const { req, res } = mockReqRes("org-1", "project-1");
    req.body = { customerId: "22222222-2222-4222-8222-222222222222" };

    await projectsController.update(req, res);

    expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith({
      where: { id: "22222222-2222-4222-8222-222222222222", orgId: "org-1", deletedAt: null },
    });
    expect(mockPrisma.project.update).toHaveBeenCalledWith({
      where: { id: "project-1" },
      data: { customerId: "22222222-2222-4222-8222-222222222222" },
    });
  });

  it("unlinks the customer when customerId is null, without a customer lookup", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.project.update.mockResolvedValue({ id: "project-1", orgId: "org-1", customerId: null });
    const { req, res } = mockReqRes("org-1", "project-1");
    req.body = { customerId: null };

    await projectsController.update(req, res);

    expect(mockPrisma.customer.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).toHaveBeenCalledWith({
      where: { id: "project-1" },
      data: { customerId: null },
    });
  });

  it("refuses to link a missing or foreign-organization customer without mutating", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.customer.findFirst.mockResolvedValue(null);
    const { req } = mockReqRes("org-1", "project-1");
    req.body = { customerId: "33333333-3333-4333-8333-333333333333" };

    await expect(projectsController.update(req, { json: jest.fn() } as unknown as Response)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith({
      where: { id: "33333333-3333-4333-8333-333333333333", orgId: "org-1", deletedAt: null },
    });
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("refuses to create a project linked to a missing or foreign-organization customer", async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(null);
    const { req, res } = mockReqRes("org-1", "project-1");
    req.body = { name: "Deck repair", customerId: "33333333-3333-4333-8333-333333333333" };
    res.status = jest.fn().mockReturnValue(res);

    await expect(projectsController.create(req, res)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.project.create).not.toHaveBeenCalled();
  });

  it("denies foreign-organization project updates without mutating", async () => {
    mockPrisma.project.findFirst.mockResolvedValue(null);
    const { req } = mockReqRes("org-1", "foreign-project");
    req.body = { simpleScope: "Foreign work" };

    await expect(projectsController.update(req, { json: jest.fn() } as unknown as Response)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("rejects a whitespace-only project name on create instead of persisting a blank name", async () => {
    const { req, res } = mockReqRes("org-1", "project-1");
    req.body = { name: "   " };
    res.status = jest.fn().mockReturnValue(res);

    await expect(projectsController.create(req, res)).rejects.toThrow("Too small");
    expect(mockPrisma.project.create).not.toHaveBeenCalled();
  });

  it("rejects a whitespace-only project name on update", async () => {
    const { req } = mockReqRes("org-1", "project-1");
    req.body = { name: "   " };

    await expect(projectsController.update(req, { json: jest.fn() } as unknown as Response)).rejects.toThrow(
      "Too small"
    );
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });
});

describe("projectsController.updateStatus", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("completes an awarded project directly (paid-invoice demo projects stuck at Awarded)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1", status: "awarded" });
    mockPrisma.project.update.mockResolvedValue({ id: "project-1", orgId: "org-1", status: "completed" });
    recordActivityMock.mockResolvedValue(undefined);
    const { req, res } = mockReqRes("org-1", "project-1");
    req.body = { status: "completed" };

    await projectsController.updateStatus(req, res);

    expect(mockPrisma.project.update).toHaveBeenCalledWith({
      where: { id: "project-1" },
      data: { status: "completed" },
    });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: "project-1", status: "completed" }));
  });

  it("still rejects a genuinely invalid transition with 409 and no mutation", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1", status: "lead" });
    const { req, res } = mockReqRes("org-1", "project-1");
    req.body = { status: "completed" };

    await expect(projectsController.updateStatus(req, res)).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });
});


describe("projectFilesController.create storage containment (audit finding 9)", () => {
  const projectId = "11111111-1111-4111-8111-111111111111";
  const otherProjectId = "22222222-2222-4222-8222-222222222222";
  const storagePath = `${projectId}/33333333-3333-4333-8333-333333333333-photo.jpg`;
  const fileUrl = `https://example.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`;

  function fileReqRes(body: Record<string, unknown>) {
    const { req, res } = mockReqRes("org-1", projectId);
    req.body = body;
    (res as unknown as { status: jest.Mock }).status = jest.fn().mockReturnValue(res);
    return { req, res };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.project.findFirst.mockResolvedValue({ id: projectId, orgId: "org-1" });
    mockPrisma.projectFile.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "file-1",
      ...data,
    }));
    recordActivityMock.mockResolvedValue(undefined);
  });

  it("accepts the generated project-file path with its matching storage URL", async () => {
    const { req, res } = fileReqRes({ fileType: "photo", fileName: "photo.jpg", fileUrl, storagePath });
    await projectFilesController.create(req, res);
    expect(mockPrisma.projectFile.create).toHaveBeenCalledWith({
      data: { projectId, fileType: "photo", fileName: "photo.jpg", fileUrl, storagePath },
    });
  });

  it("rejects a storagePath belonging to another project", async () => {
    const crossPath = `${otherProjectId}/33333333-3333-4333-8333-333333333333-photo.jpg`;
    const { req, res } = fileReqRes({
      fileType: "photo",
      fileName: "photo.jpg",
      fileUrl: `https://example.supabase.co/storage/v1/object/authenticated/project-files/${crossPath}`,
      storagePath: crossPath,
    });
    await expect(projectFilesController.create(req, res)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockPrisma.projectFile.create).not.toHaveBeenCalled();
  });

  it("rejects arbitrary and traversal storagePaths", async () => {
    for (const badPath of ["organizations/org-1/brand-assets/logoUrl-x", `${projectId}/../secret`, `${projectId}/photo.jpg`]) {
      const { req, res } = fileReqRes({ fileType: "photo", fileName: "photo.jpg", fileUrl, storagePath: badPath });
      await expect(projectFilesController.create(req, res)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(mockPrisma.projectFile.create).not.toHaveBeenCalled();
  });

  it("rejects a stored fileUrl that is not the matching storage object URL", async () => {
    for (const badUrl of [
      "https://evil.example/phish",
      `https://example.supabase.co/storage/v1/object/authenticated/other-bucket/${storagePath}`,
      `https://example.supabase.co/storage/v1/object/authenticated/project-files/${otherProjectId}/x.jpg`,
      `http://example.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`,
    ]) {
      const { req, res } = fileReqRes({ fileType: "photo", fileName: "photo.jpg", fileUrl: badUrl, storagePath });
      await expect(projectFilesController.create(req, res)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(mockPrisma.projectFile.create).not.toHaveBeenCalled();
  });

  it("rejects metadata without a storagePath (no stored-URL injection via legacy shape)", async () => {
    const { req, res } = fileReqRes({ fileType: "photo", fileName: "photo.jpg", fileUrl: "https://evil.example/phish" });
    await expect(projectFilesController.create(req, res)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockPrisma.projectFile.create).not.toHaveBeenCalled();
  });
});
