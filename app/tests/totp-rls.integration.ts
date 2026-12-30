import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";

// TOTP full implementation: forced-RLS contract for the new tables plus
// the end-to-end synthetic flow (enroll -> local login challenge -> replay
// rejection -> recovery code single use -> reset still challenges).
// Synthetic users only; the TOTP secret is generated in-harness and never
// logged or retained beyond the test process.
jest.mock("../db/client", () => {
  const { PrismaClient } = jest.requireActual("@prisma/client");
  const client = new PrismaClient({
    datasources: { db: { url: process.env.TEST_DATABASE_URL } },
  });
  return { basePrisma: client, prisma: client, getAuthClient: () => client };
});

import { AuthService } from "../modules/auth/service";
import { TotpService } from "../modules/auth/totpService";
import { base32Decode, totpCodeAt, totpStepAt, TOTP_PERIOD_SECONDS } from "../modules/auth/totp";
import { hashPassword } from "../backend/auth/password";
import { verifyAuthToken } from "../backend/auth/jwt";

const appClient = new PrismaClient({
  datasources: { db: { url: process.env.TEST_DATABASE_URL } },
});
const admin = new PrismaClient({
  datasources: { db: { url: process.env.TEST_DATABASE_ADMIN_URL } },
});

const orgA = randomUUID();
const orgB = randomUUID();
const owner = randomUUID();
const foreignAdmin = randomUUID();
const sameOrgAdmin = randomUUID();
const ownerEmail = `totp-owner-${owner}@example.invalid`;
const ownerPassword = "synthetic-totp-owner-password";
const savedEnv = { ...process.env };

type Session = { userId: string; orgId: string; role: string };
const administerSessions: Array<[string, Session]> = [
  ["foreign admin", { userId: foreignAdmin, orgId: orgB, role: "admin" }],
  ["same-org admin", { userId: sameOrgAdmin, orgId: orgA, role: "admin" }],
];

async function inSession<T>(
  session: Session,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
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

beforeAll(async () => {
  process.env.AUTH_JWT_SECRET = "synthetic-totp-integration-secret";
  process.env.TOTP_ENROLLMENT_ENABLED = "true";
  process.env.TOTP_ENFORCEMENT_ENABLED = "true";
  // Test-only key, generated in-harness.
  process.env.TOTP_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");

  await admin.organization.createMany({
    data: [
      { id: orgA, name: "TOTP Org A" },
      { id: orgB, name: "TOTP Org B" },
    ],
  });
  await admin.appUser.createMany({
    data: [
      {
        id: owner,
        authSubject: `local:${owner}`,
        email: ownerEmail,
        passwordHash: await hashPassword(ownerPassword),
      },
      { id: foreignAdmin, authSubject: `local:${foreignAdmin}`, email: `totp-fa-${foreignAdmin}@example.invalid` },
      { id: sameOrgAdmin, authSubject: `local:${sameOrgAdmin}`, email: `totp-sa-${sameOrgAdmin}@example.invalid` },
    ],
  });
  await admin.organizationMembership.createMany({
    data: [
      { orgId: orgA, userId: owner, role: "owner", status: "active" },
      { orgId: orgB, userId: foreignAdmin, role: "admin", status: "active" },
      { orgId: orgA, userId: sameOrgAdmin, role: "admin", status: "active" },
    ],
  });
}, 30_000);

afterAll(async () => {
  await admin.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
  await admin.appUser.deleteMany({ where: { id: { in: [owner, foreignAdmin, sameOrgAdmin] } } });
  process.env = savedEnv;
  await Promise.all([appClient.$disconnect(), admin.$disconnect()]);
});

describe("TOTP enrollment + local challenge flow (synthetic)", () => {
  let secret: Buffer;
  let recoveryCodes: string[] = [];

  it("enrolls with password re-entry and returns recovery codes once", async () => {
    const totp = new TotpService();
    const started = await totp.startEnrollment(owner, orgA, ownerPassword);
    expect(started.otpauthUri).toContain("otpauth://totp/");
    secret = base32Decode(started.manualKey);
    const confirmed = await totp.confirmEnrollment(owner, orgA, totpCodeAt(secret, Date.now()));
    expect(confirmed.enabled).toBe(true);
    recoveryCodes = confirmed.recoveryCodes ?? [];
    expect(recoveryCodes).toHaveLength(10);
    const status = await totp.getStatus(owner, orgA);
    expect(status).toMatchObject({ enabled: true, recoveryCodesRemaining: 10, policy: "optional" });
  });

  it("password-only login returns a challenge; code mints mfa:true; replay rejected", async () => {
    const auth = new AuthService();
    const login = await auth.login({ email: ownerEmail, password: ownerPassword });
    expect(login).toMatchObject({ mfaRequired: true });
    if (!("challengeToken" in login)) throw new Error("expected challenge");
    // Use the exact next step so the confirm code is not the login code.
    // A fixed +31s offset lands on step+2 when now is late in its step,
    // outside the verifier's ±1 window — that was the flake.
    const nextStepMs = (totpStepAt(Date.now()) + 1) * TOTP_PERIOD_SECONDS * 1000;
    const code = totpCodeAt(secret, nextStepMs);
    await expect(
      auth.loginTotp({ challengeToken: login.challengeToken, code: "000000" === code ? "111111" : "000000" }),
    ).rejects.toMatchObject({ statusCode: 401 });
    const session = await auth.loginTotp({ challengeToken: login.challengeToken, code });
    const claims = verifyAuthToken(session.token, process.env.AUTH_JWT_SECRET as string);
    expect(claims.mfa).toBe(true);
    // Challenge is single-use.
    await expect(
      auth.loginTotp({ challengeToken: login.challengeToken, code }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("recovery code works once, then is rejected; count decrements", async () => {
    const auth = new AuthService();
    const login = await auth.login({ email: ownerEmail, password: ownerPassword });
    if (!("challengeToken" in login)) throw new Error("expected challenge");
    const session = await auth.loginTotp({ challengeToken: login.challengeToken, code: recoveryCodes[0] });
    expect(session.token).toBeTruthy();
    const login2 = await auth.login({ email: ownerEmail, password: ownerPassword });
    if (!("challengeToken" in login2)) throw new Error("expected challenge");
    await expect(
      auth.loginTotp({ challengeToken: login2.challengeToken, code: recoveryCodes[0] }),
    ).rejects.toMatchObject({ statusCode: 401 });
    const status = await new TotpService().getStatus(owner, orgA);
    expect(status.recoveryCodesRemaining).toBe(9);
  });
});

describe("TOTP tables are self-only under forced RLS", () => {
  it.each(administerSessions)(
    "%s cannot select another user's recovery/session/event/challenge rows",
    async (_label, session) => {
      const counts = await inSession(session, async (tx) => ({
        recovery: await tx.userTotpRecoveryCode.count({ where: { userId: owner } }),
        sessions: await tx.authMfaSession.count({ where: { userId: owner } }),
        events: await tx.authSecurityEvent.count({ where: { userId: owner } }),
        challenges: await tx.authMfaChallenge.count({ where: { userId: owner } }),
        credential: await tx.userTotpCredential.count({ where: { userId: owner } }),
      }));
      expect(counts).toEqual({ recovery: 0, sessions: 0, events: 0, challenges: 0, credential: 0 });
    },
  );

  it.each(administerSessions)(
    "%s cannot update or delete another user's recovery codes",
    async (_label, session) => {
      const updated = await inSession(session, (tx) =>
        tx.userTotpRecoveryCode.updateMany({ where: { userId: owner }, data: { usedAt: new Date() } }),
      );
      expect(updated.count).toBe(0);
      const deleted = await inSession(session, (tx) =>
        tx.userTotpRecoveryCode.deleteMany({ where: { userId: owner } }),
      );
      expect(deleted.count).toBe(0);
    },
  );

  it("audit events exist and contain no secret/code material", async () => {
    const events = await admin.authSecurityEvent.findMany({ where: { userId: owner } });
    const types = events.map((event) => event.eventType);
    expect(types).toContain("totp_enrolled");
    expect(types).toContain("totp_challenge_succeeded");
    expect(types).toContain("recovery_code_used");
    const serialized = JSON.stringify(events);
    expect(serialized).not.toMatch(/\b\d{6}\b/);
  });
});
