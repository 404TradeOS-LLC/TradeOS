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
import {
  buildEmailProviderRequest,
  sendEmailProviderRequest,
  EmailProviderError,
  providerIdempotencyKeyFor,
} from "../modules/email/service";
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

  it("retries concurrent idempotent requests and dead-letters invalid ones distinctly", () => {
    // Resend documents concurrent_idempotent_requests (409) as safe to
    // retry; invalid_idempotent_request (same key, different body) is
    // terminal. Neither may collapse into a generic provider_http_409.
    expect(classifyEmailOutboxFailure(new EmailProviderError(409, "concurrent_idempotent_requests"))).toEqual({
      code: "provider_concurrent_idempotent_requests",
      retryable: true,
    });
    expect(classifyEmailOutboxFailure(new EmailProviderError(409, "invalid_idempotent_request"))).toEqual({
      code: "provider_invalid_idempotent_request",
      retryable: false,
    });
    // Non-allowlisted provider values are dropped, never retained. A 409
    // with an unknown/unreadable code stays retryable: it may be the
    // concurrent conflict, and retrying the frozen identical body under
    // the same Idempotency-Key cannot duplicate.
    const unknown = new EmailProviderError(409, "some_raw_provider_message");
    expect(unknown.providerCode).toBeUndefined();
    expect(classifyEmailOutboxFailure(unknown)).toEqual({ code: "provider_http_409", retryable: true });
    expect(classifyEmailOutboxFailure(new EmailProviderError(409))).toEqual({
      code: "provider_http_409",
      retryable: true,
    });
  });

  it("freezes the provider request from enqueue-time configuration", () => {
    const request = buildEmailProviderRequest(
      "customer_portal_access",
      { to: payload.to, token: payload.token, expiresAt: new Date(payload.expiresAt) },
      env,
    );
    expect(request).toEqual(
      expect.objectContaining({
        from: "TradeOS <hello@example.com>",
        to: [payload.to],
        subject: "Your TradeOS customer portal is ready",
      }),
    );
    expect(request?.text).toContain("https://example.com/customer-portal/access?token=");
    // Incomplete configuration never freezes a partial request.
    expect(
      buildEmailProviderRequest(
        "customer_portal_access",
        { to: payload.to, token: payload.token, expiresAt: new Date(payload.expiresAt) },
        { APP_BASE_URL: "https://example.com" } as NodeJS.ProcessEnv,
      ),
    ).toBeNull();
    expect(
      buildEmailProviderRequest(
        "customer_portal_access",
        { to: payload.to, token: payload.token, expiresAt: new Date(payload.expiresAt) },
        { EMAIL_FROM: "TradeOS <hello@example.com>" } as NodeJS.ProcessEnv,
      ),
    ).toBeNull();
  });

  it("sends the frozen provider request byte-identically after configuration changes", async () => {
    const request = buildEmailProviderRequest(
      "team_invite",
      { to: payload.to, token: payload.token, expiresAt: new Date(payload.expiresAt), role: "technician" },
      env,
    )!;
    const originalFetch = globalThis.fetch;
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: "re_frozen" }) }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const changedEnv = {
        ...env,
        EMAIL_FROM: "Changed <changed@example.com>",
        APP_BASE_URL: "https://changed.example.com",
        RESEND_TEMPLATE_MODE: "dashboard",
      } as NodeJS.ProcessEnv;
      const result = await sendEmailProviderRequest(request, "team-invite-key", changedEnv);
      expect(result).toEqual({ sent: true, providerMessageId: "re_frozen" });
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(init.body).toBe(JSON.stringify(request));
      expect(JSON.parse(String(init.body)).from).toBe("TradeOS <hello@example.com>");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("retains only the allowlisted provider code from an error response", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({ name: "concurrent_idempotent_requests", message: "raw provider detail" }),
    })) as unknown as typeof fetch;
    try {
      await expect(
        sendEmailProviderRequest({ from: "a@example.com", to: [payload.to], subject: "s", html: "<p>x</p>", text: "x" }, "k", env),
      ).rejects.toEqual(expect.objectContaining({ statusCode: 409, providerCode: "concurrent_idempotent_requests" }));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses deterministic S038 exponential backoff", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    expect(emailOutboxNextAttemptAt(1, now).getTime() - now.getTime()).toBe(2_000);
    expect(emailOutboxNextAttemptAt(4, now).getTime() - now.getTime()).toBe(16_000);
  });
});

const frozenPayload = {
  ...payload,
  providerRequest: buildEmailProviderRequest(
    "customer_portal_access",
    { to: payload.to, token: payload.token, expiresAt: new Date(payload.expiresAt) },
    env,
  )!,
};

function claimedRow(overrides: Partial<ClaimedEmailOutboxRow> = {}): ClaimedEmailOutboxRow {
  const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", payload.token);
  const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, frozenPayload, env);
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
    claimedAt: new Date().toISOString(),
    firstAttemptAt: new Date().toISOString(),
    ...overrides,
  };
}

function fakeStore(rows: ClaimedEmailOutboxRow[]) {
  const store: EmailOutboxStore & {
    complete: jest.Mock;
    fail: jest.Mock;
    claimDue: jest.Mock;
    release: jest.Mock;
    updateSealedPayload: jest.Mock;
  } = {
    claimDue: jest.fn(async () => rows),
    complete: jest.fn(async () => true),
    fail: jest.fn(async (input: { retryable: boolean }) => (input.retryable ? "pending" : "dead_letter")),
    release: jest.fn(async () => true),
    updateSealedPayload: jest.fn(async () => true),
  };
  return store;
}

describe("email outbox dispatcher (S074)", () => {
  it("sends the sealed original once and completes with journal correlation inputs", async () => {
    const store = fakeStore([claimedRow()]);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true, providerMessageId: "re_123" })) };
    const summary = await dispatchEmailOutbox({ store, sender, env });
    expect(summary).toEqual(expect.objectContaining({ claimed: 1, sent: 1, deadLettered: 0 }));
    expect(sender.send).toHaveBeenCalledWith("customer_portal_access", frozenPayload, expect.any(String), env);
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

  it("retries a concurrent idempotent request instead of dead-lettering it", async () => {
    const store = fakeStore([claimedRow()]);
    const sender: EmailOutboxSender = {
      send: jest.fn(async () => { throw new EmailProviderError(409, "concurrent_idempotent_requests"); }),
    };
    const summary = await dispatchEmailOutbox({ store, sender, env });
    expect(summary.retryScheduled).toBe(1);
    expect(summary.deadLettered).toBe(0);
    expect(store.fail).toHaveBeenCalledWith(
      expect.objectContaining({ failureCode: "provider_concurrent_idempotent_requests", retryable: true }),
    );
  });

  it("freezes the provider request before the first send when enqueue config was incomplete", async () => {
    const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", payload.token);
    const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, payload, env);
    const store = fakeStore([
      claimedRow({ sealedPayload: sealed.sealedPayload, sealKeyId: sealed.sealKeyId }),
    ]);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true, providerMessageId: "re_1" })) };
    const summary = await dispatchEmailOutbox({ store, sender, env });
    expect(summary.sent).toBe(1);
    expect(store.updateSealedPayload).toHaveBeenCalledTimes(1);
    const persisted = store.updateSealedPayload.mock.calls[0][0] as { sealedPayload: string; sealKeyId: string };
    const unsealed = unsealEmailOutboxPayload("customer_portal_access", dedupeKey, persisted.sealedPayload, persisted.sealKeyId, env);
    expect(unsealed.providerRequest?.from).toBe("TradeOS <hello@example.com>");
    expect(sender.send).toHaveBeenCalledWith(
      "customer_portal_access",
      expect.objectContaining({ providerRequest: expect.objectContaining({ from: "TradeOS <hello@example.com>" }) }),
      dedupeKey,
      env,
    );
  });

  it("does not send when the freeze loses the claim", async () => {
    const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", payload.token);
    const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, payload, env);
    const store = fakeStore([
      claimedRow({ sealedPayload: sealed.sealedPayload, sealKeyId: sealed.sealKeyId }),
    ]);
    store.updateSealedPayload.mockResolvedValue(false);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true })) };
    const summary = await dispatchEmailOutbox({ store, sender, env });
    expect(sender.send).not.toHaveBeenCalled();
    expect(store.fail).not.toHaveBeenCalled();
    expect(summary.sent).toBe(0);
  });

  it("stops starting sends when the claim lease is near expiry and releases unstarted rows", async () => {
    const start = new Date("2026-12-18T12:00:00Z");
    let clock = start.getTime();
    const livePayload = { ...frozenPayload, expiresAt: new Date(start.getTime() + 60 * 60_000).toISOString() };
    const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", livePayload.token);
    const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, livePayload, env);
    const rows = [0, 1, 2].map((index) =>
      claimedRow({
        id: `10000000-0000-0000-0000-0000000000a${index}`,
        sealedPayload: sealed.sealedPayload,
        sealKeyId: sealed.sealKeyId,
        claimedAt: start.toISOString(),
        firstAttemptAt: start.toISOString(),
      }),
    );
    const store = fakeStore(rows);
    const sender: EmailOutboxSender = {
      send: jest.fn(async () => {
        // First send consumes nearly the whole 5-minute claim lease.
        clock = start.getTime() + 5 * 60_000 - 10_000;
        return { sent: true, providerMessageId: "re_1" };
      }),
    };
    const summary = await dispatchEmailOutbox({ store, sender, env, now: () => new Date(clock) });
    expect(summary.sent).toBe(1);
    expect(summary.released).toBe(2);
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(store.release).toHaveBeenCalledTimes(2);
    expect(store.fail).not.toHaveBeenCalled();
  });

  it("judges link expiry per row, not from the batch start time", async () => {
    const start = new Date("2026-12-18T12:00:00Z");
    let clock = start.getTime();
    const rowFor = (expiresInMs: number, id: string) => {
      const rowPayload = { ...frozenPayload, expiresAt: new Date(start.getTime() + expiresInMs).toISOString() };
      const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", rowPayload.token);
      const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, rowPayload, env);
      return claimedRow({
        id,
        sealedPayload: sealed.sealedPayload,
        sealKeyId: sealed.sealKeyId,
        claimedAt: start.toISOString(),
        firstAttemptAt: start.toISOString(),
      });
    };
    const store = fakeStore([
      rowFor(60_000, "10000000-0000-0000-0000-0000000000b1"),
      rowFor(30_000, "10000000-0000-0000-0000-0000000000b2"),
    ]);
    const sender: EmailOutboxSender = {
      send: jest.fn(async () => {
        clock = start.getTime() + 45_000;
        return { sent: true, providerMessageId: "re_1" };
      }),
    };
    const summary = await dispatchEmailOutbox({ store, sender, env, now: () => new Date(clock) });
    expect(summary.sent).toBe(1);
    expect(summary.deadLettered).toBe(1);
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(store.fail).toHaveBeenCalledWith(
      expect.objectContaining({ failureCode: "link_expired_before_dispatch", retryable: false }),
    );
  });

  it("dead-letters a retry outside the 24-hour idempotency window instead of resending", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const livePayload = { ...frozenPayload, expiresAt: new Date(now.getTime() + 60 * 60_000).toISOString() };
    const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", livePayload.token);
    const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, livePayload, env);
    const store = fakeStore([
      claimedRow({
        sealedPayload: sealed.sealedPayload,
        sealKeyId: sealed.sealKeyId,
        attempts: 2,
        claimedAt: now.toISOString(),
        firstAttemptAt: new Date(now.getTime() - 25 * 60 * 60_000).toISOString(),
      }),
    ]);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true })) };
    const summary = await dispatchEmailOutbox({ store, sender, env, now });
    expect(sender.send).not.toHaveBeenCalled();
    expect(summary.deadLettered).toBe(1);
    expect(store.fail).toHaveBeenCalledWith(
      expect.objectContaining({ failureCode: "idempotency_window_expired", retryable: false }),
    );
  });

  it("still retries inside the 24-hour idempotency window", async () => {
    const now = new Date("2026-12-19T11:00:00Z");
    const livePayload = { ...frozenPayload, expiresAt: new Date(now.getTime() + 60 * 60_000).toISOString() };
    const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", livePayload.token);
    const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, livePayload, env);
    const store = fakeStore([
      claimedRow({
        sealedPayload: sealed.sealedPayload,
        sealKeyId: sealed.sealKeyId,
        attempts: 2,
        claimedAt: now.toISOString(),
        firstAttemptAt: new Date(now.getTime() - 23 * 60 * 60_000).toISOString(),
      }),
    ]);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true, providerMessageId: "re_1" })) };
    const summary = await dispatchEmailOutbox({ store, sender, env, now });
    expect(summary.sent).toBe(1);
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it("rechecks link expiry after persisting the frozen request", async () => {
    const start = new Date("2026-12-18T12:00:00Z");
    let clock = start.getTime();
    const shortLived = { ...payload, expiresAt: new Date(start.getTime() + 100).toISOString() };
    const dedupeKey = providerIdempotencyKeyFor("customer_portal_access", shortLived.token);
    const sealed = sealEmailOutboxPayload("customer_portal_access", dedupeKey, shortLived, env);
    const store = fakeStore([
      claimedRow({
        sealedPayload: sealed.sealedPayload,
        sealKeyId: sealed.sealKeyId,
        claimedAt: start.toISOString(),
        firstAttemptAt: start.toISOString(),
      }),
    ]);
    store.updateSealedPayload.mockImplementation(async () => {
      clock = start.getTime() + 200;
      return true;
    });
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true })) };
    const summary = await dispatchEmailOutbox({ store, sender, env, now: () => new Date(clock) });
    expect(sender.send).not.toHaveBeenCalled();
    expect(summary.deadLettered).toBe(1);
    expect(store.fail).toHaveBeenCalledWith(
      expect.objectContaining({ failureCode: "link_expired_before_dispatch", retryable: false }),
    );
  });
});
