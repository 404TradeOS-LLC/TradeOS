import { randomBytes, randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { createPrismaEmailOutboxStore, enqueueEmailOutbox } from "../db/emailOutboxStore";
import { getRequestDatabaseClient, runWithDatabaseSession } from "../db/requestSession";
import { dispatchEmailOutbox } from "../modules/email/outboxDispatcher";
import { unsealEmailOutboxPayload } from "../modules/email/outbox";
import { EmailProviderError } from "../modules/email/service";

// Test-only sealing key generated in the test environment.
process.env.EMAIL_OUTBOX_SEALING_KEY = randomBytes(32).toString("base64");
// Enqueue freezes the provider request from process configuration.
process.env.EMAIL_FROM = "TradeOS <hello@example.com>";
process.env.APP_BASE_URL = "https://example.com";
const dispatchEnv = {
  ...process.env,
  RESEND_API_KEY: "test-only",
  EMAIL_FROM: "TradeOS <hello@example.com>",
  APP_BASE_URL: "https://example.com",
} as NodeJS.ProcessEnv;

function required(name: string): string {
  if (!process.env[name]) throw new Error(`${name} is required for disposable PostgreSQL evidence`);
  return process.env[name]!;
}
const admin = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_ADMIN_URL") } } });
const client = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_URL") } } });
const store = createPrismaEmailOutboxStore(client);

const orgA = randomUUID();
const orgB = randomUUID();
const ownerA = randomUUID();
const ownerB = randomUUID();

function inSession<T>(userId: string, orgId: string, operation: () => Promise<T>): Promise<T> {
  return runWithDatabaseSession(
    client,
    { userId, orgId, role: "owner", email: "owner@example.com" } as never,
    operation,
  );
}

async function enqueueInvite(orgId: string, token: string, sessionOrgId: string = orgId): Promise<string> {
  return inSession(ownerA, sessionOrgId, async () => {
    const tx = getRequestDatabaseClient();
    if (!tx) throw new Error("request transaction missing");
    const outbox = await enqueueEmailOutbox(tx, {
      kind: "team_invite",
      orgId,
      userId: null,
      payload: {
        to: "tech@example.com",
        role: "technician",
        token,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    return outbox.id;
  });
}

async function readOutbox(id: string) {
  const rows = await admin.$queryRaw<Array<{
    status: string;
    attempts: number;
    sealed_payload: string | null;
    org_id: string | null;
    user_id: string | null;
    last_failure_code: string | null;
    provider_message_id: string | null;
    first_attempt_at: Date | null;
    dedupe_key: string;
    seal_key_id: string;
  }>>`select status, attempts, sealed_payload, org_id::text as org_id, user_id::text as user_id, last_failure_code, provider_message_id, first_attempt_at, dedupe_key, seal_key_id from email_outbox where id = ${id}::uuid`;
  return rows[0];
}

describe("email outbox (real PostgreSQL, S074)", () => {
  beforeAll(async () => {
    await admin.organization.createMany({ data: [{ id: orgA, name: "Outbox Org A" }, { id: orgB, name: "Outbox Org B" }] });
    await admin.appUser.createMany({
      data: [
        { id: ownerA, authSubject: `outbox-a-${ownerA}`, email: `outbox-a-${ownerA}@example.com` },
        { id: ownerB, authSubject: `outbox-b-${ownerB}`, email: `outbox-b-${ownerB}@example.com` },
      ],
    });
  });

  afterAll(async () => {
    await admin.$executeRaw`delete from email_delivery_messages where org_id in (${orgA}::uuid, ${orgB}::uuid)`;
    await admin.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
    await admin.appUser.deleteMany({ where: { id: { in: [ownerA, ownerB] } } });
    await Promise.all([client.$disconnect(), admin.$disconnect()]);
  });

  it("enqueues sealed intent in the issuance session and denies cross-org enqueue and direct reads", async () => {
    const token = `invite-token-${randomUUID()}`;
    const id = await enqueueInvite(orgA, token);
    const row = await readOutbox(id);
    expect(row.status).toBe("pending");
    expect(row.sealed_payload).not.toContain(token);
    expect(row.sealed_payload).not.toContain("tech@example.com");

    // Cross-org enqueue: session org A cannot write org B delivery state.
    await expect(enqueueInvite(orgB, `invite-token-${randomUUID()}`, orgA)).rejects.toThrow();

    // No tenant session can read delivery state or sealed payloads, even
    // its own org's (no SELECT policy; SELECT grant revoked).
    await expect(
      inSession(ownerA, orgA, async () => {
        const tx = getRequestDatabaseClient()!;
        return tx.$queryRaw`select id from email_outbox where id = ${id}::uuid`;
      }),
    ).rejects.toThrow();
    await expect(
      inSession(ownerB, orgB, async () => {
        const tx = getRequestDatabaseClient()!;
        return tx.$executeRaw`update email_outbox set status = 'sent' where id = ${id}::uuid`;
      }),
    ).rejects.toThrow();
  });

  it("dispatches exactly once, completes with #927 journal correlation, and wipes the sealed payload", async () => {
    const id = await enqueueInvite(orgA, `invite-token-${randomUUID()}`);
    const sends: string[] = [];
    const sender = {
      send: async (kind: string, payload: { token: string }) => {
        sends.push(`${kind}:${payload.token}`);
        return { sent: true, providerMessageId: `re_outbox_${id}` };
      },
    };
    const first = await dispatchEmailOutbox({ store, sender: sender as never, onlyId: id, env: dispatchEnv });
    expect(first.sent).toBe(1);
    // Duplicate dispatch cannot send twice: the row is terminal.
    const second = await dispatchEmailOutbox({ store, sender: sender as never, onlyId: id, env: dispatchEnv });
    expect(second.claimed).toBe(0);
    expect(sends).toHaveLength(1);

    const row = await readOutbox(id);
    expect(row.status).toBe("sent");
    expect(row.sealed_payload).toBeNull();
    expect(row.provider_message_id).toBe(`re_outbox_${id}`);
    const journal = await admin.$queryRaw<Array<{ org_id: string; kind: string }>>`
      select org_id::text as org_id, kind from email_delivery_messages where provider_message_id = ${`re_outbox_${id}`}`;
    expect(journal).toEqual([{ org_id: orgA, kind: "team_invite" }]);
  });

  it("retries with bounded attempts and dead-letters without exposing bearer material", async () => {
    const id = await enqueueInvite(orgA, `invite-token-${randomUUID()}`);
    const sender = {
      send: async () => {
        throw new EmailProviderError(503);
      },
    };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      // Make the row due again without waiting out the backoff.
      await admin.$executeRaw`update email_outbox set next_attempt_at = now() - interval '1 second' where id = ${id}::uuid and status = 'pending'`;
      const summary = await dispatchEmailOutbox({ store, sender: sender as never, onlyId: id, env: dispatchEnv });
      expect(summary.claimed).toBe(1);
    }
    const row = await readOutbox(id);
    expect(row.status).toBe("dead_letter");
    expect(row.attempts).toBe(5);
    expect(row.sealed_payload).toBeNull();
    expect(row.last_failure_code).toBe("provider_http_503");
    const after = await dispatchEmailOutbox({ store, sender: sender as never, onlyId: id, env: dispatchEnv });
    expect(after.claimed).toBe(0);
  });

  it("dead-letters a final-attempt claim whose dispatcher died before recording failure", async () => {
    const id = await enqueueInvite(orgA, `invite-token-${randomUUID()}`);
    // Simulate a dispatcher that claimed the fifth attempt and died: the
    // row is 'sending' at the attempt bound with an expired lease.
    await admin.$executeRaw`
      update email_outbox
      set status = 'sending', attempts = 5,
          claimed_at = now() - interval '10 minutes',
          claim_token = ${randomUUID()}::uuid
      where id = ${id}::uuid`;
    const sends: string[] = [];
    const sender = {
      send: async () => {
        sends.push("sent");
        return { sent: true, providerMessageId: `re_outbox_${id}` };
      },
    };
    const summary = await dispatchEmailOutbox({ store, sender: sender as never, onlyId: id, env: dispatchEnv });
    expect(summary.claimed).toBe(0);
    expect(sends).toHaveLength(0);
    const row = await readOutbox(id);
    expect(row.status).toBe("dead_letter");
    expect(row.attempts).toBe(5);
    expect(row.sealed_payload).toBeNull();
    expect(row.last_failure_code).toBe("claim_lease_expired");
  });

  it("stores password-reset delivery state user-wide with no guessed tenant", async () => {
    const token = `reset-token-${randomUUID()}`;
    const id = await client.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);
      await tx.$queryRaw(Prisma.sql`select set_config('app.user_id', ${ownerA}, true)`);
      const outbox = await enqueueEmailOutbox(tx, {
        kind: "password_reset",
        orgId: null,
        userId: ownerA,
        payload: { to: "owner@example.com", token, expiresAt: new Date(Date.now() + 60_000).toISOString() },
      });
      return outbox.id;
    });
    const row = await readOutbox(id);
    expect(row.org_id).toBeNull();
    expect(row.user_id).toBe(ownerA);
    expect(row.sealed_payload).not.toContain(token);

    // Another user's reset row cannot be enqueued from this session.
    await expect(
      client.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);
        await tx.$queryRaw(Prisma.sql`select set_config('app.user_id', ${ownerA}, true)`);
        return enqueueEmailOutbox(tx, {
          kind: "password_reset",
          orgId: null,
          userId: ownerB,
          payload: { to: "other@example.com", token: `reset-token-${randomUUID()}`, expiresAt: new Date(Date.now() + 60_000).toISOString() },
        });
      }),
    ).rejects.toThrow();
  });

  it("freezes the provider request in the sealed payload at enqueue", async () => {
    const token = `invite-token-${randomUUID()}`;
    const id = await enqueueInvite(orgA, token);
    const row = await readOutbox(id);
    const payload = unsealEmailOutboxPayload(
      "team_invite",
      row.dedupe_key,
      row.sealed_payload!,
      row.seal_key_id,
      process.env,
    );
    expect(payload.providerRequest?.from).toBe("TradeOS <hello@example.com>");
    expect(payload.providerRequest?.to).toEqual(["tech@example.com"]);
    expect(payload.providerRequest?.text).toContain("https://example.com/invite/accept?token=");
    expect(row.first_attempt_at).toBeNull();
  });

  it("releases an unstarted claim back to pending with the attempt unburned", async () => {
    const id = await enqueueInvite(orgA, `invite-token-${randomUUID()}`);
    const claimToken = randomUUID();
    const claimed = await store.claimDue({ limit: 1, claimToken, onlyId: id });
    expect(claimed).toHaveLength(1);
    expect(claimed[0].attempts).toBe(1);
    expect(claimed[0].firstAttemptAt).not.toBeNull();
    expect(await store.release({ id, claimToken })).toBe(true);
    const row = await readOutbox(id);
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(0);
    // Never sent: no idempotency window has started.
    expect(row.first_attempt_at).toBeNull();
    expect(row.sealed_payload).not.toBeNull();
    // Immediately claimable by the next dispatch.
    const sender = { send: async () => ({ sent: true, providerMessageId: `re_outbox_${id}` }) };
    const summary = await dispatchEmailOutbox({ store, sender: sender as never, onlyId: id, env: dispatchEnv });
    expect(summary.sent).toBe(1);
  });

  it("dead-letters a retry outside the 24-hour idempotency window without sending", async () => {
    const id = await enqueueInvite(orgA, `invite-token-${randomUUID()}`);
    // First potentially-accepted attempt was 25 hours ago (daily-cron
    // cadence); the provider Idempotency-Key is no longer retained.
    await admin.$executeRaw`
      update email_outbox
      set attempts = 1, first_attempt_at = now() - interval '25 hours',
          next_attempt_at = now() - interval '1 second'
      where id = ${id}::uuid`;
    const sends: string[] = [];
    const sender = {
      send: async () => {
        sends.push("sent");
        return { sent: true, providerMessageId: `re_outbox_${id}` };
      },
    };
    const summary = await dispatchEmailOutbox({ store, sender: sender as never, onlyId: id, env: dispatchEnv });
    expect(sends).toHaveLength(0);
    expect(summary.deadLettered).toBe(1);
    const row = await readOutbox(id);
    expect(row.status).toBe("dead_letter");
    expect(row.sealed_payload).toBeNull();
    expect(row.last_failure_code).toBe("idempotency_window_expired");
  });
});
