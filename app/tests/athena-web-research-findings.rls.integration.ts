// Live RLS proof for Athena web-research findings (Slice S-B, approved
// design Dec 23, 2026, D5: org-scoped forced RLS, no shared cross-org
// cache v1) plus the D4 usage function. Runs against real Postgres (no
// mocks): a finding inserted by org A is invisible to org B, cannot be
// inserted cross-org or under another author, cannot be rewritten by a
// status update (guard trigger), and the usage read is org-wide for a
// technician while refusing a foreign org. Pattern follows
// athena-spend-cap.integration.ts.

import { Prisma, PrismaClient } from "@prisma/client";
import { runWithDatabaseSession, runWithPortalDatabaseSession } from "../db/requestSession";
import type { SupportedRole } from "../domain";

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for Athena web-research integration tests`);
  return value;
}

const appDatabaseUrl = requiredEnvironment("TEST_DATABASE_URL");
const adminDatabaseUrl = requiredEnvironment("TEST_DATABASE_ADMIN_URL");
const appClient = new PrismaClient({ datasources: { db: { url: appDatabaseUrl } } });
const adminClient = new PrismaClient({ datasources: { db: { url: adminDatabaseUrl } } });

// Distinct fixture prefix (no other integration file uses f0000000/f1000000).
const orgA = "f0000000-0000-0000-0000-000000000001";
const orgB = "f1000000-0000-0000-0000-000000000002";
const ownerA = "f0000000-0000-0000-0000-000000000011";
const technicianA = "f0000000-0000-0000-0000-000000000012";
const ownerB = "f1000000-0000-0000-0000-000000000021";
const findingA = "f0000000-0000-0000-0000-000000000101";

const retrievedAt = new Date("2026-12-24T15:00:00.000Z");
const expiresAt = new Date(retrievedAt.getTime() + 30 * 24 * 60 * 60 * 1000);

function inSession<T>(userId: string, orgId: string, role: SupportedRole, operation: () => Promise<T>): Promise<T> {
  return runWithDatabaseSession(appClient, { userId, orgId, role }, operation, "integration-test");
}

function findingData(orgId: string, createdById: string) {
  return {
    orgId,
    createdById,
    status: "pending_confirmation",
    questionClass: "install_spec",
    queryText: "LP SmartSide lap siding butt joint gap Indiana",
    claimText: "LP SmartSide lap siding requires a 3/16 inch gap at butt joints.",
    label: "unverified — reference data, confirm before quoting",
    citationsJson: [
      {
        sourceUrl: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/test",
        publisher: "lpcorp.com",
        title: "lpcorp.com",
        tier: 1,
        excerpt: "LP SmartSide lap siding requires a 3/16 inch gap at butt joints.",
        retrievedAt: retrievedAt.toISOString(),
      },
    ] as Prisma.InputJsonValue,
    retrievedAt,
    expiresAt,
  };
}

describe("Athena web-research findings — org-scoped forced RLS (live Postgres)", () => {
  beforeAll(async () => {
    await adminClient.organization.createMany({
      data: [
        { id: orgA, name: "Web Research Org A" },
        { id: orgB, name: "Web Research Org B" },
      ],
    });
    await adminClient.appUser.createMany({
      data: [
        { id: ownerA, authSubject: "web-research-owner-a", email: "web-research-owner-a@example.com" },
        { id: technicianA, authSubject: "web-research-tech-a", email: "web-research-tech-a@example.com" },
        { id: ownerB, authSubject: "web-research-owner-b", email: "web-research-owner-b@example.com" },
      ],
    });
    await adminClient.organizationMembership.createMany({
      data: [
        { id: "f0000000-0000-0000-0000-000000000031", orgId: orgA, userId: ownerA, role: "owner", status: "active" },
        { id: "f0000000-0000-0000-0000-000000000032", orgId: orgA, userId: technicianA, role: "technician", status: "active" },
        { id: "f1000000-0000-0000-0000-000000000041", orgId: orgB, userId: ownerB, role: "owner", status: "active" },
      ],
    });
    await adminClient.athenaWebResearchFinding.create({ data: { id: findingA, ...findingData(orgA, ownerA) } });
    // D4 ledger fixtures: two research rows today for org A (one failed,
    // still counts), one non-research row, one org B research row.
    const ledger = [
      { id: "f0000000-0000-0000-0000-000000000201", orgId: orgA, actorUserId: ownerA, status: "succeeded", estimatedUsd: 0.0143, kind: "web_research" },
      { id: "f0000000-0000-0000-0000-000000000202", orgId: orgA, actorUserId: technicianA, status: "failed", estimatedUsd: 0.014, kind: "web_research" },
      { id: "f0000000-0000-0000-0000-000000000203", orgId: orgA, actorUserId: ownerA, status: "succeeded", estimatedUsd: 0.5, kind: "draft" },
      { id: "f1000000-0000-0000-0000-000000000201", orgId: orgB, actorUserId: ownerB, status: "succeeded", estimatedUsd: 0.2, kind: "web_research" },
    ];
    for (const row of ledger) {
      await adminClient.athenaGenerationRun.create({
        data: {
          id: row.id,
          orgId: row.orgId,
          actorUserId: row.actorUserId,
          requestId: `req-${row.id}`,
          traceId: `trace-${row.id}`,
          provider: "google",
          model: "gemini-3.5-flash-lite",
          status: row.status,
          estimatedUsd: row.estimatedUsd,
          latencyMs: 100,
          toolNamesJson: ["tradeos.athena.tools.research.web"],
          provenanceJson: { kind: row.kind, groundingQueryCount: 1 },
          retentionExpiresAt: new Date(retrievedAt.getTime() + 90 * 24 * 60 * 60 * 1000),
          createdAt: retrievedAt,
          completedAt: retrievedAt,
        },
      });
    }
  });

  afterAll(async () => {
    await Promise.all([appClient.$disconnect(), adminClient.$disconnect()]);
  });

  it("org A members see the finding; org B sees nothing", async () => {
    const seenByTech = await inSession(technicianA, orgA, "technician", async () => {
      const { getRequestDatabaseClient } = await import("../db/requestSession");
      return getRequestDatabaseClient()!.athenaWebResearchFinding.findMany({ where: { id: findingA } });
    });
    expect(seenByTech).toHaveLength(1);
    const seenByB = await inSession(ownerB, orgB, "owner", async () => {
      const { getRequestDatabaseClient } = await import("../db/requestSession");
      return getRequestDatabaseClient()!.athenaWebResearchFinding.findMany({ where: { id: findingA } });
    });
    expect(seenByB).toHaveLength(0);
  });

  it("cross-org and impersonated-author inserts are refused by RLS", async () => {
    const { getRequestDatabaseClient } = await import("../db/requestSession");
    await expect(
      inSession(ownerB, orgB, "owner", () =>
        getRequestDatabaseClient()!.athenaWebResearchFinding.create({ data: findingData(orgA, ownerB) }),
      ),
    ).rejects.toThrow();
    await expect(
      inSession(technicianA, orgA, "technician", () =>
        getRequestDatabaseClient()!.athenaWebResearchFinding.create({ data: findingData(orgA, ownerA) }),
      ),
    ).rejects.toThrow();
  });

  it("status may transition but claim/citations/scope are immutable (guard trigger)", async () => {
    const { getRequestDatabaseClient } = await import("../db/requestSession");
    const updated = await inSession(ownerA, orgA, "owner", () =>
      getRequestDatabaseClient()!.athenaWebResearchFinding.update({
        where: { id: findingA },
        data: { status: "in_review" },
      }),
    );
    expect(updated.status).toBe("in_review");
    await expect(
      inSession(ownerA, orgA, "owner", () =>
        getRequestDatabaseClient()!.athenaWebResearchFinding.update({
          where: { id: findingA },
          data: { claimText: "Rewritten claim." },
        }),
      ),
    ).rejects.toThrow();
    // Primary key is immutable too.
    await expect(
      inSession(ownerA, orgA, "owner", () =>
        getRequestDatabaseClient()!.athenaWebResearchFinding.update({
          where: { id: findingA },
          data: { id: "f0000000-0000-0000-0000-000000000999" },
        }),
      ),
    ).rejects.toThrow();
    // Portal session (customer org id) sees and changes nothing.
    const portalRows = await runWithPortalDatabaseSession(
      appClient,
      { customerId: "f0000000-0000-0000-0000-000000000777", orgId: orgA, sessionId: "f0000000-0000-0000-0000-000000000778", accessTokenId: "f0000000-0000-0000-0000-000000000779" },
      async () => {
        const { getRequestDatabaseClient } = await import("../db/requestSession");
        return getRequestDatabaseClient()!.athenaWebResearchFinding.findMany({ where: { orgId: orgA } });
      },
    );
    expect(portalRows).toEqual([]);
    // Foreign org cannot update at all (row invisible under RLS).
    await expect(
      inSession(ownerB, orgB, "owner", () =>
        getRequestDatabaseClient()!.athenaWebResearchFinding.update({
          where: { id: findingA },
          data: { status: "confirmed" },
        }),
      ),
    ).rejects.toThrow();
  });

  it("D2 label is enforced verbatim by CHECK", async () => {
    await expect(
      adminClient.athenaWebResearchFinding.create({
        data: { ...findingData(orgA, ownerA), label: "verified" },
      }),
    ).rejects.toThrow();
  });

  it("usage function is org-wide for a technician and refuses a foreign org", async () => {
    const start = new Date("2026-12-24T00:00:00.000Z");
    const end = new Date("2026-12-25T00:00:00.000Z");
    const rows = await inSession(technicianA, orgA, "technician", async () => {
      const { getRequestDatabaseClient } = await import("../db/requestSession");
      return getRequestDatabaseClient()!.$queryRaw<
        Array<{ research_count: bigint; research_spend_usd: Prisma.Decimal }>
      >(Prisma.sql`select research_count, research_spend_usd from public.athena_org_web_research_usage(${orgA}::uuid, ${start}, ${end})`);
    });
    expect(Number(rows[0].research_count)).toBe(2);
    expect(rows[0].research_spend_usd.toNumber()).toBeCloseTo(0.0283, 6);
    await expect(
      inSession(technicianA, orgA, "technician", async () => {
        const { getRequestDatabaseClient } = await import("../db/requestSession");
        return getRequestDatabaseClient()!.$queryRaw(
          Prisma.sql`select research_count from public.athena_org_web_research_usage(${orgB}::uuid, ${start}, ${end})`,
        );
      }),
    ).rejects.toThrow();
  });

  it("atomic reservation: concurrent calls cannot overshoot D4 (S-C)", async () => {
    const { getRequestDatabaseClient } = await import("../db/requestSession");
    const reserve = (index: number) =>
      inSession(ownerB, orgB, "owner", () =>
        getRequestDatabaseClient()!.$queryRaw<
          Array<{ reservation_id: string | null; refusal_reason: string | null }>
        >(
          Prisma.sql`select reservation_id, refusal_reason from public.athena_reserve_web_research_budget(
            ${orgB}::uuid, ${ownerB}::uuid, ${`req-reserve-${index}`}, ${`trace-reserve-${index}`},
            ${new Prisma.Decimal(0.052)}, ${new Prisma.Decimal(1)})`,
        ),
      );
    // Reserved bound $0.052 against the $0.25 sub-budget: exactly four
    // concurrent reservations fit; the rest refuse without inserting.
    const results = await Promise.all(Array.from({ length: 10 }, (_, index) => reserve(index)));
    const allowed = results.map((rows) => rows[0]).filter((row) => row.reservation_id);
    const refused = results.map((rows) => rows[0]).filter((row) => !row.reservation_id);
    expect(allowed).toHaveLength(4);
    expect(refused).toHaveLength(6);
    for (const row of refused) expect(row.refusal_reason).toBe("sub-budget-exhausted");

    // Finalize one in place with actuals; a second finalize is a no-op,
    // and a foreign org session cannot finalize org B's reservation.
    const reservationId = allowed[0].reservation_id!;
    const finalize = (userId: string, orgId: string, role: SupportedRole, status: string, usd: number) =>
      inSession(userId, orgId, role, () =>
        getRequestDatabaseClient()!.$queryRaw<Array<{ finalized: boolean }>>(
          Prisma.sql`select public.athena_finalize_web_research_budget(
            ${reservationId}::uuid, ${orgId}::uuid, ${userId}::uuid, ${status}::text,
            NULL::text, ${"gemini-3.5-flash-lite"}::text, NULL::text, ${400}::integer, ${60}::integer,
            ${new Prisma.Decimal(usd)}::numeric, ${1}::integer, ${120}::integer) as finalized`,
        ),
      );
    expect((await finalize(ownerB, orgB, "owner", "succeeded", 0.0143))[0].finalized).toBe(true);
    expect((await finalize(ownerB, orgB, "owner", "failed", 0.5))[0].finalized).toBe(false);
    expect((await finalize(ownerA, orgA, "owner", "failed", 0.5))[0].finalized).toBe(false);
    const row = await adminClient.athenaGenerationRun.findUnique({ where: { id: reservationId } });
    expect(row?.status).toBe("succeeded");
    expect(row?.estimatedUsd?.toNumber()).toBeCloseTo(0.0143, 6);

    // Cap 0 refuses without inserting; foreign-org reservation raises.
    const capZero = await inSession(ownerB, orgB, "owner", () =>
      getRequestDatabaseClient()!.$queryRaw<
        Array<{ reservation_id: string | null; refusal_reason: string | null }>
      >(
        Prisma.sql`select reservation_id, refusal_reason from public.athena_reserve_web_research_budget(
          ${orgB}::uuid, ${ownerB}::uuid, ${"req-cap-zero"}, ${"trace-cap-zero"},
          ${new Prisma.Decimal(0.052)}, ${new Prisma.Decimal(0)})`,
      ),
    );
    expect(capZero[0]).toEqual({ reservation_id: null, refusal_reason: "daily-cap-disabled" });
    await expect(
      inSession(ownerA, orgA, "owner", () =>
        getRequestDatabaseClient()!.$queryRaw(
          Prisma.sql`select reservation_id from public.athena_reserve_web_research_budget(
            ${orgB}::uuid, ${ownerB}::uuid, ${"req-foreign"}, ${"trace-foreign"},
            ${new Prisma.Decimal(0.052)}, ${new Prisma.Decimal(1)})`,
        ),
      ),
    ).rejects.toThrow();
  });
});
