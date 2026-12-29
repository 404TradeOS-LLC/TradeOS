import express from "express";
import request from "supertest";
import { MemoryStore } from "express-rate-limit";
import { createAdminUiRateLimit, adminUiRateLimit } from "../backend/middleware/adminUiRateLimit";
import { adminUiRouter } from "../backend/routes/adminUi.routes";

describe("admin UI rate limit", () => {
  it("429s credential POST attempts past the budget", async () => {
    const limiter = createAdminUiRateLimit({ windowMs: 60_000, limit: 2, store: new MemoryStore() });
    const app = express();
    app.post("/admin/pricing-history", limiter, (_req, res) => res.status(200).send("ok"));

    expect((await request(app).post("/admin/pricing-history")).status).toBe(200);
    expect((await request(app).post("/admin/pricing-history")).status).toBe(200);
    const blocked = await request(app).post("/admin/pricing-history");
    expect(blocked.status).toBe(429);
    expect(blocked.text).toContain("Too many attempts");
  });

  it("wires the limiter onto both credential POSTs and no GETs", () => {
    const layers = (adminUiRouter as unknown as { stack: Array<Record<string, unknown>> }).stack;
    const handlesFor = (path: string, method: string) => {
      const layer = layers.find((candidate) => {
        const route = candidate.route as { path?: string; methods?: Record<string, boolean> } | undefined;
        return route?.path === path && route?.methods?.[method] === true;
      });
      expect(layer).toBeDefined();
      return (layer as unknown as { route: { stack: Array<{ handle: unknown }> } }).route.stack.map((e) => e.handle);
    };
    expect(handlesFor("/pricing-history", "post")).toContain(adminUiRateLimit);
    expect(handlesFor("/member-history", "post")).toContain(adminUiRateLimit);
    expect(handlesFor("/", "get")).not.toContain(adminUiRateLimit);
    expect(handlesFor("/pricing-history", "get")).not.toContain(adminUiRateLimit);
  });
});
