import express from "express";
import request from "supertest";
import { MemoryStore } from "express-rate-limit";
import { createAuthIpRateLimit, createAuthRateLimit } from "../backend/middleware/authRateLimit";
import {
  createCustomerPortalIpRateLimit,
  createCustomerPortalRateLimit,
} from "../backend/middleware/customerPortalRateLimit";
import { authRateLimitKey, customerPortalRateLimitKey } from "../backend/middleware/rateLimitKey";
import { parseTrustProxy, trustProxyConfigRejected } from "../backend/middleware/productionHardening";
import { authRouter } from "../backend/routes/auth.routes";
import { customerPortalRouter } from "../backend/routes/customerPortal.routes";
import { authIpRateLimit, authRateLimit } from "../backend/middleware/authRateLimit";
import { customerPortalIpRateLimit, customerPortalRateLimit } from "../backend/middleware/customerPortalRateLimit";

/**
 * Audit finding 6 (2026-12-27): auth + portal-redeem limiters were
 * IP-keyed behind shared Vercel egress with TRUST_PROXY unset, so all
 * users shared one bucket. The tight budget now keys per
 * account/token/credential; a coarse per-IP ceiling still bounds
 * guessing across distinct identities; TRUST_PROXY parsing fails
 * closed on permissive values.
 */

function appWith(...limiters: express.RequestHandler[]) {
  const app = express();
  app.use(express.json());
  app.post("/redeem", ...limiters, (_req, res) => res.status(200).json({ ok: true }));
  return app;
}

describe("auth limiter keying", () => {
  it("limits per account, not per IP: another account from the same IP is unaffected", async () => {
    const app = appWith(createAuthRateLimit({ windowMs: 60_000, limit: 2, store: new MemoryStore() }));
    const alice = { email: "alice@example.com", password: "x".repeat(9) };
    const bob = { email: "bob@example.com", password: "x".repeat(9) };
    expect((await request(app).post("/redeem").send(alice)).status).toBe(200);
    // Case/whitespace variants of the same account share its bucket.
    expect((await request(app).post("/redeem").send({ ...alice, email: " Alice@Example.com " })).status).toBe(200);
    expect((await request(app).post("/redeem").send(alice)).status).toBe(429);
    expect((await request(app).post("/redeem").send(bob)).status).toBe(200);
  });

  it("limits per token and per credential when no email is presented", async () => {
    const app = appWith(createAuthRateLimit({ windowMs: 60_000, limit: 1, store: new MemoryStore() }));
    expect((await request(app).post("/redeem").send({ refreshToken: "tok-a" })).status).toBe(200);
    expect((await request(app).post("/redeem").send({ refreshToken: "tok-a" })).status).toBe(429);
    expect((await request(app).post("/redeem").send({ challengeToken: "tok-b" })).status).toBe(200);
    const cred = { Authorization: "Bearer credential-a" };
    expect((await request(app).post("/redeem").set(cred).send({})).status).toBe(200);
    expect((await request(app).post("/redeem").set(cred).send({})).status).toBe(429);
    expect((await request(app).post("/redeem").set({ Authorization: "Bearer credential-b" }).send({})).status).toBe(200);
  });

  it("IP ceiling bounds guessing across distinct accounts", async () => {
    const app = appWith(
      createAuthIpRateLimit({ windowMs: 60_000, limit: 3, store: new MemoryStore() }),
      createAuthRateLimit({ windowMs: 60_000, limit: 100, store: new MemoryStore() }),
    );
    for (const n of [1, 2, 3]) {
      expect((await request(app).post("/redeem").send({ email: `guess${n}@example.com` })).status).toBe(200);
    }
    expect((await request(app).post("/redeem").send({ email: "guess4@example.com" })).status).toBe(429);
  });

  it("keys never contain the raw email/token/credential", () => {
    const req = {
      body: { email: "alice@example.com" },
      header: () => undefined,
      ip: "203.0.113.7",
    } as unknown as express.Request;
    const key = authRateLimitKey(req);
    expect(key).toMatch(/^acct:[0-9a-f]{64}$/);
    expect(key).not.toContain("alice");
  });
});

describe("customer portal limiter keying", () => {
  it("limits per redeem token, not per IP: another customer's token is unaffected", async () => {
    const app = appWith(createCustomerPortalRateLimit({ windowMs: 60_000, limit: 1, store: new MemoryStore() }));
    const tokenA = "a".repeat(48);
    const tokenB = "b".repeat(48);
    expect((await request(app).post("/redeem").send({ token: tokenA })).status).toBe(200);
    expect((await request(app).post("/redeem").send({ token: tokenA })).status).toBe(429);
    expect((await request(app).post("/redeem").send({ token: tokenB })).status).toBe(200);
  });

  it("IP ceiling bounds redeem-token guessing across distinct tokens", async () => {
    const app = appWith(
      createCustomerPortalIpRateLimit({ windowMs: 60_000, limit: 2, store: new MemoryStore() }),
      createCustomerPortalRateLimit({ windowMs: 60_000, limit: 100, store: new MemoryStore() }),
    );
    expect((await request(app).post("/redeem").send({ token: "c".repeat(48) })).status).toBe(200);
    expect((await request(app).post("/redeem").send({ token: "d".repeat(48) })).status).toBe(200);
    const third = await request(app).post("/redeem").send({ token: "e".repeat(48) });
    expect(third.status).toBe(429);
    expect(third.body).toMatchObject({ error: expect.stringContaining("Too many customer portal") });
  });

  it("keys never contain the raw token", () => {
    const token = "f".repeat(48);
    const req = {
      path: "/redeem",
      body: { token },
      header: () => undefined,
      ip: "203.0.113.7",
    } as unknown as express.Request;
    const key = customerPortalRateLimitKey(req);
    expect(key).toMatch(/^tok:[0-9a-f]{64}$/);
    expect(key).not.toContain(token);
  });
});

describe("trust proxy parsing fails closed", () => {
  it("only trusts explicitly bounded configuration", () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy("")).toBe(false);
    expect(parseTrustProxy("false")).toBe(false);
    expect(parseTrustProxy("0")).toBe(false);
    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy("2")).toBe(2);
    expect(parseTrustProxy("loopback")).toBe("loopback");
    expect(parseTrustProxy("10.0.0.0/8")).toBe("10.0.0.0/8");
    expect(parseTrustProxy("loopback, 10.0.0.0/8")).toBe("loopback,10.0.0.0/8");
  });

  it("rejects permissive or malformed values to false", () => {
    expect(parseTrustProxy("true")).toBe(false);
    expect(parseTrustProxy("0.0.0.0/0")).toBe(false);
    expect(parseTrustProxy("::/0")).toBe(false);
    expect(parseTrustProxy("11")).toBe(false);
    expect(parseTrustProxy("-1")).toBe(false);
    expect(parseTrustProxy("1.5")).toBe(false);
    expect(parseTrustProxy("not-a-proxy")).toBe(false);
    expect(parseTrustProxy("10.0.0.0/33")).toBe(false);
  });

  it("flags configured-but-rejected values for the startup warning", () => {
    expect(trustProxyConfigRejected(undefined)).toBe(false);
    expect(trustProxyConfigRejected("false")).toBe(false);
    expect(trustProxyConfigRejected("1")).toBe(false);
    expect(trustProxyConfigRejected("true")).toBe(true);
    expect(trustProxyConfigRejected("garbage")).toBe(true);
  });
});

describe("route wiring", () => {
  function handlesFor(router: express.Router, path: string) {
    const layer = (router as unknown as { stack: Array<Record<string, unknown>> }).stack.find((candidate) => {
      const route = candidate.route as { path?: string; methods?: Record<string, boolean> } | undefined;
      return route?.path === path && route?.methods?.post === true;
    });
    expect(layer).toBeDefined();
    return (layer as unknown as { route: { stack: Array<{ handle: unknown }> } }).route.stack.map(
      (entry) => entry.handle,
    );
  }

  it("auth login runs the IP ceiling, then the per-account limiter", () => {
    const handles = handlesFor(authRouter, "/login");
    expect(handles.indexOf(authIpRateLimit)).toBeGreaterThanOrEqual(0);
    expect(handles.indexOf(authIpRateLimit)).toBeLessThan(handles.indexOf(authRateLimit));
  });

  it("portal redeem runs the IP ceiling, then the per-token limiter", () => {
    const handles = handlesFor(customerPortalRouter, "/redeem");
    expect(handles.indexOf(customerPortalIpRateLimit)).toBeGreaterThanOrEqual(0);
    expect(handles.indexOf(customerPortalIpRateLimit)).toBeLessThan(handles.indexOf(customerPortalRateLimit));
  });
});

describe("customer portal limiter route-aware credential selection (#1727)", () => {
  function keyFor(path: string, headers: Record<string, string>, body: Record<string, unknown> = {}) {
    const req = {
      path,
      body,
      header: (name: string) => headers[name.toLowerCase()],
      ip: "203.0.113.7",
    } as unknown as express.Request;
    return customerPortalRateLimitKey(req);
  }

  it("redeem: rotating portal-session/bearer/cookie headers cannot change the token bucket", () => {
    const token = "a".repeat(48);
    const base = keyFor("/redeem", {}, { token });
    expect(base).toMatch(/^tok:/);
    expect(keyFor("/redeem", { "x-tradeos-portal-session": "rotated-1" }, { token })).toBe(base);
    expect(keyFor("/redeem", { "x-tradeos-portal-session": "rotated-2", authorization: "Bearer x", cookie: "c=1" }, { token })).toBe(base);
    // No body token: irrelevant headers fall back to IP, never a fresh identity.
    expect(keyFor("/redeem", { "x-tradeos-portal-session": "rotated-1" })).toMatch(/^ip:/);
    expect(keyFor("/redeem", { "x-tradeos-portal-session": "rotated-2" })).toBe(
      keyFor("/redeem", { "x-tradeos-portal-session": "rotated-1" }),
    );
  });

  it("staff access-token routes: only the bearer credential keys the bucket", () => {
    for (const path of ["/access-tokens", "/access-tokens/123e4567-e89b-12d3-a456-426614174000/revoke"]) {
      const base = keyFor(path, { authorization: "Bearer staff-cred" }, { customerId: "cust-1" });
      expect(base).toMatch(/^cred:/);
      expect(keyFor(path, { authorization: "Bearer staff-cred", "x-tradeos-portal-session": "rotated" }, { customerId: "cust-2", token: "t".repeat(48) })).toBe(base);
      expect(keyFor(path, { "x-tradeos-portal-session": "rotated" }, { customerId: "cust-1" })).toMatch(/^ip:/);
    }
  });

  it("portal pay: only the portal session header keys the bucket", () => {
    const path = "/invoices/123e4567-e89b-12d3-a456-426614174000/pay";
    const base = keyFor(path, { "x-tradeos-portal-session": "sess-1" });
    expect(base).toMatch(/^sess:/);
    expect(keyFor(path, { "x-tradeos-portal-session": "sess-1", authorization: "Bearer rotated", cookie: "c=2" }, { token: "t".repeat(48) })).toBe(base);
    expect(keyFor(path, { authorization: "Bearer rotated", cookie: "c=2" })).toMatch(/^ip:/);
  });

  it("unknown portal routes fail closed to the IP key", () => {
    expect(keyFor("/projects", { "x-tradeos-portal-session": "sess-1", authorization: "Bearer x" }, { token: "t".repeat(48) })).toMatch(/^ip:/);
  });
});
