import fs from "node:fs";
import path from "node:path";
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
  changeOrder: {
    findMany: jest.fn(),
  },
  changeOrderBilling: {
    groupBy: jest.fn(),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
const recordActivityMock = jest.fn();
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({ record: recordActivityMock })),
}));

import { projectsController } from "../backend/controllers/projects.controller";

function mockReqRes(body: Record<string, unknown> = {}) {
  const req = {
    orgId: "org-1",
    params: { id: "project-1" },
    body,
    auth: { userId: "user-1", orgId: "org-1", role: "dispatcher", canonicalRole: "dispatcher" },
  } as unknown as Request;
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() } as unknown as Response;
  return { req, res };
}

const leadRow = {
  id: "project-1",
  orgId: "org-1",
  name: "Kitchen remodel",
  status: "lead",
  budgetAmount: null,
  timeline: null,
  source: null,
  qualifiedAt: null,
};

describe("projectsController.qualify", () => {
  beforeEach(() => jest.clearAllMocks());

  it("stamps qualifiedAt, records opportunity facts, and emits one activity event", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ ...leadRow });
    mockPrisma.project.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...leadRow,
      ...data,
      budgetAmount: "25000.00",
    }));
    const { req, res } = mockReqRes({ budgetAmount: 25000, timeline: "Spring 2027", source: "Referral" });
    await projectsController.qualify(req, res);

    const updateCall = mockPrisma.project.update.mock.calls[0][0];
    expect(updateCall.where).toEqual({ id: "project-1" });
    expect(updateCall.data.budgetAmount).toBe(25000);
    expect(updateCall.data.timeline).toBe("Spring 2027");
    expect(updateCall.data.source).toBe("Referral");
    expect(updateCall.data.qualifiedAt).toBeInstanceOf(Date);
    expect(updateCall.data).not.toHaveProperty("status");

    const payload = (res.json as jest.Mock).mock.calls[0][0];
    expect(payload.budgetAmount).toBe(25000);
    expect(typeof payload.qualifiedAt).toBe("string");
    expect(recordActivityMock).toHaveBeenCalledTimes(1);
    expect(recordActivityMock.mock.calls[0][0].eventType).toBe("project.lead_qualified");
  });

  it("is idempotent: re-qualifying keeps the original qualifiedAt and emits no second event", async () => {
    const qualifiedAt = new Date("2026-12-22T12:00:00.000Z");
    mockPrisma.project.findFirst.mockResolvedValue({ ...leadRow, qualifiedAt, budgetAmount: "10000.00" });
    mockPrisma.project.update.mockResolvedValue({ ...leadRow, qualifiedAt, budgetAmount: "12000.00" });
    const { req, res } = mockReqRes({ budgetAmount: 12000 });
    await projectsController.qualify(req, res);

    const updateCall = mockPrisma.project.update.mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty("qualifiedAt");
    expect((res.json as jest.Mock).mock.calls[0][0].qualifiedAt).toBe(qualifiedAt.toISOString());
    expect(recordActivityMock).not.toHaveBeenCalled();
  });

  it("refuses to qualify a project past the lead stage", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ ...leadRow, status: "active" });
    const { req, res } = mockReqRes({});
    await expect(projectsController.qualify(req, res)).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("404s a project outside the org", async () => {
    mockPrisma.project.findFirst.mockResolvedValue(null);
    const { req, res } = mockReqRes({});
    await expect(projectsController.qualify(req, res)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("rejects a negative budget before any write", async () => {
    const { req, res } = mockReqRes({ budgetAmount: -5 });
    await expect(projectsController.qualify(req, res)).rejects.toThrow();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });
});

describe("projectsController.update lead facts", () => {
  beforeEach(() => jest.clearAllMocks());

  it("clears recorded facts with explicit nulls and normalizes the DTO", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ ...leadRow, budgetAmount: "25000.00", timeline: "Spring 2027" });
    mockPrisma.project.update.mockResolvedValue({ ...leadRow, budgetAmount: null, timeline: null, source: "Referral" });
    const { req, res } = mockReqRes({ budgetAmount: null, timeline: null, source: "Referral" });
    await projectsController.update(req, res);

    expect(mockPrisma.project.update.mock.calls[0][0].data).toMatchObject({
      budgetAmount: null,
      timeline: null,
      source: "Referral",
    });
    const payload = (res.json as jest.Mock).mock.calls[0][0];
    expect(payload.budgetAmount).toBeNull();
    expect(payload.qualifiedAt).toBeNull();
  });
});

describe("lead qualification migration + portal guard", () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "../prisma/migrations/20261226010000_add_project_lead_qualification/migration.sql"),
    "utf8"
  );
  const schema = fs.readFileSync(path.resolve(__dirname, "../prisma/schema.prisma"), "utf8");
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "../prisma/migration-manifest.json"), "utf8")
  ) as { migrations: string[] };
  const portal = fs.readFileSync(path.resolve(__dirname, "../modules/customer-portal/service.ts"), "utf8");
  const health = fs.readFileSync(path.resolve(__dirname, "../backend/health.ts"), "utf8");

  it("is additive nullable columns with a non-negative budget check, no backfill", () => {
    for (const column of ["budget_amount numeric(14,2)", "timeline text", "source text", "qualified_at timestamptz"]) {
      expect(migration).toContain(`ADD COLUMN IF NOT EXISTS ${column}`);
    }
    expect(migration).toContain("projects_budget_amount_non_negative");
    expect(migration).not.toMatch(/UPDATE public\.projects|INSERT INTO|DROP /);
    expect(manifest.migrations).toContain("20261226010000_add_project_lead_qualification");
    expect(schema).toContain('budgetAmount Decimal?  @map("budget_amount")');
    expect(schema).toContain('qualifiedAt  DateTime? @map("qualified_at")');
  });

  it("keeps lead facts out of the customer portal and probes them in /ready", () => {
    const assertProject = portal.slice(portal.indexOf("private async assertProject"));
    expect(assertProject).toContain("select: {");
    expect(assertProject).not.toContain("budgetAmount: true");
    expect(assertProject).not.toContain("qualifiedAt: true");
    for (const pair of ['["projects", "budget_amount"]', '["projects", "timeline"]', '["projects", "source"]', '["projects", "qualified_at"]']) {
      expect(health).toContain(pair);
    }
  });
});
