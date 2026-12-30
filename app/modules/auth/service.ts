import crypto, { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { basePrisma, getAuthClient, prisma } from "../../db/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import { signAuthToken } from "../../backend/auth/jwt";
import { hashPassword, verifyPassword } from "../../backend/auth/password";
import { OrganizationProvisioningService } from "../organization-provisioning/service";
import {
  AcceptInviteInput,
  AuthSessionResult,
  InviteTeamMemberInput,
  InviteTeamMemberResult,
  LoginInput,
  LoginResult,
  PasswordResetRequestResult,
  RefreshSessionInput,
  RequestPasswordResetInput,
  ResetPasswordInput,
  SignupInput,
  SupabaseBootstrapInput,
  WorkspaceMembership,
} from "./types";
import { normalizeRole } from "../../domain";
import {
  getDatabaseTransactionMaxWait,
  getDatabaseTransactionTimeout,
  runInDatabaseTransaction,
} from "../../db/requestSession";
import { logError, logWarn } from "../../backend/logging";
import { EmailDispatchScheduler, scheduleEmailInBackground } from "../email/service";
import { isEmailOutboxSealingConfigured } from "../email/outbox";
import { dispatchEmailOutboxRowImmediately } from "../email/outboxDispatcher";
import { emailOutboxStore, enqueueEmailOutbox } from "../../db/emailOutboxStore";
import { hashOpaqueValue } from "./totp";
import {
  auditSecurityEvent,
  createMfaChallengeInTransaction,
  MAX_CHALLENGE_ATTEMPTS,
  verifyCodeInTransaction,
  verifyFailureError,
} from "./totpService";

const INVALID_CREDENTIALS = "Invalid email or password";
const REFRESH_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const PASSWORD_RESET_TTL_MS = 1000 * 60 * 30;
const INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7;

/**
 * Run a self-contained auth transaction on the dedicated auth pool with
 * the repo-standard transaction options (15 s acquisition wait, 60 s
 * timeout — `getDatabaseTransactionMaxWait()` /
 * `getDatabaseTransactionTimeout()`). The nine AuthService transactions
 * previously passed no options, so they ran on Prisma's 2 s default
 * maxWait — the failure mode behind issue #1358 ("Unable to start a
 * transaction in the given time"). Routing them through this helper
 * makes the documented 15 s wait real and matches `requestSession`'s
 * session transactions.
 */
function authTransaction<T>(
  fn: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return getAuthClient().$transaction(fn, {
    maxWait: getDatabaseTransactionMaxWait(),
    timeout: getDatabaseTransactionTimeout(),
  });
}

export class AuthService {
  private readonly provisioning = new OrganizationProvisioningService();

  async signup(input: SignupInput): Promise<AuthSessionResult> {
    const passwordHash = await hashPassword(input.password);
    const authSubject = `local:${randomUUID()}`;

    const result = await this.provisioning.provision({
      organizationName: input.organizationName,
      regionCode: input.regionCode,
      owner: {
        authSubject,
        email: input.email,
        fullName: input.fullName,
        passwordHash,
      },
    });

    return this.issueSession({
      userId: result.owner.userId,
      authSubject: result.owner.authSubject,
      email: result.owner.email,
      fullName: input.fullName ?? null,
      orgId: result.organization.id,
      orgName: result.organization.name,
      membershipId: result.owner.membershipId,
      role: result.owner.role,
    });
  }

  async login(input: LoginInput): Promise<LoginResult> {
    const normalizedEmail = input.email.toLowerCase();

    const result = await authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);

      const user = await transaction.appUser.findUnique({ where: { email: normalizedEmail } });
      if (!user || !user.isActive || !user.passwordHash) throw new ApiError(401, INVALID_CREDENTIALS);

      const valid = await verifyPassword(input.password, user.passwordHash);
      if (!valid) throw new ApiError(401, INVALID_CREDENTIALS);

      // Identity is established once the password verifies. Bind
      // app.user_id before the TOTP check: credential RLS is self-only
      // (migration 20261219080000_bind_totp_and_reset_token_rls), so
      // checking under the login-lookup flag alone would silently see
      // zero rows and bypass an enabled credential.
      await transaction.$queryRaw(Prisma.sql`select set_config('app.user_id', ${user.id}, true)`);

      const membership = await transaction.organizationMembership.findFirst({
        where: { userId: user.id, status: "active" },
        orderBy: { createdAt: "asc" },
      });
      if (!membership) throw new ApiError(401, INVALID_CREDENTIALS);

      await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${membership.orgId}, true)`);

      const organization = await transaction.organization.findUnique({
        where: { id: membership.orgId },
        select: { id: true, name: true },
      });
      if (!organization) throw new ApiError(401, INVALID_CREDENTIALS);

      // Enabled TOTP: password alone issues NO session (the old 501 is
      // gone). A single-use 5-minute challenge is returned instead;
      // POST /auth/login/totp exchanges it + a code for the session.
      // This is never flag-gated: an enabled credential always challenges.
      const credential = await transaction.userTotpCredential.findUnique({
        where: { userId: user.id },
        select: { enabledAt: true },
      });
      if (credential?.enabledAt) {
        const challenge = await createMfaChallengeInTransaction(
          transaction,
          user.id,
          membership.orgId,
          membership.id,
        );
        return { challenge };
      }

      return { user, membership, organization };
    });

    if ("challenge" in result && result.challenge) {
      return {
        mfaRequired: true,
        challengeToken: result.challenge.challengeToken,
        expiresAt: result.challenge.expiresAt.toISOString(),
      };
    }
    const session = result as Exclude<typeof result, { challenge: unknown }>;
    return this.issueSession({
      userId: session.user.id,
      authSubject: session.user.authSubject,
      email: session.user.email,
      fullName: session.user.fullName,
      orgId: session.membership.orgId,
      orgName: session.organization.name,
      membershipId: session.membership.id,
      role: session.membership.role,
    });
  }

  /**
   * Exchange a post-password MFA challenge + code for a session carrying
   * the mfa:true claim. Failure counters/lockout commit before the error
   * surfaces (the transaction returns, then we throw).
   */
  async loginTotp(input: { challengeToken: string; code: string }): Promise<AuthSessionResult> {
    const tokenHash = hashOpaqueValue(input.challengeToken);
    const result = await authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);
      const challenge = await transaction.authMfaChallenge.findUnique({ where: { tokenHash } });
      if (!challenge || challenge.consumedAt || challenge.expiresAt <= new Date()) {
        return { error: new ApiError(401, "Invalid code", { code: "mfa_invalid_code" }) };
      }
      await transaction.$queryRaw(Prisma.sql`
        select
          set_config('app.user_id', ${challenge.userId}, true),
          set_config('app.org_id', ${challenge.orgId ?? ""}, true)
      `);
      const user = await transaction.appUser.findUnique({ where: { id: challenge.userId } });
      if (!user || !user.isActive) {
        return { error: new ApiError(401, "Invalid code", { code: "mfa_invalid_code" }) };
      }
      const credential = await transaction.userTotpCredential.findUnique({
        where: { userId: user.id },
      });
      if (!credential?.enabledAt) {
        return { error: new ApiError(401, "Invalid code", { code: "mfa_invalid_code" }) };
      }
      const verified = await verifyCodeInTransaction(transaction, user, credential, input.code, {
        orgId: challenge.orgId,
      });
      if (!verified.ok) {
        // A server-side key fault ("unavailable") is not a guessing
        // attempt: don't burn the challenge's 5-attempt budget on it, so
        // the same challenge (or a recovery code) still works once the
        // key is restored within the challenge TTL.
        if (verified.reason !== "unavailable") {
          const attempts = challenge.attempts + 1;
          await transaction.authMfaChallenge.update({
            where: { id: challenge.id },
            data: {
              attempts,
              ...(attempts >= MAX_CHALLENGE_ATTEMPTS ? { consumedAt: new Date() } : {}),
            },
          });
        }
        return { error: verifyFailureError(verified) };
      }
      const claimed = await transaction.authMfaChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null, expiresAt: { gt: new Date() } },
        data: { consumedAt: new Date() },
      });
      if (claimed.count !== 1) {
        return { error: new ApiError(401, "Invalid code", { code: "mfa_invalid_code" }) };
      }
      const membership = await transaction.organizationMembership.findFirst({
        where: { id: challenge.membershipId ?? undefined, userId: user.id, status: "active" },
      });
      if (!membership) return { error: new ApiError(401, INVALID_CREDENTIALS) };
      await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${membership.orgId}, true)`);
      const organization = await transaction.organization.findUnique({
        where: { id: membership.orgId },
        select: { id: true, name: true },
      });
      if (!organization) return { error: new ApiError(401, INVALID_CREDENTIALS) };
      await auditSecurityEvent(transaction, {
        userId: user.id,
        orgId: membership.orgId,
        eventType: "totp_challenge_succeeded",
        outcome: "success",
        metadata: { via: verified.via, plane: "local" },
      });
      const refreshToken = createOpaqueToken();
      await transaction.authRefreshToken.create({
        data: {
          orgId: organization.id,
          userId: user.id,
          membershipId: membership.id,
          tokenHash: hashOpaqueToken(refreshToken),
          expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
          mfaVerifiedAt: new Date(),
        },
      });
      return {
        session: this.buildSessionResult(
          {
            userId: user.id,
            authSubject: user.authSubject,
            email: user.email,
            fullName: user.fullName,
            orgId: organization.id,
            orgName: organization.name,
            membershipId: membership.id,
            role: membership.role,
            mfaVerified: true,
          },
          refreshToken,
        ),
      };
    });
    if ("error" in result && result.error) throw result.error;
    return result.session as AuthSessionResult;
  }

  /**
   * Lists the caller's active workspace memberships, earliest first.
   * Runs under the login_lookup flag so RLS exposes every membership of
   * this user (the per-request org policy would otherwise hide all but
   * the currently resolved org). Organization names are read one org at
   * a time: the organizations policy only exposes the org named by
   * app.org_id. Membership counts are tiny (a user belongs to a handful
   * of orgs), so the per-org read is bounded and explicit.
   */
  async listMemberships(userId: string): Promise<WorkspaceMembership[]> {
    return authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`
        select
          set_config('app.login_lookup', 'true', true),
          set_config('app.user_id', ${userId}, true)
      `);

      const memberships = await transaction.organizationMembership.findMany({
        where: { userId, status: "active" },
        orderBy: { createdAt: "asc" },
        select: { orgId: true, role: true, createdAt: true },
      });

      const result: WorkspaceMembership[] = [];
      for (const membership of memberships) {
        await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${membership.orgId}, true)`);
        const organization = await transaction.organization.findUnique({
          where: { id: membership.orgId },
          select: { name: true },
        });
        result.push({
          orgId: membership.orgId,
          organizationName: organization?.name ?? "Workspace",
          role: membership.role,
          createdAt: membership.createdAt.toISOString(),
        });
      }
      return result;
    });
  }

  /**
   * Activates one of the caller's workspaces: validates an active
   * membership in the requested org, then issues a fresh session whose
   * token carries that orgId — resolveAuthContext() honors the claim, so
   * every subsequent request lands in the selected workspace. The refresh
   * token is bound to the selected membership, so refresh preserves the
   * switch. A user with no active membership in the org gets 403; the
   * requested orgId is never trusted on its own.
   */
  async selectOrganization(userId: string, orgId: string, mfaVerified = false): Promise<AuthSessionResult> {
    const result = await authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);

      const user = await transaction.appUser.findUnique({ where: { id: userId } });
      if (!user || !user.isActive) {
        throw new ApiError(403, "Authenticated user does not belong to the requested organization");
      }

      await transaction.$queryRaw(Prisma.sql`select set_config('app.user_id', ${user.id}, true)`);

      const membership = await transaction.organizationMembership.findFirst({
        where: { userId: user.id, orgId, status: "active" },
      });
      if (!membership) {
        throw new ApiError(403, "Authenticated user does not belong to the requested organization");
      }

      await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${membership.orgId}, true)`);

      const organization = await transaction.organization.findUnique({
        where: { id: membership.orgId },
        select: { id: true, name: true },
      });
      if (!organization) {
        throw new ApiError(403, "Authenticated user does not belong to the requested organization");
      }

      // Workspace switching never mints MFA proof: an enrolled user whose
      // current session has not passed challenge cannot switch into a
      // fresh session (design §1.2 refresh/select-org bypass).
      const credential = await transaction.userTotpCredential.findUnique({
        where: { userId: user.id },
        select: { enabledAt: true },
      });
      if (credential?.enabledAt && !mfaVerified) {
        throw new ApiError(403, "Two-factor verification is required for this session.", {
          code: "mfa_required",
        });
      }

      return { user, membership, organization };
    });

    return this.issueSession({
      userId: result.user.id,
      authSubject: result.user.authSubject,
      email: result.user.email,
      fullName: result.user.fullName,
      orgId: result.membership.orgId,
      orgName: result.organization.name,
      membershipId: result.membership.id,
      role: result.membership.role,
      mfaVerified,
    });
  }

  async refresh(input: RefreshSessionInput): Promise<AuthSessionResult> {
    const tokenHash = hashOpaqueToken(input.refreshToken);

    return authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);

      const existing = await transaction.authRefreshToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          orgId: true,
          userId: true,
          membershipId: true,
          expiresAt: true,
          revokedAt: true,
          mfaVerifiedAt: true,
        },
      });
      if (!existing || existing.revokedAt || existing.expiresAt <= new Date()) {
        throw new ApiError(401, "Invalid refresh token");
      }

      const user = await transaction.appUser.findUnique({ where: { id: existing.userId } });
      if (!user || !user.isActive) throw new ApiError(401, "Invalid refresh token");

      await transaction.$queryRaw(Prisma.sql`
        select
          set_config('app.user_id', ${existing.userId}, true),
          set_config('app.org_id', ${existing.orgId}, true)
      `);

      const membership = await transaction.organizationMembership.findFirst({
        where: { id: existing.membershipId, userId: existing.userId, orgId: existing.orgId, status: "active" },
      });
      if (!membership) throw new ApiError(401, "Invalid refresh token");

      const organization = await transaction.organization.findUnique({
        where: { id: existing.orgId },
        select: { id: true, name: true },
      });
      if (!organization) throw new ApiError(401, "Invalid refresh token");

      // A pre-TOTP refresh chain cannot keep an enrolled account alive:
      // without mfa_verified_at the chain dies and the user signs in
      // through password + challenge (design §1.2/§5.4).
      const credential = await transaction.userTotpCredential.findUnique({
        where: { userId: existing.userId },
        select: { enabledAt: true },
      });
      if (credential?.enabledAt && !existing.mfaVerifiedAt) {
        throw new ApiError(401, "Two-factor verification is required. Sign in again.", {
          code: "mfa_required",
        });
      }

      const replacementToken = createOpaqueToken();
      const replacementHash = hashOpaqueToken(replacementToken);
      // replaced_by_id stores the replacement row's UUID, not its token hash.
      const replacementId = randomUUID();
      const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

      const rotation = await transaction.authRefreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: {
          revokedAt: new Date(),
          lastUsedAt: new Date(),
          replacedById: replacementId,
        },
      });
      if (rotation.count !== 1) throw new ApiError(401, "Invalid refresh token");

      await transaction.authRefreshToken.create({
        data: {
          id: replacementId,
          orgId: existing.orgId,
          userId: existing.userId,
          membershipId: existing.membershipId,
          tokenHash: replacementHash,
          expiresAt,
          mfaVerifiedAt: existing.mfaVerifiedAt,
        },
      });

      return this.buildSessionResult(
        {
          userId: user.id,
          authSubject: user.authSubject,
          email: user.email,
          fullName: user.fullName,
          orgId: organization.id,
          orgName: organization.name,
          membershipId: membership.id,
          role: membership.role,
          mfaVerified: Boolean(existing.mfaVerifiedAt),
        },
        replacementToken
      );
    });
  }

  async requestPasswordReset(
    input: RequestPasswordResetInput,
    scheduleDelivery: EmailDispatchScheduler = scheduleEmailInBackground
  ): Promise<PasswordResetRequestResult> {
    const normalizedEmail = input.email.toLowerCase();

    // S074 fail-closed, checked before the account lookup so the generic
    // response cannot leak whether the email exists: without the dedicated
    // sealing key no reset link is issued at all (no plaintext fallback,
    // no issued link without a durable delivery record).
    if (!isEmailOutboxSealingConfigured()) {
      logWarn("auth.password_reset_sealing_not_configured");
      return { success: true };
    }

    const reset = await authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);

      const user = await transaction.appUser.findUnique({ where: { email: normalizedEmail } });
      if (!user || !user.isActive) {
        return null;
      }

      await transaction.$queryRaw(Prisma.sql`select set_config('app.user_id', ${user.id}, true)`);
      const rawToken = createOpaqueToken();
      const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
      await transaction.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashOpaqueToken(rawToken),
          expiresAt,
        },
      });
      // Transactional outbox (S074): delivery intent commits atomically
      // with issuance. Password-reset identity is user-wide by design, so
      // the outbox row carries no org and never guesses a tenant. The
      // payload is sealed; the raw token is not retained at rest.
      const outbox = await enqueueEmailOutbox(transaction, {
        kind: "password_reset",
        orgId: null,
        userId: user.id,
        payload: { to: user.email, token: rawToken, expiresAt: expiresAt.toISOString() },
      });
      return { token: rawToken, outboxId: outbox.id };
    });

    if (reset) {
      // Immediate dispatch is the common case (the reset TTL is 30
      // minutes; the daily cron is only the retry backstop). Provider
      // failure never changes the generic reset response: the outbox row
      // carries the retry/dead-letter state.
      scheduleDelivery(async () => {
        try {
          await dispatchEmailOutboxRowImmediately(emailOutboxStore, reset.outboxId);
        } catch (error) {
          logError("auth.password_reset_dispatch_failed", { error: errorName(error) });
        }
      });
    }

    return {
      success: true,
      ...(reset && process.env.NODE_ENV !== "production" ? { resetToken: reset.token } : {}),
    };
  }
  async resetPassword(input: ResetPasswordInput): Promise<{ success: true; totpStillRequired: boolean }> {
    const tokenHash = hashOpaqueToken(input.token);
    const passwordHash = await hashPassword(input.password);

    const totpStillRequired = await authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);
      const row = await transaction.passwordResetToken.findUnique({ where: { tokenHash } });
      if (!row || row.consumedAt || row.expiresAt <= new Date()) {
        throw new ApiError(400, "Password reset token is invalid or expired");
      }

      await transaction.$queryRaw(Prisma.sql`select set_config('app.user_id', ${row.userId}, true)`);
      // Recheck validity while atomically claiming the token: another reset
      // transaction may have consumed it since the lookup above. The claim
      // rolls back with the password change if any later write fails.
      const consumedAt = new Date();
      const claimed = await transaction.passwordResetToken.updateMany({
        where: { id: row.id, consumedAt: null, expiresAt: { gt: consumedAt } },
        data: { consumedAt },
      });
      if (claimed.count !== 1) {
        throw new ApiError(400, "Password reset token is invalid or expired");
      }
      await transaction.appUser.update({
        where: { id: row.userId },
        data: { passwordHash },
      });
      await transaction.authRefreshToken.updateMany({
        where: { userId: row.userId, revokedAt: null },
        data: { revokedAt: new Date(), lastUsedAt: new Date() },
      });
      // Reset NEVER disables, bypasses, or satisfies TOTP (design §6):
      // the credential is untouched, MFA session proof is revoked, and
      // the next login still faces the challenge.
      await transaction.authMfaSession.updateMany({
        where: { userId: row.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const credential = await transaction.userTotpCredential.findUnique({
        where: { userId: row.userId },
        select: { enabledAt: true },
      });
      const totpEnabled = Boolean(credential?.enabledAt);
      if (totpEnabled) {
        await auditSecurityEvent(transaction, {
          userId: row.userId,
          eventType: "password_reset_with_totp_enabled",
          outcome: "success",
        });
      }
      return totpEnabled;
    });

    return { success: true, totpStillRequired };
  }

  async logout(userId: string): Promise<void> {
    await runInDatabaseTransaction(basePrisma, async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);
      await transaction.authRefreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date(), lastUsedAt: new Date() },
      });
      await transaction.$queryRaw(Prisma.sql`select set_config('app.user_id', ${userId}, true)`);
      await transaction.authMfaSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  }

  async inviteTeamMember(
    input: InviteTeamMemberInput,
    scheduleDelivery: EmailDispatchScheduler = scheduleEmailInBackground
  ): Promise<InviteTeamMemberResult> {
    if (!["dispatcher", "technician"].includes(input.role)) {
      throw new ApiError(400, "Invites are limited to Dispatcher and Technician roles in this sprint");
    }

    const rawToken = createOpaqueToken();
    // Transactional outbox (S074): the invite row and its sealed delivery
    // intent commit atomically (inside the request transaction when one is
    // active). Sealing fails closed without EMAIL_OUTBOX_SEALING_KEY, so
    // no invite is issued without a durable delivery record.
    const { invite, outboxId } = await runInDatabaseTransaction(basePrisma, async (transaction) => {
      const created = await transaction.organizationInvite.create({
        data: {
          orgId: input.orgId,
          invitedByUserId: input.invitedByUserId,
          email: input.email.toLowerCase(),
          role: input.role,
          tokenHash: hashOpaqueToken(rawToken),
          expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        },
      });
      const outbox = await enqueueEmailOutbox(transaction, {
        kind: "team_invite",
        orgId: input.orgId,
        userId: null,
        payload: {
          to: created.email,
          role: created.role as "dispatcher" | "technician",
          token: rawToken,
          expiresAt: created.expiresAt.toISOString(),
        },
      });
      return { invite: created, outboxId: outbox.id };
    });

    scheduleDelivery(async () => {
      try {
        await dispatchEmailOutboxRowImmediately(emailOutboxStore, outboxId);
      } catch (error) {
        logError("auth.team_invite_dispatch_failed", { error: errorName(error) });
      }
    });

    return {
      inviteId: invite.id,
      email: invite.email,
      role: invite.role as InviteTeamMemberResult["role"],
      expiresAt: invite.expiresAt,
      ...(process.env.NODE_ENV !== "production" ? { inviteToken: rawToken } : {}),
    };
  }

  async acceptInvite(input: AcceptInviteInput): Promise<LoginResult> {
    const tokenHash = hashOpaqueToken(input.token);
    const passwordHash = await hashPassword(input.password);

    return authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);

      const invite = await transaction.organizationInvite.findUnique({ where: { tokenHash } });
      if (!invite || invite.acceptedAt || invite.expiresAt <= new Date() || invite.status !== "pending") {
        throw new ApiError(400, "Invite is invalid or expired");
      }

      // Claim before any account or membership writes; a concurrent accept
      // must not change credentials or issue a second refresh session.
      const acceptedAt = new Date();
      const claimed = await transaction.organizationInvite.updateMany({
        where: { id: invite.id, acceptedAt: null, status: "pending", expiresAt: { gt: acceptedAt } },
        data: { acceptedAt, status: "accepted" },
      });
      if (claimed.count !== 1) {
        throw new ApiError(400, "Invite is invalid or expired");
      }

      // A valid invitation is the authority for this bounded provisioning
      // transaction. Existing RLS requires provisioning for user creation and
      // membership writes, and self identity before an existing-user update.
      await transaction.$queryRaw(Prisma.sql`
        select
          set_config('app.provisioning', 'true', true),
          set_config('app.org_id', ${invite.orgId}, true)
      `);
      let user = await transaction.appUser.findUnique({ where: { email: invite.email } });
      if (user) {
        await transaction.$queryRaw(Prisma.sql`select set_config('app.user_id', ${user.id}, true)`);
      }
      if (user && !user.isActive) {
        user = await transaction.appUser.update({
          where: { id: user.id },
          data: { isActive: true, passwordHash, fullName: input.fullName ?? user.fullName },
        });
      } else if (user) {
        user = await transaction.appUser.update({
          where: { id: user.id },
          data: { passwordHash, fullName: input.fullName ?? user.fullName },
        });
      } else {
        user = await transaction.appUser.create({
          data: {
            authSubject: `local:${randomUUID()}`,
            email: invite.email,
            fullName: input.fullName,
            passwordHash,
          },
        });
      }

      await transaction.$queryRaw(Prisma.sql`
        select
          set_config('app.user_id', ${user.id}, true),
          set_config('app.org_id', ${invite.orgId}, true)
      `);

      const membership = await transaction.organizationMembership.upsert({
        where: {
          orgId_userId: {
            orgId: invite.orgId,
            userId: user.id,
          },
        },
        update: {
          role: invite.role,
          status: "active",
        },
        create: {
          orgId: invite.orgId,
          userId: user.id,
          role: invite.role,
          status: "active",
        },
      });

      const organization = await transaction.organization.findUnique({
        where: { id: invite.orgId },
        select: { id: true, name: true },
      });
      if (!organization) throw new ApiError(404, `Organization ${invite.orgId} not found`);

      // Invite acceptance is not a recovery path: an existing user with
      // enabled TOTP is challenged, never handed a direct session
      // (design §5.1). Invite claim + password set already committed in
      // this transaction; only the session waits for the challenge.
      const credential = await transaction.userTotpCredential.findUnique({
        where: { userId: user.id },
        select: { enabledAt: true },
      });
      if (credential?.enabledAt) {
        const challenge = await createMfaChallengeInTransaction(
          transaction,
          user.id,
          organization.id,
          membership.id,
        );
        await auditSecurityEvent(transaction, {
          userId: user.id,
          orgId: organization.id,
          eventType: "invite_accept_challenged",
          outcome: "success",
        });
        return {
          mfaRequired: true as const,
          challengeToken: challenge.challengeToken,
          expiresAt: challenge.expiresAt.toISOString(),
        };
      }

      const refreshToken = createOpaqueToken();
      await transaction.authRefreshToken.create({
        data: {
          orgId: organization.id,
          userId: user.id,
          membershipId: membership.id,
          tokenHash: hashOpaqueToken(refreshToken),
          expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        },
      });

      return this.buildSessionResult(
        {
          userId: user.id,
          authSubject: user.authSubject,
          email: user.email,
          fullName: user.fullName,
          orgId: organization.id,
          orgName: organization.name,
          membershipId: membership.id,
          role: membership.role,
        },
        refreshToken
      );
    });
  }

  async bootstrapSupabaseIdentity(input: SupabaseBootstrapInput) {
    const normalizedEmail = input.email.toLowerCase();

    // Mirrors login()'s three-step app.login_lookup -> app.user_id -> app.org_id
    // pattern (see the RLS policies added in migration
    // 20260624120000_add_users_login_lookup_policy and hardened in
    // 20260804020000_harden_database_security_boundaries). This lookup runs
    // before any identity/org context is known, so without explicitly
    // setting these session-local flags, organization_memberships' and
    // organizations' RLS policies silently return zero rows regardless of
    // what actually exists — a single un-flagged basePrisma.appUser.findFirst
    // with a nested `include` (the previous implementation here) can see the
    // user row but never their membership or organization, so every already
    // -provisioned identity's second-and-later bootstrap call falsely hit the
    // "no active membership" branch below. Confirmed against production: the
    // real hello@404tradeos.com account was fully provisioned (owner role,
    // active membership) yet got this exact false 409 on every login after
    // the one that provisioned it.
    const existing = await authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);

      const user = await transaction.appUser.findFirst({
        where: { OR: [{ authSubject: input.authSubject }, { email: normalizedEmail }] },
      });
      if (!user) return null;
      if (!user.isActive) {
        throw new ApiError(403, "Authenticated user is not provisioned in this organization");
      }

      await transaction.$queryRaw(Prisma.sql`select set_config('app.user_id', ${user.id}, true)`);

      const membership = await transaction.organizationMembership.findFirst({
        where: { userId: user.id, status: "active" },
        orderBy: { createdAt: "asc" },
      });
      if (!membership) return { user, membership: null, organization: null };

      await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${membership.orgId}, true)`);

      const organization = await transaction.organization.findUnique({
        where: { id: membership.orgId },
        select: { id: true, name: true },
      });

      return { user, membership, organization };
    });

    if (existing) {
      if (!existing.membership || !existing.organization) {
        throw new ApiError(409, "User exists but has no active organization membership");
      }
      return {
        user: { id: existing.user.id, email: existing.user.email, fullName: existing.user.fullName },
        organization: { id: existing.organization.id, name: existing.organization.name },
        role: existing.membership.role,
      };
    }

    if (!input.organizationName) {
      // `details.code` is a stable, machine-readable discriminator (message
      // text alone is not something callers should parse) — the frontend
      // uses it to route an authenticated-but-unprovisioned identity to a
      // "finish setup" screen instead of either failing silently or
      // redirecting to a dashboard that will 403 on every request.
      throw new ApiError(400, "organizationName is required to create a new organization", { code: "organization_name_required" });
    }

    const provisioned = await this.provisioning.provision({
      organizationName: input.organizationName,
      regionCode: input.regionCode,
      owner: {
        authSubject: input.authSubject,
        email: normalizedEmail,
        fullName: input.fullName,
      },
    });

    return {
      user: {
        id: provisioned.owner.userId,
        email: provisioned.owner.email,
        fullName: input.fullName ?? null,
      },
      organization: {
        id: provisioned.organization.id,
        name: provisioned.organization.name,
      },
      role: provisioned.owner.role,
    };
  }

  async getTotpSetupStatus(userId: string): Promise<{ enabled: boolean }> {
    const row = await prisma.userTotpCredential.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    return { enabled: Boolean(row?.enabledAt) };
  }

  private async issueSession(context: SessionContext): Promise<AuthSessionResult> {
    const refreshToken = createOpaqueToken();
    await authTransaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`
        select
          set_config('app.login_lookup', 'true', true),
          set_config('app.user_id', ${context.userId}, true),
          set_config('app.org_id', ${context.orgId}, true)
      `);
      await transaction.authRefreshToken.create({
        data: {
          orgId: context.orgId,
          userId: context.userId,
          membershipId: context.membershipId,
          tokenHash: hashOpaqueToken(refreshToken),
          expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
          mfaVerifiedAt: context.mfaVerified ? new Date() : null,
        },
      });
    });

    return this.buildSessionResult(context, refreshToken);
  }

  private buildSessionResult(context: SessionContext, refreshToken: string): AuthSessionResult {
    // verifyAuthToken() rejects locally minted tokens when AUTH_ISSUER /
    // AUTH_AUDIENCE are configured but the claims are absent, so the token
    // must carry the same values the verifier expects.
    const token = signAuthToken(
      {
        sub: context.authSubject,
        email: context.email,
        orgId: context.orgId,
        role: normalizeRole(context.role),
        ...(context.mfaVerified ? { mfa: true } : {}),
        iss: process.env.AUTH_ISSUER,
        aud: process.env.AUTH_AUDIENCE,
      },
      requireSecret()
    );

    return {
      token,
      refreshToken,
      user: { id: context.userId, email: context.email, fullName: context.fullName },
      organization: { id: context.orgId, name: context.orgName },
      role: normalizeRole(context.role),
    };
  }

}

interface SessionContext {
  mfaVerified?: boolean;
  userId: string;
  authSubject: string;
  email: string;
  fullName: string | null;
  orgId: string;
  orgName: string;
  membershipId: string;
  role: string;
}

function requireSecret(): string {
  const secret = process.env.AUTH_JWT_SECRET;
  if (!secret) throw new ApiError(500, "AUTH_JWT_SECRET is not configured");
  return secret;
}

function createOpaqueToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function hashOpaqueToken(token: string): string {
  // SHA-256 is the correct storage hash here: the input is a 256-bit
  // server-generated opaque token (createOpaqueToken), not a human
  // password, so a slow password KDF would add cost without security.
  return crypto.createHash("sha256").update(token).digest("hex");
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}
