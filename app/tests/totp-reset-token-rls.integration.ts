import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";

// KNOWN-GAP Lane 1 (GAP-FOREIGN-TOTP / GAP-FOREIGN-RESET, policy-matrix
// Suite A PR #1480): user_totp_credentials and password_reset_tokens
// policies admitted current_app_can_administer() (owner/admin/dispatcher
// of ANY org) with no user/org binding. These tests pin the tightened
// contract against the real restricted-role database:
//   - TOTP credentials: self only (no admin flow exists in the app).
//   - Password reset tokens: self, or the pre-auth login-lookup plane
//     the request/confirm flows run on.
//   - Foreign and same-org administer sessions get zero rows / RLS
//     errors for another user's rows on select/insert/update/delete.
// AuthService runs against the same restricted connection so the
// preserved login/reset flows are proved end to end, not just at SQL.
jest.mock("../db/client", () => {
  const { PrismaClient } = jest.requireActual("@prisma/client");
  const client = new PrismaClient({
    datasources: { db: { url: process.env.TEST_DATABASE_URL } },
  });
  return { basePrisma: client, prisma: client, getAuthClient: () => client };
});

import { AuthService } from "../modules/auth/service";
import { hashPassword } from "../backend/auth/password";

const appClient = new PrismaClient({
  datasources: { db: { url: process.env.TEST_DATABASE_URL } },
});
const admin = new PrismaClient({
  datasources: { db: { url: process.env.TEST_DATABASE_ADMIN_URL } },
});

const orgA = randomUUID();
const orgB = randomUUID();
const victim = randomUUID(); // org A owner; owns the target rows
const victimNoTotp = randomUUID(); // org A member; insert-probe target
const sameOrgAdmin = randomUUID();
const sameOrgDispatcher = randomUUID();
const foreignOwner = randomUUID(); // org B
const foreignAdmin = randomUUID(); // org B
const foreignDispatcher = randomUUID(); // org B
const resetUser = randomUUID(); // org A member, no TOTP; reset flow
const allUsers = [
  victim,
  victimNoTotp,
  sameOrgAdmin,
  sameOrgDispatcher,
  foreignOwner,
  foreignAdmin,
  foreignDispatcher,
  resetUser,
];
const victimEmail = `gap-victim-${victim}@example.invalid`;
const resetEmail = `gap-reset-${resetUser}@example.invalid`;
const victimPassword = "synthetic-victim-password";
const originalSecret = process.env.AUTH_JWT_SECRET;

type Session = { userId: string; orgId: string; role: string };
const administerSessions: Array<[string, Session]> = [
  ["foreign owner", { userId: foreignOwner, orgId: orgB, role: "owner" }],
  ["foreign admin", { userId: foreignAdmin, orgId: orgB, role: "admin" }],
  ["foreign dispatcher", { userId: foreignDispatcher, orgId: orgB, role: "dispatcher" }],
  ["same-org admin", { userId: sameOrgAdmin, orgId: orgA, role: "admin" }],
  ["same-org dispatcher", { userId: sameOrgDispatcher, orgId: orgA, role: "dispatcher" }],
];
const selfSession: Session = { userId: victim, orgId: orgA, role: "owner" };

async function inSession<T>(
  session: Session,
  operation: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return appClient.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`
      select
        set_config('app.user_id', ${session.userId}, true),
        set_config('app.org_id', ${session.orgId}, true),
        set_config('app.role', ${session.role}, true)
    `);
    return operation(tx);
  });
}

async function inLoginLookup<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return appClient.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`select set_config('app.login_lookup', 'true', true)`);
    return operation(tx);
  });
}

async function seedResetToken(userId: string): Promise<string> {
  const row = await admin.passwordResetToken.create({
    data: {
      userId,
      tokenHash: `gap-reset-hash-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  return row.id;
}

beforeAll(async () => {
  process.env.AUTH_JWT_SECRET = "synthetic-gap-test-secret";
  const [role] = await appClient.$queryRawUnsafe<
    Array<{ rolsuper: boolean; rolbypassrls: boolean }>
  >("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
  expect(role).toEqual({ rolsuper: false, rolbypassrls: false });

  await admin.organization.createMany({
    data: [
      { id: orgA, name: "Gap Org A" },
      { id: orgB, name: "Gap Org B" },
    ],
  });
  await admin.appUser.createMany({
    data: [
      {
        id: victim,
        authSubject: `local:${victim}`,
        email: victimEmail,
        passwordHash: await hashPassword(victimPassword),
      },
      { id: victimNoTotp, authSubject: `local:${victimNoTotp}`, email: `gap-v2-${victimNoTotp}@example.invalid` },
      { id: sameOrgAdmin, authSubject: `local:${sameOrgAdmin}`, email: `gap-sa-${sameOrgAdmin}@example.invalid` },
      { id: sameOrgDispatcher, authSubject: `local:${sameOrgDispatcher}`, email: `gap-sd-${sameOrgDispatcher}@example.invalid` },
      { id: foreignOwner, authSubject: `local:${foreignOwner}`, email: `gap-fo-${foreignOwner}@example.invalid` },
      { id: foreignAdmin, authSubject: `local:${foreignAdmin}`, email: `gap-fa-${foreignAdmin}@example.invalid` },
      { id: foreignDispatcher, authSubject: `local:${foreignDispatcher}`, email: `gap-fd-${foreignDispatcher}@example.invalid` },
      {
        id: resetUser,
        authSubject: `local:${resetUser}`,
        email: resetEmail,
        passwordHash: await hashPassword("synthetic-old-password"),
      },
    ],
  });
  await admin.organizationMembership.createMany({
    data: [
      { orgId: orgA, userId: victim, role: "owner", status: "active" },
      { orgId: orgA, userId: victimNoTotp, role: "technician", status: "active" },
      { orgId: orgA, userId: sameOrgAdmin, role: "admin", status: "active" },
      { orgId: orgA, userId: sameOrgDispatcher, role: "dispatcher", status: "active" },
      { orgId: orgB, userId: foreignOwner, role: "owner", status: "active" },
      { orgId: orgB, userId: foreignAdmin, role: "admin", status: "active" },
      { orgId: orgB, userId: foreignDispatcher, role: "dispatcher", status: "active" },
      { orgId: orgA, userId: resetUser, role: "technician", status: "active" },
    ],
  });
  await admin.userTotpCredential.create({
    data: { userId: victim, secretEncrypted: "synthetic-encrypted-secret", enabledAt: new Date() },
  });
}, 30_000);

afterAll(async () => {
  await admin.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
  await admin.appUser.deleteMany({ where: { id: { in: allUsers } } });
  if (originalSecret === undefined) delete process.env.AUTH_JWT_SECRET;
  else process.env.AUTH_JWT_SECRET = originalSecret;
  await Promise.all([appClient.$disconnect(), admin.$disconnect()]);
});

describe("GAP-FOREIGN-TOTP: user_totp_credentials is self-only", () => {
  it.each(administerSessions)(
    "%s session cannot select, update, or delete another user's TOTP credential",
    async (_label, session) => {
      const selected = await inSession(session, (tx) =>
        tx.userTotpCredential.findMany({ where: { userId: victim } })
      );
      expect(selected).toHaveLength(0);

      const updated = await inSession(session, (tx) =>
        tx.userTotpCredential.updateMany({
          where: { userId: victim },
          data: { secretEncrypted: "attacker-controlled", enabledAt: null },
        })
      );
      expect(updated.count).toBe(0);

      const deleted = await inSession(session, (tx) =>
        tx.userTotpCredential.deleteMany({ where: { userId: victim } })
      );
      expect(deleted.count).toBe(0);

      const row = await admin.userTotpCredential.findUniqueOrThrow({
        where: { userId: victim },
      });
      expect(row.secretEncrypted).toBe("synthetic-encrypted-secret");
      expect(row.enabledAt).not.toBeNull();
    }
  );

  it.each(administerSessions)(
    "%s session cannot insert a TOTP credential for another user",
    async (_label, session) => {
      await expect(
        inSession(session, (tx) =>
          tx.userTotpCredential.create({
            data: { userId: victimNoTotp, secretEncrypted: "attacker-controlled" },
          })
        )
      ).rejects.toThrow();
      expect(
        await admin.userTotpCredential.findUnique({ where: { userId: victimNoTotp } })
      ).toBeNull();
    }
  );

  it("login-lookup plane alone cannot read TOTP credentials", async () => {
    const selected = await inLoginLookup((tx) =>
      tx.userTotpCredential.findMany({ where: { userId: victim } })
    );
    expect(selected).toHaveLength(0);
  });

  it("self session can select and update its own credential (status/disable shape)", async () => {
    const row = await inSession(selfSession, (tx) =>
      tx.userTotpCredential.findUnique({ where: { userId: victim } })
    );
    expect(row?.userId).toBe(victim);

    const updated = await inSession(selfSession, (tx) =>
      tx.userTotpCredential.updateMany({
        where: { userId: victim },
        data: { enabledAt: new Date() },
      })
    );
    expect(updated.count).toBe(1);
  });

  it("self session can insert and delete its own credential (enroll/disable shape)", async () => {
    const session: Session = { userId: victimNoTotp, orgId: orgA, role: "technician" };
    const created = await inSession(session, (tx) =>
      tx.userTotpCredential.create({
        data: { userId: victimNoTotp, secretEncrypted: "synthetic-self-secret" },
      })
    );
    expect(created.userId).toBe(victimNoTotp);
    const deleted = await inSession(session, (tx) =>
      tx.userTotpCredential.deleteMany({ where: { userId: victimNoTotp } })
    );
    expect(deleted.count).toBe(1);
  });

  it("login with an enabled TOTP credential returns a challenge, never a session (501 retired)", async () => {
    const result = await new AuthService().login({ email: victimEmail, password: victimPassword });
    expect(result).toMatchObject({ mfaRequired: true });
    expect(result).not.toHaveProperty("token");
    expect(result).not.toHaveProperty("refreshToken");
  });
});

describe("GAP-FOREIGN-RESET: password_reset_tokens is self / login-lookup only", () => {
  it.each(administerSessions)(
    "%s session cannot select, update, or delete another user's reset token",
    async (_label, session) => {
      const tokenId = await seedResetToken(victim);

      const selected = await inSession(session, (tx) =>
        tx.passwordResetToken.findMany({ where: { id: tokenId } })
      );
      expect(selected).toHaveLength(0);

      const updated = await inSession(session, (tx) =>
        tx.passwordResetToken.updateMany({
          where: { id: tokenId },
          data: { consumedAt: new Date() },
        })
      );
      expect(updated.count).toBe(0);

      const deleted = await inSession(session, (tx) =>
        tx.passwordResetToken.deleteMany({ where: { id: tokenId } })
      );
      expect(deleted.count).toBe(0);

      const row = await admin.passwordResetToken.findUniqueOrThrow({
        where: { id: tokenId },
      });
      expect(row.consumedAt).toBeNull();
    }
  );

  it.each(administerSessions)(
    "%s session cannot insert a reset token for another user",
    async (_label, session) => {
      const tokenHash = `gap-attacker-hash-${randomUUID()}`;
      await expect(
        inSession(session, (tx) =>
          tx.passwordResetToken.create({
            data: { userId: victim, tokenHash, expiresAt: new Date(Date.now() + 60_000) },
          })
        )
      ).rejects.toThrow();
      expect(
        await admin.passwordResetToken.findUnique({ where: { tokenHash } })
      ).toBeNull();
    }
  );

  it("self session can select and update its own reset token", async () => {
    const tokenId = await seedResetToken(victim);
    const row = await inSession(selfSession, (tx) =>
      tx.passwordResetToken.findUnique({ where: { id: tokenId } })
    );
    expect(row?.id).toBe(tokenId);
    const updated = await inSession(selfSession, (tx) =>
      tx.passwordResetToken.updateMany({
        where: { id: tokenId },
        data: { consumedAt: new Date() },
      })
    );
    expect(updated.count).toBe(1);
  });

  it("login-lookup plane can select, insert, and claim reset tokens (request/confirm shape)", async () => {
    const tokenId = await seedResetToken(victim);
    const row = await inLoginLookup((tx) =>
      tx.passwordResetToken.findUnique({ where: { id: tokenId } })
    );
    expect(row?.id).toBe(tokenId);

    const inserted = await inLoginLookup((tx) =>
      tx.passwordResetToken.create({
        data: {
          userId: victim,
          tokenHash: `gap-login-hash-${randomUUID()}`,
          expiresAt: new Date(Date.now() + 60_000),
        },
      })
    );
    expect(inserted.userId).toBe(victim);

    const claimed = await inLoginLookup((tx) =>
      tx.passwordResetToken.updateMany({
        where: { id: tokenId, consumedAt: null },
        data: { consumedAt: new Date() },
      })
    );
    expect(claimed.count).toBe(1);
  });

  it("request + confirm reset flow still works end to end and the new password logs in", async () => {
    const service = new AuthService();
    const requested = await service.requestPasswordReset(
      { email: resetEmail },
      () => undefined
    );
    expect(requested.success).toBe(true);
    expect(requested.resetToken).toBeTruthy();

    await service.resetPassword({
      token: requested.resetToken as string,
      password: "synthetic-new-password",
    });

    const session = await service.login({
      email: resetEmail,
      password: "synthetic-new-password",
    });
    if (!("user" in session)) throw new Error("expected session");
    expect(session.user.id).toBe(resetUser);
  }, 30_000);
});
