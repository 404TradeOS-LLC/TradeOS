import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { createPrismaResendDeliveryJournalStore } from "../db/resendDeliveryJournalStore";
import { processVerifiedResendDeliveryEvent, recordOutboundDeliveryMessage } from "../modules/email/deliveryJournal";

function required(name: string): string {
  if (!process.env[name]) throw new Error(`${name} is required for disposable PostgreSQL evidence`);
  return process.env[name]!;
}
const admin = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_ADMIN_URL") } } });
const client = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_URL") } } });
const store = createPrismaResendDeliveryJournalStore(client);
const orgId = randomUUID();
async function outbound() {
  const id = randomUUID();
  await recordOutboundDeliveryMessage(store, { providerMessageId: id, kind: "team_invite", orgId });
  return id;
}
function event(id: string, type: string, createdAt: string, bounceType?: string) {
  const data = { email_id: id, ...(bounceType ? { bounce: { type: bounceType } } : {}) };
  return { svixId: randomUUID(), type, createdAt, data, rawPayload: Buffer.from(JSON.stringify({ type, created_at: createdAt, data })) };
}
async function read(id: string) {
  const rows = await admin.$queryRaw<Array<{ status: string; suppression_candidate: boolean }>>`select status, suppression_candidate from email_delivery_messages where provider_message_id = ${id}`;
  return rows[0];
}
describe("Resend delivery journal event ordering (real PostgreSQL)", () => {
  beforeAll(async () => { await admin.organization.create({ data: { id: orgId, name: "Disposable email ordering fixture" } }); });
  afterAll(async () => {
    await admin.$executeRaw`delete from email_delivery_events where org_id = ${orgId}::uuid`;
    await admin.organization.delete({ where: { id: orgId } });
    await Promise.all([client.$disconnect(), admin.$disconnect()]);
  });
  it("retains delivered status when an older sent callback arrives later", async () => {
    const id = await outbound();
    await processVerifiedResendDeliveryEvent(store, event(id, "email.delivered", "2026-11-06T12:02:00Z"));
    await processVerifiedResendDeliveryEvent(store, event(id, "email.sent", "2026-11-06T12:01:00Z"));
    expect((await read(id)).status).toBe("delivered");
  });
  it("retains every event and a bounce candidate even when the bounce is older", async () => {
    const id = await outbound();
    await processVerifiedResendDeliveryEvent(store, event(id, "email.delivered", "2026-11-06T12:02:00Z"));
    await processVerifiedResendDeliveryEvent(store, event(id, "email.bounced", "2026-11-06T12:01:00Z", "Permanent"));
    expect(await read(id)).toEqual({ status: "delivered", suppression_candidate: true });
    const rows = await admin.$queryRaw<Array<{ count: bigint }>>`select count(*) as count from email_delivery_events where provider_message_id = ${id}`;
    expect(Number(rows[0].count)).toBe(2);
  });
  it("does not flag a transient bounce as a suppression candidate (#927 P2)", async () => {
    const id = await outbound();
    await processVerifiedResendDeliveryEvent(store, event(id, "email.bounced", "2026-11-06T12:01:00Z", "Transient"));
    expect(await read(id)).toEqual({ status: "bounced", suppression_candidate: false });
  });
  it("still advances status for a genuinely newer event and ignores unrelated event types", async () => {
    const id = await outbound();
    await processVerifiedResendDeliveryEvent(store, event(id, "email.sent", "2026-11-06T12:01:00Z"));
    await processVerifiedResendDeliveryEvent(store, event(id, "email.opened", "2026-11-06T12:03:00Z"));
    const delivered = event(id, "email.delivered", "2026-11-06T12:02:00Z");
    await processVerifiedResendDeliveryEvent(store, delivered);
    expect((await processVerifiedResendDeliveryEvent(store, delivered)).outcome).toBe("duplicate");
    expect((await read(id)).status).toBe("delivered");
    const rows = await admin.$queryRaw<Array<{ count: bigint }>>`select count(*) as count from email_delivery_events where provider_message_id = ${id}`;
    expect(Number(rows[0].count)).toBe(3);
  });
  it("normalizes timezone offsets and preserves newest status under concurrent callbacks", async () => {
    const id = await outbound();
    await Promise.all([
      processVerifiedResendDeliveryEvent(store, event(id, "email.delivered", "2026-11-06T12:02:00Z")),
      processVerifiedResendDeliveryEvent(store, event(id, "email.sent", "2026-11-06T13:01:00+01:00")),
    ]);
    expect((await read(id)).status).toBe("delivered");
  });

  it("gives a tenant session setting the legacy app.resend_webhook GUC nothing (#927 P1)", async () => {
    const id = await outbound();
    const otherOrgId = randomUUID();
    await admin.organization.create({ data: { id: otherOrgId, name: "Disposable email GUC fixture" } });
    try {
      const otherId = randomUUID();
      await recordOutboundDeliveryMessage(store, { providerMessageId: otherId, kind: "team_invite", orgId: otherOrgId });
      // Tenant session for orgId that also sets the legacy flag: reads stay
      // org-scoped and direct writes stay denied.
      const visible = await client.$transaction(async (transaction) => {
        await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${orgId}, true)`);
        await transaction.$queryRaw(Prisma.sql`select set_config('app.role', 'admin', true)`);
        await transaction.$queryRaw(Prisma.sql`select set_config('app.resend_webhook', 'true', true)`);
        return transaction.$queryRaw<Array<{ provider_message_id: string }>>(
          Prisma.sql`select provider_message_id from email_delivery_messages where provider_message_id in (${id}, ${otherId})`,
        );
      });
      expect(visible).toEqual([{ provider_message_id: id }]);
      await expect(
        client.$transaction(async (transaction) => {
          await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${orgId}, true)`);
          await transaction.$queryRaw(Prisma.sql`select set_config('app.role', 'admin', true)`);
          await transaction.$queryRaw(Prisma.sql`select set_config('app.resend_webhook', 'true', true)`);
          return transaction.$executeRaw(Prisma.sql`
            update email_delivery_messages set status = 'bounced'
            where provider_message_id = ${otherId}
          `);
        }),
      ).resolves.toBe(0);
      await expect(
        client.$transaction(async (transaction) => {
          await transaction.$queryRaw(Prisma.sql`select set_config('app.resend_webhook', 'true', true)`);
          return transaction.$executeRaw(Prisma.sql`
            insert into email_delivery_messages (provider_message_id, org_id, kind, status)
            values (${randomUUID()}, ${otherOrgId}::uuid, 'team_invite', 'sent')
          `);
        }),
      ).rejects.toThrow();
      expect((await read(otherId)).status).toBe("sent");
    } finally {
      await admin.$executeRaw`delete from email_delivery_messages where org_id = ${otherOrgId}::uuid`;
      await admin.organization.delete({ where: { id: otherOrgId } });
    }
  });
  it("rejects inconsistent function arguments and records unmatched/unknown events", async () => {
    const id = await outbound();
    // Status that does not match the event type is refused in the database.
    await expect(
      client.$queryRaw(Prisma.sql`
        select * from tradeos_private.process_resend_delivery_event(
          ${randomUUID()}, 'email.delivered', ${id}, ${"b".repeat(64)},
          '{"eventType":"email.delivered","createdAt":"2026-11-06T12:02:00.000Z"}'::jsonb,
          'bounced', true
        )
      `),
    ).rejects.toThrow();
    // Non-allowlisted metadata keys are refused.
    await expect(
      client.$queryRaw(Prisma.sql`
        select * from tradeos_private.process_resend_delivery_event(
          ${randomUUID()}, 'email.delivered', ${id}, ${"b".repeat(64)},
          '{"eventType":"email.delivered","createdAt":"2026-11-06T12:02:00.000Z","orgId":"x"}'::jsonb,
          'delivered', false
        )
      `),
    ).rejects.toThrow();
    const unmatched = await processVerifiedResendDeliveryEvent(
      store,
      event(randomUUID(), "email.delivered", "2026-11-06T12:02:00Z"),
    );
    expect(unmatched).toMatchObject({ outcome: "recorded_unmatched", orgId: null });
    const unknown = await processVerifiedResendDeliveryEvent(
      store,
      event(id, "email.opened", "2026-11-06T12:03:00Z"),
    );
    expect(unknown).toMatchObject({ outcome: "ignored_unknown_type", orgId });
    expect((await read(id)).status).toBe("sent");
  });
});
