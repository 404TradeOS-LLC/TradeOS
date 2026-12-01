import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { runWithDatabaseSession } from "../db/requestSession";
import type { SupportedRole } from "../domain";
import { projectsController, siteVisitsController } from "../backend/controllers/projects.controller";

const appDatabaseUrl = requiredEnvironment("TEST_DATABASE_URL");
const adminDatabaseUrl = requiredEnvironment("TEST_DATABASE_ADMIN_URL");
const appClient = new PrismaClient({ datasources: { db: { url: appDatabaseUrl } } });
const adminClient = new PrismaClient({ datasources: { db: { url: adminDatabaseUrl } } });

const runId = randomUUID().slice(0, 8);
const orgId = randomUUID();
const otherOrgId = randomUUID();
const ownerId = randomUUID();
const otherOwnerId = randomUUID();
const ownerMembershipId = randomUUID();
const otherOwnerMembershipId = randomUUID();
const customerId = randomUUID();
const serviceAddressId = randomUUID();
const projectId = randomUUID();
const otherProjectId = randomUUID();
const jobId = randomUUID();

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for project visit-count integration tests`);
  return value;
}

function mockReqRes(userId: string, org: string, params: Record<string, string>, body: unknown = {}) {
  const req = {
    orgId: org,
    params,
    body,
    auth: { userId, orgId: org, role: "owner", email: "owner@tradeos.test" },
  } as unknown as Request;
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

function inSession<T>(userId: string, org: string, role: SupportedRole, operation: () => Promise<T>): Promise<T> {
  return runWithDatabaseSession(appClient, { userId, orgId: org, role }, operation, "project-visit-counts-test");
}

function jsonBody(res: Response): Record<string, any> {
  const mock = res.json as unknown as jest.Mock;
  expect(mock).toHaveBeenCalledTimes(1);
  return mock.mock.calls[0][0] as Record<string, any>;
}

describe("project overview job/visit counts (beta fix-list item 12)", () => {
  beforeAll(async () => {
    await adminClient.organization.createMany({
      data: [
        { id: orgId, name: "Visit Counts Org" },
        { id: otherOrgId, name: "Other Org" },
      ],
    });
    await adminClient.appUser.createMany({
      data: [
        { id: ownerId, authSubject: `visit-counts-owner-${runId}`, email: `visit-counts-owner-${runId}@example.com` },
        { id: otherOwnerId, authSubject: `visit-counts-other-owner-${runId}`, email: `visit-counts-other-owner-${runId}@example.com` },
      ],
    });
    await adminClient.organizationMembership.createMany({
      data: [
        { id: ownerMembershipId, orgId, userId: ownerId, role: "owner", status: "active" },
        { id: otherOwnerMembershipId, orgId: otherOrgId, userId: otherOwnerId, role: "owner", status: "active" },
      ],
    });
    await adminClient.customer.create({
      data: { id: customerId, orgId, name: "Demo Unit A" },
    });
    await adminClient.serviceAddress.create({
      data: {
        id: serviceAddressId,
        orgId,
        customerId,
        addressLine1: "1 Demo Way",
        city: "Terre Haute",
        state: "IN",
        postalCode: "47802",
      },
    });
    await adminClient.project.createMany({
      data: [
        {
          id: projectId,
          orgId,
          customerId,
          name: "Demo Unit A — Condo Turnover",
          status: "lead",
          simpleScope: "Replace 11 windows, weatherstrip 2 doors, seal the entry, build an 8x8 patio.",
        },
        { id: otherProjectId, orgId: otherOrgId, name: "Other Org Project", status: "lead" },
      ],
    });
  });

  afterAll(async () => {
    await appClient.$disconnect();
    await adminClient.$disconnect();
  });

  it("counts a saved site visit on the project payload after a fresh read (the beta reload)", async () => {
    // Beta steps: record and save a Site Visit (64 sq ft, field notes).
    const { req: createReq, res: createRes } = mockReqRes(ownerId, orgId, { id: projectId }, {
      notes: "Patio measures 8x8. Windows counted on site; entry seal needed.",
      measurementsJson: { squareFeet: 64 },
    });
    await inSession(ownerId, orgId, "owner", () => siteVisitsController.create(createReq, createRes));
    expect(createRes.status).toHaveBeenCalledWith(201);
    const created = jsonBody(createRes);
    expect(created.projectId).toBe(projectId);
    expect(created.measurementsJson).toMatchObject({ squareFeet: 64 });

    // The site-visit list reads the same record back.
    const { req: listReq, res: listRes } = mockReqRes(ownerId, orgId, { id: projectId });
    await inSession(ownerId, orgId, "owner", () => siteVisitsController.listByProject(listReq, listRes));
    expect((jsonBody(listRes) as unknown[]).length).toBe(1);

    // Full page reload = a fresh read of the project payload. The overview
    // counts (siteVisits.length / jobs.length in the web workspace) come
    // from this payload, so it must carry the saved visit.
    const { req: getReq, res: getRes } = mockReqRes(ownerId, orgId, { id: projectId });
    await inSession(ownerId, orgId, "owner", () => projectsController.getById(getReq, getRes));
    const project = jsonBody(getRes);
    expect(project.siteVisits).toHaveLength(1);
    expect(project.siteVisits[0].measurementsJson).toMatchObject({ squareFeet: 64 });
    expect(project.jobs).toHaveLength(0);
  });

  it("counts a scheduled job on the same project payload", async () => {
    await adminClient.job.create({
      data: {
        id: jobId,
        orgId,
        projectId,
        customerId,
        serviceAddressId,
        jobNumber: "JOB-2026-000001",
        title: "Condo turnover field job",
        jobType: "General Contracting",
        status: "scheduled",
        createdById: ownerId,
      },
    });

    const { req, res } = mockReqRes(ownerId, orgId, { id: projectId });
    await inSession(ownerId, orgId, "owner", () => projectsController.getById(req, res));
    const project = jsonBody(res);
    expect(project.jobs).toHaveLength(1);
    expect(project.jobs[0].id).toBe(jobId);
  });

  it("does not leak the visit or the job to another organization", async () => {
    const { req, res } = mockReqRes(otherOwnerId, otherOrgId, { id: projectId });
    await expect(
      inSession(otherOwnerId, otherOrgId, "owner", () => projectsController.getById(req, res)),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
