import express, { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { SharedSupplierCronRateLimitStore } from "./supplierCronRateLimitStore";
import { isCatalogEnabled } from "../../modules/supplier-integration/abcCatalog";
import { costbookController as ctrl } from "../controllers/costbook.controller";
import { costbookCodesController } from "../controllers/costbookCodes.controller";
import { codesPermitTasksController as permitTasksCtrl } from "../controllers/costbookCodesPermitTasks.controller";
import { codesFeeReviewsController as feeReviewsCtrl } from "../controllers/costbookCodesFeeReviews.controller";
import { costbookPricingController as pricingCtrl } from "../controllers/costbookPricing.controller";
import { costDatabaseController as costItemCtrl } from "../controllers/costDatabase.controller";
import { assembliesDatabaseController as assemblyCtrl } from "../controllers/assembliesDatabase.controller";
import { costbookCandidatesController as candidateCtrl } from "../controllers/costbookCandidates.controller";
import { costbookCompositeBenchmarksController as compositeBenchmarkCtrl } from "../controllers/costbookCompositeBenchmarks.controller";
import { asyncHandler } from "../middleware/asyncHandler";
import { requirePermissions } from "../requestContext";
import { davisBaconController as davisBaconCtrl } from "../controllers/davisBacon.controller";
import { costbookCodesJurisdictionController as codesJurisdictionCtrl } from "../controllers/costbookCodesJurisdiction.controller";
import { costbookCodesIngestionController as codesIngestionCtrl } from "../controllers/costbookCodesIngestion.controller";

// Same UUID path-param gate as jobs/expenses/crew-groups/invoices/proposals
// routes (#1427): a malformed ID (e.g. /undefined) is a client error —
// reject with the central Zod 400 before it reaches Prisma's UUID column
// and falls through to a generic 500.
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

// :templateId is a starter-catalog slug and :itemNumber is an opaque ABC
// item number, neither is a UUID, so they are intentionally not gated.
export const costbookRouter = Router();
costbookRouter.param("taskId", uuidPathParam);
costbookRouter.param("feeReviewId", uuidPathParam);
costbookRouter.param("estimateId", uuidPathParam);
costbookRouter.param("id", uuidPathParam);
costbookRouter.param("itemId", uuidPathParam);

/**
 * Ingest-only router, mounted in server.ts after requireAuth but BEFORE
 * databaseSession (same pattern as recoverableInvoiceCreateRouter): the
 * official-source fetch must complete before any database transaction
 * opens and without holding a pooled connection. The handler is still
 * JWT-authenticated and permission-gated (costbook.manage); the store
 * opens its own transaction for the persist phase and satisfies the
 * ingestion RLS write gate with the transaction-local
 * app.codes_ingestion flag.
 */
export const costbookCodesIngestionRouter = Router();
costbookCodesIngestionRouter.post("/codes/sources/ingest", asyncHandler(codesIngestionCtrl.ingest));

/**
 * Stored-catalog reads (issue #735), mounted in server.ts after requireAuth
 * but BEFORE databaseSession (same pattern as costbookCodesIngestionRouter
 * and athenaChatRouter): the Layerbase wait must complete without holding
 * a pooled Supabase connection. The handlers are still JWT-authenticated
 * and permission-gated (costbook.read); the controller establishes the
 * validated session actor and the pricing store opens its own short
 * org-scoped RLS sessions for eligibility (before the Layerbase read)
 * and enrichment (after it). The 1-connection Layerbase pool is the
 * throttle, so no shared rate limiter here.
 */
export const costbookStoredCatalogRouter = Router();
costbookStoredCatalogRouter.get("/abc/stored-catalog", asyncHandler(ctrl.abcStoredCatalog));
costbookStoredCatalogRouter.get("/abc/stored-catalog/items/:itemNumber", asyncHandler(ctrl.abcStoredCatalogItem));
costbookStoredCatalogRouter.get("/abc/stored-catalog/hierarchy", asyncHandler(ctrl.abcStoredCatalogHierarchy));

/**
 * Cost-item search (S094, costbook-search-concurrent), mounted in
 * server.ts after requireAuth but BEFORE databaseSession (same pattern as
 * costbookStoredCatalogRouter above): the reference-search CPU and
 * response serialization must not hold the request-scoped RLS transaction
 * (and its pool connection) while concurrent searches queue. The handler
 * is still JWT-authenticated and permission-gated (costbook.read); the
 * controller establishes the validated session actor and runs the one
 * org-scoped query in its own short RLS transaction, then merges the
 * shared reference rows after it commits. Do not move this route back
 * into costbookRouter.
 */
export const costbookCostItemSearchRouter = Router();
costbookCostItemSearchRouter.get("/cost-items/search", asyncHandler(costItemCtrl.search));

/**
 * Regional-supplier evidence import (audit SEC-3): the only route with
 * a 48 MB JSON allowance. Mounted in server.ts after requireAuth but
 * BEFORE databaseSession so the large body is buffered/parsed only for
 * an authenticated costbook.manage caller and without holding a pooled
 * connection across the upload. The controller establishes the
 * validated session actor; ingest opens its own RLS transaction.
 */
export const costbookSupplierEvidenceImportRouter = Router();
costbookSupplierEvidenceImportRouter.post(
  "/supplier-evidence/import",
  (_req: Request, _res: Response, next: NextFunction) => {
    try {
      requirePermissions(_req, ["costbook.manage"]);
      next();
    } catch (error) {
      next(error);
    }
  },
  express.json({ limit: process.env.API_JSON_BODY_LIMIT ?? "48mb" }),
  asyncHandler(ctrl.importRegionalSupplierEvidence),
);

costbookRouter.get("/workspace", asyncHandler(ctrl.workspace));
// Advisory official references only: no pricing, permit approval or parcel determination.
costbookRouter.get("/codes", asyncHandler(costbookCodesController.list));
// Permit/inspection execution (#946 TODO 5): explicit statuses only, no
// auto-submit, no estimate mutation. Fee reviews are price-neutral by
// construction; see app/modules/costbook/codes/feeReviews.service.ts.
costbookRouter.get("/codes/permit-tasks", asyncHandler(permitTasksCtrl.list));
costbookRouter.post("/codes/permit-tasks", asyncHandler(permitTasksCtrl.create));
costbookRouter.get("/codes/permit-tasks/:taskId", asyncHandler(permitTasksCtrl.getById));
costbookRouter.patch("/codes/permit-tasks/:taskId", asyncHandler(permitTasksCtrl.update));
costbookRouter.post("/codes/permit-tasks/:taskId/submit", asyncHandler(permitTasksCtrl.submit));
costbookRouter.delete("/codes/permit-tasks/:taskId", asyncHandler(permitTasksCtrl.remove));
costbookRouter.get("/codes/fee-reviews", asyncHandler(feeReviewsCtrl.list));
costbookRouter.post("/codes/fee-reviews", asyncHandler(feeReviewsCtrl.create));
costbookRouter.get("/codes/fee-reviews/:feeReviewId", asyncHandler(feeReviewsCtrl.getById));
costbookRouter.post("/codes/fee-reviews/:feeReviewId/review", asyncHandler(feeReviewsCtrl.review));
costbookRouter.post("/codes/fee-reviews/:feeReviewId/select-cost-item", asyncHandler(feeReviewsCtrl.selectCostItem));
costbookRouter.delete("/codes/fee-reviews/:feeReviewId", asyncHandler(feeReviewsCtrl.remove));
// Product API browsing and details use one shared global rate-limit budget.
const abcCatalogLimiter = rateLimit({
  store: new SharedSupplierCronRateLimitStore("abc-catalog"),
  windowMs: 1000,
  limit: 2,
  keyGenerator: () => "abc-sandbox-product-read",
  skip: () => !isCatalogEnabled(),
  standardHeaders: true,
  legacyHeaders: false,
});
costbookRouter.get("/abc/catalog", abcCatalogLimiter, asyncHandler(ctrl.abcCatalog));
costbookRouter.get("/abc/catalog/items/:itemNumber", abcCatalogLimiter, asyncHandler(ctrl.abcCatalogItem));
costbookRouter.get("/abc/catalog/items/:itemNumber/availability", abcCatalogLimiter, asyncHandler(ctrl.abcCatalogAvailability));
costbookRouter.get("/abc/hierarchy", abcCatalogLimiter, asyncHandler(ctrl.abcCatalogHierarchy));
// Stored-catalog reads (issue #735): the Layerbase staging copy behind the
// staging-only switch. These routes live in costbookStoredCatalogRouter
// (mounted in server.ts BEFORE databaseSession) instead of costbookRouter:
// the Layerbase wait must not hold the request-scoped Supabase transaction
// (and its pool connection). The 1-connection pool is the throttle, so no
// shared rate limiter here. Do not move them back here.
costbookRouter.get("/supplier-evidence/summary", asyncHandler(ctrl.regionalSupplierEvidenceSummary));
costbookRouter.get("/supplier-evidence", asyncHandler(ctrl.listRegionalSupplierEvidence));
// POST /supplier-evidence/import lives in
// costbookSupplierEvidenceImportRouter (mounted in server.ts after
// requireAuth but BEFORE databaseSession): the 48 MB JSON parser must
// run only after authentication AND the costbook.manage permission
// check, never on unauthenticated traffic (audit SEC-3). Do not move
// it back here — the global parser skips this path and the dedicated
// router carries the large limit.
costbookRouter.get("/supplier-evidence/products/:id/canonical-match", asyncHandler(ctrl.previewRegionalSupplierCanonicalMatch));
costbookRouter.post("/supplier-evidence/products/:id/canonical-match", asyncHandler(ctrl.reviewRegionalSupplierCanonicalMatch));
costbookRouter.post("/pricing/preview", asyncHandler(pricingCtrl.preview));
costbookRouter.get("/pricing/resolve", asyncHandler(pricingCtrl.resolve));
costbookRouter.get("/price-history", asyncHandler(pricingCtrl.history));
costbookRouter.get("/davis-bacon/determinations", asyncHandler(davisBaconCtrl.listDeterminations));
costbookRouter.get("/davis-bacon/rates", asyncHandler(davisBaconCtrl.listRates));
costbookRouter.get("/davis-bacon/county-rates", asyncHandler(davisBaconCtrl.countyRates));

// Codes & Permits jurisdiction matching and job assessments (issue #946,
// TODO 4). Read-only matching/hints plus the tenant-scoped assessment write
// path; the matcher fails closed to needs_verification until TODO 2's
// jurisdiction records land.
costbookRouter.get("/codes/jurisdiction", asyncHandler(codesJurisdictionCtrl.getJurisdiction));
costbookRouter.get("/codes/estimates/:estimateId/hints", asyncHandler(codesJurisdictionCtrl.getEstimateHints));
costbookRouter.get("/codes/assessments", asyncHandler(codesJurisdictionCtrl.listAssessments));
costbookRouter.post("/codes/assessments", asyncHandler(codesJurisdictionCtrl.createAssessment));
costbookRouter.post("/codes/assessments/:id/sign-off", asyncHandler(codesJurisdictionCtrl.signOffAssessment));

costbookRouter.get("/cost-items", asyncHandler(costItemCtrl.list));
// GET /cost-items/search lives in costbookCostItemSearchRouter (mounted in
// server.ts BEFORE databaseSession, S094 short-transaction split) instead
// of costbookRouter. Do not move it back here.
costbookRouter.get("/cost-items/:id/unit-cost", asyncHandler(costItemCtrl.getUnitCost));
costbookRouter.get("/cost-items/:id", asyncHandler(costItemCtrl.getById));
costbookRouter.post("/cost-items", asyncHandler(costItemCtrl.create));
costbookRouter.patch("/cost-items/:id", asyncHandler(costItemCtrl.update));
costbookRouter.delete("/cost-items/:id", asyncHandler(costItemCtrl.remove));

costbookRouter.get("/assemblies", asyncHandler(assemblyCtrl.list));
costbookRouter.get("/assemblies/search", asyncHandler(assemblyCtrl.search));
costbookRouter.get("/assemblies/templates", asyncHandler(assemblyCtrl.templates));
costbookRouter.get("/assemblies/starter-catalog", asyncHandler(assemblyCtrl.starterCatalog));
costbookRouter.get("/assemblies/starter-catalog/:templateId/mapping-suggestions", asyncHandler(assemblyCtrl.mappingSuggestions));
costbookRouter.post("/assemblies/starter-catalog/install", asyncHandler(assemblyCtrl.installStarterCatalog));
costbookRouter.get("/assemblies/:id/recipe-upgrade", asyncHandler(assemblyCtrl.previewRecipeUpgrade));
costbookRouter.post("/assemblies/:id/recipe-upgrade", asyncHandler(assemblyCtrl.confirmRecipeUpgrade));
costbookRouter.get("/assemblies/:id/unit-cost", asyncHandler(assemblyCtrl.getUnitCost));
costbookRouter.get("/assemblies/:id/items", asyncHandler(assemblyCtrl.listItems));
costbookRouter.get("/assemblies/:id", asyncHandler(assemblyCtrl.getById));
costbookRouter.post("/assemblies", asyncHandler(assemblyCtrl.create));
costbookRouter.patch("/assemblies/:id", asyncHandler(assemblyCtrl.update));
costbookRouter.delete("/assemblies/:id", asyncHandler(assemblyCtrl.remove));
costbookRouter.post("/assemblies/:id/items", asyncHandler(assemblyCtrl.addItem));
costbookRouter.delete("/assemblies/:id/items/:itemId", asyncHandler(assemblyCtrl.removeItem));

costbookRouter.get("/equipment", asyncHandler(ctrl.listEquipment));
costbookRouter.get("/equipment/:id", asyncHandler(ctrl.getEquipment));
costbookRouter.post("/equipment", asyncHandler(ctrl.createEquipment));
costbookRouter.patch("/equipment/:id", asyncHandler(ctrl.updateEquipment));
costbookRouter.delete("/equipment/:id", asyncHandler(ctrl.removeEquipment));
costbookRouter.get("/labor-rates", asyncHandler(ctrl.listLaborRates));
costbookRouter.get("/labor-rates/:id", asyncHandler(ctrl.getLaborRate));
costbookRouter.post("/labor-rates", asyncHandler(ctrl.createLaborRate));
costbookRouter.patch("/labor-rates/:id", asyncHandler(ctrl.updateLaborRate));
costbookRouter.delete("/labor-rates/:id", asyncHandler(ctrl.removeLaborRate));
costbookRouter.get("/materials", asyncHandler(ctrl.listMaterials));
costbookRouter.get("/materials/:id", asyncHandler(ctrl.getMaterial));
costbookRouter.post("/materials", asyncHandler(ctrl.createMaterial));
costbookRouter.patch("/materials/:id", asyncHandler(ctrl.updateMaterial));
costbookRouter.delete("/materials/:id", asyncHandler(ctrl.removeMaterial));
costbookRouter.get("/divisions", asyncHandler(ctrl.listDivisions));
costbookRouter.get("/divisions/:id", asyncHandler(ctrl.getDivision));
costbookRouter.post("/divisions", asyncHandler(ctrl.createDivision));
costbookRouter.patch("/divisions/:id", asyncHandler(ctrl.updateDivision));
costbookRouter.delete("/divisions/:id", asyncHandler(ctrl.removeDivision));
costbookRouter.get("/categories", asyncHandler(ctrl.listCategories));
costbookRouter.get("/categories/:id", asyncHandler(ctrl.getCategory));
costbookRouter.post("/categories", asyncHandler(ctrl.createCategory));
costbookRouter.patch("/categories/:id", asyncHandler(ctrl.updateCategory));
costbookRouter.delete("/categories/:id", asyncHandler(ctrl.removeCategory));
costbookRouter.get("/subcategories", asyncHandler(ctrl.listSubcategories));
costbookRouter.get("/subcategories/:id", asyncHandler(ctrl.getSubcategory));
costbookRouter.post("/subcategories", asyncHandler(ctrl.createSubcategory));
costbookRouter.patch("/subcategories/:id", asyncHandler(ctrl.updateSubcategory));
costbookRouter.delete("/subcategories/:id", asyncHandler(ctrl.removeSubcategory));

// Composite installed-price benchmark/history ingestion. These records are
// reference evidence only and are intentionally isolated from material,
// labor, equipment, and customer bill-rate tables.
costbookRouter.post("/benchmarks/composite/import", asyncHandler(compositeBenchmarkCtrl.importRows));

// Stage 6 research-candidate review queue (see
// docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md). A candidate is
// never a production Costbook record; only /promote writes one, and only
// for a candidate a named human reviewer already approved.
costbookRouter.get("/candidates", asyncHandler(candidateCtrl.list));
costbookRouter.post("/candidates", asyncHandler(candidateCtrl.create));
// Static segments must precede "/:id" so they are not parsed as a candidate id.
costbookRouter.get("/candidates/summary", asyncHandler(candidateCtrl.summary));
costbookRouter.get("/candidates/corpus-report", asyncHandler(candidateCtrl.corpusReport));
// Stage 2/3 ingestion: normalizes one Knowledge Engine corpus item into an
// unreviewed candidate, or fails closed listing the missing source evidence.
costbookRouter.post("/candidates/from-knowledge", asyncHandler(candidateCtrl.ingestFromKnowledge));
costbookRouter.get("/candidates/:id", asyncHandler(candidateCtrl.getById));
// Read-only duplicate/price-delta analysis against this organization's catalog.
costbookRouter.get("/candidates/:id/match", asyncHandler(candidateCtrl.match));
costbookRouter.post("/candidates/:id/review", asyncHandler(candidateCtrl.review));
costbookRouter.post("/candidates/:id/promote", asyncHandler(candidateCtrl.promote));

// Governed Codes & Permits source/review pipeline (issue #946, TODO 3; see
// docs/architecture/COSTBOOK_CODES_INGESTION.md). The reference tables are
// global-read, but every write goes through the ingestion service only:
// approve/reject are the only paths to `reviewed`/`superseded`.
// POST /ingest fetches exactly one allowlisted official URL (explicit human
// trigger — no background fetch, scraper, or cron) and versions it as
// `research`. It lives in costbookCodesIngestionRouter (mounted in
// server.ts BEFORE databaseSession) instead of costbookRouter: the fetch
// must complete before any database transaction opens and without holding a
// pooled connection, and every route in costbookRouter runs inside the
// request-scoped database session. Do not move it back here.
// Static segments must precede "/:id" so they are not parsed as a source id.
costbookRouter.get("/codes/sources/review-queue", asyncHandler(codesIngestionCtrl.reviewQueue));
costbookRouter.get("/codes/sources", asyncHandler(codesIngestionCtrl.list));
costbookRouter.get("/codes/sources/:id", asyncHandler(codesIngestionCtrl.getById));
costbookRouter.post("/codes/sources/:id/approve", asyncHandler(codesIngestionCtrl.approve));
costbookRouter.post("/codes/sources/:id/reject", asyncHandler(codesIngestionCtrl.reject));
