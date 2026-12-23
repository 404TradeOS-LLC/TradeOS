import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../db/client";
import { runWithDatabaseSession, runWithPortalDatabaseSession } from "../db/requestSession";
import type { SupportedRole } from "../domain";
import { PricingPolicyService } from "../modules/pricing-policy/service";

// S081 live RLS coverage on disposable PostgreSQL: forced RLS
// same-org/cross-org for organization_pricing_policies and the
// append-only audit, dispatcher read of ever-activated rows only,
// technician/portal denial, version immutability trigger, one-active
// partial unique index, and explicit-apply snapshot recording through
// the real service inside request sessions. Admin client is fixture
// setup only.
function required(name: string): string {
  if (!process.env[name]) throw new Error(`${name} is required for disposable PostgreSQL evidence`);
  return process.env[name]!;
}
const appClient = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_URL") } } });
const adminClient = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_ADMIN_URL") } } });
const service = new PricingPolicyService();

const orgA = randomUUID();
const orgB = randomUUID();
const ownerA = randomUUID();
const dispatcherA = randomUUID();
const techA = randomUUID();
const ownerB = randomUUID();
const projectA = randomUUID();
const estimateA = randomUUID();

function inSession<T>(userId: string, orgId: string, role: SupportedRole, operation: () => Promise<T>): Promise<T> {
  return runWithDatabaseSession(appClient, { userId, orgId, role, email: "pp@example.com" } as never, operation);
}
const ownerActor = { userId: ownerA, orgId: orgA, role: "owner" };
const dispatcherActor = { userId: dispatcherA, orgId: orgA, role: "dispatcher" };

describe("S081 pricing policy RLS", () => {
  beforeAll(async () => {
    await adminClient.organization.createMany({
      data: [
        { id: orgA, name: "Pricing Org A", defaultMarkupPercent: 18 },
        { id: orgB, name: "Pricing Org B" },
      ],
    });
    await adminClient.appUser.createMany({
      data: [
        { id: ownerA, authSubject: `pp-owner-a-${ownerA}`, email: `pp-owner-a-${ownerA}@example.com` },
        { id: dispatcherA, authSubject: `pp-disp-a-${dispatcherA}`, email: `pp-disp-a-${dispatcherA}@example.com` },
        { id: techA, authSubject: `pp-tech-a-${techA}`, email: `pp-tech-a-${techA}@example.com` },
        { id: ownerB, authSubject: `pp-owner-b-${ownerB}`, email: `pp-owner-b-${ownerB}@example.com` },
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
    await adminClient.project.create({ data: { id: projectA, orgId: orgA, name: "Pricing Project" } });
    await adminClient.estimate.create({
      data: { id: estimateA, orgId: orgA, projectId: projectA, version: 1, status: "draft" },
    });
    await adminClient.estimateLineItem.create({
      data: {
        estimateId: estimateA,
        description: "Labor",
        quantity: 10,
        unitOfMeasure: "HR",
        unitCost: 100,
        lineCost: 1000,
      },
    });
  });

  afterAll(async () => {
    await adminClient.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
    await appClient.$disconnect();
    await adminClient.$disconnect();
  });

  it("create/activate/audit through the service; suggestion switches legacy -> policy", async () => {
    const before = await inSession(ownerA, orgA, "owner", () => service.getSuggestion(ownerActor));
    expect(before).toMatchObject({ source: "legacy", suggestion: { markupPct: 18 } });

    const v1 = await inSession(ownerA, orgA, "owner", () =>
      service.createPolicy(ownerActor, { mode: "markup", markupPct: 25, overheadPct: 10, activate: true }),
    );
    expect(v1).toMatchObject({ version: 1, status: "active" });

    const asDispatcher = await inSession(dispatcherA, orgA, "dispatcher", () =>
      service.getSuggestion(dispatcherActor),
    );
    expect(asDispatcher).toMatchObject({ source: "policy", suggestion: { markupPct: 25, policyVersion: 1 } });

    const audit = await inSession(ownerA, orgA, "owner", () => service.listAudit(ownerActor));
    expect(audit.map((row) => row.action).sort()).toEqual(["activate", "create"]);
  });

  it("technician, foreign owner, and portal sessions see no policy rows", async () => {
    const asTech = await inSession(techA, orgA, "technician", () =>
      prisma.organizationPricingPolicy.findMany({ where: { orgId: orgA } }),
    );
    expect(asTech).toEqual([]);
    const asForeign = await inSession(ownerB, orgB, "owner", () =>
      prisma.organizationPricingPolicy.findMany({ where: { orgId: orgA } }),
    );
    expect(asForeign).toEqual([]);
    const asPortal = await runWithPortalDatabaseSession(
      appClient,
      { customerId: randomUUID(), orgId: orgA, sessionId: randomUUID(), accessTokenId: randomUUID() },
      () => prisma.organizationPricingPolicy.findMany({ where: { orgId: orgA } }),
    );
    expect(asPortal).toEqual([]);
    await expect(
      inSession(techA, orgA, "technician", () =>
        service.getSuggestion({ userId: techA, orgId: orgA, role: "technician" }),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("dispatcher cannot write or read drafts/audit at the DB layer", async () => {
    const draft = await inSession(ownerA, orgA, "owner", () =>
      service.createPolicy(ownerActor, { mode: "markup", markupPct: 99 }),
    );
    const dispatcherRows = await inSession(dispatcherA, orgA, "dispatcher", () =>
      prisma.organizationPricingPolicy.findMany({ where: { orgId: orgA } }),
    );
    expect(dispatcherRows.map((row) => row.id)).not.toContain(draft.id);
    expect(dispatcherRows.length).toBeGreaterThan(0);

    await expect(
      inSession(dispatcherA, orgA, "dispatcher", () =>
        prisma.organizationPricingPolicy.create({
          data: {
            orgId: orgA,
            version: 900,
            mode: "markup",
            markupPct: 1,
            createdByUserId: dispatcherA,
          },
        }),
      ),
    ).rejects.toThrow();
    const auditAsDispatcher = await inSession(dispatcherA, orgA, "dispatcher", () =>
      prisma.organizationPricingPolicyAudit.findMany({ where: { orgId: orgA } }),
    );
    expect(auditAsDispatcher).toEqual([]);
  });

  it("versions are immutable, history cannot be deleted, audit is append-only", async () => {
    const versions = await inSession(ownerA, orgA, "owner", () => service.listVersions(ownerActor));
    const active = versions.find((row) => row.status === "active")!;
    await expect(
      inSession(ownerA, orgA, "owner", () =>
        prisma.organizationPricingPolicy.update({ where: { id: active.id }, data: { markupPct: 1 } }),
      ),
    ).rejects.toThrow();
    // No DELETE/UPDATE policy: statements affect zero rows and history
    // remains intact (RLS filters rather than erroring here).
    const deletedPolicies = await inSession(ownerA, orgA, "owner", () =>
      prisma.organizationPricingPolicy.deleteMany({ where: { orgId: orgA } }),
    );
    expect(deletedPolicies.count).toBe(0);
    const updatedAudit = await inSession(ownerA, orgA, "owner", () =>
      prisma.organizationPricingPolicyAudit.updateMany({ where: { orgId: orgA }, data: { action: "create" } }),
    );
    expect(updatedAudit.count).toBe(0);
    const deletedAudit = await inSession(ownerA, orgA, "owner", () =>
      prisma.organizationPricingPolicyAudit.deleteMany({ where: { orgId: orgA } }),
    );
    expect(deletedAudit.count).toBe(0);
    const remaining = await inSession(ownerA, orgA, "owner", () => service.listVersions(ownerActor));
    expect(remaining.length).toBe(versions.length);
    const remainingAudit = await inSession(ownerA, orgA, "owner", () => service.listAudit(ownerActor));
    expect(remainingAudit.length).toBeGreaterThan(0);
  });

  it("one-active partial unique index holds even for direct writes", async () => {
    await expect(
      adminClient.$executeRaw(Prisma.sql`
        insert into public.organization_pricing_policies
          (org_id, version, status, mode, markup_pct, overhead_pct, created_by_user_id, activated_at)
        values (${orgA}::uuid, 901, 'active', 'markup', 1, 0, ${ownerA}::uuid, now())
      `),
    ).rejects.toThrow();
  });

  it("explicit apply snapshots the policy on the draft; activation alone changed nothing", async () => {
    const estimateBefore = await adminClient.estimate.findUnique({ where: { id: estimateA } });
    expect(estimateBefore?.appliedPricingPolicyId).toBeNull();
    expect(Number(estimateBefore?.profitPct)).toBe(0);

    const suggestion = await inSession(dispatcherA, orgA, "dispatcher", () =>
      service.getSuggestion(dispatcherActor),
    );
    const applied = await inSession(dispatcherA, orgA, "dispatcher", () =>
      service.applyToEstimate(dispatcherActor, estimateA, suggestion.policy!.id),
    );
    expect(applied).toMatchObject({
      profitPct: 25,
      overheadPct: 10,
      appliedPricingPolicyId: suggestion.policy!.id,
      appliedPricingPolicyVersion: 1,
      totalPrice: 1375,
    });

    // Cross-org applied-policy reference is rejected by the guard trigger.
    const foreignPolicy = await inSession(ownerB, orgB, "owner", () =>
      service.createPolicy(
        { userId: ownerB, orgId: orgB, role: "owner" },
        { mode: "markup", markupPct: 5, activate: true },
      ),
    );
    await expect(
      adminClient.estimate.update({
        where: { id: estimateA },
        data: { appliedPricingPolicyId: foreignPolicy.id },
      }),
    ).rejects.toThrow();
  });
});
