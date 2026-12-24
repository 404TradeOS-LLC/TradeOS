import { EmailService, buildEmailProviderRequest, resolveAppBaseUrl } from "../modules/email/service";

const originalFetch = globalThis.fetch;
const originalEnvironment = {
  NODE_ENV: process.env.NODE_ENV,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  EMAIL_FROM: process.env.EMAIL_FROM,
  APP_BASE_URL: process.env.APP_BASE_URL,
  RESEND_TEMPLATE_MODE: process.env.RESEND_TEMPLATE_MODE,
};

describe("EmailService", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.EMAIL_FROM = "TradeOS <notifications@example.com>";
    process.env.APP_BASE_URL = "https://app.example.com";
    delete process.env.RESEND_TEMPLATE_MODE;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    jest.clearAllMocks();
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  });

  it("sends password reset emails through Resend with an opaque-token link", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_reset_123" }),
    });

    const token = "reset-token";
    const result = await new EmailService().sendPasswordReset({
      to: "owner@example.com",
      token,
      expiresAt: new Date("2026-08-26T12:00:00.000Z"),
    });

    expect(result).toEqual({ sent: true, providerMessageId: "re_reset_123" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(request.headers).toEqual(
      expect.objectContaining({
        Authorization: "Bearer re_test_key",
        "Idempotency-Key": expect.stringMatching(/^password-reset-/),
      })
    );

    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.from).toBe("TradeOS <notifications@example.com>");
    expect(body.to).toEqual(["owner@example.com"]);
    expect(body.subject).toBe("Reset your TradeOS password");
    expect(body.html).toContain("BUILT FOR WHAT YOU BUILD.");
    expect(body.html).toContain("Reset your password");
    expect(body.text).not.toContain("<html");
    expect(body.text).toContain("https://app.example.com/reset-password?token=reset-token");
  });

  it("sends team invitations with the assigned role", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_invite_123" }),
    });

    await new EmailService().sendTeamInvite({
      to: "tech@example.com",
      role: "technician",
      token: "invite-token",
      expiresAt: new Date("2026-08-26T12:00:00.000Z"),
    });

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.subject).toBe("You have been invited to TradeOS");
    expect(body.text).toContain("Technician");
    expect(body.text).toContain("https://app.example.com/invite/accept?token=invite-token");
  });

  it("sends customer portal access with a single-use token link", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_portal_123" }),
    });

    const result = await new EmailService().sendCustomerPortalAccess({
      to: "customer@example.com",
      token: "portal-token",
      expiresAt: new Date("2026-09-20T12:00:00.000Z"),
    });

    expect(result).toEqual({ sent: true, providerMessageId: "re_portal_123" });
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(request.headers).toEqual(expect.objectContaining({
      "Idempotency-Key": expect.stringMatching(/^customer-portal-access-/),
    }));
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.to).toEqual(["customer@example.com"]);
    expect(body.subject).toBe("Your TradeOS customer portal is ready");
    expect(body.text).toContain("https://app.example.com/customer-portal/access?token=portal-token");
    expect(body.text).toContain("2026-09-20T12:00:00.000Z");
  });

  it("uses the published password-reset template only when explicitly opted in", async () => {
    process.env.RESEND_TEMPLATE_MODE = "dashboard";
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_template_reset_123" }),
    });

    const result = await new EmailService().sendPasswordReset({
      to: "owner@example.com",
      token: "secret-reset-token",
      expiresAt: new Date("2026-11-05T18:00:00.000Z"),
    });

    expect(result).toEqual({ sent: true, providerMessageId: "re_template_reset_123" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body).toEqual({
      from: "TradeOS <notifications@example.com>",
      to: ["owner@example.com"],
      template: {
        id: "tradeos-password-reset",
        variables: {
          RESET_URL: "https://app.example.com/reset-password?token=secret-reset-token",
          EXPIRES_AT: "2026-11-05T18:00:00.000Z",
        },
      },
    });
    expect(body).not.toHaveProperty("html");
    expect(body).not.toHaveProperty("text");
    expect(body).not.toHaveProperty("subject");
    expect(request.headers).toEqual(expect.objectContaining({
      "Idempotency-Key": expect.stringMatching(/^password-reset-/),
    }));
  });

  it("sends the published team invitation with the exact role and action link variables", async () => {
    process.env.RESEND_TEMPLATE_MODE = "dashboard";
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_template_invite_123" }),
    });
    await new EmailService().sendTeamInvite({
      to: "technician@example.com",
      role: "technician",
      token: "secret-invite-token",
      expiresAt: new Date("2026-11-06T18:00:00.000Z"),
    });
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.template).toEqual({
      id: "tradeos-team-invitation",
      variables: {
        INVITE_URL: "https://app.example.com/invite/accept?token=secret-invite-token",
        ROLE: "Technician",
        EXPIRES_AT: "2026-11-06T18:00:00.000Z",
      },
    });
    expect(body).not.toHaveProperty("html");
    expect(body).not.toHaveProperty("text");
  });

  it("sends the published customer portal template with the single-use URL", async () => {
    process.env.RESEND_TEMPLATE_MODE = "dashboard";
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_template_portal_123" }),
    });
    await new EmailService().sendCustomerPortalAccess({
      to: "customer@example.com",
      token: "secret-portal-token",
      expiresAt: new Date("2026-11-07T18:00:00.000Z"),
    });
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.template).toEqual({
      id: "tradeos-customer-portal-access",
      variables: {
        PORTAL_URL: "https://app.example.com/customer-portal/access?token=secret-portal-token",
        EXPIRES_AT: "2026-11-07T18:00:00.000Z",
      },
    });
    expect(body).not.toHaveProperty("html");
    expect(body).not.toHaveProperty("text");
  });

  it("preserves inline sending if the template-mode value is not exactly dashboard", async () => {
    process.env.RESEND_TEMPLATE_MODE = "Dashboard";
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_inline_123" }),
    });
    await new EmailService().sendPasswordReset({
      to: "owner@example.com",
      token: "secret-inline-token",
      expiresAt: new Date("2026-11-05T18:00:00.000Z"),
    });
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("template");
    expect(body.html).toContain("BUILT FOR WHAT YOU BUILD.");
    expect(body.text).toContain("secret-inline-token");
  });

  it("fails closed without a second inline send when a configured template fails", async () => {
    process.env.RESEND_TEMPLATE_MODE = "dashboard";
    fetchMock.mockResolvedValue({ ok: false, status: 422 });
    await expect(new EmailService().sendPasswordReset({
      to: "owner@example.com",
      token: "failed-template-token",
      expiresAt: new Date("2026-11-05T18:00:00.000Z"),
    })).rejects.toThrow("Resend email request failed (422)");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("skips delivery outside production when email configuration is absent", async () => {
    delete process.env.RESEND_API_KEY;

    const result = await new EmailService().sendPasswordReset({
      to: "owner@example.com",
      token: "reset-token",
      expiresAt: new Date("2026-08-26T12:00:00.000Z"),
    });

    expect(result).toEqual({ sent: false, skipped: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a firing Athena alert with the rule, summary, and overview link", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_alert_123" }),
    });

    const result = await new EmailService().sendAthenaAlert({
      to: "hello@404tradeos.com",
      orgId: "org-1",
      ruleId: "daily_spend_cap_reached",
      dedupeKey: "daily_spend_cap_reached",
      severity: "high",
      status: "active",
      summary: "Daily spend cap of $1.00 reached",
      firstSeenAt: "2026-11-27T07:00:00.000Z",
      lastSeenAt: "2026-11-27T07:00:00.000Z",
      resolvedAt: null,
    });

    expect(result).toEqual({ sent: true, providerMessageId: "re_alert_123" });
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(request.headers).toEqual(expect.objectContaining({
      "Idempotency-Key": expect.stringMatching(/^athena-alert-/),
    }));
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.to).toEqual(["hello@404tradeos.com"]);
    expect(body.subject).toBe("[TradeOS Athena] FIRING: daily_spend_cap_reached (high)");
    expect(body.text).toContain("Daily spend cap of $1.00 reached");
    expect(body.text).toContain("https://app.example.com/athena");
    expect(body.html).toContain("An Athena alert is firing");
  });

  it("sends a resolved Athena alert with the resolved timestamp", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_alert_resolved_123" }),
    });

    await new EmailService().sendAthenaAlert({
      to: "hello@404tradeos.com",
      orgId: "org-1",
      ruleId: "cost_spike",
      dedupeKey: "cost_spike",
      severity: "medium",
      status: "resolved",
      summary: "Total cost within threshold",
      firstSeenAt: "2026-11-27T06:45:00.000Z",
      lastSeenAt: "2026-11-27T07:00:00.000Z",
      resolvedAt: "2026-11-27T07:00:00.000Z",
    });

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.subject).toBe("[TradeOS Athena] RESOLVED: cost_spike");
    expect(body.text).toContain("Resolved: 2026-11-27T07:00:00.000Z");
  });

  it("marks a test Athena alert as TEST in subject and body, never FIRING", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_alert_test_123" }),
    });

    const result = await new EmailService().sendAthenaAlert({
      to: "hello@404tradeos.com",
      orgId: "org-1",
      ruleId: "test_alert",
      dedupeKey: "test_alert",
      severity: "info",
      status: "active",
      summary: "TEST alert from the Athena observability pipeline (staging delivery proof). No alert is firing and no action is needed.",
      firstSeenAt: "2026-12-21T06:45:00.000Z",
      lastSeenAt: "2026-12-21T06:45:00.000Z",
      resolvedAt: null,
      test: true,
    });

    expect(result).toEqual({ sent: true, providerMessageId: "re_alert_test_123" });
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.subject).toBe("[TradeOS Athena] TEST: test alert (staging delivery proof — no action needed)");
    expect(body.text).toContain("This is a TEST Athena alert");
    expect(body.text).not.toContain("alert is firing for your TradeOS workspace");
    expect(body.html).toContain("This is a TEST Athena alert");
  });

  it("keeps the TEST marking inline even when dashboard templates are enabled", async () => {
    process.env.RESEND_TEMPLATE_MODE = "dashboard";
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_alert_test_dashboard_123" }),
    });

    await new EmailService().sendAthenaAlert({
      to: "hello@404tradeos.com",
      orgId: "org-1",
      ruleId: "test_alert",
      dedupeKey: "test_alert",
      severity: "info",
      status: "active",
      summary: "TEST alert from the Athena observability pipeline (staging delivery proof). No alert is firing and no action is needed.",
      firstSeenAt: "2026-12-21T06:45:00.000Z",
      lastSeenAt: "2026-12-21T06:45:00.000Z",
      resolvedAt: null,
      test: true,
    });

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    // The published template carries no test marker; a test send must
    // not use it or the marked subject/body would be silently dropped.
    expect(body.template).toBeUndefined();
    expect(body.subject).toBe("[TradeOS Athena] TEST: test alert (staging delivery proof — no action needed)");
    expect(body.text).toContain("This is a TEST Athena alert");
  });

  it("uses the same idempotency key for the same alert transition and a different key for a reactivation", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_alert_key_123" }),
    });

    const input = {
      to: "hello@404tradeos.com",
      orgId: "org-1",
      ruleId: "daily_spend_cap_reached",
      dedupeKey: "daily_spend_cap_reached",
      severity: "high",
      status: "active" as const,
      summary: "Daily spend cap of $1.00 reached",
      firstSeenAt: "2026-11-27T07:00:00.000Z",
      lastSeenAt: "2026-11-27T07:00:00.000Z",
      resolvedAt: null,
    };

    await new EmailService().sendAthenaAlert(input);
    await new EmailService().sendAthenaAlert(input);
    // Same-day reactivation: same rule and dedupe key, new firstSeenAt.
    await new EmailService().sendAthenaAlert({ ...input, firstSeenAt: "2026-11-27T09:00:00.000Z", lastSeenAt: "2026-11-27T09:00:00.000Z" });

    const keys = fetchMock.mock.calls.map((call) => {
      const [, request] = call as [string, RequestInit];
      return (request.headers as Record<string, string>)["Idempotency-Key"];
    });
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("sends the published Athena alert template with the alert variables", async () => {
    process.env.RESEND_TEMPLATE_MODE = "dashboard";
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_template_alert_123" }),
    });

    await new EmailService().sendAthenaAlert({
      to: "hello@404tradeos.com",
      orgId: "org-1",
      ruleId: "daily_spend_cap_reached",
      dedupeKey: "daily_spend_cap_reached",
      severity: "high",
      status: "active",
      summary: "Daily spend cap of $1.00 reached",
      firstSeenAt: "2026-11-27T07:00:00.000Z",
      lastSeenAt: "2026-11-27T07:00:00.000Z",
      resolvedAt: null,
    });

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    expect(body.template).toEqual({
      id: "tradeos-athena-alert",
      variables: {
        ORG_ID: "org-1",
        RULE_ID: "daily_spend_cap_reached",
        DEDUPE_KEY: "daily_spend_cap_reached",
        SEVERITY: "high",
        STATUS: "active",
        SUMMARY: "Daily spend cap of $1.00 reached",
        FIRST_SEEN_AT: "2026-11-27T07:00:00.000Z",
        LAST_SEEN_AT: "2026-11-27T07:00:00.000Z",
        RESOLVED_AT: "",
        OVERVIEW_URL: "https://app.example.com/athena",
      },
    });
    expect(body).not.toHaveProperty("html");
    expect(body).not.toHaveProperty("text");
  });

  it("does not expose the provider response body when Resend rejects a request", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ message: "provider details" }),
    });

    await expect(
      new EmailService().sendPasswordReset({
        to: "owner@example.com",
        token: "reset-token",
        expiresAt: new Date("2026-08-26T12:00:00.000Z"),
      })
    ).rejects.toThrow("Resend email request failed (422)");
  });
});

describe("resolveAppBaseUrl canonical-host guard", () => {
  const ephemeral =
    "https://tradeos-costbook-web-git-fix-rc-dashboa-39fb8b-billykshowalters.vercel.app";

  it("replaces a dead branch-preview host with the staging alias in preview", () => {
    expect(
      resolveAppBaseUrl({ APP_BASE_URL: ephemeral, VERCEL_ENV: "preview" } as NodeJS.ProcessEnv),
    ).toBe("https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app");
  });

  it("replaces an ephemeral deployment host with the canonical app host in production", () => {
    expect(
      resolveAppBaseUrl({ APP_BASE_URL: ephemeral, VERCEL_ENV: "production" } as NodeJS.ProcessEnv),
    ).toBe("https://app.404tradeos.com");
  });

  it("keeps stable hosts unchanged", () => {
    for (const stable of [
      "https://app.404tradeos.com",
      "https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app",
      "https://app.example.com",
    ]) {
      expect(
        resolveAppBaseUrl({ APP_BASE_URL: stable, VERCEL_ENV: "preview" } as NodeJS.ProcessEnv),
      ).toBe(stable);
    }
  });

  it("mints invite links on the canonical host, never the ephemeral preview", () => {
    const request = buildEmailProviderRequest(
      "team_invite",
      {
        to: "tech@example.com",
        token: "synthetic-invite-token",
        expiresAt: new Date("2026-12-31T12:00:00.000Z"),
        role: "technician",
      },
      {
        EMAIL_FROM: "TradeOS <hello@example.com>",
        APP_BASE_URL: ephemeral,
        VERCEL_ENV: "preview",
      } as NodeJS.ProcessEnv,
    );
    expect(request?.text).toContain(
      "https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app/invite/accept?tok" + "en=synthetic-invite-token",
    );
    expect(request?.text).not.toContain("fix-rc-dashboa");
  });
});

function restoreEnvironment(): void {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}
