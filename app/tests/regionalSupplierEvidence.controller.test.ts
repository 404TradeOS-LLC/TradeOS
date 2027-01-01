import express from "express";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { errorHandler } from "../backend/middleware/errorHandler";
import { costbookRouter, costbookSupplierEvidenceImportRouter } from "../backend/routes/costbook.routes";

describe("regional supplier evidence API contract", () => {
  const controller = fs.readFileSync(
    path.resolve(__dirname, "../backend/controllers/costbook.controller.ts"),
    "utf8"
  );
  const routes = fs.readFileSync(
    path.resolve(__dirname, "../backend/routes/costbook.routes.ts"),
    "utf8"
  );

  it("registers a manager-gated import endpoint", () => {
    expect(routes).toContain('costbookRouter.get("/supplier-evidence/summary"');
    expect(routes).toContain('costbookRouter.get("/supplier-evidence"');
    expect(routes).toContain('costbookSupplierEvidenceImportRouter.post(');
    expect(routes).not.toContain('costbookRouter.post("/supplier-evidence/import"');
    const importHandler = controller.match(
      /async importRegionalSupplierEvidence\([\s\S]*?\n  },/
    )?.[0];
    expect(importHandler).toBeDefined();
    expect(importHandler).toContain('requirePermissions(req, ["costbook.manage"])');
    expect(importHandler).toContain("regionalSupplierEvidenceService.ingest");
    expect(controller).toContain("regionalSupplierEvidenceService.list");
    expect(controller).toContain("regionalSupplierEvidenceService.summary");
  });

  it("exposes tenant-scoped canonical match preview and manager review routes", () => {
    expect(routes).toContain('costbookRouter.get("/supplier-evidence/products/:id/canonical-match"');
    expect(routes).toContain('costbookRouter.post("/supplier-evidence/products/:id/canonical-match"');

    const previewHandler = controller.match(
      /async previewRegionalSupplierCanonicalMatch\([\s\S]*?\n  },/
    )?.[0];
    expect(previewHandler).toBeDefined();
    expect(previewHandler).toContain('requirePermissions(req, ["costbook.read"])');
    expect(previewHandler).toContain("regionalSupplierEvidenceService.previewCanonicalMatch");
    expect(previewHandler).toContain("auth.orgId");

    const reviewHandler = controller.match(
      /async reviewRegionalSupplierCanonicalMatch\([\s\S]*?\n  },/
    )?.[0];
    expect(reviewHandler).toBeDefined();
    expect(reviewHandler).toContain('requirePermissions(req, ["costbook.manage"])');
    expect(reviewHandler).toContain("regionalSupplierEvidenceService.reviewCanonicalMatch");
    expect(reviewHandler).toContain("auth.orgId");
    expect(reviewHandler).toContain("auth.userId");
  });

  it("passes authenticated org scope instead of accepting orgId from the body", () => {
    expect(controller).toContain("orgId: auth.orgId");
    expect(controller).not.toContain("orgId: regionalSupplierEvidenceImportSchema");
  });
});

/**
 * Batch-level import contract (#1331, Api And Schema Safety): a rebate is a
 * discount, never a purchase price, so one rebate-only `priced` row rejects
 * the whole batch with 400 — before any row is ingested. The auth stub stands
 * in for requireAuth (manager role); the real Zod schema and central
 * errorHandler run for real.
 */
describe("regional supplier evidence import endpoint (#1331)", () => {
  function createApp(role: string | null = "admin") {
    const app = express();
    app.use((_req, _res, next) => {
      if (role) {
        (_req as unknown as { auth: unknown }).auth = {
          userId: "user-1",
          orgId: "org-1",
          role,
        };
      }
      next();
    });
    app.use("/api/v1/costbook", costbookSupplierEvidenceImportRouter);
    app.use("/api/v1/costbook", costbookRouter);
    app.use(errorHandler);
    return app;
  }

  const validProduct = { supplierProductKey: "PROD-1", name: "Test Widget" };

  it("returns 400 for a batch with one rebate-only priced row", async () => {
    const response = await request(createApp())
      .post("/api/v1/costbook/supplier-evidence/import")
      .send({
        supplierId: "11111111-1111-4111-8111-111111111111",
        products: [validProduct],
        observations: [
          {
            observationKey: "OBS-1",
            supplierProductKey: "PROD-1",
            observedAt: "2026-12-01T00:00:00.000Z",
            priceStatus: "priced",
            rebatePrice: 5,
          },
        ],
      });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Validation failed");
    expect(JSON.stringify(response.body.details)).toContain(
      "Priced observations require at least one price value",
    );
  });

  // Audit SEC-3: the 48 MB parser sits behind auth + costbook.manage,
  // so a malformed body from an unauthorized caller is refused before
  // any parsing happens (403/401, never a 400 parse error).
  it("refuses a malformed body before parsing when permission is missing", async () => {
    const response = await request(createApp("viewer"))
      .post("/api/v1/costbook/supplier-evidence/import")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(response.status).toBe(403);
  });

  it("refuses a malformed body before parsing when unauthenticated", async () => {
    const response = await request(createApp(null))
      .post("/api/v1/costbook/supplier-evidence/import")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(response.status).toBe(401);
  });
});
