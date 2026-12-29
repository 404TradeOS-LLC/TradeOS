import { Request, Response } from "express";
import { z } from "zod";
import { KnowledgeRuntimeService } from "../../modules/knowledge-runtime/service";
import {
  getDocumentPassageById,
  searchDocuments,
  type DocumentAuthorityKind,
} from "../../modules/knowledge-runtime/documentSearch";
import { getKnowledgeDocumentStats } from "../../modules/knowledge-runtime/documentStats";
import { requirePermissions } from "../requestContext";

const service = new KnowledgeRuntimeService();

const searchSchema = z.object({
  q: z.string().optional().default(""),
  type: z.enum(["assembly", "costItem", "all"]).optional().default("all"),
  trade: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(25).optional().default(10),
});

const matchScopeSchema = z.object({
  scopeText: z.string().trim().min(1, "scopeText is required"),
  limit: z.coerce.number().int().min(1).max(10).optional().default(5),
});

/**
 * AIE-011 document search input (§6). `q` is required and bounded;
 * `includeHistorical` is the explicit research intent that admits
 * superseded editions. `asOf` is an ISO date the authority must
 * cover. Filters are server-side only — an explicit research filter
 * can never confer access the caller does not already have.
 */
const documentSearchSchema = z.object({
  q: z.string().trim().min(1, "q is required").max(500),
  trade: z.string().trim().max(100).optional(),
  authorityKind: z
    .enum(["regulation", "amendment", "ordinance", "agency-guidance", "manufacturer-guidance", "other"])
    .optional(),
  jurisdiction: z.string().trim().max(100).optional(),
  edition: z.string().trim().max(100).optional(),
  product: z.string().trim().max(100).optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "asOf must be an ISO date (YYYY-MM-DD)").optional(),
  includeHistorical: z
    .string()
    .optional()
    // z.coerce.boolean() would read "false" as true (Boolean("false")
    // is true); only the literal string "true" opts in.
    .transform((value) => value === "true"),
  limit: z.coerce.number().int().min(1).max(25).optional().default(10),
  cursor: z.string().trim().max(500).optional(),
});

const documentCitationSchema = z.object({
  passageId: z.string().trim().uuid("passageId must be a UUID"),
});

export const knowledgeRuntimeController = {
  async stats(_req: Request, res: Response) {
    res.json(service.getStats());
  },

  async trades(_req: Request, res: Response) {
    res.json(service.listTrades());
  },

  async search(req: Request, res: Response) {
    const { q, type, trade, limit } = searchSchema.parse(req.query);
    res.json(service.search({ query: q, type, trade, limit }));
  },

  async searchAssemblies(req: Request, res: Response) {
    const { q, trade, limit } = searchSchema.parse({ ...req.query, type: "assembly" });
    res.json(service.searchAssemblies(q, limit, trade));
  },

  async searchCostItems(req: Request, res: Response) {
    const { q, trade, limit } = searchSchema.parse({ ...req.query, type: "costItem" });
    res.json(service.searchCostItems(q, limit, trade));
  },

  async match(req: Request, res: Response) {
    const { scopeText, limit } = matchScopeSchema.parse(req.body ?? {});
    res.json(service.matchScope(scopeText, limit));
  },

  async matchScope(req: Request, res: Response) {
    const { scopeText, limit } = matchScopeSchema.parse(req.body ?? {});
    res.json(service.matchScope(scopeText, limit));
  },

  /**
   * AIE-011 §6 — GET /api/v1/knowledge/documents/search.
   * Guarded by `costbook.read` explicitly, independent of the legacy
   * search above, which has no permission check. The router mounts
   * under /api/v1 behind requireAuth + databaseSession; the
   * request-scoped session applies the runtime RLS policy, and the
   * service re-checks admission in-process.
   */
  /**
   * GET /api/v1/knowledge/documents/stats — read-only live counts
   * for the Settings Knowledge Engine panel. Same `costbook.read`
   * guard as document search; aggregate-only (no passage content),
   * and withdrawn/unapproved rows stay invisible under RLS, so the
   * payload states that scope instead of reporting a false zero.
   */
  async documentStats(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    res.json(await getKnowledgeDocumentStats());
  },

  async searchDocuments(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    const parsed = documentSearchSchema.parse(req.query);
    const page = await searchDocuments({
      query: parsed.q,
      trade: parsed.trade,
      authorityKind: parsed.authorityKind as DocumentAuthorityKind | undefined,
      jurisdiction: parsed.jurisdiction,
      edition: parsed.edition,
      product: parsed.product,
      asOf: parsed.asOf,
      includeHistorical: parsed.includeHistorical,
      limit: parsed.limit,
      cursor: parsed.cursor,
    });
    res.json(page);
  },

  /**
   * AIE-011 §5 — GET /api/v1/knowledge/documents/:passageId.
   * Citation detail: the server resolves citation display metadata
   * for one passage. Returns 404 when the passage is invisible
   * (withdrawn, unapproved, or nonexistent) — the same answer for
   * all three, so the endpoint never confirms a hidden row exists.
   */
  async getDocumentCitation(req: Request, res: Response) {
    requirePermissions(req, ["costbook.read"]);
    const { passageId } = documentCitationSchema.parse(req.params);
    const row = await getDocumentPassageById(passageId);
    if (!row || row.reviewState !== "approved" || row.publicationState === "withdrawn") {
      res.status(404).json({ error: "Document passage not found" });
      return;
    }
    res.json({
      passageId: row.passageId,
      documentId: row.documentId,
      revisionId: row.revisionId,
      passageOrdinal: row.passageOrdinal,
      title: row.title,
      publisher: row.publisher,
      canonicalUrl: row.canonicalUrl,
      sourceLocator: row.sourceLocator,
      snippet: row.bodyText.length <= 300 ? row.bodyText : `${row.bodyText.slice(0, 299)}…`,
      edition: row.edition,
      authorityKind: row.authorityKind,
      jurisdictionKey: row.jurisdictionKey,
      applicabilityTags: row.applicabilityTags,
      tradeTags: row.tradeTags,
      productKeys: row.productKeys,
      publishedOn: row.publishedOn,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      supersededByRevisionId: row.supersededByRevisionId,
    });
  },
};
