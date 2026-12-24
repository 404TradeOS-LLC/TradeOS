import { Request, Response } from "express";
import { z } from "zod";
import { CostDatabaseService } from "../../modules/cost-database/service";
import { nextFanoutPoolClient } from "../../db/client";
import { runInDatabaseTransaction, runWithSessionActor } from "../../db/requestSession";
import { parsePositiveNumber, requireOrgId, requirePermissions } from "../requestContext";
import { catalogBooleanQuery, catalogQuerySchema, parseCatalogQuery } from "../../modules/shared/catalog-query";

const service = new CostDatabaseService();

const createCostItemSchema = z.object({
  subcategoryId: z.guid(),
  code: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  unitOfMeasure: z.string().trim().min(1).max(40),
  productionRate: z.number().finite().positive().max(99_999_999.9999).optional(),
  laborRateId: z.guid().optional(),
  materialId: z.guid().optional(),
  equipmentId: z.guid().optional(),
  subcontractorId: z.guid().optional(),
  notes: z.string().trim().max(2000).optional(),
}).strict();

const updateCostItemSchema = z.object({
  code: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  unitOfMeasure: z.string().trim().min(1).max(40).optional(),
  productionRate: z.number().finite().positive().max(99_999_999.9999).nullable().optional(),
  laborRateId: z.guid().nullable().optional(),
  materialId: z.guid().nullable().optional(),
  equipmentId: z.guid().nullable().optional(),
  subcontractorId: z.guid().nullable().optional(),
  notes: z.string().trim().max(2000).optional(),
  isActive: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "At least one cost-item field is required",
});

const listQuerySchema = catalogQuerySchema.extend({
  active: catalogBooleanQuery.optional(),
  subcategoryId: z.guid().optional(),
  componentType: z.enum(["labor", "material", "equipment", "subcontractor", "none"]).optional(),
}).strict();

export const costDatabaseController = {
  async list(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    const parsed = listQuerySchema.parse(req.query);
    const query = parseCatalogQuery(
      { limit: parsed.limit, cursor: parsed.cursor, q: parsed.q, sort: parsed.sort, order: parsed.order },
      {
        defaultSort: "code",
        allowedSorts: ["code", "name", "createdAt", "updatedAt"],
        filters: { active: parsed.active, subcategoryId: parsed.subcategoryId, componentType: parsed.componentType },
      }
    );
    res.json(await service.listPage(query, requireOrgId(req)));
  },

  async listDivisions(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    const divisions = await service.listDivisions(requireOrgId(req));
    res.json(divisions);
  },

  async createDivision(req: Request, res: Response) {
    requirePermissions(req, ["costbook.write"]);
    const schema = z.object({ code: z.string().min(1), name: z.string().min(1), sortOrder: z.coerce.number().int().min(0).optional() });
    const division = await service.createDivision({ ...schema.parse(req.body), orgId: requireOrgId(req) });
    res.status(201).json(division);
  },

  async createCategory(req: Request, res: Response) {
    requirePermissions(req, ["costbook.write"]);
    const schema = z.object({ divisionId: z.guid(), code: z.string(), name: z.string(), sortOrder: z.number().optional() });
    const category = await service.createCategory(schema.parse(req.body));
    res.status(201).json(category);
  },

  async createSubcategory(req: Request, res: Response) {
    requirePermissions(req, ["costbook.write"]);
    const schema = z.object({ categoryId: z.guid(), code: z.string(), name: z.string(), sortOrder: z.number().optional() });
    const subcategory = await service.createSubcategory(schema.parse(req.body));
    res.status(201).json(subcategory);
  },

  async listSubcategoryCostItems(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    const items = await service.listSubcategoryCostItems(req.params.subcategoryId, requireOrgId(req));
    res.json(items);
  },

  /**
   * S094 short-transaction split (costbook-search-concurrent), following
   * the stored-catalog precedent: both search routes are mounted after
   * requireAuth but before databaseSession, so the reference-search CPU
   * and response serialization no longer hold the request-scoped RLS
   * transaction (and, on Vercel, the sole connection_limit=1 connection)
   * while concurrent searches queue behind it. The permission check is
   * unchanged (costbook.read, before any database work); the actor comes
   * only from requireAuth-validated req.auth (auth.orgId is the same org
   * requireAuth copies to req.orgId); and the one tenant-scoped read —
   * the org CostItem query — runs inside runInDatabaseTransaction, which
   * sets the identical app.user_id / app.org_id / app.role /
   * app.session_source session variables databaseSession sets, so forced
   * RLS sees exactly the same context. The reference merge is pure CPU
   * over shared vendored data and runs after that transaction commits.
   * Read-only GET: no writes, so no rollback semantics are lost by
   * leaving the request-scoped transaction.
   */
  async search(req: Request, res: Response) {
    const auth = requirePermissions(req, ["costbook.read"]);
    const query = z.string().trim().max(200).catch("").parse(req.query.q);
    const orgItems = await runWithSessionActor(auth, () =>
      // S094 round 2: the short transaction round-robins between the
      // shared pool and the dedicated fan-out pool (getFanoutClient),
      // so 10-in-flight searches run two-wide instead of queueing on
      // the shared pool's sole connection. Same session variables and
      // forced RLS on either pool; read-only GET.
      runInDatabaseTransaction(nextFanoutPoolClient(), () => service.searchOrgCostItems(query, auth.orgId))
    );
    res.json(service.withReferenceResults(orgItems, query));
  },

  async getById(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    const item = await service.getById(z.guid().parse(req.params.id), requireOrgId(req));
    res.json(item);
  },

  async create(req: Request, res: Response) {
    requirePermissions(req, ["costbook.write"]);
    const item = await service.create({ ...createCostItemSchema.parse(req.body), orgId: requireOrgId(req) });
    res.status(201).json(item);
  },

  async update(req: Request, res: Response) {
    requirePermissions(req, ["costbook.write"]);
    const input = updateCostItemSchema.parse(req.body);
    if (input.isActive !== undefined) requirePermissions(req, ["costbook.manage"]);
    const item = await service.update(z.guid().parse(req.params.id), input, requireOrgId(req));
    res.json(item);
  },

  async remove(req: Request, res: Response) {
    requirePermissions(req, ["costbook.manage"]);
    await service.delete(z.guid().parse(req.params.id), requireOrgId(req));
    res.status(204).send();
  },

  async getUnitCost(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    const quantity = parsePositiveNumber(req.query.quantity, 1);
    const regionId = req.query.regionId === undefined ? undefined : z.guid().parse(req.query.regionId);
    const breakdown = await service.getUnitCost(z.guid().parse(req.params.id), quantity, regionId, requireOrgId(req));
    res.json(breakdown);
  },

  async bulkImport(req: Request, res: Response) {
    requirePermissions(req, ["costbook.write"]);
    const schema = z.object({ rows: z.array(createCostItemSchema) }).strict();
    const { rows } = schema.parse(req.body);
    const result = await service.bulkImport(requireOrgId(req), rows);
    res.json(result);
  },
};
