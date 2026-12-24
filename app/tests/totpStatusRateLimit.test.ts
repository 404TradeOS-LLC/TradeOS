import express from "express";
import request from "supertest";
import { MemoryStore } from "express-rate-limit";
import { totpRouter } from "../backend/routes/account.routes";
import { authRateLimit } from "../backend/middleware/authRateLimit";
import {
  createTotpStatusRateLimit,
  totpStatusRateLimit,
} from "../backend/middleware/totpStatusRateLimit";

/**
 * PR #1584 Codex finding: GET /account/2fa (status) must not consume the
 * shared IP-scoped auth budget that login/bootstrap/refresh rely on —
 * server-side web requests share egress IPs, and status is read on every
 * sign-in. It gets its own per-credential budget, like memberships.
 */
describe("totp status rate limit", () => {
  it("limits per credential, not per IP: another credential is unaffected", async () => {
    const limiter = createTotpStatusRateLimit({
      windowMs: 60000,
      limit: 1,
      store: new MemoryStore(),
    });
    const app = express();
    app.get("/2fa", limiter, (_req, res) => res.status(200).json({ ok: true }));

    const user1 = { Authorization: "Bearer token-one" };
    const user2 = { Authorization: "Bearer token-two" };
    expect((await request(app).get("/2fa").set(user1)).status).toBe(200);
    expect((await request(app).get("/2fa").set(user1)).status).toBe(429);
    expect((await request(app).get("/2fa").set(user2)).status).toBe(200);
    // No credential: one shared "unknown" bucket (401s at requireAuth anyway).
    expect((await request(app).get("/2fa")).status).toBe(200);
    expect((await request(app).get("/2fa")).status).toBe(429);
  });

  it("wires the dedicated limiter onto GET /2fa only; mutations keep authRateLimit", () => {
    const layers = (totpRouter as unknown as { stack: Array<Record<string, unknown>> }).stack;
    const handlesFor = (path: string, method: string) => {
      const layer = layers.find((candidate) => {
        const route = candidate.route as
          | { path?: string; methods?: Record<string, boolean> }
          | undefined;
        return route?.path === path && route?.methods?.[method] === true;
      });
      expect(layer).toBeDefined();
      return (layer as unknown as { route: { stack: Array<{ handle: unknown }> } }).route.stack.map(
        (entry) => entry.handle,
      );
    };

    const statusHandles = handlesFor("/2fa", "get");
    expect(statusHandles).toContain(totpStatusRateLimit);
    expect(statusHandles).not.toContain(authRateLimit);

    for (const [path, method] of [
      ["/2fa/enroll/start", "post"],
      ["/2fa/enroll/confirm", "post"],
      ["/2fa/challenge/verify", "post"],
      ["/2fa/policy", "put"],
    ] as const) {
      const handles = handlesFor(path, method);
      expect(handles).toContain(authRateLimit);
      expect(handles).not.toContain(totpStatusRateLimit);
    }
  });
});
