import express from "express";
import request from "supertest";
import { MemoryStore } from "express-rate-limit";
import { athenaChatRouter } from "../backend/routes/athena.routes";
import {
  athenaChatRateLimit,
  createAthenaChatRateLimit,
  resolveAthenaChatRateLimitConfig,
} from "../backend/middleware/athenaChatRateLimit";
import type { AuthedRequest } from "../backend/middleware/auth";

function appWith(limiter: express.RequestHandler, auth?: { orgId: string; userId: string }) {
  const app = express();
  app.post(
    "/chat",
    (req, _res, next) => {
      if (auth) (req as AuthedRequest).auth = { ...auth, role: "owner" } as AuthedRequest["auth"];
      next();
    },
    limiter,
    (_req, res) => res.status(200).json({ ok: true }),
  );
  return app;
}

describe("athena chat rate limit (lane5 security residue, dark)", () => {
  it("is inert while the flag is off: no 429 past the budget", async () => {
    const app = appWith(
      createAthenaChatRateLimit({ windowMs: 60000, limit: 1, store: new MemoryStore(), enabled: false }),
      { orgId: "org-1", userId: "user-1" },
    );
    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).post("/chat")).status).toBe(200);
    }
  });

  it("blocks beyond the budget per org:user when enabled", async () => {
    const app = appWith(
      createAthenaChatRateLimit({ windowMs: 60000, limit: 2, store: new MemoryStore(), enabled: true }),
      { orgId: "org-1", userId: "user-1" },
    );
    expect((await request(app).post("/chat")).status).toBe(200);
    expect((await request(app).post("/chat")).status).toBe(200);
    const third = await request(app).post("/chat");
    expect(third.status).toBe(429);
    expect(third.body).toMatchObject({ error: expect.stringContaining("Too many Athena chat requests") });
  });

  it("separates buckets by user and by org", async () => {
    const limiter = createAthenaChatRateLimit({
      windowMs: 60000,
      limit: 1,
      store: new MemoryStore(),
      enabled: true,
    });
    const user1 = appWith(limiter, { orgId: "org-1", userId: "user-1" });
    const user2 = appWith(limiter, { orgId: "org-1", userId: "user-2" });
    const otherOrg = appWith(limiter, { orgId: "org-2", userId: "user-1" });
    expect((await request(user1).post("/chat")).status).toBe(200);
    expect((await request(user1).post("/chat")).status).toBe(429);
    expect((await request(user2).post("/chat")).status).toBe(200);
    expect((await request(otherOrg).post("/chat")).status).toBe(200);
  });

  it("falls back to credential-hash buckets without an auth context", async () => {
    const app = appWith(
      createAthenaChatRateLimit({ windowMs: 60000, limit: 1, store: new MemoryStore(), enabled: true }),
    );
    const cred = { Authorization: "Bearer test-credential" };
    expect((await request(app).post("/chat").set(cred)).status).toBe(200);
    expect((await request(app).post("/chat").set(cred)).status).toBe(429);
    expect((await request(app).post("/chat").set({ Authorization: "Bearer other" })).status).toBe(200);
  });

  it("falls back to defaults for invalid window/limit config", () => {
    expect(resolveAthenaChatRateLimitConfig(undefined, undefined)).toEqual({ windowMs: 300000, limit: 30 });
    expect(resolveAthenaChatRateLimitConfig(-1, -1)).toEqual({ windowMs: 300000, limit: 30 });
    expect(resolveAthenaChatRateLimitConfig(2147483648, Infinity)).toEqual({ windowMs: 300000, limit: 30 });
    expect(resolveAthenaChatRateLimitConfig("60000", "10")).toEqual({ windowMs: 60000, limit: 10 });
    expect(resolveAthenaChatRateLimitConfig(60000.5, 1.5)).toEqual({ windowMs: 300000, limit: 30 });
  });

  it("includes requestId in the 429 body when present", async () => {
    const app = express();
    app.post(
      "/chat",
      (_req, res, next) => {
        res.locals.requestId = "req-test-1";
        next();
      },
      createAthenaChatRateLimit({ windowMs: 60000, limit: 1, store: new MemoryStore(), enabled: true }),
      (_req, res) => res.status(200).json({ ok: true }),
    );
    expect((await request(app).post("/chat")).status).toBe(200);
    const blocked = await request(app).post("/chat");
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ requestId: "req-test-1" });
  });

  it("wires the limiter onto POST /chat ahead of the controller", () => {
    const layer = (athenaChatRouter as unknown as { stack: Array<Record<string, unknown>> }).stack.find(
      (candidate) => {
        const route = candidate.route as { path?: string; methods?: Record<string, boolean> } | undefined;
        return route?.path === "/chat" && route?.methods?.post === true;
      },
    );
    expect(layer).toBeDefined();
    const handles = (layer as unknown as { route: { stack: Array<{ handle: unknown }> } }).route.stack.map(
      (entry) => entry.handle,
    );
    expect(handles[0]).toBe(athenaChatRateLimit);
    expect(handles.length).toBeGreaterThan(1);
  });
});
