import crypto, { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { getAuthClient } from "../../db/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import { verifyPassword } from "../../backend/auth/password";
import { signAuthToken } from "../../backend/auth/jwt";
import { normalizeRole } from "../../domain";
import {
  getDatabaseTransactionMaxWait,
  getDatabaseTransactionTimeout,
} from "../../db/requestSession";
import { enqueueEmailOutbox } from "../../db/emailOutboxStore";
import { isEmailOutboxSealingConfigured } from "../email/outbox";
import { logWarn } from "../../backend/logging";
import {
  buildOtpauthUri,
  generateRecoveryCodes,
  generateTotpSecret,
  groupedManualKey,
  hashOpaqueValue,
  hashRecoveryCode,
  isRecoveryCodeShape,
  isTotpEncryptionConfigured,
  isTotpEnrollmentEnabled,
  lockoutDurationMs,
  sealTotpSecret,
  totpSealingKeyId,
  TOTP_MAX_FAILED_ATTEMPTS,
  TotpKeyError,
  unsealTotpSecret,
  verifyTotpCode,
} from "./totp";

/**
 * TOTP service (design 2026-12-21, dark-flagged 2026-12-23).
 *
 * Transaction discipline: every method runs its own auth-pool transaction
 * with explicit GUC binding (login_lookup -> user_id -> org_id), OUTSIDE
 * the request-scoped databaseSession transaction — that transaction rolls
 * back on any >=400 response, which would erase failed-attempt counters,
 * lockouts, and audit rows for exactly the failures they exist to record.
 * Methods therefore return discriminated results from the transaction and
 * throw ApiError only after it commits.
 *
 * Reset never bypasses TOTP (design §6): password reset revokes refresh
 * tokens AND auth_mfa_sessions (AuthService.resetPassword) and leaves the
 * credential untouched. No email-only removal path exists.
 */

export type { MfaPolicy } from "./totp";
import type { MfaPolicy } from "./totp";
import { policyAppliesToRole, policyGraceEndsAt } from "./totp";
export { policyAppliesToRole, policyGraceEndsAt };

const PENDING_TTL_MS = 10 * 60_000;
const CHALLENGE_TTL_MS = 5 * 60_000;
const MFA_SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
const MAX_PENDING_ATTEMPTS = 5;
const MAX_CHALLENGE_ATTEMPTS = 5;
/** Matches AuthService's local refresh-token lifetime. */
const LOCAL_REFRESH_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30;

export type SecurityNotice =
  | "totp_enrolled"
  | "totp_replaced"
  | "totp_disabled"
  | "recovery_code_used"
  | "recovery_codes_regenerated"
  | "totp_locked_out"
  | "mfa_policy_changed";

type Tx = Prisma.TransactionClient;

function totpTransaction<T>(fn: (transaction: Tx) => Promise<T>): Promise<T> {
  return getAuthClient().$transaction(fn, {
    maxWait: getDatabaseTransactionMaxWait(),
    timeout: getDatabaseTransactionTimeout(),
  });
}

async function bindUser(transaction: Tx, userId: string, orgId?: string | null): Promise<void> {
  await transaction.$queryRaw(Prisma.sql`
    select
      set_config('app.login_lookup', 'true', true),
      set_config('app.user_id', ${userId}, true)
  `);
  if (orgId) {
    await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${orgId}, true)`);
  }
}

const AUDIT_METADATA_KEYS = new Set([
  "via",
  "recoveryCodesRemaining",
  "policy",
  "previousPolicy",
  "graceDays",
  "retryAfterSeconds",
  "noticeQueued",
  "plane",
  "reason",
]);

export async function auditSecurityEvent(
  transaction: Tx,
  input: {
    userId: string;
    orgId?: string | null;
    eventType: string;
    outcome: "success" | "failure" | "denied";
    metadata?: Record<string, string | number | boolean>;
  },
): Promise<void> {
  const metadata: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(input.metadata ?? {})) {
    if (AUDIT_METADATA_KEYS.has(key)) metadata[key] = value;
  }
  await transaction.authSecurityEvent.create({
    data: {
      userId: input.userId,
      orgId: input.orgId ?? null,
      eventType: input.eventType,
      outcome: input.outcome,
      metadata,
    },
  });
}

/**
 * Queue a tokenless security_notice via the S074 outbox. Best-effort by
 * design: the notice carries no bearer material, so a missing sealing key
 * must not block enrollment/disable — but it is never sent in plaintext
 * either. Returns whether it queued (recorded in audit metadata).
 */
export async function queueSecurityNotice(
  transaction: Tx,
  user: { id: string; email: string },
  notice: SecurityNotice,
): Promise<boolean> {
  if (!isEmailOutboxSealingConfigured()) {
    logWarn("totp.security_notice_not_queued", { notice });
    return false;
  }
  await enqueueEmailOutbox(transaction, {
    kind: "security_notice",
    orgId: null,
    userId: user.id,
    payload: {
      to: user.email,
      // Non-secret notice identity; only its digest reaches the
      // provider Idempotency-Key. Never a code/secret/token.
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString(),
      notice,
    },
  });
  return true;
}

export interface CredentialRow {
  id: string;
  userId: string;
  secretEncrypted: string;
  secretKeyId: string | null;
  pendingSecretEncrypted: string | null;
  pendingSecretKeyId: string | null;
  pendingExpiresAt: Date | null;
  pendingAttempts: number;
  lastUsedStep: bigint | null;
  failedAttempts: number;
  lockedUntil: Date | null;
  lockoutCount: number;
  lastLockoutAt: Date | null;
  enabledAt: Date | null;
}

export type VerifyCodeResult =
  | { ok: true; via: "totp" | "recovery_code"; recoveryCodesRemaining?: number }
  | { ok: false; reason: "invalid_code" | "locked" | "unavailable" | "not_enrolled"; retryAfterSeconds?: number };

/**
 * Verify a TOTP or recovery code against an enabled credential, inside the
 * caller's transaction (app.user_id must already be bound). Handles replay
 * rejection, atomic recovery-code consumption, per-account failure counting
 * and lockout (design §8). Never throws for a wrong code — the caller
 * commits this transaction first, then surfaces the error.
 */
export async function verifyCodeInTransaction(
  transaction: Tx,
  user: { id: string; email: string },
  staleCredential: CredentialRow,
  code: string,
  options: { allowRecoveryCode?: boolean; orgId?: string | null } = {},
): Promise<VerifyCodeResult> {
  // Serialize verification per credential BEFORE reading replay/lockout
  // state: without the row lock, overlapping requests (e.g. two distinct
  // login challenges on different API instances) both read the same
  // lastUsedStep/failedAttempts, both accept one code, and the later
  // unconditional update wins — replay succeeds and failure increments
  // are lost. The caller's snapshot is therefore only an identity hint;
  // all verification state comes from the fresh read under the lock.
  // The credential write policy is self-only FOR ALL, so FOR UPDATE is
  // permitted for the bound app.user_id.
  await transaction.$queryRaw(Prisma.sql`
    select id from user_totp_credentials
    where id = ${staleCredential.id}::uuid and user_id = ${user.id}::uuid
    for update
  `);
  const credential = await transaction.userTotpCredential.findUnique({
    where: { id: staleCredential.id },
  });
  if (!credential || credential.userId !== user.id) {
    return { ok: false, reason: "not_enrolled" };
  }
  const now = new Date();
  if (!credential.enabledAt) return { ok: false, reason: "not_enrolled" };
  if (credential.lockedUntil && credential.lockedUntil > now) {
    return {
      ok: false,
      reason: "locked",
      retryAfterSeconds: Math.ceil((credential.lockedUntil.getTime() - now.getTime()) / 1000),
    };
  }

  const trimmed = code.trim();
  let via: "totp" | "recovery_code" | null = null;
  let matchedStep: number | null = null;
  let recoveryCodesRemaining: number | undefined;

  let unsealedSecret: Buffer | null = null;
  if (/^\d{6}$/.test(trimmed)) {
    let secret: Buffer;
    try {
      secret = unsealTotpSecret(credential.secretEncrypted, credential.secretKeyId);
    } catch (error) {
      if (error instanceof TotpKeyError) {
        // Server-side key fault, not a wrong code: never counts toward the
        // per-account lockout budget, but must be visible in the audit
        // trail — a silent unavailable path would hide a broken/missing
        // TOTP_SECRET_ENCRYPTION_KEY behind generic 503s. Recovery codes
        // remain usable (they never unseal the secret).
        await auditSecurityEvent(transaction, {
          userId: user.id,
          orgId: options.orgId,
          eventType: "totp_challenge_failed",
          outcome: "denied",
          metadata: { reason: "key_unavailable" },
        });
        return { ok: false, reason: "unavailable" };
      }
      throw error;
    }
    unsealedSecret = secret;
    matchedStep = verifyTotpCode(secret, trimmed, now.getTime());
    if (matchedStep !== null && credential.lastUsedStep !== null && BigInt(matchedStep) <= credential.lastUsedStep) {
      matchedStep = null; // replay
    }
    if (matchedStep !== null) via = "totp";
  } else if (options.allowRecoveryCode !== false && isRecoveryCodeShape(trimmed)) {
    const claimed = await transaction.userTotpRecoveryCode.updateMany({
      where: { userId: user.id, codeHash: hashRecoveryCode(trimmed), usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count === 1) {
      via = "recovery_code";
      recoveryCodesRemaining = await transaction.userTotpRecoveryCode.count({
        where: { userId: user.id, usedAt: null },
      });
    }
  }

  if (via) {
    // Opportunistic re-seal onto the current sealing key (_NEXT during
    // overlap rotation): a successful verify is the one moment the
    // plaintext secret is legitimately in hand. Best-effort shape only
    // — sealTotpSecret cannot fail here (unseal just succeeded, so a
    // sealing key exists); same transaction, row already locked.
    const reseal =
      via === "totp" && unsealedSecret && credential.secretKeyId !== totpSealingKeyId()
        ? sealTotpSecret(unsealedSecret)
        : null;
    await transaction.userTotpCredential.update({
      where: { id: credential.id },
      data: {
        failedAttempts: 0,
        lockedUntil: null,
        ...(matchedStep !== null ? { lastUsedStep: BigInt(matchedStep) } : {}),
        ...(reseal ? { secretEncrypted: reseal.secretEncrypted, secretKeyId: reseal.secretKeyId } : {}),
      },
    });
    if (via === "recovery_code") {
      const noticeQueued = await queueSecurityNotice(transaction, user, "recovery_code_used");
      await auditSecurityEvent(transaction, {
        userId: user.id,
        orgId: options.orgId,
        eventType: "recovery_code_used",
        outcome: "success",
        metadata: { recoveryCodesRemaining: recoveryCodesRemaining ?? 0, noticeQueued },
      });
    }
    return { ok: true, via, recoveryCodesRemaining };
  }

  // Failure: count toward the per-account lockout budget.
  const failedAttempts = credential.failedAttempts + 1;
  const locksNow = failedAttempts >= TOTP_MAX_FAILED_ATTEMPTS;
  const lockedUntil = locksNow
    ? new Date(now.getTime() + lockoutDurationMs(credential.lockoutCount, credential.lastLockoutAt, now))
    : credential.lockedUntil;
  await transaction.userTotpCredential.update({
    where: { id: credential.id },
    data: {
      failedAttempts: locksNow ? 0 : failedAttempts,
      lockedUntil,
      ...(locksNow ? { lockoutCount: credential.lockoutCount + 1, lastLockoutAt: now } : {}),
    },
  });
  await auditSecurityEvent(transaction, {
    userId: user.id,
    orgId: options.orgId,
    eventType: locksNow ? "totp_locked_out" : "totp_challenge_failed",
    outcome: "failure",
    metadata: locksNow
      ? { retryAfterSeconds: Math.ceil(((lockedUntil as Date).getTime() - now.getTime()) / 1000) }
      : {},
  });
  if (locksNow) {
    await queueSecurityNotice(transaction, user, "totp_locked_out");
    return {
      ok: false,
      reason: "locked",
      retryAfterSeconds: Math.ceil(((lockedUntil as Date).getTime() - now.getTime()) / 1000),
    };
  }
  return { ok: false, reason: "invalid_code" };
}

export function verifyFailureError(result: Extract<VerifyCodeResult, { ok: false }>): ApiError {
  switch (result.reason) {
    case "locked":
      return new ApiError(429, "Too many incorrect codes. Try again later.", {
        code: "mfa_locked",
        retryAfterSeconds: result.retryAfterSeconds,
      });
    case "unavailable":
      return new ApiError(503, "Two-factor authentication is temporarily unavailable.", {
        code: "mfa_unavailable",
      });
    case "not_enrolled":
      return new ApiError(409, "Two-factor authentication is not enabled for this account.", {
        code: "mfa_not_enrolled",
      });
    default:
      return new ApiError(401, "Invalid code", { code: "mfa_invalid_code" });
  }
}

/**
 * Password re-entry proof for sensitive operations. Local accounts verify
 * against the stored scrypt hash. Supabase-plane accounts (no local hash)
 * verify through the Supabase Auth password grant server-side; that needs
 * SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY (publishable by design) on the
 * API project and fails closed without them — a client-asserted
 * "reauthenticated" flag is never accepted.
 */
export async function verifyAccountPassword(
  user: { email: string; passwordHash: string | null },
  password: string | undefined,
): Promise<void> {
  if (!password) {
    throw new ApiError(400, "Password re-entry is required for this change.", {
      code: "mfa_password_required",
    });
  }
  if (user.passwordHash) {
    if (!(await verifyPassword(password, user.passwordHash))) {
      throw new ApiError(401, "Invalid email or password");
    }
    return;
  }
  const supabaseUrl = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL)?.replace(/\/$/, "");
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !publishableKey) {
    throw new ApiError(503, "Password re-entry verification is not configured for this account.", {
      code: "mfa_reauth_unavailable",
    });
  }
  let response: Response;
  try {
    response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email, password }),
    });
  } catch {
    throw new ApiError(503, "Password re-entry verification is temporarily unavailable.", {
      code: "mfa_reauth_unavailable",
    });
  }
  if (!response.ok) throw new ApiError(401, "Invalid email or password");
  const body = (await response.json().catch(() => null)) as { user?: { email?: string } } | null;
  if (!body?.user?.email || body.user.email.toLowerCase() !== user.email.toLowerCase()) {
    throw new ApiError(401, "Invalid email or password");
  }
}

function requireEnrollmentEnabled(): void {
  if (!isTotpEnrollmentEnabled()) {
    throw new ApiError(404, "Two-factor enrollment is not enabled.", { code: "mfa_enrollment_disabled" });
  }
  if (!isTotpEncryptionConfigured()) {
    throw new ApiError(503, "Two-factor authentication is temporarily unavailable.", {
      code: "mfa_unavailable",
    });
  }
}

async function loadUser(transaction: Tx, userId: string) {
  const user = await transaction.appUser.findUnique({
    where: { id: userId },
    select: { id: true, email: true, passwordHash: true, isActive: true, authSubject: true, fullName: true },
  });
  if (!user || !user.isActive) throw new ApiError(403, "Authenticated user is not provisioned");
  return user;
}

async function issueRecoveryCodes(transaction: Tx, userId: string): Promise<string[]> {
  await transaction.userTotpRecoveryCode.deleteMany({ where: { userId } });
  const codes = generateRecoveryCodes();
  await transaction.userTotpRecoveryCode.createMany({
    data: codes.map((code) => ({ userId, codeHash: hashRecoveryCode(code) })),
  });
  return codes;
}

async function revokeOtherSessions(
  transaction: Tx,
  userId: string,
  keepSessionIdHash?: string | null,
): Promise<void> {
  await transaction.authRefreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), lastUsedAt: new Date() },
  });
  await transaction.authMfaSession.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(keepSessionIdHash ? { sessionIdHash: { not: keepSessionIdHash } } : {}),
    },
    data: { revokedAt: new Date() },
  });
}

export interface TotpStatus {
  enabled: boolean;
  enrollmentEnabled: boolean;
  enrolledAt: string | null;
  recoveryCodesRemaining: number | null;
  policy: MfaPolicy;
  policyRequired: boolean;
  graceEndsAt: string | null;
  sessionVerified: boolean;
}

export class TotpService {
  async getStatus(userId: string, orgId: string, sessionId?: string, localMfaVerified?: boolean): Promise<TotpStatus> {
    return totpTransaction(async (transaction) => {
      await bindUser(transaction, userId, orgId);
      const credential = await transaction.userTotpCredential.findUnique({ where: { userId } });
      const organization = await transaction.organization.findUnique({
        where: { id: orgId },
        select: { mfaPolicy: true, mfaPolicyGraceDays: true, mfaPolicyChangedAt: true },
      });
      const membership = await transaction.organizationMembership.findFirst({
        where: { userId, orgId, status: "active" },
        select: { role: true, createdAt: true },
      });
      const policy = (organization?.mfaPolicy ?? "optional") as MfaPolicy;
      const grace = policyGraceEndsAt(organization, membership?.createdAt);
      const policyRequired =
        policyAppliesToRole(policy, membership?.role) && grace !== null && grace <= new Date();
      let sessionVerified = Boolean(localMfaVerified);
      if (!sessionVerified && sessionId) {
        const row = await transaction.authMfaSession.findUnique({
          where: { userId_sessionIdHash: { userId, sessionIdHash: hashOpaqueValue(sessionId) } },
        });
        sessionVerified = Boolean(row && !row.revokedAt && row.expiresAt > new Date());
      }
      return {
        enabled: Boolean(credential?.enabledAt),
        enrollmentEnabled: isTotpEnrollmentEnabled(),
        enrolledAt: credential?.enabledAt?.toISOString() ?? null,
        recoveryCodesRemaining: credential?.enabledAt
          ? await transaction.userTotpRecoveryCode.count({ where: { userId, usedAt: null } })
          : null,
        policy,
        policyRequired,
        graceEndsAt: grace?.toISOString() ?? null,
        sessionVerified,
      };
    });
  }

  /** Start (or restart) enrollment. Already-enabled => 409 (use replace). */
  async startEnrollment(userId: string, orgId: string, password?: string) {
    requireEnrollmentEnabled();
    const secret = generateTotpSecret();
    const sealed = sealTotpSecret(secret);
    const result = await totpTransaction(async (transaction) => {
      await bindUser(transaction, userId, orgId);
      const user = await loadUser(transaction, userId);
      await verifyAccountPassword(user, password);
      const existing = await transaction.userTotpCredential.findUnique({ where: { userId } });
      if (existing?.enabledAt) return { conflict: true as const };
      const pending = {
        pendingSecretEncrypted: sealed.secretEncrypted,
        pendingSecretKeyId: sealed.secretKeyId,
        pendingExpiresAt: new Date(Date.now() + PENDING_TTL_MS),
        pendingAttempts: 0,
      };
      if (existing) {
        await transaction.userTotpCredential.update({ where: { id: existing.id }, data: pending });
      } else {
        await transaction.userTotpCredential.create({
          data: {
            userId,
            // Placeholder active secret; enabledAt null means inert. The
            // pending secret is the only confirmable one.
            secretEncrypted: sealed.secretEncrypted,
            secretKeyId: sealed.secretKeyId,
            ...pending,
          },
        });
      }
      await auditSecurityEvent(transaction, {
        userId,
        orgId,
        eventType: "totp_enrollment_started",
        outcome: "success",
      });
      return { conflict: false as const, email: user.email };
    });
    if (result.conflict) {
      throw new ApiError(409, "Two-factor authentication is already enabled. Use replace to change authenticator.", {
        code: "mfa_already_enrolled",
      });
    }
    // Secret returned exactly once, over the authenticated response only.
    return {
      otpauthUri: buildOtpauthUri(result.email, secret),
      manualKey: groupedManualKey(secret),
      expiresAt: new Date(Date.now() + PENDING_TTL_MS).toISOString(),
    };
  }

  async confirmEnrollment(userId: string, orgId: string, code: string, sessionId?: string) {
    requireEnrollmentEnabled();
    const result = await totpTransaction(async (transaction) => {
      await bindUser(transaction, userId, orgId);
      const user = await loadUser(transaction, userId);
      const credential = await transaction.userTotpCredential.findUnique({ where: { userId } });
      if (!credential?.pendingSecretEncrypted || !credential.pendingExpiresAt) {
        return { error: new ApiError(409, "No enrollment is in progress.", { code: "mfa_no_pending_enrollment" }) };
      }
      if (credential.pendingExpiresAt <= new Date()) {
        await transaction.userTotpCredential.update({
          where: { id: credential.id },
          data: { pendingSecretEncrypted: null, pendingSecretKeyId: null, pendingExpiresAt: null, pendingAttempts: 0 },
        });
        return { error: new ApiError(410, "Enrollment expired. Start again.", { code: "mfa_pending_expired" }) };
      }
      const wasReplace = Boolean(credential.enabledAt);
      let pendingSecret: Buffer;
      try {
        pendingSecret = unsealTotpSecret(credential.pendingSecretEncrypted, credential.pendingSecretKeyId);
      } catch (error) {
        if (error instanceof TotpKeyError) {
          return { error: new ApiError(503, "Two-factor authentication is temporarily unavailable.", { code: "mfa_unavailable" }) };
        }
        throw error;
      }
      const matchedStep = verifyTotpCode(pendingSecret, code.trim(), Date.now());
      if (matchedStep === null) {
        const attempts = credential.pendingAttempts + 1;
        const destroyed = attempts >= MAX_PENDING_ATTEMPTS;
        await transaction.userTotpCredential.update({
          where: { id: credential.id },
          data: destroyed
            ? { pendingSecretEncrypted: null, pendingSecretKeyId: null, pendingExpiresAt: null, pendingAttempts: 0 }
            : { pendingAttempts: attempts },
        });
        await auditSecurityEvent(transaction, {
          userId,
          orgId,
          eventType: "totp_enrollment_failed",
          outcome: "failure",
        });
        return {
          error: new ApiError(401, destroyed ? "Too many incorrect codes. Start enrollment again." : "Invalid code", {
            code: "mfa_invalid_code",
          }),
        };
      }
      // Local plane (no Supabase session_id, local password account): the
      // caller's JWT carries neither sessionId nor mfa:true, and
      // revokeOtherSessions below kills its refresh token — without a
      // replacement the user is stranded behind mfa_required with no
      // recoverable session. Resolve everything needed to mint a verified
      // local session BEFORE mutating, so a failure here leaves the
      // pending enrollment retryable instead of stranding the account.
      // Supabase-plane callers keep the sessionId proof path below.
      const isLocalPlane = !sessionId && Boolean(user.passwordHash);
      let localSessionContext: { membershipId: string; role: string; orgName: string; secret: string } | null = null;
      if (isLocalPlane) {
        const secret = process.env.AUTH_JWT_SECRET;
        const membership = await transaction.organizationMembership.findFirst({
          where: { userId, orgId, status: "active" },
          select: { id: true, role: true },
        });
        const organization = await transaction.organization.findUnique({
          where: { id: orgId },
          select: { name: true },
        });
        if (!secret || !membership || !organization) {
          return {
            error: new ApiError(503, "Two-factor authentication is temporarily unavailable.", {
              code: "mfa_unavailable",
            }),
          };
        }
        localSessionContext = {
          membershipId: membership.id,
          role: membership.role,
          orgName: organization.name,
          secret,
        };
      }
      const now = new Date();
      // Seal fresh under the current sealing key (_NEXT during overlap)
      // rather than promoting the pending ciphertext verbatim.
      const promoted = sealTotpSecret(pendingSecret);
      await transaction.userTotpCredential.update({
        where: { id: credential.id },
        data: {
          secretEncrypted: promoted.secretEncrypted,
          secretKeyId: promoted.secretKeyId,
          pendingSecretEncrypted: null,
          pendingSecretKeyId: null,
          pendingExpiresAt: null,
          pendingAttempts: 0,
          enabledAt: credential.enabledAt ?? now,
          lastUsedStep: BigInt(matchedStep),
          failedAttempts: 0,
          lockedUntil: null,
        },
      });
      const recoveryCodes = await issueRecoveryCodes(transaction, userId);
      const keepHash = sessionId ? hashOpaqueValue(sessionId) : null;
      await revokeOtherSessions(transaction, userId, keepHash);
      if (sessionId) await this.markSessionVerifiedInTransaction(transaction, userId, sessionId);
      // Mint the replacement verified local session in the same
      // transaction, after revocation, so the confirming user keeps a
      // usable session (mfa:true JWT + mfa-verified refresh chain — the
      // same shape AuthService.loginTotp issues). The raw refresh token
      // is returned once to the caller; only its hash is stored.
      let session: { token: string; refreshToken: string } | undefined;
      if (localSessionContext) {
        const refreshToken = crypto.randomBytes(32).toString("hex");
        await transaction.authRefreshToken.create({
          data: {
            orgId,
            userId,
            membershipId: localSessionContext.membershipId,
            tokenHash: hashOpaqueValue(refreshToken),
            expiresAt: new Date(now.getTime() + LOCAL_REFRESH_TOKEN_TTL_MS),
            mfaVerifiedAt: now,
          },
        });
        session = {
          token: signAuthToken(
            {
              sub: user.authSubject,
              email: user.email,
              orgId,
              role: normalizeRole(localSessionContext.role),
              mfa: true,
              iss: process.env.AUTH_ISSUER,
              aud: process.env.AUTH_AUDIENCE,
            },
            localSessionContext.secret,
          ),
          refreshToken,
        };
      }
      const noticeQueued = await queueSecurityNotice(transaction, user, wasReplace ? "totp_replaced" : "totp_enrolled");
      await auditSecurityEvent(transaction, {
        userId,
        orgId,
        eventType: wasReplace ? "totp_replaced" : "totp_enrolled",
        outcome: "success",
        metadata: { noticeQueued },
      });
      return { recoveryCodes, session };
    });
    if ("error" in result && result.error) throw result.error;
    return {
      enabled: true,
      recoveryCodes: result.recoveryCodes,
      // Present only for local-plane confirms: the web action installs
      // these as httpOnly cookies and never exposes them to the client.
      ...(result.session ? { session: result.session } : {}),
    };
  }

  /** Replace authenticator: password + current code; old factor stays live until confirm. */
  async startReplace(userId: string, orgId: string, password: string | undefined, code: string) {
    requireEnrollmentEnabled();
    const secret = generateTotpSecret();
    const sealed = sealTotpSecret(secret);
    const result = await totpTransaction(async (transaction) => {
      await bindUser(transaction, userId, orgId);
      const user = await loadUser(transaction, userId);
      await verifyAccountPassword(user, password);
      const credential = await transaction.userTotpCredential.findUnique({ where: { userId } });
      if (!credential?.enabledAt) {
        return { error: new ApiError(409, "Two-factor authentication is not enabled.", { code: "mfa_not_enrolled" }) };
      }
      const verified = await verifyCodeInTransaction(transaction, user, credential, code, { orgId });
      if (!verified.ok) return { error: verifyFailureError(verified) };
      await transaction.userTotpCredential.update({
        where: { id: credential.id },
        data: {
          pendingSecretEncrypted: sealed.secretEncrypted,
          pendingSecretKeyId: sealed.secretKeyId,
          pendingExpiresAt: new Date(Date.now() + PENDING_TTL_MS),
          pendingAttempts: 0,
        },
      });
      await auditSecurityEvent(transaction, {
        userId,
        orgId,
        eventType: "totp_enrollment_started",
        outcome: "success",
        metadata: { via: "replace" },
      });
      return { email: user.email };
    });
    if ("error" in result && result.error) throw result.error;
    return {
      otpauthUri: buildOtpauthUri(result.email as string, secret),
      manualKey: groupedManualKey(secret),
      expiresAt: new Date(Date.now() + PENDING_TTL_MS).toISOString(),
    };
  }

  async disable(userId: string, orgId: string, password: string | undefined, code: string) {
    const result = await totpTransaction(async (transaction) => {
      await bindUser(transaction, userId, orgId);
      const user = await loadUser(transaction, userId);
      await verifyAccountPassword(user, password);
      const credential = await transaction.userTotpCredential.findUnique({ where: { userId } });
      if (!credential?.enabledAt) {
        return { error: new ApiError(409, "Two-factor authentication is not enabled.", { code: "mfa_not_enrolled" }) };
      }
      // Refused while any org where the user is owner/admin requires it.
      const memberships = await transaction.organizationMembership.findMany({
        where: { userId, status: "active", role: { in: ["owner", "admin"] } },
        select: { orgId: true },
      });
      for (const membership of memberships) {
        await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${membership.orgId}, true)`);
        const organization = await transaction.organization.findUnique({
          where: { id: membership.orgId },
          select: { name: true, mfaPolicy: true },
        });
        if (organization && organization.mfaPolicy !== "optional") {
          return {
            error: new ApiError(
              403,
              `Two-factor authentication is required by ${organization.name} and cannot be disabled.`,
              { code: "mfa_policy_required" },
            ),
          };
        }
      }
      await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${orgId}, true)`);
      const verified = await verifyCodeInTransaction(transaction, user, credential, code, { orgId });
      if (!verified.ok) return { error: verifyFailureError(verified) };
      await transaction.userTotpRecoveryCode.deleteMany({ where: { userId } });
      await transaction.userTotpCredential.delete({ where: { id: credential.id } });
      await revokeOtherSessions(transaction, userId);
      const noticeQueued = await queueSecurityNotice(transaction, user, "totp_disabled");
      await auditSecurityEvent(transaction, {
        userId,
        orgId,
        eventType: "totp_disabled",
        outcome: "success",
        metadata: { noticeQueued },
      });
      return { disabled: true as const };
    });
    if ("error" in result && result.error) throw result.error;
    return { enabled: false };
  }

  /** Regenerate requires a TOTP code specifically (design §4). */
  async regenerateRecoveryCodes(userId: string, orgId: string, password: string | undefined, code: string) {
    const result = await totpTransaction(async (transaction) => {
      await bindUser(transaction, userId, orgId);
      const user = await loadUser(transaction, userId);
      await verifyAccountPassword(user, password);
      const credential = await transaction.userTotpCredential.findUnique({ where: { userId } });
      if (!credential?.enabledAt) {
        return { error: new ApiError(409, "Two-factor authentication is not enabled.", { code: "mfa_not_enrolled" }) };
      }
      const verified = await verifyCodeInTransaction(transaction, user, credential, code, {
        orgId,
        allowRecoveryCode: false,
      });
      if (!verified.ok) return { error: verifyFailureError(verified) };
      const recoveryCodes = await issueRecoveryCodes(transaction, userId);
      const noticeQueued = await queueSecurityNotice(transaction, user, "recovery_codes_regenerated");
      await auditSecurityEvent(transaction, {
        userId,
        orgId,
        eventType: "recovery_codes_regenerated",
        outcome: "success",
        metadata: { noticeQueued },
      });
      return { recoveryCodes };
    });
    if ("error" in result && result.error) throw result.error;
    return { recoveryCodes: result.recoveryCodes };
  }

  /** Supabase-plane challenge verify: binds proof to sha256(session_id). */
  async verifySessionChallenge(userId: string, orgId: string, sessionId: string | undefined, code: string) {
    if (!sessionId) {
      throw new ApiError(400, "This session cannot be verified with a code. Sign in again.", {
        code: "mfa_session_unbindable",
      });
    }
    const result = await totpTransaction(async (transaction) => {
      await bindUser(transaction, userId, orgId);
      const user = await loadUser(transaction, userId);
      const credential = await transaction.userTotpCredential.findUnique({ where: { userId } });
      if (!credential?.enabledAt) return { verified: true as const, alreadyEnabled: false };
      const verified = await verifyCodeInTransaction(transaction, user, credential, code, { orgId });
      if (!verified.ok) return { error: verifyFailureError(verified) };
      await this.markSessionVerifiedInTransaction(transaction, userId, sessionId);
      await auditSecurityEvent(transaction, {
        userId,
        orgId,
        eventType: "totp_challenge_succeeded",
        outcome: "success",
        metadata: { via: verified.via, plane: "supabase" },
      });
      return { verified: true as const, via: verified.via, recoveryCodesRemaining: verified.recoveryCodesRemaining };
    });
    if ("error" in result && result.error) throw result.error;
    return result;
  }

  async markSessionVerifiedInTransaction(transaction: Tx, userId: string, sessionId: string): Promise<void> {
    const sessionIdHash = hashOpaqueValue(sessionId);
    const expiresAt = new Date(Date.now() + MFA_SESSION_TTL_MS);
    await transaction.authMfaSession.upsert({
      where: { userId_sessionIdHash: { userId, sessionIdHash } },
      update: { verifiedAt: new Date(), expiresAt, revokedAt: null },
      create: { userId, sessionIdHash, expiresAt },
    });
  }

  /** Owner-only org policy change; owner must be enrolled before requiring others. */
  async setOrgPolicy(
    userId: string,
    orgId: string,
    input: { policy: MfaPolicy; graceDays?: number; password?: string; code?: string },
  ) {
    const result = await totpTransaction(async (transaction) => {
      await bindUser(transaction, userId, orgId);
      const user = await loadUser(transaction, userId);
      const membership = await transaction.organizationMembership.findFirst({
        where: { userId, orgId, status: "active" },
        select: { role: true },
      });
      if (!membership || membership.role !== "owner") {
        return { error: new ApiError(403, "Only the organization owner can change the two-factor policy.") };
      }
      // Bind the VERIFIED owner role for the rest of this transaction:
      // organizations_update_policy requires current_app_can_administer(),
      // which reads app.role — bindUser sets only login_lookup/user_id/
      // org_id, so without this the policy update matches no eligible row
      // under the restricted production role and rolls back. The role
      // comes from the membership row just verified above, never from a
      // client claim.
      await transaction.$queryRaw(
        Prisma.sql`select set_config('app.role', ${membership.role}, true)`,
      );
      const organization = await transaction.organization.findUnique({
        where: { id: orgId },
        select: { mfaPolicy: true, mfaPolicyGraceDays: true },
      });
      if (!organization) return { error: new ApiError(404, "Organization not found") };
      const credential = await transaction.userTotpCredential.findUnique({ where: { userId } });
      if (input.policy !== "optional" && !credential?.enabledAt) {
        return {
          error: new ApiError(409, "Enroll in two-factor authentication before requiring it for others.", {
            code: "mfa_owner_not_enrolled",
          }),
        };
      }
      // Step-up: password always; code too when enrolled.
      await verifyAccountPassword(user, input.password);
      if (credential?.enabledAt) {
        if (!input.code) {
          return { error: new ApiError(400, "A current code is required for this change.", { code: "mfa_code_required" }) };
        }
        const verified = await verifyCodeInTransaction(transaction, user, credential, input.code, { orgId });
        if (!verified.ok) return { error: verifyFailureError(verified) };
      }
      const graceDays = input.graceDays ?? organization.mfaPolicyGraceDays;
      await transaction.organization.update({
        where: { id: orgId },
        data: { mfaPolicy: input.policy, mfaPolicyGraceDays: graceDays, mfaPolicyChangedAt: new Date() },
      });
      const noticeQueued = await queueSecurityNotice(transaction, user, "mfa_policy_changed");
      await auditSecurityEvent(transaction, {
        userId,
        orgId,
        eventType: "mfa_policy_changed",
        outcome: "success",
        metadata: {
          policy: input.policy,
          previousPolicy: organization.mfaPolicy,
          graceDays,
          noticeQueued,
        },
      });
      return { policy: input.policy, graceDays };
    });
    if ("error" in result && result.error) throw result.error;
    return result;
  }
}

/** Create a local-login challenge (post-password). Returns the raw token once. */
export async function createMfaChallengeInTransaction(
  transaction: Tx,
  userId: string,
  orgId: string,
  membershipId: string,
): Promise<{ challengeToken: string; expiresAt: Date }> {
  const challengeToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
  await transaction.authMfaChallenge.create({
    data: { userId, orgId, membershipId, tokenHash: hashOpaqueValue(challengeToken), expiresAt },
  });
  return { challengeToken, expiresAt };
}

export { MAX_CHALLENGE_ATTEMPTS };
