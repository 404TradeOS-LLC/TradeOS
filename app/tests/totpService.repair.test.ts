import { createHash } from "node:crypto";

/**
 * Regression coverage for the PR #1584 Codex findings:
 *  1. setOrgPolicy must bind the verified owner role (app.role) before
 *     the organizations update, or RLS matches no eligible row.
 *  2. verifyCodeInTransaction must lock the credential row and re-read
 *     verification state under the lock (replay / lost increments).
 *  3. Local-plane confirmEnrollment must return a usable verified
 *     session; the pre-enrollment JWT + revoked refresh chain would
 *     otherwise strand the user behind mfa_required.
 * (Finding 4, the status rate-limit budget, is covered in
 * totpStatusRateLimit.test.ts.)
 */

process.env.TOTP_ENROLLMENT_ENABLED = "true";
process.env.TOTP_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.AUTH_JWT_SECRET = "test-secret-for-totp-repair";

const mockTx = {
  $queryRaw: jest.fn(async (_arg: unknown) => [] as unknown[]),
  appUser: { findUnique: jest.fn() },
  organizationMembership: { findFirst: jest.fn(), findMany: jest.fn() },
  organization: { findUnique: jest.fn(), update: jest.fn() },
  userTotpCredential: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn(), delete: jest.fn() },
  userTotpRecoveryCode: {
    deleteMany: jest.fn(),
    createMany: jest.fn(),
    count: jest.fn(async () => 0),
    updateMany: jest.fn(async () => ({ count: 0 })),
  },
  authRefreshToken: { updateMany: jest.fn(async () => ({ count: 1 })), create: jest.fn() },
  authMfaSession: { updateMany: jest.fn(async () => ({ count: 0 })), upsert: jest.fn(), findUnique: jest.fn() },
  authSecurityEvent: { create: jest.fn() },
};

const mockAuthPrisma = {
  $transaction: jest.fn((callback: (tx: typeof mockTx) => unknown) => callback(mockTx)),
};

jest.mock("../db/client", () => ({ getAuthClient: jest.fn(() => mockAuthPrisma) }));
jest.mock("../db/emailOutboxStore", () => ({ enqueueEmailOutbox: jest.fn() }));
jest.mock("../modules/email/outbox", () => ({ isEmailOutboxSealingConfigured: jest.fn(() => false) }));

import { TotpService, verifyCodeInTransaction, type CredentialRow } from "../modules/auth/totpService";
import { sealTotpSecret, totpCodeAt } from "../modules/auth/totp";
import { hashPassword } from "../backend/auth/password";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const CREDENTIAL_ID = "33333333-3333-4333-8333-333333333333";
const SECRET = Buffer.from("12345678901234567890", "ascii");

function credentialRow(overrides: Partial<CredentialRow> = {}): CredentialRow {
  const sealed = sealTotpSecret(SECRET);
  return {
    id: CREDENTIAL_ID,
    userId: USER_ID,
    secretEncrypted: sealed.secretEncrypted,
    secretKeyId: sealed.secretKeyId,
    pendingSecretEncrypted: null,
    pendingSecretKeyId: null,
    pendingExpiresAt: null,
    pendingAttempts: 0,
    lastUsedStep: null,
    failedAttempts: 0,
    lockedUntil: null,
    lockoutCount: 0,
    lastLockoutAt: null,
    enabledAt: new Date(),
    ...overrides,
  };
}

/** Flatten a Prisma.sql argument into searchable text + bound values. */
function sqlText(arg: unknown): string {
  const sql = arg as { strings?: string[]; values?: unknown[] };
  return `${(sql.strings ?? []).join("?")} | ${(sql.values ?? []).join(",")}`;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockTx.$queryRaw.mockResolvedValue([]);
  mockTx.userTotpRecoveryCode.count.mockResolvedValue(0);
  mockTx.userTotpRecoveryCode.updateMany.mockResolvedValue({ count: 0 });
  mockTx.authRefreshToken.updateMany.mockResolvedValue({ count: 1 });
  mockTx.authMfaSession.updateMany.mockResolvedValue({ count: 0 });
});

describe("verifyCodeInTransaction serialization (replay / lost increments)", () => {
  it("locks the credential row, then rejects a code the fresh state already consumed", async () => {
    const now = Date.now();
    const step = Math.floor(now / 30_000);
    const code = totpCodeAt(SECRET, now);
    // Caller snapshot predates a concurrent successful verification.
    const stale = credentialRow({ lastUsedStep: null, failedAttempts: 0 });
    // Fresh read under the lock sees the consumed step.
    mockTx.userTotpCredential.findUnique.mockResolvedValue(
      credentialRow({ lastUsedStep: BigInt(step), failedAttempts: 0 }),
    );

    const result = await verifyCodeInTransaction(
      mockTx as never,
      { id: USER_ID, email: "owner@example.com" },
      stale,
      code,
      { orgId: ORG_ID },
    );

    expect(result).toEqual({ ok: false, reason: "invalid_code" });
    const lockCall = mockTx.$queryRaw.mock.calls.findIndex(([arg]) =>
      sqlText(arg).toLowerCase().includes("for update"),
    );
    expect(lockCall).toBeGreaterThanOrEqual(0);
    expect(sqlText(mockTx.$queryRaw.mock.calls[lockCall][0])).toContain("user_totp_credentials");
    // Lock precedes the fresh read that decides replay.
    expect(mockTx.$queryRaw.mock.invocationCallOrder[lockCall]).toBeLessThan(
      mockTx.userTotpCredential.findUnique.mock.invocationCallOrder[0],
    );
  });

  it("counts failures from the fresh state, not the stale snapshot", async () => {
    const stale = credentialRow({ failedAttempts: 0 });
    mockTx.userTotpCredential.findUnique.mockResolvedValue(credentialRow({ failedAttempts: 3 }));

    const result = await verifyCodeInTransaction(
      mockTx as never,
      { id: USER_ID, email: "owner@example.com" },
      stale,
      "000000",
      { orgId: ORG_ID },
    );

    // "000000" could theoretically be the live code; if it matched, the
    // success path resets the counter instead. Either way the write must
    // be based on the fresh count of 3, never the stale 0.
    const update = mockTx.userTotpCredential.update.mock.calls.at(-1)?.[0] as {
      data: { failedAttempts: number };
    };
    if (result.ok) {
      expect(update.data.failedAttempts).toBe(0);
    } else {
      expect(update.data.failedAttempts).toBe(4);
    }
  });
});

describe("key-unavailable verification (custody prep, Dec 25)", () => {
  it("returns unavailable, audits it, and never counts toward lockout", async () => {
    // Credential sealed under a key id the server no longer holds
    // (missing/rotated TOTP_SECRET_ENCRYPTION_KEY): fail closed, but a
    // server fault must not burn the user's failure budget.
    const broken = credentialRow({ secretKeyId: "missing-key-id", failedAttempts: 9 });
    mockTx.userTotpCredential.findUnique.mockResolvedValue(broken);

    const result = await verifyCodeInTransaction(
      mockTx as never,
      { id: USER_ID, email: "owner@example.com" },
      broken,
      totpCodeAt(SECRET, Date.now()),
      { orgId: ORG_ID },
    );

    expect(result).toEqual({ ok: false, reason: "unavailable" });
    expect(mockTx.userTotpCredential.update).not.toHaveBeenCalled();
    expect(mockTx.authSecurityEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "totp_challenge_failed",
          outcome: "denied",
          metadata: { reason: "key_unavailable" },
        }),
      }),
    );
  });

  it("still accepts a recovery code when the encryption key is unavailable", async () => {
    const broken = credentialRow({ secretKeyId: "missing-key-id" });
    mockTx.userTotpCredential.findUnique.mockResolvedValue(broken);
    mockTx.userTotpRecoveryCode.updateMany.mockResolvedValue({ count: 1 });
    mockTx.userTotpRecoveryCode.count.mockResolvedValue(9);

    const result = await verifyCodeInTransaction(
      mockTx as never,
      { id: USER_ID, email: "owner@example.com" },
      broken,
      "ABCD-EFGH-JKLM-NPQR",
      { orgId: ORG_ID },
    );

    expect(result).toMatchObject({ ok: true, via: "recovery_code", recoveryCodesRemaining: 9 });
  });
});

describe("setOrgPolicy owner-role binding", () => {
  it("binds app.role from the verified owner membership before updating the organization", async () => {
    const passwordHash = await hashPassword("correct horse battery staple");
    mockTx.appUser.findUnique.mockResolvedValue({
      id: USER_ID,
      email: "owner@example.com",
      passwordHash,
      isActive: true,
      authSubject: "local:owner",
      fullName: "Owner",
    });
    mockTx.organizationMembership.findFirst.mockResolvedValue({ role: "owner" });
    mockTx.organization.findUnique.mockResolvedValue({ mfaPolicy: "required_all", mfaPolicyGraceDays: 7 });
    mockTx.userTotpCredential.findUnique.mockResolvedValue(null);

    const service = new TotpService();
    const result = await service.setOrgPolicy(USER_ID, ORG_ID, {
      policy: "optional",
      password: "correct horse battery staple",
    });

    expect(result).toMatchObject({ policy: "optional" });
    const roleBind = mockTx.$queryRaw.mock.calls.findIndex(([arg]) => sqlText(arg).includes("app.role"));
    expect(roleBind).toBeGreaterThanOrEqual(0);
    expect(sqlText(mockTx.$queryRaw.mock.calls[roleBind][0])).toContain("owner");
    expect(mockTx.$queryRaw.mock.invocationCallOrder[roleBind]).toBeLessThan(
      mockTx.organization.update.mock.invocationCallOrder[0],
    );
  });

  it("never binds a role for a non-owner", async () => {
    mockTx.appUser.findUnique.mockResolvedValue({
      id: USER_ID,
      email: "tech@example.com",
      passwordHash: "unused",
      isActive: true,
      authSubject: "local:tech",
      fullName: "Tech",
    });
    mockTx.organizationMembership.findFirst.mockResolvedValue({ role: "technician" });

    const service = new TotpService();
    await expect(
      service.setOrgPolicy(USER_ID, ORG_ID, { policy: "optional", password: "whatever" }),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mockTx.$queryRaw.mock.calls.some(([arg]) => sqlText(arg).includes("app.role"))).toBe(false);
    expect(mockTx.organization.update).not.toHaveBeenCalled();
  });
});

describe("confirmEnrollment session completion", () => {
  function pendingCredential() {
    const sealed = sealTotpSecret(SECRET);
    return credentialRow({
      enabledAt: null,
      pendingSecretEncrypted: sealed.secretEncrypted,
      pendingSecretKeyId: sealed.secretKeyId,
      pendingExpiresAt: new Date(Date.now() + 60_000),
    });
  }

  it("local plane: returns an mfa:true session and stores only the refresh hash, after revocation", async () => {
    mockTx.appUser.findUnique.mockResolvedValue({
      id: USER_ID,
      email: "owner@example.com",
      passwordHash: "stored-hash",
      isActive: true,
      authSubject: "local:owner",
      fullName: "Owner",
    });
    mockTx.userTotpCredential.findUnique.mockResolvedValue(pendingCredential());
    mockTx.organizationMembership.findFirst.mockResolvedValue({
      id: "44444444-4444-4444-8444-444444444444",
      role: "owner",
    });
    mockTx.organization.findUnique.mockResolvedValue({ name: "Acme" });

    const service = new TotpService();
    const result = await service.confirmEnrollment(USER_ID, ORG_ID, totpCodeAt(SECRET, Date.now()));

    expect(result.enabled).toBe(true);
    expect(result.recoveryCodes).toHaveLength(10);
    expect(result.session?.refreshToken).toBeTruthy();
    const payload = JSON.parse(
      Buffer.from(result.session!.token.split(".")[1], "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(payload).toMatchObject({ sub: "local:owner", orgId: ORG_ID, role: "owner", mfa: true });

    const create = mockTx.authRefreshToken.create.mock.calls.at(-1)?.[0] as {
      data: { tokenHash: string; mfaVerifiedAt: Date | null; membershipId: string };
    };
    expect(create.data.mfaVerifiedAt).toBeInstanceOf(Date);
    expect(create.data.tokenHash).toBe(
      createHash("sha256").update(result.session!.refreshToken).digest("hex"),
    );
    expect(create.data.tokenHash).not.toBe(result.session!.refreshToken);
    // Old chains revoked before the replacement is minted.
    expect(mockTx.authRefreshToken.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      mockTx.authRefreshToken.create.mock.invocationCallOrder[0],
    );
  });

  it("supabase plane: binds proof to the session and mints no local session", async () => {
    mockTx.appUser.findUnique.mockResolvedValue({
      id: USER_ID,
      email: "owner@example.com",
      passwordHash: null,
      isActive: true,
      authSubject: "supabase-subject",
      fullName: "Owner",
    });
    mockTx.userTotpCredential.findUnique.mockResolvedValue(pendingCredential());

    const service = new TotpService();
    const result = await service.confirmEnrollment(
      USER_ID,
      ORG_ID,
      totpCodeAt(SECRET, Date.now()),
      "supabase-session-id",
    );

    expect(result.enabled).toBe(true);
    expect(result.session).toBeUndefined();
    expect(mockTx.authMfaSession.upsert).toHaveBeenCalled();
    expect(mockTx.authRefreshToken.create).not.toHaveBeenCalled();
  });
});
