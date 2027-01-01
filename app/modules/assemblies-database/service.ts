import { createHash } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { basePrisma, prisma } from "../../db/client";
import { getCurrentDatabaseSessionActor, runInDatabaseTransaction } from "../../db/requestSession";
import { hasAnyPermission } from "../../domain";
import { ApiError } from "../../backend/middleware/errorHandler";
import { CostDatabaseService } from "../cost-database/service";
import { round2 } from "../estimate-engine/formulas";
import { pageCatalogRows, type CatalogPage, type CatalogQuery } from "../shared/catalog-query";
import {
  AddAssemblyItemInput,
  AssemblyDTO,
  AssemblyItemDTO,
  AssemblyUnitCostResult,
  CreateAssemblyInput,
  ConfirmRecipeUpgradeInput,
  InstallCatalogAssemblyInput,
  MappingReuseResultDTO,
  SuggestCatalogMappingReuseInput,
  UpdateAssemblyInput,
} from "./types";
import {
  ASSEMBLY_CATALOG_VERSION,
  ASSEMBLY_RECIPE_HISTORY,
  assessCatalogComponentMapping,
} from "./catalog";
import {
  EXPANDED_ASSEMBLY_CATALOG,
  EXPANDED_ASSEMBLY_CATALOG_COVERAGE,
  getExpandedCatalogTemplate,
} from "./tradeosCatalogAdapter";
import { assessRecipeUpgrade } from "./recipeUpgrade";
import { suggestBulkMapping, type MappingReuseCandidate } from "./mappingReuse";
import { mergeReferenceResults, pageReferenceResults, searchAllReferenceAssemblies, searchReferenceAssemblies } from "../costbook/knowledgeReferenceSearch";

// Assemblies Database module: composes multiple cost items (and, recursively,
// other assemblies) into a single sellable unit. Pricing is never duplicated;
// assemblies reference the canonical Costbook records and resolve current unit
// cost only when a caller explicitly asks for it.
export class AssembliesDatabaseService {
  private readonly costDatabase = new CostDatabaseService();

  async list(orgId: string): Promise<AssemblyDTO[]> {
    const rows = await prisma.assembly.findMany({ where: { orgId }, orderBy: { name: "asc" } });
    return rows.map(toDTO);
  }

  async listPage(orgId: string, query: CatalogQuery): Promise<CatalogPage<AssemblyDTO>> {
    query = { ...query, scope: orgId };
    return this.pageAssemblies(query, { orgId });
  }

  async search(query: string, orgId: string, options?: { includeReference?: boolean }): Promise<AssemblyDTO[]> {
    const rows = await prisma.assembly.findMany({
      where: {
        orgId,
        isActive: true,
        OR: [{ name: { contains: query, mode: "insensitive" } }, { code: { contains: query, mode: "insensitive" } }],
      },
      orderBy: { name: "asc" },
      take: 50,
    });
    const orgAssemblies = rows.map(toDTO);
    // Beta item #5: same reference fallback as CostDatabaseService.search —
    // org assemblies first, Knowledge Engine reference assemblies fill the
    // remainder on a fresh (or thin) org. Internal matching callers pass
    // includeReference: false — they need persisted org rows only.
    if (orgAssemblies.length >= 50 || !query.trim() || options?.includeReference === false) return orgAssemblies;
    // Fetch the full page of reference candidates, not just the remaining
    // slots: name-dedup can drop up to one candidate per org row, so
    // fetching only the remainder can silently under-return when the
    // top-ranked reference duplicates an org row's name.
    return mergeReferenceResults(orgAssemblies, searchReferenceAssemblies(query, 50), 50);
  }

  /** Common starting-point assemblies an org has marked for quick reuse on estimates. */
  async listTemplates(orgId: string): Promise<AssemblyDTO[]> {
    const rows = await prisma.assembly.findMany({
      where: { orgId, isTemplate: true, isActive: true },
      orderBy: { name: "asc" },
    });
    return rows.map(toDTO);
  }

  async listTemplatesPage(orgId: string, query: CatalogQuery): Promise<CatalogPage<AssemblyDTO>> {
    query = { ...query, scope: orgId };
    return this.pageAssemblies(query, { orgId, isTemplate: true, isActive: true });
  }

  listStarterCatalog() {
    return { catalogVersion: `${ASSEMBLY_CATALOG_VERSION}+research88+kitchen2+openings3`, coverage: EXPANDED_ASSEMBLY_CATALOG_COVERAGE, items: EXPANDED_ASSEMBLY_CATALOG };
  }

  async installStarterCatalogAssembly(input: InstallCatalogAssemblyInput): Promise<AssemblyDTO> {
    const template = getExpandedCatalogTemplate(input.templateId);
    if (!template) throw new ApiError(404, `Assembly catalog template ${input.templateId} not found`);
    if ("blockingReasons" in template && template.blockingReasons.length) {
      throw new ApiError(422, `Research assembly cannot be installed: ${template.blockingReasons.join("; ")}`);
    }

    if (input.expectedRecipeVersion !== undefined && input.expectedRecipeVersion !== template.version) {
      throw new ApiError(409, "This recipe changed. Reload the catalog and review the current version before installing.");
    }

    const mappingByKey = new Map(input.componentMappings.map((mapping) => [mapping.componentKey, mapping.costItemId]));
    if (mappingByKey.size !== input.componentMappings.length) {
      throw new ApiError(400, "Each catalog component may be mapped only once");
    }
    const distinctCostItemIds = new Set(input.componentMappings.map((mapping) => mapping.costItemId));
    if (distinctCostItemIds.size !== input.componentMappings.length) {
      throw new ApiError(400, "Each Cost Item may be mapped to only one recipe slot");
    }
    const requiredKeys = new Set(template.components.map((component) => component.key));
    const missing = template.components.filter((component) => !mappingByKey.has(component.key)).map((component) => component.label);
    const unexpected = [...mappingByKey.keys()].filter((key) => !requiredKeys.has(key));
    if (missing.length || unexpected.length) {
      throw new ApiError(400, [
        missing.length ? `Missing mappings: ${missing.join(", ")}` : "",
        unexpected.length ? `Unknown component keys: ${unexpected.join(", ")}` : "",
      ].filter(Boolean).join(". "));
    }
    // DEV-17 S10: validate the install-time overrides here as well as in the
    // controller — the service is also called directly (tests, other modules).
    // Waste is an absolute percentage (0-100); the production override is a
    // dimensionless factor on the mapped CostItem's rate (>0, at most 10x).
    assertInstallOverrides(input.wasteOverridePct, input.productionRateFactor);

    return runInDatabaseTransaction(basePrisma, async (transaction) => {
      const existing = await transaction.assembly.findFirst({ where: { orgId: input.orgId, code: template.code } });
      if (existing) throw new ApiError(409, `Assembly code ${template.code} already exists in this organization`);

      const costItemIds = [...distinctCostItemIds];
      const activeCostItems = await transaction.costItem.findMany({
        where: { id: { in: costItemIds }, orgId: input.orgId, isActive: true },
        select: { id: true, unitOfMeasure: true, laborRateId: true, materialId: true, equipmentId: true, subcontractorId: true },
      });
      const activeById = new Map(activeCostItems.map((item) => [item.id, item]));
      const invalidIds = costItemIds.filter((id) => !activeById.has(id));
      if (invalidIds.length) throw new ApiError(404, "One or more mapped Cost Items are inactive or outside this organization");

      const incompatible = template.components.flatMap((component) => {
        const candidate = activeById.get(mappingByKey.get(component.key) as string)!;
        const assessment = assessCatalogComponentMapping(component, candidate);
        return assessment.compatible ? [] : [`${component.label}: ${assessment.reasons.join("; ")}`];
      });
      if (incompatible.length) {
        throw new ApiError(422, `Mapped Cost Items are incompatible. ${incompatible.join(". ")}`);
      }

      const assembly = await transaction.assembly.create({
        data: {
          orgId: input.orgId,
          code: template.code,
          name: template.name,
          unitOfMeasure: template.unitOfMeasure,
          description: `${template.description} Catalog ${ASSEMBLY_CATALOG_VERSION}; CSI ${template.csiDivision} ${template.csiTitle}; NAHB ${template.nahbGroup}. ${template.wasteGuidance}${"evidenceRefs" in template ? ` Research evidence: ${template.evidenceRefs.join(", ")}.` : ""}`,
          isTemplate: true,
          installedRecipeId: template.id,
          installedRecipeVersion: template.version,
          installedAt: new Date(),
          // DEV-17 S10: the install-time overrides are stored on the assembly
          // itself (NULL = no override). The item quantities below stay the
          // recipe quantities; the overrides apply at pricing time.
          wasteOverridePct: input.wasteOverridePct ?? null,
          productionRateFactor: input.productionRateFactor ?? null,
        },
      });
      await transaction.assemblyItem.createMany({
        data: template.components.map((component, index) => ({
          assemblyId: assembly.id,
          recipeComponentKey: component.key,
          costItemId: mappingByKey.get(component.key) as string,
          quantityPerUnit: component.quantityPerUnit,
          sortOrder: index + 1,
        })),
      });
      return toDTO(assembly);
    });
  }

  async previewRecipeUpgrade(id: string, orgId: string) {
    const review = await this.loadUpgradeReview(prisma, id, orgId);
    const history = await prisma.assemblyRecipeUpgrade.findMany({
      where: { assemblyId: id, assembly: { orgId } },
      orderBy: { toVersion: "desc" },
    });
    return { ...review.preview, history };
  }

  async confirmRecipeUpgrade(id: string, orgId: string, input: ConfirmRecipeUpgradeInput): Promise<AssemblyDTO> {
    const actor = getCurrentDatabaseSessionActor();
    if (!actor || actor.orgId !== orgId || !hasAnyPermission(actor.role, ["costbook.write"])) {
      throw new ApiError(403, "A tenant-scoped Costbook writer is required");
    }

    return runInDatabaseTransaction(basePrisma, async (db) => {
      // Serialize with another confirm, parent edits, item inserts (FK lock),
      // and item deletes. Compatibility is rechecked under Cost Item locks.
      const locked = await db.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM assemblies WHERE id = ${id}::uuid AND org_id = ${orgId}::uuid FOR UPDATE
      `;
      if (!locked.length) throw new ApiError(404, "Installed catalog template not found");
      await db.$queryRaw`
        SELECT id FROM assembly_items WHERE assembly_id = ${id}::uuid ORDER BY id FOR UPDATE
      `;

      const review = await this.loadUpgradeReview(db, id, orgId, input.componentMappings.map((mapping) => mapping.costItemId));
      const { preview, assembly, rowsByKey } = review;
      if (preview.reviewToken !== input.reviewToken || !preview.updateAvailable) {
        throw new ApiError(409, "The installed template or recipe changed. Review the latest diff.");
      }
      if (preview.blockers.length) throw new ApiError(409, preview.blockers.join(" "));
      const { template } = review;
      if (!template || !preview.fromVersion) throw new ApiError(409, "Recipe version is unavailable");

      const replacements = new Map(input.componentMappings.map((mapping) => [mapping.componentKey, mapping.costItemId]));
      const needsMapping = preview.changes.filter((change) => change.mapping === "breaks" || change.mapping === "needed");
      if (replacements.size !== input.componentMappings.length || replacements.size !== needsMapping.length ||
          needsMapping.some((change) => !replacements.has(change.key))) {
        throw new ApiError(422, "Select a mapping for each flagged component and keep the preserved mappings.");
      }

      const selected = await db.costItem.findMany({
        where: { id: { in: [...replacements.values()] }, orgId, isActive: true },
      });
      const selectedById = new Map(selected.map((item) => [item.id, item]));
      const assignments = new Map<string, string>();
      for (const change of preview.changes) {
        if (!change.component) continue;
        const replacementId = replacements.get(change.key);
        const candidate = replacementId ? selectedById.get(replacementId) : null;
        const costItemId = replacementId ? candidate?.id : change.costItem?.id;
        if (!costItemId || (candidate && !assessCatalogComponentMapping(change.component, candidate).compatible)) {
          throw new ApiError(422, `Choose a compatible Cost Item for ${change.label}.`);
        }
        assignments.set(change.key, costItemId);
      }
      if (new Set(assignments.values()).size !== assignments.size) {
        throw new ApiError(422, "Each Cost Item may be mapped to only one recipe slot");
      }

      for (const change of preview.changes) {
        const row = rowsByKey.get(change.key);
        if (row && change.mapping === "removed") await db.assemblyItem.delete({ where: { id: row.id } });
      }
      for (const [index, component] of template.components.entries()) {
        const existing = rowsByKey.get(component.key);
        const data = {
          recipeComponentKey: component.key,
          costItemId: assignments.get(component.key)!,
          quantityPerUnit: component.quantityPerUnit,
          sortOrder: index + 1,
        };
        if (existing) await db.assemblyItem.update({ where: { id: existing.id }, data });
        else await db.assemblyItem.create({ data: { ...data, assemblyId: id } });
      }
      const updated = await db.assembly.update({
        where: { id, orgId },
        data: {
          installedRecipeVersion: template.version,
          unitOfMeasure: template.unitOfMeasure,
          description: assembly.description?.replace(
            / Catalog 2026\.09\.1; recipe v1; CSI /, " Catalog 2026.09.1; CSI ",
          ),
        },
      });
      await db.assemblyRecipeUpgrade.create({
        data: {
          assemblyId: id, recipeId: template.id, fromVersion: assembly.installedRecipeVersion!,
          toVersion: template.version, actorId: actor.userId,
        },
      });
      return toDTO(updated);
    });
  }

  private async loadUpgradeReview(db: Prisma.TransactionClient, id: string, orgId: string, replacementIds?: string[]) {
    const assembly = await db.assembly.findFirst({ where: { id, orgId } });
    if (!assembly?.installedRecipeId || !assembly.installedRecipeVersion) {
      throw new ApiError(404, "Installed catalog template not found");
    }
    const template = getExpandedCatalogTemplate(assembly.installedRecipeId);
    const fromVersion = assembly.installedRecipeVersion;
    const updateAvailable = Boolean(template && template.version > fromVersion);
    const previous = ASSEMBLY_RECIPE_HISTORY[assembly.installedRecipeId]?.[fromVersion - 1];
    const blockers: string[] = [];
    if (!template || !previous) blockers.push("The catalog revision needed to review this upgrade is unavailable.");
    if (!assembly.isActive || !assembly.isTemplate) blockers.push("Only active installed templates can be upgraded.");
    if (template && "blockingReasons" in template) blockers.push(...template.blockingReasons);

    const items = updateAvailable ? await db.assemblyItem.findMany({
      where: { assemblyId: id, assembly: { orgId } },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    }) : [];
    const costItemIds = items.flatMap((item) => item.costItemId ? [item.costItemId] : []);
    if (replacementIds) {
      const ids = [...new Set([...costItemIds, ...replacementIds])];
      if (ids.length) await db.$queryRaw`
        SELECT id FROM cost_items WHERE org_id = ${orgId}::uuid
          AND id IN (${Prisma.join(ids.map((itemId) => Prisma.sql`${itemId}::uuid`))}) ORDER BY id FOR SHARE
      `;
    }
    const costItems = costItemIds.length ? await db.costItem.findMany({
      where: { id: { in: costItemIds }, orgId },
      select: { id: true, orgId: true, name: true, code: true, unitOfMeasure: true, isActive: true,
        materialId: true, laborRateId: true, equipmentId: true, subcontractorId: true },
    }) : [];
    const costItemsById = new Map(costItems.map((item) => [item.id, item]));
    const diff = updateAvailable && previous && template ? assessRecipeUpgrade(previous, template, {
      orgId, unitOfMeasure: assembly.unitOfMeasure,
      items: items.map((item) => ({
        ...item, quantityPerUnit: Number(item.quantityPerUnit),
        costItem: costItemsById.get(item.costItemId ?? "") ?? null,
      })),
    }) : null;
    const preview = {
      fromVersion,
      toVersion: template?.version ?? null,
      updateAvailable,
      blockers: [...blockers, ...(diff?.blockers ?? [])],
      changes: diff?.changes ?? [],
      measurement: diff?.measurement ?? null,
    };
    // Bind confirmation to the tenant assembly, target structure and visible
    // review, along with the persisted rows that produced it.
    const reviewToken = createHash("sha256").update(JSON.stringify({
      id, orgId, recipeId: assembly.installedRecipeId, updatedAt: assembly.updatedAt, items, preview,
    })).digest("hex");
    return { assembly, template, rowsByKey: diff?.rowsByKey ?? new Map(), preview: { ...preview, reviewToken } };
  }

  /**
   * DEV-17 S9 (issue #518): suggest a bulk mapping reuse for a target
   * template from an already-installed assembly in the same org. The
   * source assembly's Cost Items are bulk-applied to the target template's
   * slots with the same per-slot compatibility check the install path
   * enforces; a Cost Item is suggested for at most one slot, and slots
   * with no compatible source item come back unmapped with a reason.
   *
   * Read-only: no rows are written and no mapping is applied. The
   * estimator installs through the unchanged `installStarterCatalogAssembly`
   * path, which re-validates every mapping — a stale or edited suggestion
   * cannot bypass the install checks. The source assembly is resolved
   * org-scoped (404 outside the caller's org), so a foreign tenant's
   * mapping is never exposed.
   */
  async suggestCatalogMappingReuse(input: SuggestCatalogMappingReuseInput): Promise<MappingReuseResultDTO> {
    const template = getExpandedCatalogTemplate(input.templateId);
    if (!template) throw new ApiError(404, `Assembly catalog template ${input.templateId} not found`);
    if ("blockingReasons" in template && template.blockingReasons.length) {
      throw new ApiError(422, `Research assembly cannot be installed: ${template.blockingReasons.join("; ")}`);
    }
    const source = await prisma.assembly.findFirst({ where: { id: input.sourceAssemblyId, orgId: input.orgId } });
    if (!source) throw new ApiError(404, `Source assembly ${input.sourceAssemblyId} not found`);
    const rows = await prisma.assemblyItem.findMany({
      where: { assemblyId: source.id, assembly: { orgId: input.orgId }, costItemId: { not: null } },
      include: {
        costItem: {
          select: {
            id: true,
            orgId: true,
            code: true,
            name: true,
            unitOfMeasure: true,
            subcategoryId: true,
            productionRate: true,
            isActive: true,
            laborRateId: true,
            materialId: true,
            equipmentId: true,
            subcontractorId: true,
          },
        },
      },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
    const candidates: MappingReuseCandidate[] = rows.flatMap((row) => {
      const item = row.costItem;
      // Defense in depth: the source assembly is org-scoped and its items
      // are installed same-org by construction, but a foreign Cost Item
      // attached to the source must never leak into another tenant's
      // suggestions. Inactive items are not reusable either.
      if (!item || !item.isActive || item.orgId !== input.orgId) return [];
      return [{
        id: item.id,
        code: item.code,
        name: item.name,
        unitOfMeasure: item.unitOfMeasure,
        subcategoryId: item.subcategoryId,
        productionRate: item.productionRate == null ? null : Number(item.productionRate),
        isActive: item.isActive,
        laborRateId: item.laborRateId,
        materialId: item.materialId,
        equipmentId: item.equipmentId,
        subcontractorId: item.subcontractorId,
      }];
    });
    const result = suggestBulkMapping(template, { id: source.id, name: source.name }, candidates);
    return {
      ...result,
      suggestions: result.suggestions.map((suggestion) => ({
        ...suggestion,
        // The UI builds a full CostItemCatalogRecord from each mapped
        // suggestion for the install compatibility re-check.
        orgId: suggestion.costItemId ? input.orgId : null,
      })),
    };
  }

  private async pageAssemblies(
    query: CatalogQuery,
    baseWhere: Record<string, unknown>
  ): Promise<CatalogPage<AssemblyDTO>> {
    const where = {
      ...baseWhere,
      ...(query.q ? { OR: [{ name: { contains: query.q, mode: "insensitive" } }, { code: { contains: query.q, mode: "insensitive" } }, { description: { contains: query.q, mode: "insensitive" } }] } : {}),
      ...(query.filters.active !== undefined ? { isActive: query.filters.active } : {}),
      ...(query.filters.isTemplate !== undefined ? { isTemplate: query.filters.isTemplate } : {}),
    };
    const field = catalogField(query.sort, { code: "code", name: "name", createdAt: "createdAt", updatedAt: "updatedAt" });
    const page = (await pageCatalogRows<any>({
      query,
      where,
      cursorField: field,
      cursorValueType: field === "createdAt" || field === "updatedAt" ? "date" : "string",
      findMany: (args) => prisma.assembly.findMany(args as any) as any,
      count: (args) => prisma.assembly.count(args as any),
      getCursorValue: (row) => row[field],
      getId: (row) => row.id,
      map: (row) => toDTO(row),
    })) as CatalogPage<AssemblyDTO>;
    // Beta item #5: same empty-page reference fallback as
    // CostDatabaseService.listPage. Skipped for the template-only listing
    // (listTemplatesPage sets isTemplate on the base where) and for a
    // template-filtered search (query.filters.isTemplate — the regular
    // list endpoint passes the Templates filter there, not in baseWhere),
    // and for inactive-only views — reference assemblies are active,
    // non-template rows. The page reports the full reference match count
    // and a continuation cursor, in the requested catalog order.
    if (
      query.q &&
      page.total === 0 &&
      query.filters.active !== false &&
      query.filters.isTemplate !== true &&
      (baseWhere as Record<string, unknown>).isActive !== false &&
      (baseWhere as Record<string, unknown>).isTemplate !== true
    ) {
      const reference = searchAllReferenceAssemblies(query.q);
      if (reference.length > 0) return pageReferenceResults(reference, query);
    }
    return page;
  }

  async getById(id: string, orgId: string): Promise<AssemblyDTO> {
    const row = await prisma.assembly.findFirst({ where: { id, orgId } });
    if (!row) throw new ApiError(404, `Assembly ${id} not found`);
    return toDTO(row);
  }

  async listAssemblyItems(assemblyId: string, orgId: string): Promise<AssemblyItemDTO[]> {
    await this.assertExists(assemblyId, orgId);
    const rows = await prisma.assemblyItem.findMany({
      where: { assemblyId, assembly: { orgId } },
      include: {
        costItem: { select: { code: true, name: true, unitOfMeasure: true } },
        childAssembly: { select: { code: true, name: true, unitOfMeasure: true } },
      },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });

    return rows.map((row) => {
      const component = row.costItem ?? row.childAssembly;
      if (!component) throw new ApiError(409, `AssemblyItem ${row.id} has no resolvable component`);
      return {
        id: row.id,
        assemblyId: row.assemblyId,
        costItemId: row.costItemId,
        childAssemblyId: row.childAssemblyId,
        quantityPerUnit: Number(row.quantityPerUnit),
        sortOrder: row.sortOrder,
        componentType: row.costItemId ? "cost_item" : "assembly",
        componentCode: component.code,
        componentName: component.name,
        componentUnitOfMeasure: component.unitOfMeasure,
      };
    });
  }

  async listAssemblyItemsPage(assemblyId: string, orgId: string, query: CatalogQuery): Promise<CatalogPage<AssemblyItemDTO>> {
    query = { ...query, scope: orgId };
    await this.assertExists(assemblyId, orgId);
    const where = { assemblyId, assembly: { orgId } };
    return pageCatalogRows<any>({
      query,
      where,
      cursorField: "sortOrder",
      cursorValueType: "number",
      findMany: (args) => prisma.assemblyItem.findMany(args as any) as any,
      count: (args) => prisma.assemblyItem.count(args as any),
      getCursorValue: (row) => row.sortOrder,
      getId: (row) => row.id,
      map: (row) => toAssemblyItemDTO(row),
      include: {
        include: {
          costItem: { select: { code: true, name: true, unitOfMeasure: true } },
          childAssembly: { select: { code: true, name: true, unitOfMeasure: true } },
        },
      },
    }) as Promise<CatalogPage<AssemblyItemDTO>>;
  }

  async create(input: CreateAssemblyInput): Promise<AssemblyDTO> {
    const row = await prisma.assembly.create({
      data: {
        orgId: input.orgId,
        code: input.code,
        name: input.name,
        unitOfMeasure: input.unitOfMeasure,
        description: input.description,
        isTemplate: input.isTemplate ?? false,
      },
    });
    return toDTO(row);
  }

  async update(id: string, input: UpdateAssemblyInput, orgId: string): Promise<AssemblyDTO> {
    await this.assertExists(id, orgId);
    assertInstallOverrides(
      input.wasteOverridePct === null ? undefined : input.wasteOverridePct,
      input.productionRateFactor === null ? undefined : input.productionRateFactor,
    );
    const row = await prisma.assembly.update({
      where: { id },
      data: {
        code: input.code,
        name: input.name,
        isTemplate: input.isTemplate,
        unitOfMeasure: input.unitOfMeasure,
        description: input.description,
        isActive: input.isActive,
        // DEV-17 S10: number sets, null clears, undefined leaves unchanged.
        wasteOverridePct: input.wasteOverridePct,
        productionRateFactor: input.productionRateFactor,
      },
    });
    return toDTO(row);
  }

  async delete(id: string, orgId: string): Promise<void> {
    await this.assertExists(id, orgId);
    await prisma.assembly.update({ where: { id }, data: { isActive: false } });
  }

  async addAssemblyItem(input: AddAssemblyItemInput): Promise<AssemblyItemDTO> {
    if (!input.costItemId && !input.childAssemblyId) {
      throw new ApiError(400, "Either costItemId or childAssemblyId is required");
    }
    if (input.costItemId && input.childAssemblyId) {
      throw new ApiError(400, "Provide exactly one of costItemId or childAssemblyId, not both");
    }
    await this.assertExists(input.assemblyId, input.orgId);
    if (input.costItemId) {
      const costItem = await prisma.costItem.findFirst({ where: { id: input.costItemId, orgId: input.orgId, isActive: true } });
      if (!costItem) throw new ApiError(404, `Active CostItem ${input.costItemId} not found`);
    }
    if (input.childAssemblyId) {
      const child = await prisma.assembly.findFirst({ where: { id: input.childAssemblyId, orgId: input.orgId, isActive: true } });
      if (!child) throw new ApiError(404, `Active Assembly ${input.childAssemblyId} not found`);
      await this.assertNoCycle(input.assemblyId, input.childAssemblyId, input.orgId);
    }
    const created = await prisma.assemblyItem.create({
      data: {
        assemblyId: input.assemblyId,
        costItemId: input.costItemId,
        childAssemblyId: input.childAssemblyId,
        quantityPerUnit: input.quantityPerUnit,
        sortOrder: input.sortOrder ?? 0,
      },
    });
    const exact = (await this.listAssemblyItems(input.assemblyId, input.orgId)).find((item) => item.id === created.id);
    if (!exact) throw new ApiError(409, "Assembly component could not be reconciled after insert");
    return exact;
  }

  async removeAssemblyItem(assemblyItemId: string, orgId: string): Promise<void> {
    const row = await prisma.assemblyItem.findFirst({ where: { id: assemblyItemId, assembly: { orgId } } });
    if (!row) throw new ApiError(404, `AssemblyItem ${assemblyItemId} not found`);
    await prisma.assemblyItem.delete({ where: { id: assemblyItemId } });
  }

  /** Recursively resolves the current unit cost without mutating the assembly. */
  async getAssemblyUnitCost(
    assemblyId: string,
    regionId: string | undefined,
    visited: Set<string> = new Set(),
    orgId: string
  ): Promise<AssemblyUnitCostResult> {
    if (!orgId) throw new ApiError(400, "Organization context is required for assembly pricing");
    if (visited.has(assemblyId)) {
      throw new ApiError(409, `Circular assembly reference detected at assembly ${assemblyId}`);
    }
    const path = new Set(visited);
    path.add(assemblyId);
    // DEV-17 S10: the assembly's own stored overrides apply to its direct
    // cost-item components only. A child assembly resolves with its own
    // stored overrides when the recursion reaches it — a parent's override
    // never cascades into a child.
    const assembly = await prisma.assembly.findFirst({ where: { id: assemblyId, orgId } });
    if (!assembly) throw new ApiError(404, `Assembly ${assemblyId} not found`);
    const overrides = {
      wasteFactorPct: assembly.wasteOverridePct == null ? undefined : Number(assembly.wasteOverridePct),
      productionRateFactor: assembly.productionRateFactor == null ? undefined : Number(assembly.productionRateFactor),
    };

    const items = await prisma.assemblyItem.findMany({
      where: { assemblyId, assembly: { orgId } },
      orderBy: { sortOrder: "asc" },
    });
    let unitCost = 0;
    let unpricedComponentCount = 0;
    let worstFreshness: AssemblyUnitCostResult["priceFreshness"] = null;
    let oldestPriceAsOf: string | null = null;
    const freshnessRank = { current: 0, unverified: 1, stale: 2 } as const;
    const noteFreshness = (freshness: AssemblyUnitCostResult["priceFreshness"], priceAsOf?: string | null) => {
      if (freshness && (!worstFreshness || freshnessRank[freshness.state] > freshnessRank[worstFreshness.state])) {
        worstFreshness = freshness;
      }
      if (priceAsOf && (!oldestPriceAsOf || priceAsOf < oldestPriceAsOf)) oldestPriceAsOf = priceAsOf;
    };

    for (const item of items) {
      const qty = Number(item.quantityPerUnit);
      if (item.costItemId) {
        const breakdown = await this.costDatabase.getUnitCost(item.costItemId, 1, regionId, orgId, overrides);
        unitCost += breakdown.totalUnitCost * qty;
        if (!breakdown.priced) unpricedComponentCount += 1;
        noteFreshness(breakdown.priceFreshness, breakdown.priceAsOf);
      } else if (item.childAssemblyId) {
        const child = await this.getAssemblyUnitCost(item.childAssemblyId, regionId, path, orgId);
        unitCost += child.unitCost * qty;
        // An empty child is itself unpriced with count 0; count it so the
        // parent never reports priced over an unpriced subtree (DATA-1).
        unpricedComponentCount += child.priced ? child.unpricedComponentCount : Math.max(1, child.unpricedComponentCount);
        noteFreshness(child.priceFreshness, child.priceAsOf);
      }
    }

    return {
      unitCost: round2(unitCost),
      componentCount: items.length,
      priced: items.length > 0 && unpricedComponentCount === 0,
      unpricedComponentCount,
      priceFreshness: worstFreshness,
      priceAsOf: oldestPriceAsOf,
    };
  }

  private async assertNoCycle(assemblyId: string, proposedChildId: string, orgId: string): Promise<void> {
    if (assemblyId === proposedChildId) {
      throw new ApiError(409, "An assembly cannot contain itself");
    }
    const stack = [proposedChildId];
    const seen = new Set<string>();
    while (stack.length) {
      const current = stack.pop() as string;
      if (seen.has(current)) continue;
      seen.add(current);
      const children = await prisma.assemblyItem.findMany({
        where: { assemblyId: current, childAssemblyId: { not: null }, assembly: { orgId } },
        select: { childAssemblyId: true },
      });
      for (const child of children) {
        if (child.childAssemblyId === assemblyId) {
          throw new ApiError(409, "Adding this child assembly would create a circular reference");
        }
        if (child.childAssemblyId) stack.push(child.childAssemblyId);
      }
    }
  }

  private async assertExists(id: string, orgId: string): Promise<void> {
    const exists = await prisma.assembly.findFirst({ where: { id, orgId } });
    if (!exists) throw new ApiError(404, `Assembly ${id} not found`);
  }
}

function toDTO(row: {
  id: string;
  orgId: string | null;
  code: string;
  name: string;
  unitOfMeasure: string;
  description: string | null;
  isTemplate: boolean;
  isActive: boolean;
  installedRecipeId?: string | null;
  installedRecipeVersion?: number | null;
  installedAt?: Date | null;
  wasteOverridePct?: unknown;
  productionRateFactor?: unknown;
}): AssemblyDTO {
  const currentRecipeVersion = row.installedRecipeId ? getExpandedCatalogTemplate(row.installedRecipeId)?.version ?? null : null;
  return {
    id: row.id,
    orgId: row.orgId,
    code: row.code,
    name: row.name,
    unitOfMeasure: row.unitOfMeasure,
    description: row.description,
    isTemplate: row.isTemplate,
    isActive: row.isActive,
    installedRecipeId: row.installedRecipeId ?? null,
    installedRecipeVersion: row.installedRecipeVersion ?? null,
    installedAt: row.installedAt ?? null,
    currentRecipeVersion,
    updateAvailable: currentRecipeVersion !== null && row.installedRecipeVersion != null && currentRecipeVersion > row.installedRecipeVersion,
    // Prisma returns Decimal objects for these columns; rows built before the
    // S10 migration (or in tests) carry no value at all. Either way the DTO
    // exposes plain numbers or null.
    wasteOverridePct: row.wasteOverridePct == null ? null : Number(row.wasteOverridePct),
    productionRateFactor: row.productionRateFactor == null ? null : Number(row.productionRateFactor),
  };
}

/**
 * DEV-17 S10 bounds, shared by install and update so both paths reject the
 * same values. Waste is an absolute percentage (0-100); the production
 * override is a dimensionless factor (>0, at most 10x). Undefined means
 * "no override supplied" and is always valid.
 */
function assertInstallOverrides(wasteOverridePct?: number, productionRateFactor?: number): void {
  if (wasteOverridePct !== undefined && (!Number.isFinite(wasteOverridePct) || wasteOverridePct < 0 || wasteOverridePct > 100)) {
    throw new ApiError(400, "wasteOverridePct must be between 0 and 100");
  }
  if (productionRateFactor !== undefined && (!Number.isFinite(productionRateFactor) || productionRateFactor <= 0 || productionRateFactor > 10)) {
    throw new ApiError(400, "productionRateFactor must be greater than 0 and at most 10");
  }
}

function toAssemblyItemDTO(row: {
  id: string;
  assemblyId: string;
  costItemId: string | null;
  childAssemblyId: string | null;
  quantityPerUnit: unknown;
  sortOrder: number;
  costItem?: { code: string; name: string; unitOfMeasure: string } | null;
  childAssembly?: { code: string; name: string; unitOfMeasure: string } | null;
}): AssemblyItemDTO {
  const component = row.costItem ?? row.childAssembly;
  if (!component) throw new ApiError(409, `AssemblyItem ${row.id} has no resolvable component`);
  return {
    id: row.id,
    assemblyId: row.assemblyId,
    costItemId: row.costItemId,
    childAssemblyId: row.childAssemblyId,
    quantityPerUnit: Number(row.quantityPerUnit),
    sortOrder: row.sortOrder,
    componentType: row.costItemId ? "cost_item" : "assembly",
    componentCode: component.code,
    componentName: component.name,
    componentUnitOfMeasure: component.unitOfMeasure,
  };
}

function catalogField(sort: string, allowed: Record<string, string>): string {
  const field = allowed[sort];
  if (!field) throw new ApiError(400, `Unsupported catalog sort field: ${sort}`);
  return field;
}
