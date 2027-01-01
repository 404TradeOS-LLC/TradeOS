const mockPrisma = {
  project: {
    findFirst: jest.fn(),
  },
  estimate: {
    findFirst: jest.fn(),
  },
  changeOrder: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    aggregate: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  changeOrderLineItem: {
    findFirst: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
  },
  costItem: {
    findFirst: jest.fn(),
  },
};

const transaction = {
  $executeRaw: jest.fn().mockResolvedValue(0),
  changeOrder: {
    aggregate: jest.fn(),
    create: jest.fn(),
  },
  changeOrderLineItem: {
    create: jest.fn(),
  },
};

const basePrisma = {
  $transaction: jest.fn((operation: (client: typeof transaction) => unknown) => operation(transaction)),
};

const mockCostDatabase = {
  getUnitCost: jest.fn(),
};

const mockActivityTimeline = {
  record: jest.fn(),
};

jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma }));
jest.mock("../modules/cost-database/service", () => ({
  CostDatabaseService: jest.fn().mockImplementation(() => mockCostDatabase),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => mockActivityTimeline),
}));

import { ChangeOrdersService } from "../modules/change-orders/service";

describe("ChangeOrdersService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("serializes project-scoped numbering before assigning the next change-order number", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.findFirst.mockResolvedValue({ id: "estimate-1", projectId: "project-1", orgId: "org-1" });
    transaction.changeOrder.aggregate.mockResolvedValue({ _max: { coNumber: 3 } });
    transaction.changeOrder.create.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      coNumber: 4,
      description: "Scope bump",
      status: "draft",
      amount: 0,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.create({
      orgId: "org-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      description: "Scope bump",
    });

    expect(changeOrder.coNumber).toBe(4);
    expect(basePrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.$executeRaw).toHaveBeenCalledTimes(1);
    expect(transaction.changeOrder.aggregate).toHaveBeenCalledWith({
      where: { projectId: "project-1" },
      _max: { coNumber: true },
    });
    expect(transaction.changeOrder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ projectId: "project-1", coNumber: 4 }),
    });
    expect(mockPrisma.changeOrder.aggregate).not.toHaveBeenCalled();
    expect(mockPrisma.changeOrder.create).not.toHaveBeenCalled();
  });

  it("creates a change order with a price as a single 1 x amount line item (beta: 1 x $65.00)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    transaction.changeOrder.aggregate.mockResolvedValue({ _max: { coNumber: 0 } });
    transaction.changeOrder.create.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Replace storm-door closer (labor only)",
      status: "draft",
      amount: 65,
    });
    transaction.changeOrderLineItem.create.mockResolvedValue({
      id: "co-li-1",
      changeOrderId: "co-1",
      costItemId: null,
      description: "Replace storm-door closer (labor only)",
      quantity: 1,
      unitCost: 65,
      lineCost: 65,
      sortOrder: 1,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.create({
      orgId: "org-1",
      projectId: "project-1",
      description: "Replace storm-door closer (labor only)",
      amount: 65,
    });

    expect(changeOrder.amount).toBe(65);
    expect(transaction.changeOrder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ projectId: "project-1", coNumber: 1, amount: 65 }),
    });
    expect(transaction.changeOrderLineItem.create).toHaveBeenCalledWith({
      data: {
        changeOrderId: "co-1",
        costItemId: null,
        description: "Replace storm-door closer (labor only)",
        quantity: 1,
        unitCost: 65,
        lineCost: 65,
        sortOrder: 1,
      },
    });
  });

  it("creates an unpriced change order at $0 with no line item when no amount is given", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    transaction.changeOrder.aggregate.mockResolvedValue({ _max: { coNumber: 0 } });
    transaction.changeOrder.create.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Scope bump",
      status: "draft",
      amount: 0,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.create({
      orgId: "org-1",
      projectId: "project-1",
      description: "Scope bump",
    });

    expect(changeOrder.amount).toBe(0);
    expect(transaction.changeOrder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ amount: 0 }),
    });
    expect(transaction.changeOrderLineItem.create).not.toHaveBeenCalled();
  });

  it("creates a credit change order from a negative initial amount (S102 D6)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    transaction.changeOrder.aggregate.mockResolvedValue({ _max: { coNumber: 0 } });
    transaction.changeOrder.create.mockResolvedValue({
      id: "co-credit",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Remove scope",
      status: "draft",
      amount: -500,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.create({
      orgId: "org-1", projectId: "project-1", description: "Remove scope", amount: -500,
    });
    expect(changeOrder.amount).toBe(-500);
    expect(transaction.changeOrderLineItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ unitCost: -500, lineCost: -500 }),
    });
  });

  it("rejects a non-finite initial amount with 400 and creates nothing", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });

    const service = new ChangeOrdersService();
    await expect(
      service.create({ orgId: "org-1", projectId: "project-1", description: "Scope bump", amount: Number.NaN })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(transaction.changeOrder.create).not.toHaveBeenCalled();
  });

  it("rounds the initial amount to two decimals", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    transaction.changeOrder.aggregate.mockResolvedValue({ _max: { coNumber: 0 } });
    transaction.changeOrder.create.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Rounding case",
      status: "draft",
      amount: 10.13,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.create({
      orgId: "org-1",
      projectId: "project-1",
      description: "Rounding case",
      amount: 10.125,
    });

    expect(changeOrder.amount).toBe(10.13);
    expect(transaction.changeOrderLineItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ unitCost: 10.13, lineCost: 10.13 }),
    });
  });

  it("adds a priced line item and recalculates the change order amount", async () => {
    mockPrisma.changeOrder.findFirst.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 0,
      lineItems: [{ sortOrder: 1, lineCost: 50 }],
      project: { orgId: "org-1" },
    });
    mockPrisma.costItem.findFirst.mockResolvedValue({
      id: "cost-item-1",
      orgId: "org-1",
      name: "Additional excavation",
    });
    mockCostDatabase.getUnitCost.mockResolvedValue({ priced: true, totalUnitCost: 25 });
    mockPrisma.changeOrderLineItem.create.mockResolvedValue({
      id: "co-li-1",
      changeOrderId: "co-1",
      costItemId: "cost-item-1",
      description: "Additional excavation",
      quantity: 2,
      unitCost: 25,
      lineCost: 50,
      sortOrder: 2,
    });
    mockPrisma.changeOrderLineItem.create.mockResolvedValueOnce({
      id: "co-li-1",
      changeOrderId: "co-1",
      costItemId: "cost-item-1",
      description: "Additional excavation",
      quantity: 2,
      unitCost: 25,
      lineCost: 50,
      sortOrder: 2,
    });
    mockPrisma.changeOrder.update.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 50,
    });

    const service = new ChangeOrdersService();
    const lineItem = await service.addLineItem({
      orgId: "org-1",
      changeOrderId: "co-1",
      costItemId: "cost-item-1",
      quantity: 2,
    });

    expect(lineItem.lineCost).toBe(50);
    expect(mockPrisma.changeOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "co-1" },
        data: { amount: 50 },
      })
    );
  });

  it("approves a change order after recalculating totals", async () => {
    mockPrisma.changeOrder.findFirst.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 50,
      lineItems: [{ lineCost: 50 }],
      project: { orgId: "org-1" },
    });
    mockPrisma.changeOrder.update.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "approved",
      amount: 50,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.approve("co-1", "org-1");

    expect(changeOrder.status).toBe("approved");
  });

  it("removes a draft change order line item and updates the amount", async () => {
    let changeOrderFindCount = 0;
    mockPrisma.changeOrder.findFirst.mockImplementation(({ where }) => {
      if (where.id === "co-1") {
        changeOrderFindCount += 1;
        return Promise.resolve({
          id: "co-1",
          projectId: "project-1",
          estimateId: null,
          coNumber: 1,
          description: "Change order",
          status: "draft",
          amount: changeOrderFindCount > 1 ? 0 : 50,
          lineItems: changeOrderFindCount > 1 ? [] : [{ lineCost: 50 }],
          project: { orgId: "org-1" },
        });
      }
      if (where.id === "co-li-1") {
        return Promise.resolve({
          id: "co-li-1",
          changeOrderId: "co-1",
          costItemId: "cost-item-1",
          description: "Additional excavation",
          quantity: 2,
          unitCost: 25,
          lineCost: 50,
          sortOrder: 1,
        });
      }
      return Promise.resolve(null);
    });
    mockPrisma.changeOrderLineItem.findFirst.mockResolvedValue({
      id: "co-li-1",
      changeOrderId: "co-1",
      costItemId: "cost-item-1",
      description: "Additional excavation",
      quantity: 2,
      unitCost: 25,
      lineCost: 50,
      sortOrder: 1,
    });
    mockPrisma.changeOrder.update.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 0,
    });

    const service = new ChangeOrdersService();
    await service.removeLineItem("co-1", "co-li-1", "org-1");

    expect(mockPrisma.changeOrderLineItem.delete).toHaveBeenCalledWith({ where: { id: "co-li-1" } });
    expect(mockPrisma.changeOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "co-1" },
        data: { amount: 0 },
      })
    );
  });

  it("approve records a change_order.approved activity event with the actor and decision metadata", async () => {
    mockPrisma.changeOrder.findFirst.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 50,
      lineItems: [{ lineCost: 50 }],
      project: { orgId: "org-1" },
    });
    mockPrisma.changeOrder.update.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "approved",
      amount: 50,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.approve("co-1", "org-1", "user-1");

    expect(changeOrder.status).toBe("approved");
    expect(mockActivityTimeline.record).toHaveBeenCalledTimes(1);
    expect(mockActivityTimeline.record).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        entityType: "change_order",
        entityId: "co-1",
        eventType: "change_order.approved",
        title: "Change order #1 approved",
        actorUserId: "user-1",
        metadata: {
          previousStatus: "draft",
          newStatus: "approved",
          coNumber: 1,
          projectId: "project-1",
          amount: 50,
        },
      })
    );
  });

  it("reject records a change_order.rejected activity event with the actor and decision metadata", async () => {
    mockPrisma.changeOrder.findFirst.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 50,
      lineItems: [{ lineCost: 50 }],
      project: { orgId: "org-1" },
    });
    mockPrisma.changeOrder.update.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "rejected",
      amount: 50,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.reject("co-1", "org-1", "user-1");

    expect(changeOrder.status).toBe("rejected");
    expect(mockActivityTimeline.record).toHaveBeenCalledTimes(1);
    expect(mockActivityTimeline.record).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        entityType: "change_order",
        entityId: "co-1",
        eventType: "change_order.rejected",
        title: "Change order #1 rejected",
        actorUserId: "user-1",
        metadata: {
          previousStatus: "draft",
          newStatus: "rejected",
          coNumber: 1,
          projectId: "project-1",
          amount: 50,
        },
      })
    );
  });

  it.each<[action: "approve" | "reject", status: string]>([
    ["approve", "approved"],
    ["approve", "rejected"],
    ["reject", "approved"],
    ["reject", "rejected"],
  ])("%s from %s returns 409 and records no event", async (action, status) => {
    mockPrisma.changeOrder.findFirst.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status,
      amount: 50,
      lineItems: [{ lineCost: 50 }],
      project: { orgId: "org-1" },
    });

    const service = new ChangeOrdersService();
    await expect(service[action]("co-1", "org-1", "user-1")).rejects.toMatchObject({ statusCode: 409 });
    expect(mockActivityTimeline.record).not.toHaveBeenCalled();
    expect(mockPrisma.changeOrder.update).not.toHaveBeenCalled();
  });

  it("approve for another organization returns 404 and records no event", async () => {
    mockPrisma.changeOrder.findFirst.mockResolvedValue(null);

    const service = new ChangeOrdersService();
    await expect(service.approve("co-1", "org-2", "user-1")).rejects.toMatchObject({ statusCode: 404 });
    expect(mockActivityTimeline.record).not.toHaveBeenCalled();
    expect(mockPrisma.changeOrder.update).not.toHaveBeenCalled();
  });

  it.each<[action: "update" | "addLineItem" | "removeLineItem" | "delete"]>([
    ["update"],
    ["addLineItem"],
    ["removeLineItem"],
    ["delete"],
  ])(
    "%s on a non-draft order returns 409",
    async (action) => {
      mockPrisma.changeOrder.findFirst.mockResolvedValue({
        id: "co-1",
        projectId: "project-1",
        estimateId: null,
        coNumber: 1,
        description: "Change order",
        status: "approved",
        amount: 50,
        lineItems: [{ sortOrder: 1, lineCost: 50 }],
        project: { orgId: "org-1" },
      });

      const service = new ChangeOrdersService();
      if (action === "update") {
        await expect(
          service.update("co-1", { orgId: "org-1", description: "Edited" })
        ).rejects.toMatchObject({ statusCode: 409 });
      } else if (action === "addLineItem") {
        await expect(
          service.addLineItem({ orgId: "org-1", changeOrderId: "co-1", description: "Extra", quantity: 1, unitCost: 10 })
        ).rejects.toMatchObject({ statusCode: 409 });
      } else if (action === "removeLineItem") {
        await expect(service.removeLineItem("co-1", "co-li-1", "org-1")).rejects.toMatchObject({ statusCode: 409 });
      } else {
        await expect(service.delete("co-1", "org-1")).rejects.toMatchObject({ statusCode: 409 });
      }
      expect(mockPrisma.changeOrder.update).not.toHaveBeenCalled();
      expect(mockPrisma.changeOrderLineItem.create).not.toHaveBeenCalled();
      expect(mockPrisma.changeOrderLineItem.delete).not.toHaveBeenCalled();
      expect(mockActivityTimeline.record).not.toHaveBeenCalled();
    }
  );

  it("rounds line costs to two decimals when adding priced line items", async () => {
    mockPrisma.changeOrder.findFirst.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 50,
      lineItems: [{ sortOrder: 1, lineCost: 50 }],
      project: { orgId: "org-1" },
    });
    mockPrisma.changeOrderLineItem.create.mockResolvedValue({
      id: "co-li-1",
      changeOrderId: "co-1",
      costItemId: null,
      description: "Rounding case",
      quantity: 1,
      unitCost: 0.125,
      lineCost: 0.13,
      sortOrder: 2,
    });
    mockPrisma.changeOrder.update.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 50,
    });

    const service = new ChangeOrdersService();
    await service.addLineItem({ orgId: "org-1", changeOrderId: "co-1", description: "Rounding case", quantity: 1, unitCost: 0.125 });
    await service.addLineItem({ orgId: "org-1", changeOrderId: "co-1", description: "Second case", quantity: 2, unitCost: 12.345 });

    expect(mockPrisma.changeOrderLineItem.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ data: expect.objectContaining({ lineCost: 0.13 }) })
    );
    expect(mockPrisma.changeOrderLineItem.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ data: expect.objectContaining({ lineCost: 24.69 }) })
    );
  });

  it("recalculates the amount as the sum of line costs on approve", async () => {
    mockPrisma.changeOrder.findFirst.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "draft",
      amount: 0,
      lineItems: [{ lineCost: 33.33 }, { lineCost: 33.33 }],
      project: { orgId: "org-1" },
    });
    mockPrisma.changeOrder.update.mockResolvedValue({
      id: "co-1",
      projectId: "project-1",
      estimateId: null,
      coNumber: 1,
      description: "Change order",
      status: "approved",
      amount: 66.66,
    });

    const service = new ChangeOrdersService();
    const changeOrder = await service.approve("co-1", "org-1", "user-1");

    expect(changeOrder.status).toBe("approved");
    expect(mockPrisma.changeOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "co-1" }, data: { amount: 66.66 } })
    );
    expect(mockActivityTimeline.record).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ amount: 66.66 }) })
    );
  });
});
