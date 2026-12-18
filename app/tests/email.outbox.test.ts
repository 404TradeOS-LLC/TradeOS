import { randomBytes } from "node:crypto";
import {
  classifyEmailOutboxFailure,
  emailOutboxNextAttemptAt,
  isEmailOutboxSealingConfigured,
  sealEmailOutboxPayload,
  unsealEmailOutboxPayload,
  EmailOutboxSealingError,
} from "../modules/email/outbox";
import {
  dispatchEmailOutbox,
  type ClaimedEmailOutboxRow,
  type EmailOutboxSender,
  type EmailOutboxStore,
} from "../modules/email/outboxDispatcher";
import { EmailProviderError, providerIdempotencyKeyFor } from "../modules/email/service";
import { hashRecipientAddress } from "../modules/email/deliveryJournal";

// Test-only sealing key generated in the test environment. Never a real
// staging/production value; Billy places those himself.
const testKey = randomBytes(32).toString("base64");
const previousKey = randomBytes(32).toString("base64");
const env = {
  EMAIL_OUTBOX_SEALING_KEY: testKey,
  RESEND_API_KEY: "test-only",
  EMAIL_FROM: "TradeOS <hello@example.com>",
  APP_BASE_URL: "https://example.com",
} as NodeJS.ProcessEnv;

const payload = {
  to: "customer@example.com",
  token: "raw-bearer-token-value",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};

describe("email outbox sealing (S074)", () => {
  it("seals and unseals the payload with no plaintext bearer or recipient at rest", () => {
    const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", payload.token);
    const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, payload, env);
    expect(sealed.sealedPayload).not.toContain(payload.token);
    expect(sealed.sealedPayload).not.toContain(payload.to);
    expect(sealed.sealKeyId).toMatch(/^[0-9a-f]{16}$/);
    expect(unsealEmailOutboxPayload("customer_portal_access", dedupeKey, sealed.sealedPayload, sealed.sealKeyId, env)).toEqual(payload);
  });

  it("fails closed when the sealing key is absent or invalid", () => {
    expect(isEmailOutboxSealingConfigured({} as NodeJS.ProcessEnv)).toBe(false);
    expect(() => sealEmailOutboxPayload("password_reset", "k", payload, {} as NodeJS.ProcessEnv)).toThrow(EmailOutboxSealingError);
    expect(isEmailOutboxSealingConfigured({ EMAIL_OUTBOX_SEALING_KEY: "not-a-32-byte-key" } as NodeJS.ProcessEnv)).toBe(false);
    expect(() =>
      sealEmailOutboxPayload("password_reset", "k", payload, { EMAIL_OUTBOX_SEALING_KEY: Buffer.alloc(16).toString("base64") } as NodeJS.ProcessEnv),
    ).toThrow(EmailOutboxSealingError);
  });

  it("binds ciphertext to kind and dedupe key (AAD) and rejects tampering", () => {
    const dedupeKey = providerIdempotencyKeyFor("team_invite", payload.token);
    const sealed = sealEmailOutboxPayload("team_invite", dedupeKey, { ...payload, role: "technician" }, env);
    expect(() => unsealEmailOutboxPayload("team_invite", "other-key", sealed.sealedPayload, sealed.sealKeyId, env)).toThrow(EmailOutboxSealingError);
    const tampered = sealed.sealedPayload.slice(0, -2) + "AA";
    expect(() => unsealEmailOutboxPayload("team_invite", dedupeKey, tampered, sealed.sealKeyId, env)).toThrow(EmailOutboxSealingError);
  });

  it("unseals rows sealed under the previous key during rotation", () => {
    const dedupeKey = providerIdempotencyKeyFor("password_reset", payload.token);
    const sealed = sealEmailOutboxPayload("password_reset", dedupeKey, payload, { EMAIL_OUTBOX_SEALING_KEY: previousKey } as NodeJS.ProcessEnv);
    const rotated = { ...env, EMAIL_OUTBOX_SEALING_KEY_PREVIOUS: previousKey } as NodeJS.ProcessEnv;
    expect(unsealEmailOutboxPayload("password_reset", dedupeKey, sealed.sealedPayload, sealed.sealKeyId, rotated)).toEqual(payload);
    expect(() => unsealEmailOutboxPayload("password_reset", dedupeKey, sealed.sealedPayload, sealed.sealKeyId, env)).toThrow(
      expect.objectContaining({ code: "sealing_key_unavailable" }),
    );
  });

  it("classifies provider failures with bounded codes", () => {
    expect(classifyEmailOutboxFailure(new EmailProviderError(500))).toEqual({ code: "provider_http_500", retryable: true });
    expect(classifyEmailOutboxFailure(new EmailProviderError(429))).toEqual({ code: "provider_http_429", retryable: true });
    expect(classifyEmailOutboxFailure(new EmailProviderError(422))).toEqual({ code: "provider_http_422", retryable: false });
    expect(classifyEmailOutboxFailure(new Error("Transactional email is not configured"))).toEqual({
      code: "provider_not_configured",
      retryable: true,
    });
    const timeout = new Error("timed out");
    timeout.name = "TimeoutError";
    expect(classifyEmailOutboxFailure(timeout)).toEqual({ code: "provider_timeout", retryable: true });
    expect(classifyEmailOutboxFailure(new Error("socket hang up"))).toEqual({ code: "provider_unreachable", retryable: true });
  });

  it("uses deterministic S038 exponential backoff", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    expect(emailOutboxNextAttemptAt(1, now).getTime() - now.getTime()).toBe(2_000);
    expect(emailOutboxNextAttemptAt(4, now).getTime() - now.getTime()).toBe(16_000);
  });
});

function claimedRow(overrides: Partial<ClaimedEmailOutboxRow> = {}): ClaimedEmailOutboxRow {
  const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", payload.token);
  const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, payload, env);
  return {
    id: "10000000-0000-0000-0000-0000000000aa",
    kind: "customer_portal_access",
    orgId: "10000000-0000-0000-0000-000000000001",
    dedupeKey,
    providerIdempotencyKey: dedupeKey,
    recipientDigest: hashRecipientAddress(payload.to),
    sealedPayload: sealed.sealedPayload,
    sealKeyId: sealed.sealKeyId,
    attempts: 1,
    ...overrides,
  };
}

function fakeStore(rows: ClaimedEmailOutboxRow[]) {
  const store: EmailOutboxStore & { complete: jest.Mock; fail: jest.Mock; claimDue: jest.Mock } = {
    claimDue: jest.fn(async () => rows),
    complete: jest.fn(async () => true),
    fail: jest.fn(async (input: { retryable: boolean }) => (input.retryable ? "pending" : "dead_letter")),
  };
  return store;
}

describe("email outbox dispatcher (S074)", () => {
  it("sends the sealed original once and completes with journal correlation inputs", async () => {
    const store = fakeStore([claimedRow()]);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true, providerMessageId: "re_123" })) };
    const summary = await dispatchEmailOutbox({ store, sender, env });
    expect(summary).toEqual(expect.objectContaining({ claimed: 1, sent: 1, deadLettered: 0 }));
    expect(sender.send).toHaveBeenCalledWith("customer_portal_access", payload);
    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        providerMessageId: "re_123",
        kind: "customer_portal_access",
        orgId: "10000000-0000-0000-0000-000000000001",
        recipientDigest: hashRecipientAddress(payload.to),
      }),
    );
    expect(store.fail).not.toHaveBeenCalled();
  });

  it("schedules a bounded retry on provider 5xx and dead-letters on provider 4xx", async () => {
    const retryStore = fakeStore([claimedRow()]);
    const failing500: EmailOutboxSender = { send: jest.fn(async () => { throw new EmailProviderError(503); }) };
    const retrySummary = await dispatchEmailOutbox({ store: retryStore, sender: failing500, env });
    expect(retrySummary.retryScheduled).toBe(1);
    expect(retryStore.fail).toHaveBeenCalledWith(expect.objectContaining({ failureCode: "provider_http_503", retryable: true }));

    const deadStore = fakeStore([claimedRow()]);
    const failing422: EmailOutboxSender = { send: jest.fn(async () => { throw new EmailProviderError(422); }) };
    const deadSummary = await dispatchEmailOutbox({ store: deadStore, sender: failing422, env });
    expect(deadSummary.deadLettered).toBe(1);
    expect(deadStore.fail).toHaveBeenCalledWith(expect.objectContaining({ failureCode: "provider_http_422", retryable: false }));
  });

  it("never sends an expired link (daily-cron vs reset TTL gap)", async () => {
    const expired = { ...payload, expiresAt: new Date(Date.now() - 1_000).toISOString() };
    const dedupeKey = providerIdempotencyKeyFor("password_reset", expired.token);
    const sealed = sealEmailOutboxPayload("password_reset", dedupeKey, expired, env);
    const store = fakeStore([
      claimedRow({ kind: "password_reset", orgId: null, dedupeKey, providerIdempotencyKey: dedupeKey, sealedPayload: sealed.sealedPayload, sealKeyId: sealed.sealKeyId }),
    ]);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true })) };
    const summary = await dispatchEmailOutbox({ store, sender, env });
    expect(sender.send).not.toHaveBeenCalled();
    expect(summary.deadLettered).toBe(1);
    expect(store.fail).toHaveBeenCalledWith(expect.objectContaining({ failureCode: "link_expired_before_dispatch", retryable: false }));
  });

  it("does not claim rows when sealing or provider configuration is missing", async () => {
    const store = fakeStore([claimedRow()]);
    const summary = await dispatchEmailOutbox({ store, env: {} as NodeJS.ProcessEnv });
    expect(summary.skippedConfiguration).toBe(true);
    expect(store.claimDue).not.toHaveBeenCalled();
  });

  it("treats a provider skip as not sent, never a false sent claim", async () => {
    const store = fakeStore([claimedRow()]);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: false, skipped: true })) };
    const summary = await dispatchEmailOutbox({ store, sender, env });
    expect(summary.sent).toBe(0);
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.fail).toHaveBeenCalledWith(expect.objectContaining({ failureCode: "provider_not_configured", retryable: true }));
  });
});
