import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import { prisma } from "../db/client";
import { runWithDatabaseSession } from "../db/requestSession";
import { CrmService } from "../modules/crm/service";
import { getAthenaOrganizationPolicy, updateAthenaOrganizationPolicy } from "../modules/athena-kernel/organizationPolicy";
import { createPrismaClient } from "../db/createPrismaClient";

function isolatedDatabaseUrl(name: "TEST_DATABASE_ADMIN_URL" | "TEST_DATABASE_URL"): string {
  const url = process.env[name];
  if (!url || !/^postgresql:\/\/[^@]+@127\.0\.0\.1:\d+\/tradeos_test\?schema=public$/.test(url)) {
    throw new Error(`Organization settings concurrency test requires an isolated local ${name}`);
  }
  return url;
}

const admin = createPrismaClient(isolatedDatabaseUrl("TEST_DATABASE_ADMIN_URL"));
const app = createPrismaClient(isolatedDatabaseUrl("TEST_DATABASE_URL"), { max: 4 }); // lock-race subject: needs concurrent sessions

describe("organization settings concurrent writes", () => {
  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const userId = randomUUID();
  const auth = { orgId, userId, role: "owner" as const };

  beforeAll(async () => {
    await admin.organization.createMany({ data: [
      { id: orgId, name: "Concurrent settings test" },
      { id: otherOrgId, name: "Other policy tenant" },
    ] });
    await admin.appUser.create({
      data: { id: userId, authSubject: userId, email: `${userId}@example.test` },
    });
    await admin.organizationMembership.createMany({
      data: [orgId, otherOrgId].map((id) => ({ orgId: id, userId, role: "owner", status: "active" })),
    });
    await admin.organizationSettings.create({
      data: { orgId, settingsJson: { currency: "USD" } },
    });
  });

  afterAll(async () => {
    try {
      await admin.organization.deleteMany({ where: { id: { in: [orgId, otherOrgId] } } });
      await admin.appUser.deleteMany({ where: { id: userId } });
    } finally {
      await Promise.all([admin.$disconnect(), app.$disconnect()]);
    }
  });

  it("preserves another writer's settings while saving the company profile", async () => {
    const sessionName = `settings-race-${orgId}`;
    let companyWrite: Promise<unknown> | undefined;

    try {
      await runWithDatabaseSession(app, auth, async () => {
        await prisma.organization.update({ where: { id: orgId }, data: { name: "Settings writer" } });

        companyWrite = runWithDatabaseSession(app, auth, async () => {
          await prisma.$queryRaw`select set_config('application_name', ${sessionName}, true)`;
          return new CrmService().upsertCompanyProfile(orgId, {
            companyName: "CRM writer",
            email: "saved@example.test",
          });
        });
        // The blocked writer resumes when this transaction commits.
        void companyWrite.catch(() => undefined);

        const deadline = Date.now() + 3_000;
        let blocked = false;
        while (!blocked && Date.now() < deadline) {
          const [result] = await admin.$queryRaw<{ blocked: boolean }[]>`
            select exists (
              select 1 from pg_stat_activity
              where application_name = ${sessionName} and wait_event_type = 'Lock'
            ) as blocked
          `;
          blocked = result.blocked;
          if (!blocked) await delay(20);
        }
        expect(blocked).toBe(true);
        await prisma.organizationSettings.update({
          where: { orgId },
          data: { settingsJson: { currency: "CAD" } },
        });
      });
    } finally {
      await companyWrite;
    }

    const saved = await admin.organizationSettings.findUniqueOrThrow({ where: { orgId } });
    expect(saved.settingsJson).toMatchObject({ currency: "CAD", companyName: "CRM writer", email: "saved@example.test" });
  }, 15_000);

  it("checks the expected policy revision under the lock and attributes the one committed write", async () => {
    const read = () => runWithDatabaseSession(app, auth, () => getAthenaOrganizationPolicy(auth));
    const write = () => runWithDatabaseSession(app, auth, () => updateAthenaOrganizationPolicy(auth, {
      version: 1,
      expectedRevision: 0,
      allowModelDrafts: false,
    }));

    const previous = await admin.organizationSettings.findUniqueOrThrow({ where: { orgId } });
    expect(await read()).toEqual({ version: 1, revision: 0, allowModelDrafts: true, allowWebResearch: false });
    const results = await Promise.allSettled([write(), write()]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toEqual([
      { status: "rejected", reason: expect.objectContaining({ statusCode: 409 }) },
    ]);
    expect(await read()).toEqual({ version: 1, revision: 1, allowModelDrafts: false, allowWebResearch: false });
    expect(await admin.organizationSettings.findUniqueOrThrow({ where: { orgId } })).toMatchObject({
      settingsJson: expect.objectContaining(previous.settingsJson as object),
    });
    const otherAuth = { ...auth, orgId: otherOrgId };
    const otherPolicy = await runWithDatabaseSession(app, otherAuth, () => getAthenaOrganizationPolicy(otherAuth));
    expect(otherPolicy).toEqual({ version: 1, revision: 0, allowModelDrafts: true, allowWebResearch: false });
    await expect(runWithDatabaseSession(app, auth, () => updateAthenaOrganizationPolicy(otherAuth, {
      version: 1,
      expectedRevision: 0,
      allowModelDrafts: false,
    }))).rejects.toMatchObject({ statusCode: 404 });
    expect(await admin.organizationSettings.findUnique({ where: { orgId: otherOrgId } })).toBeNull();

    const events = await admin.athenaAuditEvent.findMany({ where: { orgId } });
    expect(events).toEqual([expect.objectContaining({
      actorUserId: userId,
      eventType: "security_decision",
      metadataJson: expect.objectContaining({
        eventSource: "athena_organization_policy",
        decision: "pause_model_drafts",
        policyRevision: 1,
      }),
    })]);
  });

});
