import express, { NextFunction, Request, Response } from "express";
import request from "supertest";

// Follow-up sweep from #1427: every remaining router that takes a UUID path
// param must reject a malformed ID (e.g. /undefined) with the central Zod
// 400 before the controller (in production, Prisma's UUID column) sees it,
// instead of falling through to a generic 500. Controllers are stubbed so
// this proves the router param gates themselves: pre-fix the malformed ID
// reached the handler. Non-UUID params (starter-catalog :templateId slugs,
// ABC :itemNumber, settings :assetKey) are intentionally not gated and are
// covered by the routing controls at the bottom.
const stubHandler = (req: Request, res: Response) => {
  res.json({ ok: true, params: req.params });
};
const stubController = new Proxy({}, { get: () => stubHandler });
const passThrough = (_req: Request, _res: Response, next: NextFunction) => next();

jest.mock("../backend/controllers/adminDashboard.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/aiEstimateAssist.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/assembliesDatabase.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/athena.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/athenaApprovals.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/athenaMemory.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/athenaObservability.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/brandStudio.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/changeOrders.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/closeout.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/contracts.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costDatabase.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbook.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbookCandidates.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbookCodes.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbookCodesFeeReviews.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbookCodesIngestion.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbookCodesJurisdiction.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbookCodesPermitTasks.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbookCompositeBenchmarks.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/costbookPricing.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/crm.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/customerPortal.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/davisBacon.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/equipmentDatabase.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/estimateEngine.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/intelligence.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/jobsTransactional.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/knowledgeRuntime.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/laborDatabase.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/materialDatabase.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/projectTasks.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/projects.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/proposalGenerator.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/settings.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/supplierDatabase.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/controllers/supplierIntegration.controller", () => new Proxy({}, { get: () => stubController }));
jest.mock("../backend/middleware/aiEstimateRateLimit", () => ({ aiEstimateRateLimit: passThrough }));
jest.mock("../backend/middleware/athenaChatRateLimit", () => ({ athenaChatRateLimit: passThrough }));
jest.mock("../backend/middleware/auth", () => ({ requireAuth: passThrough }));
jest.mock("../backend/middleware/customerPortal", () => ({
  requireCustomerPortalSession: passThrough,
  customerPortalDatabaseSession: passThrough,
}));
jest.mock("../backend/middleware/customerPortalRateLimit", () => ({ customerPortalRateLimit: passThrough, customerPortalIpRateLimit: passThrough }));
jest.mock("../backend/middleware/databaseSession", () => ({ databaseSession: passThrough }));
jest.mock("../backend/middleware/projectCustomerScope", () => ({
  requireProjectCustomerScope: async (_req: Request, _res: Response, next: NextFunction) => next(),
}));
jest.mock("../modules/supplier-integration/abcCatalog", () => ({ isCatalogEnabled: () => false }));
jest.mock("express-rate-limit", () => () => passThrough);

import { errorHandler } from "../backend/middleware/errorHandler";
import { adminDashboardRouter } from "../backend/routes/adminDashboard.routes";
import { aiEstimateAssistRouter } from "../backend/routes/aiEstimateAssist.routes";
import { assembliesDatabaseRouter } from "../backend/routes/assembliesDatabase.routes";
import { athenaRouter } from "../backend/routes/athena.routes";
import { athenaObservabilityRouter } from "../backend/routes/athenaObservability.routes";
import { brandStudioRouter } from "../backend/routes/brandStudio.routes";
import { changeOrdersRouter } from "../backend/routes/changeOrders.routes";
import { closeoutRouter } from "../backend/routes/closeout.routes";
import { contractsRouter } from "../backend/routes/contracts.routes";
import { costDatabaseRouter } from "../backend/routes/costDatabase.routes";
import { costbookRouter, costbookStoredCatalogRouter } from "../backend/routes/costbook.routes";
import {
  customersRouter as crmCustomersRouter,
  invoicePaymentsRouter,
  jobsRouter as crmJobsRouter,
} from "../backend/routes/crm.routes";
import { customerPortalRouter } from "../backend/routes/customerPortal.routes";
import { equipmentDatabaseRouter } from "../backend/routes/equipmentDatabase.routes";
import { estimateEngineRouter } from "../backend/routes/estimateEngine.routes";
import { intelligenceRouter } from "../backend/routes/intelligence.routes";
import { jobsRouter } from "../backend/routes/jobs.routes";
import { knowledgeRuntimeRouter } from "../backend/routes/knowledgeRuntime.routes";
import { laborDatabaseRouter } from "../backend/routes/laborDatabase.routes";
import { materialDatabaseRouter } from "../backend/routes/materialDatabase.routes";
import { projectCustomerScopeRouter } from "../backend/routes/projectCustomerScope.routes";
import { customersRouter as legacyCustomersRouter, projectsRouter } from "../backend/routes/projects.routes";
import { proposalGeneratorRouter } from "../backend/routes/proposalGenerator.routes";
import { settingsRouter } from "../backend/routes/settings.routes";
import { supplierDatabaseRouter } from "../backend/routes/supplierDatabase.routes";
import { supplierIntegrationRouter } from "../backend/routes/supplierIntegration.routes";

function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/t/admin", adminDashboardRouter);
  app.use("/t/ai", aiEstimateAssistRouter);
  app.use("/t/assemblies", assembliesDatabaseRouter);
  app.use("/t/athena", athenaRouter);
  app.use("/t/observability", athenaObservabilityRouter);
  app.use("/t/brand", brandStudioRouter);
  app.use("/t/change-orders", changeOrdersRouter);
  app.use("/t/closeout", closeoutRouter);
  app.use("/t/contracts", contractsRouter);
  app.use("/t/cost-database", costDatabaseRouter);
  app.use("/t/costbook", costbookRouter);
  app.use("/t/costbook-stored", costbookStoredCatalogRouter);
  app.use("/t/customers", crmCustomersRouter);
  app.use("/t/crm-jobs", crmJobsRouter);
  app.use("/t/invoice-payments", invoicePaymentsRouter);
  app.use("/t/portal", customerPortalRouter);
  app.use("/t/equipment", equipmentDatabaseRouter);
  app.use("/t/estimates", estimateEngineRouter);
  app.use("/t/intelligence", intelligenceRouter);
  app.use("/t/jobs", jobsRouter);
  app.use("/t/knowledge", knowledgeRuntimeRouter);
  app.use("/t/labor", laborDatabaseRouter);
  app.use("/t/materials", materialDatabaseRouter);
  app.use("/t/project-scope", projectCustomerScopeRouter);
  app.use("/t/legacy-customers", legacyCustomersRouter);
  app.use("/t/projects", projectsRouter);
  app.use("/t/proposal-generator", proposalGeneratorRouter);
  app.use("/t/settings", settingsRouter);
  app.use("/t/suppliers", supplierDatabaseRouter);
  app.use("/t/supplier-integrations", supplierIntegrationRouter);
  app.use(errorHandler);
  return app;
}

const VALID_ID = "f2f5503b-f40b-4c96-a041-140f185ee3ff";
const V = VALID_ID;

describe("UUID path-param sweep (follow-up from #1427)", () => {
  it.each([
    ["GET", "/t/admin/organizations/undefined"],
    ["GET", `/t/admin/organizations/${V}/members/undefined/history`],
    ["POST", "/t/ai/undefined/ai-suggestions"],
    ["GET", "/t/assemblies/undefined"],
    ["DELETE", `/t/assemblies/${V}/items/undefined`],
    ["GET", "/t/athena/approvals/undefined"],
    ["GET", "/t/observability/traces/by-trace/undefined"],
    ["GET", "/t/observability/traces/by-request/undefined"],
    ["DELETE", "/t/brand/assets/undefined"],
    ["GET", "/t/change-orders/undefined"],
    ["GET", "/t/change-orders/by-project/undefined"],
    ["DELETE", `/t/change-orders/${V}/line-items/undefined`],
    ["GET", "/t/closeout/projects/undefined/closeout"],
    ["GET", "/t/closeout/punch-items/undefined"],
    ["GET", "/t/contracts/undefined"],
    ["GET", "/t/contracts/by-project/undefined"],
    ["GET", "/t/cost-database/subcategories/undefined/cost-items"],
    ["GET", "/t/cost-database/cost-items/undefined"],
    ["GET", "/t/costbook/codes/permit-tasks/undefined"],
    ["GET", "/t/costbook/codes/fee-reviews/undefined"],
    ["GET", "/t/costbook/codes/estimates/undefined/hints"],
    ["GET", "/t/costbook/cost-items/undefined"],
    ["DELETE", `/t/costbook/assemblies/${V}/items/undefined`],
    ["GET", "/t/customers/undefined"],
    ["PATCH", `/t/customers/${V}/service-addresses/undefined`],
    ["PATCH", `/t/customers/${V}/equipment/undefined`],
    ["GET", "/t/crm-jobs/undefined/notes"],
    ["GET", "/t/invoice-payments/undefined/payments"],
    ["GET", "/t/portal/projects/undefined"],
    ["POST", "/t/portal/access-tokens/undefined/revoke"],
    ["GET", "/t/equipment/undefined"],
    ["GET", "/t/estimates/undefined"],
    ["GET", "/t/estimates/by-project/undefined"],
    ["PATCH", `/t/estimates/${V}/line-items/undefined`],
    ["PATCH", "/t/intelligence/notifications/undefined"],
    ["PATCH", `/t/jobs/${V}/tasks/undefined/status`],
    ["GET", "/t/knowledge/documents/undefined"],
    ["GET", "/t/labor/undefined"],
    ["GET", "/t/materials/undefined"],
    ["PATCH", "/t/project-scope/undefined"],
    ["GET", "/t/legacy-customers/undefined"],
    ["GET", "/t/projects/undefined"],
    ["PATCH", `/t/projects/${V}/site-visits/undefined`],
    ["DELETE", `/t/projects/${V}/files/undefined`],
    ["PATCH", `/t/projects/${V}/tasks/undefined`],
    ["POST", "/t/proposal-generator/preview/undefined"],
    ["POST", "/t/supplier-integrations/queue/undefined/approve"],
    ["GET", "/t/suppliers/undefined"],
  ])("rejects a malformed ID with 400, not 500: %s %s", async (method, path) => {
    const response = await request(createApp())[method.toLowerCase() as "get" | "post" | "patch" | "delete"](path);
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Validation failed");
  });

  it.each([
    ["GET", `/t/projects/${V}`],
    ["GET", `/t/customers/${V}`],
    ["GET", `/t/estimates/${V}`],
    ["GET", `/t/costbook/cost-items/${V}`],
    ["GET", `/t/portal/projects/${V}`],
    ["GET", `/t/admin/organizations/${V}`],
  ])("still routes a well-formed UUID to the handler: %s %s", async (method, path) => {
    const response = await request(createApp())[method.toLowerCase() as "get"](path);
    expect(response.status).toBe(200);
    expect(response.body.params.id).toBe(VALID_ID);
  });

  it("routes a whitespace-padded passageId to the handler (controller trims before validating)", async () => {
    const response = await request(createApp()).get(`/t/knowledge/documents/%20${V}%20`);
    expect(response.status).toBe(200);
    expect(response.body.params.passageId).toBe(` ${VALID_ID} `);
  });

  it("does not gate non-UUID params (template slugs, ABC item numbers, asset keys)", async () => {
    const app = createApp();
    const slug = await request(app).get("/t/assemblies/starter-catalog/site-excavation/mapping-suggestions");
    expect(slug.status).toBe(200);
    expect(slug.body.params.templateId).toBe("site-excavation");

    const costbookSlug = await request(app).get("/t/costbook/assemblies/starter-catalog/site-excavation/mapping-suggestions");
    expect(costbookSlug.status).toBe(200);
    expect(costbookSlug.body.params.templateId).toBe("site-excavation");

    const item = await request(app).get("/t/costbook/abc/catalog/items/ABC-123");
    expect(item.status).toBe(200);
    expect(item.body.params.itemNumber).toBe("ABC-123");

    const storedItem = await request(app).get("/t/costbook-stored/abc/stored-catalog/items/AB.123");
    expect(storedItem.status).toBe(200);
    expect(storedItem.body.params.itemNumber).toBe("AB.123");

    const asset = await request(app).get("/t/settings/assets/logo");
    expect(asset.status).toBe(200);
    expect(asset.body.params.assetKey).toBe("logo");
  });
});
