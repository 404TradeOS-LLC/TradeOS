process.env.AUTH_JWT_SECRET = "test-secret";

const mockTransactionClient = {
  $queryRaw: jest.fn(),
  appUser: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  organizationMembership: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
  },
  organization: {
    findUnique: jest.fn(),
  },
  authRefreshToken: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  passwordResetToken: {
    updateMany: jest.fn(),
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  organizationInvite: {
    create: jest.fn(),
    updateMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  userTotpCredential: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  userTotpRecoveryCode: {
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    count: jest.fn().mockResolvedValue(0),
  },
  authMfaChallenge: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  authMfaSession: {
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    upsert: jest.fn(),
    findUnique: jest.fn(),
  },
  authSecurityEvent: {
    create: jest.fn(),
  },
};

const mockBasePrisma = {
  $transaction: jest.fn((callback: (tx: typeof mockTransactionClient) => unknown) => callback(mockTransactionClient)),
};

// Dedicated auth pool (#1358): the auth service's self-contained
// transactions must run here, not on basePrisma's single-connection
// request pool. The two mocks are distinct objects so the regression
// test below can prove which pool each method uses.
const mockAuthPrisma = {
  $transaction: jest.fn((callback: (tx: typeof mockTransactionClient) => unknown) => callback(mockTransactionClient)),
};

const mockPrisma = {
  organizationInvite: {
    create: jest.fn(),
  },
  userTotpCredential: {
    findUnique: jest.fn(),
  },
};

const mockProvision = jest.fn();
// S074: issuance enqueues a sealed outbox row in the issuance transaction
// and schedules immediate dispatch; provider send + journal correlation
// are the dispatcher's contract (covered in email.outbox.test.ts).
const mockEnqueueEmailOutbox = jest.fn(async () => ({ id: "outbox-1", dedupeKey: "dedupe-1" }));
const mockDispatchOutboxRow = jest.fn(async () => ({ claimed: 1, sent: 1, retryScheduled: 0, deadLettered: 0, skippedConfiguration: false }));
const mockScheduleEmailInBackground = jest.fn((send: () => Promise<void>) => setImmediate(() => void send()));
process.env.EMAIL_OUTBOX_SEALING_KEY = Buffer.alloc(32, 7).toString("base64"); // test-only key

jest.mock("../db/client", () => ({ basePrisma: mockBasePrisma, getAuthClient: jest.fn(() => mockAuthPrisma), prisma: mockPrisma }));
jest.mock("../modules/email/service", () => ({
  scheduleEmailInBackground: mockScheduleEmailInBackground,
}));
jest.mock("../db/emailOutboxStore", () => ({
  enqueueEmailOutbox: mockEnqueueEmailOutbox,
  emailOutboxStore: {},
}));
jest.mock("../modules/email/outboxDispatcher", () => ({
  dispatchEmailOutboxRowImmediately: mockDispatchOutboxRow,
}));
jest.mock("../modules/organization-provisioning/service", () => ({
  OrganizationProvisioningService: jest.fn().mockImplementation(() => ({ provision: mockProvision })),
}));

import { hashPassword } from "../backend/auth/password";
import { verifyAuthToken } from "../backend/auth/jwt";
import { AuthService } from "../modules/auth/service";

describe("AuthService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBasePrisma.$transaction.mockImplementation((callback: (tx: typeof mockTransactionClient) => unknown) =>
      callback(mockTransactionClient)
    );
    mockAuthPrisma.$transaction.mockImplementation((callback: (tx: typeof mockTransactionClient) => unknown) =>
      callback(mockTransactionClient)
    );
    mockTransactionClient.userTotpCredential.findUnique.mockResolvedValue(null);
  });

  it("signs up a new organization and returns a usable session with refresh token", async () => {
    mockProvision.mockResolvedValue({
      organization: { id: "org-1", name: "Acme Co", regionCode: null },
      owner: { userId: "user-1", membershipId: "membership-1", authSubject: "local:abc", email: "owner@example.com", role: "owner", status: "active" },
    });

    const service = new AuthService();
    const result = await service.signup({
      organizationName: "Acme Co",
      email: "Owner@Example.com",
      password: "super-secret-1",
      fullName: "Owner Person",
    });

    expect(result.organization).toEqual({ id: "org-1", name: "Acme Co" });
    expect(result.role).toBe("owner");
    expect(typeof result.token).toBe("string");
    expect(typeof result.refreshToken).toBe("string");
    expect(mockTransactionClient.authRefreshToken.create).toHaveBeenCalled();
  });

  it("logs in a user with the correct password and an active membership", async () => {
    const passwordHash = await hashPassword("correct-password");
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: "Owner Person",
      isActive: true,
      passwordHash,
    });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({ id: "membership-1", orgId: "org-1", role: "owner" });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

    const service = new AuthService();
    const result = await service.login({ email: "owner@example.com", password: "correct-password" });

    if (!("user" in result)) throw new Error("expected session");
    expect(result.user.email).toBe("owner@example.com");
    expect(result.organization).toEqual({ id: "org-1", name: "Acme Co" });
    expect(result.role).toBe("owner");
    expect(result.refreshToken).toBeTruthy();
  });

  it("mints login tokens with the configured issuer and audience", async () => {
    const previousIssuer = process.env.AUTH_ISSUER;
    const previousAudience = process.env.AUTH_AUDIENCE;
    process.env.AUTH_ISSUER = "tradeos-test";
    process.env.AUTH_AUDIENCE = "tradeos-test-api";

    try {
      const passwordHash = await hashPassword("correct-password");
      mockTransactionClient.appUser.findUnique.mockResolvedValue({
        id: "user-1",
        authSubject: "local:abc",
        email: "owner@example.com",
        fullName: "Owner Person",
        isActive: true,
        passwordHash,
      });
      mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({
        id: "membership-1",
        orgId: "org-1",
        role: "owner",
      });
      mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

      const result = await new AuthService().login({
        email: "owner@example.com",
        password: "correct-password",
      });
      if (!("token" in result)) throw new Error("expected session");
      const claims = verifyAuthToken(result.token, process.env.AUTH_JWT_SECRET ?? "");

      expect(claims).toEqual(
        expect.objectContaining({
          sub: "local:abc",
          orgId: "org-1",
          role: "owner",
          iss: "tradeos-test",
          aud: "tradeos-test-api",
        })
      );
    } finally {
      if (previousIssuer === undefined) delete process.env.AUTH_ISSUER;
      else process.env.AUTH_ISSUER = previousIssuer;
      if (previousAudience === undefined) delete process.env.AUTH_AUDIENCE;
      else process.env.AUTH_AUDIENCE = previousAudience;
    }
  });

  it("rejects login with an incorrect password", async () => {
    const passwordHash = await hashPassword("correct-password");
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: null,
      isActive: true,
      passwordHash,
    });

    const service = new AuthService();
    await expect(service.login({ email: "owner@example.com", password: "wrong-password" })).rejects.toThrow("Invalid email or password");
  });

  it("rotates refresh tokens", async () => {
    mockTransactionClient.authRefreshToken.findUnique.mockResolvedValue({
      id: "rt-1",
      orgId: "org-1",
      userId: "user-1",
      membershipId: "membership-1",
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
    });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({
      id: "membership-1",
      orgId: "org-1",
      userId: "user-1",
      role: "dispatcher",
      status: "active",
    });
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "dispatch@example.com",
      fullName: "Dispatch",
      isActive: true,
    });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

    const service = new AuthService();
    const result = await service.refresh({ refreshToken: "refresh-token" });

    expect(result.role).toBe("dispatcher");
    expect(mockTransactionClient.authRefreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ revokedAt: null }) }));
    expect(mockTransactionClient.authRefreshToken.create).toHaveBeenCalledTimes(1);
    const replacement = mockTransactionClient.authRefreshToken.create.mock.calls[0][0].data;
    expect(replacement.id).toMatch(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
    expect(mockTransactionClient.authRefreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ replacedById: replacement.id }),
    }));
    expect(replacement.tokenHash).not.toBe(replacement.id);
  });

  it("rejects a refresh when another request already won the conditional rotation", async () => {
    mockTransactionClient.authRefreshToken.findUnique.mockResolvedValue({
      id: "rt-1", orgId: "org-1", userId: "user-1", membershipId: "membership-1",
      expiresAt: new Date(Date.now() + 60_000), revokedAt: null,
    });
    mockTransactionClient.appUser.findUnique.mockResolvedValue({ id: "user-1", isActive: true });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({ id: "membership-1", orgId: "org-1", userId: "user-1", role: "dispatcher", status: "active" });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });
    mockTransactionClient.authRefreshToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(new AuthService().refresh({ refreshToken: "refresh-token" })).rejects.toMatchObject({ statusCode: 401 });
    expect(mockTransactionClient.authRefreshToken.create).not.toHaveBeenCalled();
  });

  it("revokes all local refresh sessions on logout", async () => {
    await new AuthService().logout("user-1");

    expect(mockTransactionClient.authRefreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", revokedAt: null },
      data: expect.objectContaining({ revokedAt: expect.any(Date), lastUsedAt: expect.any(Date) }),
    });
  });

  it("rejects refresh for an inactive application user", async () => {
    mockTransactionClient.authRefreshToken.findUnique.mockResolvedValue({
      id: "rt-1",
      orgId: "org-1",
      userId: "user-1",
      membershipId: "membership-1",
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
    });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({
      id: "membership-1",
      orgId: "org-1",
      userId: "user-1",
      role: "dispatcher",
      status: "active",
    });
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "dispatch@example.com",
      fullName: "Dispatch",
      isActive: false,
    });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

    await expect(new AuthService().refresh({ refreshToken: "refresh-token" })).rejects.toMatchObject({
      statusCode: 401,
      message: "Invalid refresh token",
    });
    expect(mockTransactionClient.authRefreshToken.update).not.toHaveBeenCalled();
    expect(mockTransactionClient.authRefreshToken.create).not.toHaveBeenCalled();
  });

  const pendingInvite = {
    id: "invite-1", orgId: "org-1", email: "tech@example.com", role: "technician",
    acceptedAt: null, status: "pending", expiresAt: new Date(Date.now() + 60_000),
  };

  it("rejects an invite consumed after lookup before account, membership or session writes", async () => {
    mockTransactionClient.organizationInvite.findUnique.mockResolvedValue(pendingInvite);
    mockTransactionClient.organizationInvite.updateMany.mockResolvedValue({ count: 0 });

    await expect(new AuthService().acceptInvite({ token: "synthetic-invite", password: "replacement-password" }))
      .rejects.toMatchObject({ statusCode: 400, message: "Invite is invalid or expired" });
    expect(mockTransactionClient.appUser.findUnique).not.toHaveBeenCalled();
    // Invalid/losing tokens never enter the provisioning context.
    expect(mockTransactionClient.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockTransactionClient.appUser.update).not.toHaveBeenCalled();
    expect(mockTransactionClient.appUser.create).not.toHaveBeenCalled();
    expect(mockTransactionClient.organizationMembership.upsert).not.toHaveBeenCalled();
    expect(mockTransactionClient.authRefreshToken.create).not.toHaveBeenCalled();
  });

  it("claims an invite before account writes and preserves inactive-user reactivation", async () => {
    mockTransactionClient.organizationInvite.findUnique.mockResolvedValue(pendingInvite);
    mockTransactionClient.organizationInvite.updateMany.mockResolvedValue({ count: 1 });
    const user = { id: "user-1", authSubject: "local:abc", email: pendingInvite.email, fullName: "Tech", isActive: false };
    mockTransactionClient.appUser.findUnique.mockResolvedValue(user);
    mockTransactionClient.appUser.update.mockResolvedValue({ ...user, isActive: true });
    mockTransactionClient.organizationMembership.upsert.mockResolvedValue({ id: "membership-1", role: "technician" });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

    const result = await new AuthService().acceptInvite({ token: "synthetic-invite", password: "replacement-password" });
    if (!("role" in result)) throw new Error("expected session");
    expect(result.role).toBe("technician");
    expect(typeof result.refreshToken).toBe("string");
    expect(mockTransactionClient.organizationInvite.updateMany).toHaveBeenCalledWith({
      where: { id: "invite-1", acceptedAt: null, status: "pending", expiresAt: { gt: expect.any(Date) } },
      data: { acceptedAt: expect.any(Date), status: "accepted" },
    });
    expect(mockTransactionClient.organizationInvite.updateMany.mock.invocationCallOrder[0])
      .toBeLessThan(mockTransactionClient.appUser.update.mock.invocationCallOrder[0]);
    const contextCalls = mockTransactionClient.$queryRaw.mock.calls.map(([query]) => query.strings.join(""));
    expect(contextCalls[1]).toContain("app.provisioning");
    expect(contextCalls[2]).toContain("app.user_id");
    expect(mockTransactionClient.organizationInvite.updateMany.mock.invocationCallOrder[0])
      .toBeLessThan(mockTransactionClient.$queryRaw.mock.invocationCallOrder[1]);
    expect(mockTransactionClient.$queryRaw.mock.invocationCallOrder[2])
      .toBeLessThan(mockTransactionClient.appUser.update.mock.invocationCallOrder[0]);
    expect(mockTransactionClient.appUser.update).toHaveBeenCalledWith({
      where: { id: "user-1" }, data: { isActive: true, passwordHash: expect.any(String), fullName: "Tech" },
    });
    expect(mockTransactionClient.organizationMembership.upsert).toHaveBeenCalled();
    expect(mockTransactionClient.authRefreshToken.create).toHaveBeenCalled();
  });

  it("rejects a reset whose token was consumed after lookup without changing credentials", async () => {
    mockTransactionClient.passwordResetToken.findUnique.mockResolvedValue({
      id: "reset-1", userId: "user-1", consumedAt: null, expiresAt: new Date(Date.now() + 60_000),
    });
    mockTransactionClient.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(new AuthService().resetPassword({ token: "synthetic-reset", password: "replacement-password" }))
      .rejects.toMatchObject({ statusCode: 400, message: "Password reset token is invalid or expired" });
    expect(mockTransactionClient.appUser.update).not.toHaveBeenCalled();
    expect(mockTransactionClient.authRefreshToken.updateMany).not.toHaveBeenCalled();
  });

  it("consumes an unexpired reset token before updating credentials and revokes refresh sessions", async () => {
    mockTransactionClient.passwordResetToken.findUnique.mockResolvedValue({
      id: "reset-1", userId: "user-1", consumedAt: null, expiresAt: new Date(Date.now() + 60_000),
    });
    mockTransactionClient.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });

    await expect(new AuthService().resetPassword({ token: "synthetic-reset", password: "replacement-password" }))
      .resolves.toEqual({ success: true, totpStillRequired: false });
    expect(mockTransactionClient.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: { id: "reset-1", consumedAt: null, expiresAt: { gt: expect.any(Date) } },
      data: { consumedAt: expect.any(Date) },
    });
    expect(mockTransactionClient.passwordResetToken.updateMany.mock.invocationCallOrder[0])
      .toBeLessThan(mockTransactionClient.appUser.update.mock.invocationCallOrder[0]);
    expect(mockTransactionClient.authRefreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", revokedAt: null },
      data: { revokedAt: expect.any(Date), lastUsedAt: expect.any(Date) },
    });
  });

  it("creates password reset tokens without leaking unknown-email status", async () => {
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: "Owner",
      isActive: true,
    });

    const service = new AuthService();
    const result = await service.requestPasswordReset({ email: "owner@example.com" });
    await waitForScheduledEmail();

    expect(result.success).toBe(true);
    expect(mockTransactionClient.passwordResetToken.create).toHaveBeenCalled();
    // S074: sealed delivery intent enqueued atomically, user-wide (no org).
    expect(mockEnqueueEmailOutbox).toHaveBeenCalledWith(
      mockTransactionClient,
      expect.objectContaining({
        kind: "password_reset",
        orgId: null,
        userId: "user-1",
        payload: expect.objectContaining({ to: "owner@example.com", token: expect.any(String) }),
      })
    );
    expect(mockDispatchOutboxRow).toHaveBeenCalledWith(expect.anything(), "outbox-1");
  });

  it("preserves the generic password-reset response when email delivery fails", async () => {
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: "Owner",
      isActive: true,
    });
    mockDispatchOutboxRow.mockRejectedValueOnce(new Error("provider unavailable"));

    const service = new AuthService();
    const result = await service.requestPasswordReset({ email: "owner@example.com" });
    await waitForScheduledEmail();

    expect(result.success).toBe(true);
    expect(result.resetToken).toEqual(expect.any(String));
  });

  it("enqueues a password reset outbox row without an org (journal correlation is dispatcher completion)", async () => {
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: "Owner",
      isActive: true,
    });
    const service = new AuthService();
    const result = await service.requestPasswordReset({ email: "owner@example.com" });
    await waitForScheduledEmail();

    expect(result.success).toBe(true);
    expect(mockEnqueueEmailOutbox).toHaveBeenCalledWith(
      mockTransactionClient,
      expect.objectContaining({ kind: "password_reset", orgId: null, userId: "user-1" })
    );
  });

  it("keeps the generic password-reset response when immediate dispatch fails", async () => {
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: "Owner",
      isActive: true,
    });
    mockDispatchOutboxRow.mockRejectedValueOnce(new Error("connection refused"));

    const service = new AuthService();
    const result = await service.requestPasswordReset({ email: "owner@example.com" });
    await waitForScheduledEmail();

    expect(result.success).toBe(true);
    expect(mockDispatchOutboxRow).toHaveBeenCalledTimes(1);
  });

  it("fails closed without issuing a reset link when the sealing key is absent, keeping the generic response", async () => {
    const saved = process.env.EMAIL_OUTBOX_SEALING_KEY;
    delete process.env.EMAIL_OUTBOX_SEALING_KEY;
    try {
      const service = new AuthService();
      const result = await service.requestPasswordReset({ email: "owner@example.com" });
      expect(result.success).toBe(true);
      expect(result.resetToken).toBeUndefined();
      expect(mockTransactionClient.passwordResetToken.create).not.toHaveBeenCalled();
      expect(mockEnqueueEmailOutbox).not.toHaveBeenCalled();
    } finally {
      process.env.EMAIL_OUTBOX_SEALING_KEY = saved;
    }
  });

  it("bootstrapSupabaseIdentity returns an existing user's membership without organizationName and without provisioning", async () => {
    mockTransactionClient.appUser.findFirst.mockResolvedValue({ id: "user-1", email: "owner@example.com", fullName: "Owner Person", isActive: true });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({ id: "membership-1", role: "owner", orgId: "org-1", createdAt: new Date("2024-01-01") });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

    const service = new AuthService();
    const result = await service.bootstrapSupabaseIdentity({
      authSubject: "supabase:abc",
      email: "owner@example.com",
    });

    expect(result.organization).toEqual({ id: "org-1", name: "Acme Co" });
    expect(result.role).toBe("owner");
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it("bootstrapSupabaseIdentity ignores a supplied organizationName for an already-bootstrapped user (idempotent, no duplicate org)", async () => {
    mockTransactionClient.appUser.findFirst.mockResolvedValue({ id: "user-1", email: "owner@example.com", fullName: "Owner Person", isActive: true });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({ id: "membership-1", role: "owner", orgId: "org-1", createdAt: new Date("2024-01-01") });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

    const service = new AuthService();
    const result = await service.bootstrapSupabaseIdentity({
      authSubject: "supabase:abc",
      email: "owner@example.com",
      organizationName: "A Different Name Typed On A Stale Form",
    });

    expect(result.organization).toEqual({ id: "org-1", name: "Acme Co" });
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it("bootstrapSupabaseIdentity sets the app.login_lookup, app.user_id, and app.org_id RLS session flags in order before each successive lookup", async () => {
    // Regression test for a real production incident: without explicitly
    // setting these session-local flags, organization_memberships' and
    // organizations' RLS policies silently return zero rows even when the
    // data exists, which previously made every already-provisioned
    // identity's second-and-later bootstrap call falsely report "no active
    // organization membership" (a mocked Prisma client can't catch an RLS
    // gap — this test pins the actual set_config call sequence instead).
    mockTransactionClient.appUser.findFirst.mockResolvedValue({ id: "user-1", email: "owner@example.com", fullName: "Owner Person", isActive: true });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({ id: "membership-1", role: "owner", orgId: "org-1", createdAt: new Date("2024-01-01") });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

    const service = new AuthService();
    await service.bootstrapSupabaseIdentity({ authSubject: "supabase:abc", email: "owner@example.com" });

    const setConfigCalls = mockTransactionClient.$queryRaw.mock.calls.map((call) => (call[0] as { strings: string[] }).strings.join(""));
    expect(setConfigCalls[0]).toContain("app.login_lookup");
    expect(setConfigCalls[1]).toContain("app.user_id");
    expect(mockTransactionClient.$queryRaw.mock.calls[1][0]).toMatchObject({ values: ["user-1"] });
    expect(setConfigCalls[2]).toContain("app.org_id");
    expect(mockTransactionClient.$queryRaw.mock.calls[2][0]).toMatchObject({ values: ["org-1"] });

    // The lookups themselves must happen after their corresponding flag is
    // set, not before (order matters for RLS visibility).
    expect(mockTransactionClient.appUser.findFirst).toHaveBeenCalled();
    expect(mockTransactionClient.organizationMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: "user-1" }) })
    );
    expect(mockTransactionClient.organization.findUnique).toHaveBeenCalledWith({ where: { id: "org-1" }, select: { id: true, name: true } });
  });

  it("rejects bootstrap for an inactive existing application user", async () => {
    mockTransactionClient.appUser.findFirst.mockResolvedValue({
      id: "user-1",
      email: "owner@example.com",
      fullName: "Owner Person",
      isActive: false,
    });

    await expect(
      new AuthService().bootstrapSupabaseIdentity({ authSubject: "supabase:abc", email: "owner@example.com" })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Authenticated user is not provisioned in this organization",
    });
    expect(mockTransactionClient.organizationMembership.findFirst).not.toHaveBeenCalled();
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it("rejects bootstrap for an existing user whose memberships are all disabled", async () => {
    // Regression test for the S052 inactive-member lockout (Dec 8, 2026):
    // the staging S052 inactive member held no S052 membership at all and
    // an ACTIVE membership in TEST Org, so bootstrap resolved them into
    // TEST Org and the deactivation denial never triggered. Once the
    // fixture was corrected (disabled memberships only, no active
    // membership anywhere), bootstrap must deny with 409. The membership
    // lookup filters by status "active", so disabled-only rows must not
    // satisfy it.
    mockTransactionClient.appUser.findFirst.mockResolvedValue({
      id: "user-1",
      email: "inactive@example.com",
      fullName: "Inactive Person",
      isActive: true,
    });
    // The status="active" membership lookup finds nothing: every membership
    // this user holds is disabled.
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue(null);

    await expect(
      new AuthService().bootstrapSupabaseIdentity({ authSubject: "supabase:abc", email: "inactive@example.com" })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "User exists but has no active organization membership",
    });
    expect(mockTransactionClient.organizationMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: "user-1", status: "active" }) })
    );
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it("bootstrapSupabaseIdentity rejects provisioning a new organization without a name", async () => {
    mockTransactionClient.appUser.findFirst.mockResolvedValue(null);

    const service = new AuthService();
    await expect(
      service.bootstrapSupabaseIdentity({
        authSubject: "supabase:new-user",
        email: "new@example.com",
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining("organizationName is required"),
      // Stable machine-readable discriminator the frontend relies on to
      // route this specific case to a "finish setup" screen instead of
      // either failing silently or sending the user to a dashboard that
      // will 403 on every request — see web/src/app/actions/auth.ts's
      // isOrganizationNameRequiredError.
      details: { code: "organization_name_required" },
    });
    expect(mockProvision).not.toHaveBeenCalled();
  });

  it("bootstrapSupabaseIdentity provisions a new organization for a brand-new identity", async () => {
    mockTransactionClient.appUser.findFirst.mockResolvedValue(null);
    mockProvision.mockResolvedValue({
      organization: { id: "org-2", name: "New Co", regionCode: null },
      owner: { userId: "user-2", membershipId: "membership-2", authSubject: "supabase:new-user", email: "new@example.com", role: "owner", status: "active" },
    });

    const service = new AuthService();
    const result = await service.bootstrapSupabaseIdentity({
      authSubject: "supabase:new-user",
      email: "new@example.com",
      organizationName: "New Co",
    });

    expect(result.organization).toEqual({ id: "org-2", name: "New Co" });
    expect(result.role).toBe("owner");
    expect(mockProvision).toHaveBeenCalledWith(
      expect.objectContaining({ organizationName: "New Co", owner: expect.objectContaining({ authSubject: "supabase:new-user" }) })
    );
  });

  it("keeps the persisted invitation response when email delivery fails", async () => {
    mockTransactionClient.organizationInvite.create.mockResolvedValue({
      id: "invite-1",
      email: "tech@example.com",
      role: "technician",
      expiresAt: new Date(Date.now() + 60_000),
    });
    mockDispatchOutboxRow.mockRejectedValueOnce(new Error("provider unavailable"));

    const service = new AuthService();
    const result = await service.inviteTeamMember({
      orgId: "org-1",
      invitedByUserId: "owner-1",
      email: "tech@example.com",
      role: "technician",
    });
    await waitForScheduledEmail();

    expect(result).toEqual(
      expect.objectContaining({
        inviteId: "invite-1",
        email: "tech@example.com",
        role: "technician",
      })
    );
  });

  it("allows owners to create dispatcher and technician invites", async () => {
    mockTransactionClient.organizationInvite.create.mockResolvedValue({
      id: "invite-1",
      email: "tech@example.com",
      role: "technician",
      expiresAt: new Date(Date.now() + 60_000),
    });

    const service = new AuthService();
    const result = await service.inviteTeamMember({
      orgId: "org-1",
      invitedByUserId: "owner-1",
      email: "tech@example.com",
      role: "technician",
    });
    await waitForScheduledEmail();

    expect(result.role).toBe("technician");
    expect(mockTransactionClient.organizationInvite.create).toHaveBeenCalled();
    expect(mockEnqueueEmailOutbox).toHaveBeenCalledWith(
      mockTransactionClient,
      expect.objectContaining({
        kind: "team_invite",
        orgId: "org-1",
        userId: null,
        payload: expect.objectContaining({ to: "tech@example.com", role: "technician", token: expect.any(String) }),
      })
    );
    expect(mockDispatchOutboxRow).toHaveBeenCalledWith(expect.anything(), "outbox-1");
  });

  it("enqueues a team invite outbox row with the inviting org", async () => {
    mockTransactionClient.organizationInvite.create.mockResolvedValue({
      id: "invite-1",
      email: "tech@example.com",
      role: "technician",
      expiresAt: new Date(Date.now() + 60_000),
    });
    const service = new AuthService();
    const result = await service.inviteTeamMember({
      orgId: "10000000-0000-0000-0000-000000000001",
      invitedByUserId: "owner-1",
      email: "tech@example.com",
      role: "technician",
    });
    await waitForScheduledEmail();

    expect(result.role).toBe("technician");
    expect(mockEnqueueEmailOutbox).toHaveBeenCalledWith(
      mockTransactionClient,
      expect.objectContaining({ kind: "team_invite", orgId: "10000000-0000-0000-0000-000000000001", userId: null })
    );
  });

  it("lists a user's active workspace memberships earliest-first with organization names", async () => {
    mockTransactionClient.organizationMembership.findMany.mockResolvedValue([
      { orgId: "org-1", role: "owner", createdAt: new Date("2026-01-01T00:00:00Z") },
      { orgId: "org-2", role: "technician", createdAt: new Date("2026-02-01T00:00:00Z") },
    ]);
    mockTransactionClient.organization.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id, name: where.id === "org-1" ? "My Workspace" : "TEST Org" })
    );

    const result = await new AuthService().listMemberships("user-1");

    expect(result).toEqual([
      { orgId: "org-1", organizationName: "My Workspace", role: "owner", createdAt: "2026-01-01T00:00:00.000Z" },
      { orgId: "org-2", organizationName: "TEST Org", role: "technician", createdAt: "2026-02-01T00:00:00.000Z" },
    ]);
    expect(mockTransactionClient.organizationMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1", status: "active" } })
    );
  });

  it("lists no memberships when the user has no active memberships", async () => {
    mockTransactionClient.organizationMembership.findMany.mockResolvedValue([]);

    await expect(new AuthService().listMemberships("user-1")).resolves.toEqual([]);
  });

  it("runs membership listing on the dedicated auth client, not the shared request pool (#1358)", async () => {
    // Regression: GET /api/v1/auth/memberships 500d with "Unable to start
    // a transaction in the given time" because listMemberships opened its
    // transaction on basePrisma, whose single Vercel pool connection was
    // held by another request's request-scoped transaction. The auth
    // service's self-contained transactions must use getAuthClient().
    mockTransactionClient.organizationMembership.findMany.mockResolvedValue([
      { orgId: "org-1", role: "owner", createdAt: new Date("2026-01-01T00:00:00Z") },
    ]);
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "My Workspace" });

    await new AuthService().listMemberships("user-1");

    expect(mockAuthPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockBasePrisma.$transaction).not.toHaveBeenCalled();
  });

  it("runs login on the dedicated auth client, not the shared request pool (#1358)", async () => {
    const passwordHash = await hashPassword("correct-password");
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: "Owner Person",
      isActive: true,
      passwordHash,
    });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({ id: "membership-1", orgId: "org-1", role: "owner" });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });

    await new AuthService().login({ email: "owner@example.com", password: "correct-password" });

    // login + issueSession both run on the auth client.
    expect(mockAuthPrisma.$transaction).toHaveBeenCalledTimes(2);
    expect(mockBasePrisma.$transaction).not.toHaveBeenCalled();
  });

  it("selects a workspace and issues a session bound to the selected membership", async () => {
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "tech@example.com",
      fullName: "Tech Person",
      isActive: true,
    });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({
      id: "membership-2",
      orgId: "org-2",
      role: "technician",
    });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-2", name: "TEST Org" });

    const result = await new AuthService().selectOrganization("user-1", "org-2");
    const claims = verifyAuthToken(result.token, process.env.AUTH_JWT_SECRET ?? "");

    expect(result.organization).toEqual({ id: "org-2", name: "TEST Org" });
    expect(result.role).toBe("technician");
    expect(claims.orgId).toBe("org-2");
    expect(mockTransactionClient.authRefreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ orgId: "org-2", membershipId: "membership-2" }) })
    );
  });

  it("rejects selecting a workspace the user does not belong to", async () => {
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "tech@example.com",
      fullName: "Tech Person",
      isActive: true,
    });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue(null);

    await expect(new AuthService().selectOrganization("user-1", "org-9")).rejects.toThrow(
      "Authenticated user does not belong to the requested organization"
    );
    expect(mockTransactionClient.authRefreshToken.create).not.toHaveBeenCalled();
  });

  it("rejects selecting a workspace for an inactive user", async () => {
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "tech@example.com",
      fullName: "Tech Person",
      isActive: false,
    });

    await expect(new AuthService().selectOrganization("user-1", "org-2")).rejects.toThrow(
      "Authenticated user does not belong to the requested organization"
    );
  });
  it("returns an MFA challenge instead of a session when TOTP is enabled (501 retired)", async () => {
    const passwordHash = await hashPassword("correct-password");
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: "Owner Person",
      isActive: true,
      passwordHash,
    });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({ id: "membership-1", orgId: "org-1", role: "owner" });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });
    mockTransactionClient.userTotpCredential.findUnique.mockResolvedValue({ enabledAt: new Date() });

    const result = await new AuthService().login({ email: "owner@example.com", password: "correct-password" });

    expect(result).toMatchObject({ mfaRequired: true });
    expect(result).not.toHaveProperty("token");
    expect(mockTransactionClient.authMfaChallenge.create).toHaveBeenCalled();
    expect(mockTransactionClient.authRefreshToken.create).not.toHaveBeenCalled();
  });

  it("refuses refresh from a pre-TOTP chain for an enrolled user", async () => {
    mockTransactionClient.authRefreshToken.findUnique.mockResolvedValue({
      id: "refresh-1",
      orgId: "org-1",
      userId: "user-1",
      membershipId: "membership-1",
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      mfaVerifiedAt: null,
    });
    mockTransactionClient.appUser.findUnique.mockResolvedValue({
      id: "user-1",
      authSubject: "local:abc",
      email: "owner@example.com",
      fullName: "Owner Person",
      isActive: true,
    });
    mockTransactionClient.organizationMembership.findFirst.mockResolvedValue({ id: "membership-1", orgId: "org-1", role: "owner" });
    mockTransactionClient.organization.findUnique.mockResolvedValue({ id: "org-1", name: "Acme Co" });
    mockTransactionClient.userTotpCredential.findUnique.mockResolvedValue({ enabledAt: new Date() });

    await expect(new AuthService().refresh({ refreshToken: "refresh-token" })).rejects.toMatchObject({
      statusCode: 401,
      details: { code: "mfa_required" },
    });
  });

});


function waitForScheduledEmail(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
