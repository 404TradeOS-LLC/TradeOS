import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../db/client";
import { runWithDatabaseSession, runWithPortalDatabaseSession } from "../db/requestSession";
import type { SupportedRole } from "../domain";
import { AthenaActualsLearningService } from "../modules/athena-actuals-learning/service";

// Athena actuals learning (Q4) live RLS coverage on disposable
// PostgreSQL: two-tenant isolation for athena_job_actuals (org A facts
// invisible to org B, dispatcher/technician/portal see nothing),
// confirmed-closeout capture through the real service inside request
// sessions, profile aggregates in athena_memories scoped per org, and
// the forget path. This is the isolation proof gate required before
// beta enablement. Admin client is fixture setup only.
function required(name: string): string {
  if (!process.env[name]) throw new Error(`${name} is required for disposable PostgreSQL evidence`);
  return process.env[name]!;
}
const appClient = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_URL") } } });
const adminClient = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_ADMIN_URL") } } });
const service = new AthenaActualsLearningService({
  env: { ATHENA_ACTUALS_LEARNING_ENABLED: "true" } as NodeJS.ProcessEnv,
});

const orgA = randomUUID();
const orgB = randomUUID();
const ownerA = randomUUID();
const dispatcherA = randomUUID();
const techA = randomUUID();
const ownerB = randomUUID();

function inSession<T>(userId: string, orgId: string, role: SupportedRole, operation: () => Promise<T>): Promise<T> {
  return runWithDatabaseSession(appClient, { userId, orgId, role, email: "actuals@example.com" } as never, operation);
}
const ownerActorA = { userId: ownerA, orgId: orgA, role: "owner" };

async function seedCompletedJob(orgId: string, ownerId: string, suffix: string): Promise<string> {
  const customerId = randomUUID();
  const addressId = randomUUID();
  const projectId = randomUUID();
  const estimateId = randomUUID();
  const proposalId = randomUUID();
  const jobId = randomUUID();
  await adminClient.customer.create({
    data: { id: customerId, orgId, name: `Customer ${suffix}`, email: `c-${suffix}@customer.example.org`, phone: "812-236-7128" },
  });
  await adminClient.serviceAddress.create({
    data: {
      id: addressId,
      orgId,
      customerId,
      addressLine1: "1 Main St",
      city: "Terre Haute",
      state: "IN",
      postalCode: "47802",
    },
  });
  await adminClient.project.create({ data: { id: projectId, orgId, customerId, name: `Project ${suffix}` } });
  await adminClient.estimate.create({
    data: {
      id: estimateId,
      orgId,
      projectId,
      version: 1,
      status: "approved",
      subtotalCost: 1900,
      totalPrice: 2242,
      overheadPct: 10,
      profitPct: 8,
    },
  });
  await adminClient.estimateLineItem.createMany({
    data: [
      { estimateId, description: "Material", quantity: 1, unitOfMeasure: "EA", unitCost: 1000, lineCost: 1000, costType: "material" },
      { estimateId, description: "Labor", quantity: 1, unitOfMeasure: "EA", unitCost: 800, lineCost: 800, costType: "labor" },
      { estimateId, description: "Disposal", quantity: 1, unitOfMeasure: "EA", unitCost: 100, lineCost: 100, costType: "disposal" },
    ],
  });
  await adminClient.proposal.create({
    data: { id: proposalId, projectId, estimateId, status: "accepted", finalPrice: 2242 },
  });
  await adminClient.job.create({
    data: {
      id: jobId,
      orgId,
      projectId,
      customerId,
      serviceAddressId: addressId,
      jobNumber: `JOB-${suffix}-${jobId.slice(0, 8)}`,
      sourceProposalId: proposalId,
      title: `Job ${suffix}`,
      jobType: "remodel",
      status: "completed",
      completedAt: new Date("2026-12-20T00:00:00.000Z"),
      createdById: ownerId,
    },
  });
  await adminClient.jobExpense.createMany({
    data: [
      {
        orgId,
        jobId,
        amountCents: 115000,
        category: "material",
        vendor: "Jones and Sons",
        paymentResponsibility: "contractor",
        incurredOn: new Date("2026-12-19T00:00:00.000Z"),
        createdById: ownerId,
      },
      {
        orgId,
        jobId,
        amountCents: 76000,
        category: "labor",
        vendor: "",
        paymentResponsibility: "contractor",
        incurredOn: new Date("2026-12-19T00:00:00.000Z"),
        createdById: ownerId,
      },
    ],
  });
  return jobId;
}

describe("athena actuals learning RLS (two-tenant isolation)", () => {
  const jobIdsA: string[] = [];

  beforeAll(async () => {
    await adminClient.organization.createMany({
      data: [
        { id: orgA, name: "Actuals Org A" },
        { id: orgB, name: "Actuals Org B" },
      ],
    });
    await adminClient.appUser.createMany({
      data: [
        { id: ownerA, authSubject: `actuals-owner-a-${ownerA}`, email: `actuals-owner-a-${ownerA}@example.com` },
        { id: dispatcherA, authSubject: `actuals-disp-a-${dispatcherA}`, email: `actuals-disp-a-${dispatcherA}@example.com` },
        { id: techA, authSubject: `actuals-tech-a-${techA}`, email: `actuals-tech-a-${techA}@example.com` },
        { id: ownerB, authSubject: `actuals-owner-b-${ownerB}`, email: `actuals-owner-b-${ownerB}@example.com` },
      ],
    });
    await adminClient.organizationMembership.createMany({
      data: [
        { id: randomUUID(), orgId: orgA, userId: ownerA, role: "owner", status: "active" },
        { id: randomUUID(), orgId: orgA, userId: dispatcherA, role: "dispatcher", status: "active" },
        { id: randomUUID(), orgId: orgA, userId: techA, role: "technician", status: "active" },
        { id: randomUUID(), orgId: orgB, userId: ownerB, role: "owner", status: "active" },
      ],
    });
    for (const suffix of ["a1", "a2", "a3"]) {
      jobIdsA.push(await seedCompletedJob(orgA, ownerA, suffix));
    }
  });

  afterAll(async () => {
    await adminClient.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
    await appClient.$disconnect();
    await adminClient.$disconnect();
  });

  it("confirmed closeout captures facts and profile for org A only", async () => {
    for (const jobId of jobIdsA) {
      const outcome = await inSession(ownerA, orgA, "owner", () =>
        service.confirmJobActuals(ownerActorA, jobId, "complete"),
      );
      expect(outcome.factId).toBeTruthy();
    }
    const statusA = await inSession(ownerA, orgA, "owner", () => service.getStatus(ownerActorA));
    expect(statusA.confirmedJobs).toBe(3);
    expect(statusA.suggestionsReady).toBe(true);

    const factsA = await inSession(ownerA, orgA, "owner", () =>
      prisma.athenaJobActual.findMany({ where: { orgId: orgA } }),
    );
    expect(factsA).toHaveLength(3);
    expect(factsA[0].actualsComplete).toBe(true);

    const profileA = await adminClient.athenaMemory.findMany({
      where: { orgId: orgA, scope: "organization", status: "active" },
    });
    expect(profileA.map((r) => r.kind)).toContain("pricing.markup_habit");
    const profileB = await adminClient.athenaMemory.findMany({ where: { orgId: orgB } });
    expect(profileB).toEqual([]);
  });

  it("org B, dispatcher, technician, and portal see no org A facts", async () => {
    const asForeign = await inSession(ownerB, orgB, "owner", () =>
      prisma.athenaJobActual.findMany({ where: { orgId: orgA } }),
    );
    expect(asForeign).toEqual([]);
    const asDispatcher = await inSession(dispatcherA, orgA, "dispatcher", () =>
      prisma.athenaJobActual.findMany({ where: { orgId: orgA } }),
    );
    expect(asDispatcher).toEqual([]);
    const asTech = await inSession(techA, orgA, "technician", () =>
      prisma.athenaJobActual.findMany({ where: { orgId: orgA } }),
    );
    expect(asTech).toEqual([]);
    // Profile aggregates carry the same margin facts: dispatcher/tech
    // must not read pricing.* memories even though org memory is
    // otherwise org-readable; owner can.
    const profileAsDispatcher = await inSession(dispatcherA, orgA, "dispatcher", () =>
      prisma.athenaMemory.findMany({ where: { orgId: orgA, kind: { startsWith: "pricing." } } }),
    );
    expect(profileAsDispatcher).toEqual([]);
    const profileAsTech = await inSession(techA, orgA, "technician", () =>
      prisma.athenaMemory.findMany({ where: { orgId: orgA, kind: { startsWith: "pricing." } } }),
    );
    expect(profileAsTech).toEqual([]);
    const profileAsOwner = await inSession(ownerA, orgA, "owner", () =>
      prisma.athenaMemory.findMany({ where: { orgId: orgA, kind: "pricing.markup_habit" } }),
    );
    expect(profileAsOwner.length).toBeGreaterThan(0);
    const asPortal = await runWithPortalDatabaseSession(
      appClient,
      { customerId: randomUUID(), orgId: orgA, sessionId: randomUUID(), accessTokenId: randomUUID() },
      () => prisma.athenaJobActual.findMany({ where: { orgId: orgA } }),
    );
    expect(asPortal).toEqual([]);
  });

  it("org B cannot write a fact into org A (RLS with-check + guard)", async () => {
    await expect(
      inSession(ownerB, orgB, "owner", () =>
        prisma.athenaJobActual.create({
          data: {
            orgId: orgA,
            jobId: jobIdsA[0],
            closedAt: new Date(),
            actualsComplete: true,
            actualsConfirmedBy: ownerB,
            actualsConfirmedAt: new Date(),
            estimatedCents: BigInt(1),
            actualCents: BigInt(1),
            varianceByType: {},
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it("forget deletes org A facts + profile and nothing else", async () => {
    const outcome = await inSession(ownerA, orgA, "owner", () =>
      service.forgetPricingHistory(ownerActorA),
    );
    expect(outcome.deletedFacts).toBe(3);
    expect(outcome.deletedProfileRecords).toBeGreaterThan(0);
    const remaining = await adminClient.athenaJobActual.findMany({ where: { orgId: orgA } });
    expect(remaining).toEqual([]);
    const activeProfile = await adminClient.athenaMemory.findMany({
      where: { orgId: orgA, status: "active" },
    });
    expect(activeProfile).toEqual([]);
    // Source records untouched.
    const jobs = await adminClient.job.findMany({ where: { orgId: orgA } });
    expect(jobs).toHaveLength(3);
  });
});
