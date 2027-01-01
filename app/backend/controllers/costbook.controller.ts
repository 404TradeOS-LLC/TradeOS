import { Request, Response } from "express";
import { z } from "zod";
import { CostbookService } from "../../modules/costbook";
import { RegionalSupplierEvidenceService } from "../../modules/regional-supplier-evidence/service";
import { getSandboxAbcCatalogClient, isCatalogEnabled } from "../../modules/supplier-integration/abcCatalog";
import {
  AbcCustomerEligibilityError,
  AbcStoredCatalogDisabledError,
  AbcStoredCatalogNotFoundError,
  AbcStoredCatalogUnavailableError,
  getStoredCatalogService,
} from "../../modules/supplier-integration/abcStoredCatalog";
import { requireAuthContext, requirePermissions } from "../requestContext";
import { runWithSessionActor } from "../../db/requestSession";
import { catalogBooleanQuery, catalogQuerySchema, parseCatalogQuery } from "../../modules/shared/catalog-query";

const service = new CostbookService();
const regionalSupplierEvidenceService = new RegionalSupplierEvidenceService();

const idParamSchema = z.object({ id: z.guid() });
const abcItemParamsSchema = z.object({ itemNumber: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/) });

// Stored-catalog detail takes the opaque item number exactly as stored
// search returns it and the catalog importer accepts it (nonblank, e.g.
// `AB.123`): dots and other non-separator characters are valid here.
// The stored bound is 81 characters — the sandbox API's 80-character
// bound does not apply to stored item numbers. The sandbox schema above
// stays unchanged.
export const abcStoredItemParamsSchema = z.object({ itemNumber: z.string().trim().min(1).max(81) });
const abcCatalogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().min(1).max(120).optional(),
  searchBy: z.enum(["itemDescription", "itemNumber"]).optional(),
  familyId: z.string().trim().min(1).max(120).optional(),
}).strict();

const abcHierarchyQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
}).strict();

const abcAvailabilityQuerySchema = z.object({
  branchNumber: z.string().regex(/^[0-9]{1,6}$/).optional(),
}).strict();

const maxUnitCost = 99_999_999.9999;

const requiredNumberSchema = z.preprocess(
  rejectBlankNumericInput,
  z.coerce.number().finite().nonnegative().max(maxUnitCost)
);
const requiredLaborMoneySchema = z.preprocess(
  rejectBlankNumericInput,
  z.coerce.number().finite().nonnegative().max(99_999_999.99).refine((value) => hasAtMostDecimalPlaces(value, 2), {
    message: "Number must fit the database precision",
  })
);
const optionalPercentSchema = z.preprocess(
  rejectBlankNumericInput,
  z.coerce.number().finite().min(0).max(100).optional()
);

const materialSchema = z.object({
  sku: z.string().trim().max(80).nullable().optional(),
  name: z.string().trim().min(1).max(200),
  unitOfMeasure: z.string().trim().min(1).max(40),
  unitCost: requiredNumberSchema,
  wasteFactorPct: optionalPercentSchema,
  supplierId: z.guid().nullable().optional(),
  omniclass23: z.string().trim().min(1).max(80).nullable().optional(),
  unspsc: z.string().trim().regex(/^\d{8}$/, "unspsc must be an 8-digit commodity code").nullable().optional(),
}).strict();

const materialUpdateSchema = materialSchema.partial().extend({ isActive: z.boolean().optional() }).refine(
  (value) => Object.keys(value).length > 0,
  { message: "At least one material field is required" }
);

const laborRateSchema = z.object({
  role: z.string().trim().min(1).max(120),
  description: z.string().trim().max(240).nullable().optional(),
  hourlyCost: requiredLaborMoneySchema,
  billRate: requiredLaborMoneySchema,
  active: z.boolean().optional(),
}).strict();

const laborRateUpdateSchema = laborRateSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: "At least one labor-rate field is required",
});

const equipmentMoneySchema = z.preprocess(
  rejectBlankNumericInput,
  z.coerce.number().finite().nonnegative().max(99_999_999.99).refine((value) => hasAtMostDecimalPlaces(value, 2), {
    message: "Number must fit the database precision",
  })
);
const optionalEquipmentMoneyUpdateSchema = z.preprocess(
  rejectInvalidOptionalNumericInput,
  z.coerce.number().finite().nonnegative().max(99_999_999.99).refine((value) => hasAtMostDecimalPlaces(value, 2), {
    message: "Number must fit the database precision",
  }).optional()
);
const equipmentDailyRateUpdateSchema = z.preprocess(
  normalizeOptionalDailyRateUpdate,
  z.coerce.number().finite().nonnegative().max(99_999_999.99).refine((value) => hasAtMostDecimalPlaces(value, 2), {
    message: "Number must fit the database precision",
  }).nullable().optional()
);
const equipmentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  ownershipCostPerHour: equipmentMoneySchema,
  operatingCostPerHour: equipmentMoneySchema,
  dailyRate: z.preprocess(
    rejectBlankNumericInput,
    z.coerce.number().finite().nonnegative().max(99_999_999.99).refine((value) => hasAtMostDecimalPlaces(value, 2), {
      message: "Number must fit the database precision",
    }).nullable().optional()
  ),
}).strict();
const equipmentUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  ownershipCostPerHour: optionalEquipmentMoneyUpdateSchema,
  operatingCostPerHour: optionalEquipmentMoneyUpdateSchema,
  dailyRate: equipmentDailyRateUpdateSchema,
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "At least one equipment field is required",
});

const regionalSupplierProductSchema = z.object({
  supplierProductKey: z.string().trim().min(1).max(200),
  sku: z.string().trim().max(120).nullable().optional(),
  manufacturerPartNumber: z.string().trim().max(160).nullable().optional(),
  omniclass23: z.string().trim().min(1).max(80).nullable().optional(),
  unspsc: z.string().trim().regex(/^\d{8}$/, "unspsc must be an 8-digit commodity code").nullable().optional(),
  name: z.string().trim().min(1).max(400),
  description: z.string().trim().max(4000).nullable().optional(),
  packageDescription: z.string().trim().max(4000).nullable().optional(),
  purchaseUnit: z.string().trim().max(80).nullable().optional(),
  packageQuantity: z.number().finite().positive().nullable().optional(),
  productUrl: z.string().url().max(2000).nullable().optional(),
  canonicalMaterialKey: z.string().trim().max(200).nullable().optional(),
  materialId: z.guid().nullable().optional(),
  availabilityStatus: z.enum(["available", "unavailable", "unknown"]).optional(),
  isActive: z.boolean().optional(),
  sourceFile: z.string().trim().max(500).nullable().optional(),
}).strict();

export const regionalSupplierObservationSchema = z.object({
  observationKey: z.string().trim().min(1).max(240),
  supplierProductKey: z.string().trim().min(1).max(200),
  marketCode: z.string().trim().max(120).nullable().optional(),
  storeName: z.string().trim().max(240).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  state: z.string().trim().max(80).nullable().optional(),
  postalCode: z.string().trim().max(24).nullable().optional(),
  observedAt: z.coerce.date(),
  sourceUrl: z.string().url().max(2000).nullable().optional(),
  sourceFile: z.string().trim().max(500).nullable().optional(),
  sourceRow: z.number().int().positive().nullable().optional(),
  currency: z.string().trim().length(3).optional(),
  priceStatus: z.enum(["priced", "unavailable", "not-listed", "needs-review"]),
  regularPrice: z.number().finite().nonnegative().nullable().optional(),
  salePrice: z.number().finite().nonnegative().nullable().optional(),
  rebatePrice: z.number().finite().nonnegative().nullable().optional(),
  effectivePrice: z.number().finite().nonnegative().nullable().optional(),
  purchaseUnit: z.string().trim().max(80).nullable().optional(),
  packageQuantity: z.number().finite().positive().nullable().optional(),
  normalizedUnitPrice: z.number().finite().nonnegative().nullable().optional(),
  normalizedUnit: z.string().trim().max(80).nullable().optional(),
  eligibilityReason: z.string().trim().max(1000).nullable().optional(),
  sourceConfidence: z.enum(["low", "medium", "high"]).nullable().optional(),
}).strict().superRefine((observation, ctx) => {
  // A rebate is a discount amount, never a purchase price: no pricing
  // path prices from rebatePrice, so a rebate-only row cannot be
  // "priced" — it would claim a price the read path can never show.
  if (
    observation.priceStatus === "priced" &&
    observation.regularPrice == null &&
    observation.salePrice == null &&
    observation.effectivePrice == null &&
    observation.normalizedUnitPrice == null
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Priced observations require at least one price value",
    });
  }
});

const regionalSupplierEvidenceImportSchema = z.object({
  supplierId: z.guid(),
  sourceFile: z.string().trim().max(500).nullable().optional(),
  products: z.array(regionalSupplierProductSchema).min(1).max(2500),
  observations: z.array(regionalSupplierObservationSchema).min(1).max(2500),
}).strict();

const regionalSupplierCanonicalMatchReviewSchema = z.object({
  canonicalMaterialKey: z.string().trim().min(1).max(240),
}).strict();

const regionalSupplierEvidenceListQuerySchema = z.object({
  supplierId: z.guid().optional(),
  priceStatus: z.enum(["priced", "unavailable", "not-listed", "needs-review"]).optional(),
  q: z.string().trim().max(200).optional(),
  cursor: z.guid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict();

const materialsListQuerySchema = catalogQuerySchema.extend({ supplierId: z.guid().optional(), active: catalogBooleanQuery.optional() }).strict();

/** Maps stored-catalog service errors to HTTP responses. Returns false for errors the central handler must see. */
function sendStoredCatalogError(res: Response, error: unknown): boolean {
  if (error instanceof AbcStoredCatalogDisabledError) {
    res.status(503).json({ error: "abc_stored_catalog_disabled", message: "ABC stored catalog reads are not enabled" });
    return true;
  }
  if (error instanceof AbcStoredCatalogUnavailableError) {
    res.status(503).json({ error: "abc_stored_catalog_unavailable", message: "ABC stored catalog is unavailable", retryable: true });
    return true;
  }
  if (error instanceof AbcCustomerEligibilityError) {
    res.status(403).json({ error: "abc_customer_eligibility_required", message: "This workspace is not an ABC customer workspace" });
    return true;
  }
  if (error instanceof AbcStoredCatalogNotFoundError) {
    res.status(404).json({ error: "abc_stored_catalog_item_not_found", message: "ABC stored catalog item not found" });
    return true;
  }
  return false;
}
const laborListQuerySchema = catalogQuerySchema.extend({ active: catalogBooleanQuery.optional(), trade: z.string().trim().max(120).optional() }).strict();
const equipmentListQuerySchema = catalogQuerySchema.strict();
const divisionsListQuerySchema = catalogQuerySchema.extend({ active: catalogBooleanQuery.optional() }).strict();
const categoriesListQuerySchema = catalogQuerySchema.extend({ divisionId: z.guid().optional(), active: catalogBooleanQuery.optional() }).strict();
const subcategoriesListQuerySchema = catalogQuerySchema.extend({ categoryId: z.guid().optional(), active: catalogBooleanQuery.optional() }).strict();

const divisionSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  sortOrder: z.coerce.number().int().min(0).optional(),
}).strict();

const divisionUpdateSchema = divisionSchema.partial().extend({ isActive: z.boolean().optional() }).refine(
  (value) => Object.keys(value).length > 0,
  { message: "At least one division field is required" }
);

const categorySchema = z.object({
  divisionId: z.guid(),
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  sortOrder: z.coerce.number().int().min(0).optional(),
}).strict();

const categoryUpdateSchema = categorySchema.omit({ divisionId: true }).partial().extend({ isActive: z.boolean().optional() }).refine(
  (value) => Object.keys(value).length > 0,
  { message: "At least one category field is required" }
);

const subcategorySchema = z.object({
  categoryId: z.guid(),
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  sortOrder: z.coerce.number().int().min(0).optional(),
}).strict();

const subcategoryUpdateSchema = subcategorySchema.omit({ categoryId: true }).partial().extend({ isActive: z.boolean().optional() }).refine(
  (value) => Object.keys(value).length > 0,
  { message: "At least one subcategory field is required" }
);

export const costbookController = {
  async abcCatalogItem(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    res.setHeader("Cache-Control", "no-store");
    if (!isCatalogEnabled()) {
      res.status(503).json({ error: "abc_catalog_browse_disabled", message: "ABC sandbox catalog browsing is not enabled" });
      return;
    }
    const client = getSandboxAbcCatalogClient();
    if (!client) {
      res.status(503).json({ error: "abc_catalog_credentials_missing", message: "ABC sandbox catalog credentials are not configured" });
      return;
    }
    const { itemNumber } = abcItemParamsSchema.parse(req.params);
    res.json(await client.getItem(itemNumber));
  },

  async abcCatalogAvailability(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    res.setHeader("Cache-Control", "no-store");
    if (!isCatalogEnabled()) {
      res.status(503).json({ error: "abc_catalog_browse_disabled", message: "ABC sandbox catalog browsing is not enabled" });
      return;
    }
    const client = getSandboxAbcCatalogClient();
    if (!client) {
      res.status(503).json({ error: "abc_catalog_credentials_missing", message: "ABC sandbox catalog credentials are not configured" });
      return;
    }
    const { itemNumber } = abcItemParamsSchema.parse(req.params);
    const { branchNumber } = abcAvailabilityQuerySchema.parse(req.query);
    res.json(await client.getItemAvailability(itemNumber, branchNumber));
  },

  async abcCatalogHierarchy(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    res.setHeader("Cache-Control", "no-store");
    if (!isCatalogEnabled()) {
      res.status(503).json({ error: "abc_catalog_browse_disabled", message: "ABC sandbox catalog browsing is not enabled" });
      return;
    }
    const client = getSandboxAbcCatalogClient();
    if (!client) {
      res.status(503).json({ error: "abc_catalog_credentials_missing", message: "ABC sandbox catalog credentials are not configured" });
      return;
    }
    const { page, limit } = abcHierarchyQuerySchema.parse(req.query);
    res.json(await client.listHierarchy(page, limit));
  },

  async abcCatalog(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    res.setHeader("Cache-Control", "no-store");
    if (!isCatalogEnabled()) {
      res.status(503).json({ error: "abc_catalog_browse_disabled", message: "ABC sandbox catalog browsing is not enabled" });
      return;
    }
    const client = getSandboxAbcCatalogClient();
    if (!client) {
      res.status(503).json({ error: "abc_catalog_credentials_missing", message: "ABC sandbox catalog credentials are not configured" });
      return;
    }
    const query = abcCatalogQuerySchema.parse(req.query);
    res.json(await client.list({
      pageNumber: query.page,
      itemsPerPage: query.limit,
      q: query.q,
      searchBy: query.searchBy,
      familyId: query.familyId,
    }));
  },

  /**
   * Stored-catalog reads (issue #735, design
   * docs/architecture/ABC_CATALOG_LAYERBASE_DESIGN.md §2). Same
   * costbook.read gate as the sandbox browse, plus the mutual-ABC-customer
   * eligibility gate inside the service. The staging-only switch and the
   * reader URL live in the service: disabled or unconfigured deployments
   * fail closed with a retryable 503, never an empty page.
   *
   * These routes run before databaseSession (see costbookStoredCatalogRouter):
   * the Layerbase wait must not hold the request-scoped Supabase
   * transaction. Establish the validated session actor — from requireAuth,
   * never from the request body — for this request's async context; the
   * pricing store opens its own short RLS sessions for eligibility
   * (before the Layerbase read) and enrichment (after it).
   */
  async abcStoredCatalog(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    res.setHeader("Cache-Control", "no-store");
    const query = abcCatalogQuerySchema.parse(req.query);
    try {
      res.json(await runWithSessionActor(auth, () => getStoredCatalogService().search(auth.orgId, {
        pageNumber: query.page,
        itemsPerPage: query.limit,
        q: query.q,
        searchBy: query.searchBy,
        familyId: query.familyId,
      })));
    } catch (error) {
      if (sendStoredCatalogError(res, error)) return;
      throw error;
    }
  },

  async abcStoredCatalogItem(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    res.setHeader("Cache-Control", "no-store");
    const { itemNumber } = abcStoredItemParamsSchema.parse(req.params);
    try {
      res.json(await runWithSessionActor(auth, () => getStoredCatalogService().getItem(auth.orgId, itemNumber)));
    } catch (error) {
      if (sendStoredCatalogError(res, error)) return;
      throw error;
    }
  },

  async abcStoredCatalogHierarchy(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    res.setHeader("Cache-Control", "no-store");
    const { page, limit } = abcHierarchyQuerySchema.parse(req.query);
    try {
      res.json(await runWithSessionActor(auth, () => getStoredCatalogService().listHierarchy(auth.orgId, page, limit)));
    } catch (error) {
      if (sendStoredCatalogError(res, error)) return;
      throw error;
    }
  },

  async listRegionalSupplierEvidence(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const filters = regionalSupplierEvidenceListQuerySchema.parse(req.query);
    res.json(await regionalSupplierEvidenceService.list(auth.orgId, filters));
  },
  async regionalSupplierEvidenceSummary(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    res.json(await regionalSupplierEvidenceService.summary(auth.orgId));
  },
  async previewRegionalSupplierCanonicalMatch(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await regionalSupplierEvidenceService.previewCanonicalMatch(auth.orgId, id));
  },
  async reviewRegionalSupplierCanonicalMatch(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.manage"]);
    const { id } = idParamSchema.parse(req.params);
    const input = regionalSupplierCanonicalMatchReviewSchema.parse(req.body);
    res.json(await regionalSupplierEvidenceService.reviewCanonicalMatch(auth.orgId, auth.userId, id, input.canonicalMaterialKey));
  },
  async importRegionalSupplierEvidence(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.manage"]);
    const input = regionalSupplierEvidenceImportSchema.parse(req.body);
    // Mounted before databaseSession (audit SEC-3): establish the
    // validated actor so ingest's own RLS transaction carries the
    // session variables.
    const result = await runWithSessionActor(auth, () =>
      regionalSupplierEvidenceService.ingest({ ...input, orgId: auth.orgId }),
    );
    res.status(201).json(result);
  },

  async workspace(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    res.json(await service.getWorkspace(requireAuthContext(req)));
  },
  async listMaterials(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const parsed = materialsListQuerySchema.parse(req.query);
    res.json(await service.listMaterialsPage(auth.orgId, toCatalogQuery(parsed, "name", ["name", "createdAt", "updatedAt"], { supplierId: parsed.supplierId, active: parsed.active })));
  },
  async getMaterial(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await service.getMaterial(auth, id));
  },
  async createMaterial(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    res.status(201).json(await service.createMaterial(auth, materialSchema.parse(req.body)));
  },
  async listEquipment(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const parsed = equipmentListQuerySchema.parse(req.query);
    res.json(await service.listEquipmentPage(auth.orgId, toCatalogQuery(parsed, "name", ["name", "createdAt", "updatedAt"], {})));
  },
  async getEquipment(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await service.getEquipment(auth, id));
  },
  async createEquipment(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    res.status(201).json(await service.createEquipment(auth, equipmentSchema.parse(req.body)));
  },
  async updateEquipment(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await service.updateEquipment(auth, id, equipmentUpdateSchema.parse(req.body)));
  },
  async removeEquipment(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.manage"]);
    const { id } = idParamSchema.parse(req.params);
    await service.removeEquipment(auth, id);
    res.status(204).send();
  },
  async listLaborRates(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const parsed = laborListQuerySchema.parse(req.query);
    res.json(await service.listLaborRatesPage(auth.orgId, toCatalogQuery(parsed, "role", ["role", "createdAt", "updatedAt"], { active: parsed.active, trade: parsed.trade })));
  },
  async getLaborRate(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await service.getLaborRate(auth, id));
  },
  async createLaborRate(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    res.status(201).json(await service.createLaborRate(auth, laborRateSchema.parse(req.body)));
  },
  async updateLaborRate(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await service.updateLaborRate(auth, id, laborRateUpdateSchema.parse(req.body)));
  },
  async removeLaborRate(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.manage"]);
    const { id } = idParamSchema.parse(req.params);
    await service.deactivateLaborRate(auth, id);
    res.status(204).send();
  },
  async updateMaterial(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    const { id } = idParamSchema.parse(req.params);
    const input = materialUpdateSchema.parse(req.body);
    if (input.isActive !== undefined) requirePermissions(req, ["costbook.manage"]);
    res.json(await service.updateMaterial(auth, id, input));
  },
  async removeMaterial(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.manage"]);
    const { id } = idParamSchema.parse(req.params);
    await service.deactivateMaterial(auth, id);
    res.status(204).send();
  },
  async listDivisions(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const parsed = divisionsListQuerySchema.parse(req.query);
    res.json(await service.listDivisionsPage(auth.orgId, toCatalogQuery(parsed, "name", ["name", "code", "sortOrder", "createdAt"], { active: parsed.active })));
  },
  async getDivision(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await service.getDivision(auth, id));
  },
  async createDivision(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    res.status(201).json(await service.createDivision(auth, divisionSchema.parse(req.body)));
  },
  async updateDivision(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    const { id } = idParamSchema.parse(req.params);
    const input = divisionUpdateSchema.parse(req.body);
    if (input.isActive !== undefined) requirePermissions(req, ["costbook.manage"]);
    res.json(await service.updateDivision(auth, id, input));
  },
  async removeDivision(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.manage"]);
    const { id } = idParamSchema.parse(req.params);
    await service.deactivateDivision(auth, id);
    res.status(204).send();
  },
  async listCategories(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const parsed = categoriesListQuerySchema.parse(req.query);
    res.json(await service.listCategoriesPage(auth.orgId, toCatalogQuery(parsed, "name", ["name", "code", "sortOrder", "createdAt"], { divisionId: parsed.divisionId, active: parsed.active })));
  },
  async getCategory(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await service.getCategory(auth, id));
  },
  async createCategory(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    res.status(201).json(await service.createCategory(auth, categorySchema.parse(req.body)));
  },
  async updateCategory(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    const { id } = idParamSchema.parse(req.params);
    const input = categoryUpdateSchema.parse(req.body);
    if (input.isActive !== undefined) requirePermissions(req, ["costbook.manage"]);
    res.json(await service.updateCategory(auth, id, input));
  },
  async removeCategory(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.manage"]);
    const { id } = idParamSchema.parse(req.params);
    await service.deactivateCategory(auth, id);
    res.status(204).send();
  },
  async listSubcategories(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const parsed = subcategoriesListQuerySchema.parse(req.query);
    res.json(await service.listSubcategoriesPage(auth.orgId, toCatalogQuery(parsed, "name", ["name", "code", "sortOrder", "createdAt"], { categoryId: parsed.categoryId, active: parsed.active })));
  },
  async getSubcategory(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const { id } = idParamSchema.parse(req.params);
    res.json(await service.getSubcategory(auth, id));
  },
  async createSubcategory(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    res.status(201).json(await service.createSubcategory(auth, subcategorySchema.parse(req.body)));
  },
  async updateSubcategory(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.write"]);
    const { id } = idParamSchema.parse(req.params);
    const input = subcategoryUpdateSchema.parse(req.body);
    if (input.isActive !== undefined) requirePermissions(req, ["costbook.manage"]);
    res.json(await service.updateSubcategory(auth, id, input));
  },
  async removeSubcategory(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.manage"]);
    const { id } = idParamSchema.parse(req.params);
    await service.deactivateSubcategory(auth, id);
    res.status(204).send();
  },
};

function toCatalogQuery(
  parsed: z.infer<typeof catalogQuerySchema>,
  defaultSort: string,
  allowedSorts: readonly string[],
  filters: Record<string, string | boolean | undefined>
) {
  return parseCatalogQuery(
    { limit: parsed.limit, cursor: parsed.cursor, q: parsed.q, sort: parsed.sort, order: parsed.order },
    { defaultSort, allowedSorts, filters }
  );
}

function rejectBlankNumericInput(value: unknown) {
  if (value === null) return undefined;
  if (typeof value === "string" && value.trim() === "") return undefined;
  return value;
}

function rejectInvalidOptionalNumericInput(value: unknown) {
  if (value === undefined) return undefined;
  if (value === null) return Number.NaN;
  if (typeof value === "string" && value.trim() === "") return Number.NaN;
  return value;
}

function normalizeOptionalDailyRateUpdate(value: unknown) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  return value;
}

function hasAtMostDecimalPlaces(value: number, places: number) {
  const factor = 10 ** places;
  return Math.abs(value * factor - Math.round(value * factor)) < 1e-8;
}
