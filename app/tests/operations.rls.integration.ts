import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../db/client";
import { runWithDatabaseSession } from "../db/requestSession";
import type { SupportedRole } from "../domain";
import { createPrismaOperationsStore } from "../modules/operations/store";

// S077 live RLS + definer-function coverage on disposable PostgreSQL:
// forced RLS same-org/cross-org for background_job_runs and the append-only
// operator_action_audit, and redacted org-filtered email operator reads
// (invite/portal only; password-reset rows structurally excluded; terminal
// rows never made due). Admin client is fixture setup only.
function required(name: string): string {
  if (!process.env[name]) throw new Error(`${name} is required for disposable PostgreSQL evidence`);
  return process.env[name]!;
}
const appClient = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_URL") } } });
const adminClient = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_ADMIN_URL") } } });
const store = createPrismaOperationsStore();

const orgA = randomUUID();
const orgB = randomUUID();
const ownerA = randomUUID();
const techA = randomUUID();
const ownerB = randomUUID();
const pendingEmailId = randomUUID();
const deadEmailId = randomUUID();
const resetEmailId = randomUUID();

function inSession<T>(userId: string, orgId: string, role: SupportedRole, operation: () => Promise<T>): Promise<T> {
  return runWithDatabaseSession(appClient, { userId, orgId, role, email: "op@example.com" } as never, operation);
}

const digest = "a".repeat(64);
async function seedEmail(id: string, kind: string, orgId: string | null, userId: string | null, status: string) {
  await adminClient.$executeRaw(Prisma.sql`
    insert into public.email_outbox (
      id, kind, org_id, user_id, dedupe_key, provider_idempotency_key,
      recipient_digest, sealed_payload, seal_key_id, status, attempts, next_attempt_at
    ) values (
      ${id}::uuid, ${kind},
      ${orgId ? Prisma.sql`${orgId}::uuid` : Prisma.sql`NULL`},
      ${userId ? Prisma.sql`${userId}::uuid` : Prisma.sql`NULL`},
      ${`dedupe-${id}`}, ${`dedupe-${id}`}, ${digest},
      ${status === "pending" ? "sealed-fixture" : null},
      'test-key-1', ${status}, ${status === "dead_letter" ? 5 : 1},
      now() + interval '1 hour'
    )
  `);
}

describe("S077 operations RLS and definer reads", () => {
  beforeAll(async () => {
    await adminClient.organization.createMany({ data: [{ id: orgA, name: "Ops Org A" }, { id: orgB, name: "Ops Org B" }] });
    await adminClient.appUser.createMany({
      data: [
        { id: ownerA, authSubject: `ops-owner-a-${ownerA}`, email: `ops-owner-a-${ownerA}@example.com` },
        { id: techA, authSubject: `ops-tech-a-${techA}`, email: `ops-tech-a-${techA}@example.com` },
        { id: ownerB, authSubject: `ops-owner-b-${ownerB}`, email: `ops-owner-b-${ownerB}@example.com` },
      ],
    });
    await adminClient.organizationMembership.createMany({
      data: [
        { id: randomUUID(), orgId: orgA, userId: ownerA, role: "owner", status: "active" },
        { id: randomUUID(), orgId: orgA, userId: techA, role: "technician", status: "active" },
        { id: randomUUID(), orgId: orgB, userId: ownerB, role: "owner", status: "active" },
      ],
    });
    await seedEmail(pendingEmailId, "team_invite", orgA, null, "pending");
    await seedEmail(deadEmailId, "customer_portal_access", orgA, null, "dead_letter");
    await seedEmail(resetEmailId, "password_reset", null, ownerA, "pending");
    await adminClient.backgroundJobRun.create({
      data: {
        id: randomUUID(), orgId: orgA, jobName: "supplier-price-sync", status: "succeeded",
        attempt: 1, correlationId: "corr-ops-1", countsJson: { proposed: 1 },
        triggerSource: "cron", finishedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    await adminClient.$executeRaw(Prisma.sql`delete from public.email_outbox where id in (${pendingEmailId}::uuid, ${deadEmailId}::uuid, ${resetEmailId}::uuid)`);
    await adminClient.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
    await appClient.$disconnect();
    await adminClient.$disconnect();
  });

  it("job runs: owner same-org sees, technician and foreign owner do not", async () => {
    const asOwner = await inSession(ownerA, orgA, "owner", () => store.listJobRuns(orgA, undefined, { limit: 50, offset: 0 }));
    expect(asOwner).toHaveLength(1);
    const asTech = await inSession(techA, orgA, "technician", () => store.listJobRuns(orgA, undefined, { limit: 50, offset: 0 }));
    expect(asTech).toEqual([]);
    const asForeign = await inSession(ownerB, orgB, "owner", () => store.listJobRuns(orgA, undefined, { limit: 50, offset: 0 }));
    expect(asForeign).toEqual([]);
  });

  it("audit: session-bound insert, owner read, append-only (update/delete denied)", async () => {
    await inSession(ownerA, orgA, "owner", () =>
      store.recordAudit({
        actor: { userId: ownerA, orgId: orgA, role: "owner" },
        seam: "email_outbox", action: "mark_reviewed", targetId: deadEmailId,
        beforeStatus: "dead_letter", afterStatus: "dead_letter", outcome: "succeeded",
      }),
    );
    const seen = await inSession(ownerA, orgA, "owner", () => prisma.operatorActionAudit.findMany({ where: { orgId: orgA } }));
    expect(seen).toHaveLength(1);
    const asTech = await inSession(techA, orgA, "technician", () => prisma.operatorActionAudit.findMany({ where: { orgId: orgA } }));
    expect(asTech).toEqual([]);
    const asForeign = await inSession(ownerB, orgB, "owner", () => prisma.operatorActionAudit.findMany({ where: { orgId: orgA } }));
    expect(asForeign).toEqual([]);
    // Forged actor insert is denied by the session-bound policy.
    await expect(
      inSession(ownerA, orgA, "owner", () =>
        store.recordAudit({
          actor: { userId: techA, orgId: orgA, role: "owner" },
          seam: "email_outbox", action: "mark_reviewed", targetId: deadEmailId, outcome: "succeeded",
        }),
      ),
    ).rejects.toThrow();
    // Append-only: no UPDATE/DELETE policy (and grants revoked at provision).
    await expect(
      inSession(ownerA, orgA, "owner", () =>
        prisma.operatorActionAudit.updateMany({ where: { orgId: orgA }, data: { outcome: "failed" } }),
      ),
    ).rejects.toThrow();
    await expect(
      inSession(ownerA, orgA, "owner", () => prisma.operatorActionAudit.deleteMany({ where: { orgId: orgA } })),
    ).rejects.toThrow();
  });

  it("email operator list: org invite/portal only, redacted, reset excluded", async () => {
    const rows = await store.listEmailOutbox(orgA, undefined, { limit: 50, offset: 0 });
    expect(rows.map((row) => row.id).sort()).toEqual([deadEmailId, pendingEmailId].sort());
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain("sealed-fixture");
    expect(serialized).not.toContain(digest);
    expect(serialized).not.toContain("dedupe-");
    expect(rows.find((row) => row.id === deadEmailId)?.reissuance?.warning).toContain("revokes the prior link");
    const foreign = await store.listEmailOutbox(orgB, undefined, { limit: 50, offset: 0 });
    expect(foreign).toEqual([]);
    expect(await store.getEmailOutbox(orgA, resetEmailId)).toBeNull();
    expect(await store.getEmailOutbox(orgB, pendingEmailId)).toBeNull();
  });

  it("make-due: pending becomes due, terminal and foreign rows refuse", async () => {
    expect(await store.makeEmailDue(orgA, deadEmailId)).toBe(false);
    expect(await store.makeEmailDue(orgB, pendingEmailId)).toBe(false);
    expect(await store.makeEmailDue(orgA, resetEmailId)).toBe(false);
    expect(await store.makeEmailDue(orgA, pendingEmailId)).toBe(true);
    const row = await store.getEmailOutbox(orgA, pendingEmailId);
    expect(new Date(row!.nextAttemptAt).getTime()).toBeLessThanOrEqual(Date.now() + 5_000);
  });
});
