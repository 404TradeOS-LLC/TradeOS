import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../db/client";
import { runWithDatabaseSession } from "../db/requestSession";
import { CrmService } from "../modules/crm/service";

function isolatedDatabaseUrl(name: "TEST_DATABASE_ADMIN_URL" | "TEST_DATABASE_URL"): string {
  const url = process.env[name];
  if (!url || !/^postgresql:\/\/[^@]+@127\.0\.0\.1:\d+\/tradeos_test\?schema=public$/.test(url)) {
    throw new Error(`Organization settings concurrency test requires an isolated local ${name}`);
  }
  return url;
}

const admin = new PrismaClient({ datasources: { db: { url: isolatedDatabaseUrl("TEST_DATABASE_ADMIN_URL") } } });
const app = new PrismaClient({ datasources: { db: { url: isolatedDatabaseUrl("TEST_DATABASE_URL") } } });

describe("organization settings concurrent writes", () => {
  const orgId = randomUUID();
  const userId = randomUUID();
  const auth = { orgId, userId, role: "owner" as const };

  beforeAll(async () => {
    await admin.organization.create({ data: { id: orgId, name: "Concurrent settings test" } });
    await admin.appUser.create({
      data: { id: userId, authSubject: userId, email: `${userId}@example.test` },
    });
    await admin.organizationMembership.create({
      data: { orgId, userId, role: "owner", status: "active" },
    });
    await admin.organizationSettings.create({
      data: { orgId, settingsJson: { currency: "USD" } },
    });
  });

  afterAll(async () => {
    try {
      await admin.organization.deleteMany({ where: { id: orgId } });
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
});
