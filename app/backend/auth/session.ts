import { Prisma } from "../../generated/prisma/client";
import { nextAuthPoolClient } from "../../db/client";
import { AuthContext } from "./context";
import { AuthClaims } from "./jwt";
import { ApiError } from "../middleware/errorHandler";
import { getRolePermissions, normalizeRole, SupportedRole } from "../../domain";
import { getDatabaseTransactionMaxWait } from "../../db/requestSession";
import { buildAthenaSecurityAuditEvent } from "../../modules/athena-audit/securityEvents";
import { hashOpaqueValue, isTotpEnforcementEnabled, policyAppliesToRole, policyGraceEndsAt, type MfaPolicy } from "../../modules/auth/totp";
import { createPrismaAthenaAuditStore } from "../../modules/athena-audit/store";

type KnownMembership = { orgId: string; role: string };

async function recordAuthenticationFailure(
  transaction: Prisma.TransactionClient,
  userId: string,
  membership: KnownMembership | null,
  reasonCode: "inactive_identity" | "organization_membership_denied"
): Promise<void> {
  if (!membership) return;
  try {
    await transaction.$queryRaw(Prisma.sql`
      select
        set_config('app.user_id', ${userId}, true),
        set_config('app.org_id', ${membership.orgId}, true),
        set_config('app.role', ${membership.role}, true)
    `);
    await createPrismaAthenaAuditStore(transaction).record(
      buildAthenaSecurityAuditEvent({
        eventType: "authentication_failed",
        organization: membership.orgId,
        actor: { userId, role: membership.role },
        outcome: "denied",
        metadata: { eventSource: "auth_session", reasonCode },
      })
    );
  } catch {
    // Authentication remains fail-closed even if best-effort audit storage is
    // unavailable.
  }
}

export interface ResolveAuthContextOptions {
  /** Request pathname (no query) for the MFA gate allowlist. */
  pathname?: string;
  method?: string;
  /** Staging fixture identity: never MFA-gated (synthetic, no credential). */
  mfaGateExempt?: boolean;
}

const MFA_REQUIRED_ALLOWLIST = new Set([
  "GET /api/v1/account/2fa",
  "POST /api/v1/account/2fa/challenge/verify",
  "POST /api/v1/auth/logout",
  "GET /api/v1/auth/memberships",
]);
const MFA_ENROLLMENT_ALLOWLIST = new Set([
  ...MFA_REQUIRED_ALLOWLIST,
  "POST /api/v1/account/2fa/enroll/start",
  "POST /api/v1/account/2fa/enroll/confirm",
  "POST /api/v1/auth/select-organization",
]);

export async function resolveAuthContext(
  claims: AuthClaims,
  options: ResolveAuthContextOptions = {},
): Promise<AuthContext> {
  // S094: auth resolution runs on the dedicated auth pools (the #1358
  // getAuthClient precedent), not the shared request pool. Every
  // authenticated request previously queued TWO transactions on the
  // shared pool's sole connection — this resolution, then the
  // databaseSession handler transaction — so a fan-out burst (Today's
  // ~14 parallel GETs, 10-in-flight Costbook search) serialized both
  // phases per request. Round 2 moved resolution to the auth pool so
  // resolution of request N+1 pipelines with the handler transaction
  // of request N; round 3 (retained run 51603340965, rendered Today
  // p50 still 2637/2511 ms vs the 2500 ms budget) round-robins
  // resolution across the auth pool and a second lazy auth fan-out
  // pool, because the single auth connection had become the narrowest
  // queue in the load — every request's resolution still serialized
  // there before its handler transaction could start. The transaction
  // itself is unchanged on either pool: same session variables, same
  // queries, same fail-closed outcomes, same audit/revocation writes
  // on the failure paths.
  const auth = await nextAuthPoolClient().$transaction(async (transaction) => {
    await transaction.$queryRaw(Prisma.sql`select set_config('app.auth_subject', ${claims.sub}, true)`);

    // Explicit select, not a bare findUnique: Prisma's default is to select
    // every scalar column, which would include password_hash (added by a
    // later migration than production currently has applied). Every
    // authenticated request runs this query, so a bare select fails closed
    // for the entire API the moment the AppUser model gains any column not
    // yet present in the deployed schema. List only the fields this function
    // actually reads below (id, isActive, email) -- all present since the
    // very first migration.
    const user = await transaction.appUser.findUnique({
      where: { authSubject: claims.sub },
      select: { id: true, isActive: true, email: true },
    });
    if (!user || !user.isActive) {
      if (user) {
        await transaction.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);
        const membership = claims.orgId
          ? await transaction.organizationMembership.findFirst({
              where: { userId: user.id, orgId: claims.orgId },
              orderBy: { createdAt: "asc" },
              select: { orgId: true, role: true },
            })
          : null;
        await recordAuthenticationFailure(transaction, user.id, membership, "inactive_identity");
        await transaction.authRefreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date(), lastUsedAt: new Date() },
        });
      }
      return null;
    }

    await transaction.$queryRaw(Prisma.sql`
      select
        set_config('app.user_id', ${user.id}, true),
        set_config('app.login_lookup', 'true', true)
    `);

    // Explicit select, not a bare findFirst: Prisma's default is to select
    // every scalar column. resolveAuthContext reads only orgId and role
    // from this row, and every authenticated request runs this query, so
    // the row payload is trimmed to exactly those two fields — same
    // pattern as the appUser query above it.
    const membership = await transaction.organizationMembership.findFirst({
      where: {
        userId: user.id,
        status: "active",
        ...(claims.orgId ? { orgId: claims.orgId } : {}),
      },
      orderBy: { createdAt: "asc" },
      select: { orgId: true, role: true, createdAt: true },
    });
    if (!membership) {
      const knownMembership = await transaction.organizationMembership.findFirst({
        where: { userId: user.id, status: "active" },
        orderBy: { createdAt: "asc" },
        select: { orgId: true, role: true },
      });
      await recordAuthenticationFailure(transaction, user.id, knownMembership, "organization_membership_denied");
      throw new ApiError(403, "Authenticated user does not belong to the requested organization");
    }

    // MFA gate (design §2.1), dark behind TOTP_ENFORCEMENT_ENABLED. The
    // flag stays off until the TOTP migration is applied, so these queries
    // never run against a pre-migration schema. Fail closed: an enrolled
    // user without session proof gets 403 mfa_required on every
    // non-allowlisted route, on BOTH auth planes (local mfa claim or
    // Supabase session_id binding) — skipping the web verify page gains
    // nothing. Org policy past grace without enrollment gets
    // mfa_enrollment_required with enrollment routes allowlisted.
    let mfaVerified = claims.mfa === true;
    let mfaEnrolled = false;
    if (isTotpEnforcementEnabled() && !options.mfaGateExempt) {
      // app.org_id is only consumed by the MFA queries below (the
      // organization policy read); the happy path with enforcement off
      // skips this round trip. databaseSession sets org_id again for
      // the handler transaction regardless.
      await transaction.$queryRaw(Prisma.sql`select set_config('app.org_id', ${membership.orgId}, true)`);
      const credential = await transaction.userTotpCredential.findUnique({
        where: { userId: user.id },
        select: { enabledAt: true },
      });
      mfaEnrolled = Boolean(credential?.enabledAt);
      const routeKey = `${options.method ?? ""} ${options.pathname ?? ""}`;
      if (mfaEnrolled && !mfaVerified && claims.sessionId) {
        const proof = await transaction.authMfaSession.findUnique({
          where: {
            userId_sessionIdHash: { userId: user.id, sessionIdHash: hashOpaqueValue(claims.sessionId) },
          },
          select: { expiresAt: true, revokedAt: true },
        });
        mfaVerified = Boolean(proof && !proof.revokedAt && proof.expiresAt > new Date());
      }
      if (mfaEnrolled && !mfaVerified && !MFA_REQUIRED_ALLOWLIST.has(routeKey)) {
        throw new ApiError(403, "Two-factor verification is required for this session.", {
          code: "mfa_required",
        });
      }
      if (!mfaEnrolled) {
        const organization = await transaction.organization.findUnique({
          where: { id: membership.orgId },
          select: { mfaPolicy: true, mfaPolicyGraceDays: true, mfaPolicyChangedAt: true },
        });
        const policy = (organization?.mfaPolicy ?? "optional") as MfaPolicy;
        const graceEndsAt = policyGraceEndsAt(organization, membership.createdAt);
        if (
          policyAppliesToRole(policy, membership.role) &&
          graceEndsAt !== null &&
          graceEndsAt <= new Date() &&
          !MFA_ENROLLMENT_ALLOWLIST.has(routeKey)
        ) {
          throw new ApiError(403, "Two-factor enrollment is required by your organization.", {
            code: "mfa_enrollment_required",
            graceEndsAt: graceEndsAt.toISOString(),
          });
        }
      }
    }

    return {
      userId: user.id,
      orgId: membership.orgId,
      role: membership.role as SupportedRole,
      canonicalRole: normalizeRole(membership.role),
      permissions: getRolePermissions(membership.role),
      email: user.email,
      mfaVerified,
      mfaEnrolled,
      sessionId: claims.sessionId,
    };
  }, { maxWait: getDatabaseTransactionMaxWait() });

  if (!auth) throw new ApiError(403, "Authenticated user is not provisioned in this organization");
  return auth;
}
