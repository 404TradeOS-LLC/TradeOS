import { prisma, basePrisma } from "../../db/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import { AuthContext } from "../../backend/auth/context";
import { Prisma } from "../../generated/prisma/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { pageCatalogRows, type CatalogPage, type CatalogQuery } from "../shared/catalog-query";
import { fetchDefaultSupplierFeed } from "./feed";
import {
  EnqueuePriceUpdateInput,
  ListQueueFilters,
  SupplierFeedFetcher,
  SupplierPriceUpdateDTO,
  SyncFromFeedInput,
  SyncFromFeedResult,
} from "./types";

// Supplier Integrations module: supplier-fed prices are proposals, never direct
// autonomous writes. The default fetcher routes the ABC_SUPPLY_SANDBOX_SUPPLIER_ID
// target to the ABC Supply sandbox feed and everything else to the
// operator-configured endpoint fetcher; both remain a no-op when unconfigured.
// Approval is still required before a Material price changes.
export class SupplierIntegrationService {
  constructor(private readonly fetchFeed: SupplierFeedFetcher = fetchDefaultSupplierFeed) {}

  async listQueue(orgId: string, filters: ListQueueFilters = {}): Promise<SupplierPriceUpdateDTO[]> {
    const rows = await prisma.supplierPriceUpdate.findMany({
      where: {
        orgId,
        status: filters.status,
        supplierId: filters.supplierId,
        materialId: filters.materialId,
      },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(toDTO);
  }

  async listQueuePage(orgId: string, query: CatalogQuery): Promise<CatalogPage<SupplierPriceUpdateDTO>> {
    query = { ...query, scope: orgId };
    const where = {
      orgId,
      status: query.filters.status,
      supplierId: query.filters.supplierId,
      materialId: query.filters.materialId,
      ...(query.q ? { source: { contains: query.q, mode: "insensitive" } } : {}),
    };
    const field = catalogField(query.sort, { createdAt: "createdAt", status: "status" });
    return pageCatalogRows<any>({
      query,
      where,
      cursorField: field,
      cursorValueType: field === "createdAt" ? "date" : "string",
      findMany: (args) => prisma.supplierPriceUpdate.findMany(args as any) as any,
      count: (args) => prisma.supplierPriceUpdate.count(args as any),
      getCursorValue: (row) => row[field],
      getId: (row) => row.id,
      map: (row) => toDTO(row),
    }) as Promise<CatalogPage<SupplierPriceUpdateDTO>>;
  }

  async enqueue(input: EnqueuePriceUpdateInput): Promise<SupplierPriceUpdateDTO> {
    const material = await prisma.material.findFirst({ where: { id: input.materialId, orgId: input.orgId } });
    if (!material) throw new ApiError(404, `Material ${input.materialId} not found`);
    const supplier = await prisma.supplier.findFirst({ where: { id: input.supplierId, orgId: input.orgId } });
    if (!supplier) throw new ApiError(404, `Supplier ${input.supplierId} not found`);

    const row = await prisma.supplierPriceUpdate.create({
      data: {
        orgId: input.orgId,
        supplierId: input.supplierId,
        materialId: input.materialId,
        currentUnitCost: material.unitCost,
        proposedUnitCost: input.proposedUnitCost,
        source: input.source ?? "supplier-feed",
        observedAt: input.observedAt ?? null,
        evidenceId: input.evidenceId ?? null,
        unit: input.unit ?? material.unitOfMeasure,
        expectedMaterialUpdatedAt: material.updatedAt,
        requestedByJob: input.requestedByJob,
      },
    });
    return toDTO(row);
  }

  async approve(id: string, orgId: string, actor: AuthContext): Promise<SupplierPriceUpdateDTO> {
    return runInDatabaseTransaction(basePrisma, async (transaction) => {
      const queued = await transaction.supplierPriceUpdate.findFirst({ where: { id, orgId } });
      if (!queued) throw new ApiError(404, `Supplier price update ${id} not found`);
      if (queued.status !== "pending") throw new ApiError(409, `Supplier price update ${id} is already ${queued.status}`);

      // Claim the proposal before touching the Material. The status predicate
      // makes approval/rejection mutually exclusive under concurrent review;
      // the surrounding transaction rolls the claim back if the price update
      // or audit write fails.
      const reviewedAt = new Date();
      const claimed = await transaction.supplierPriceUpdate.updateMany({
        where: { id, orgId, status: "pending" },
        data: { status: "approved", reviewedByUserId: actor.userId, reviewedAt },
      });
      if (claimed.count !== 1) {
        throw new ApiError(409, `Supplier price update ${id} is no longer pending`);
      }

      const material = await transaction.material.findFirst({ where: { id: queued.materialId, orgId } });
      if (!material) throw new ApiError(404, `Material ${queued.materialId} not found`);

      // Review-conflict guard: the proposal was made against a specific
      // material revision. If the material changed since enqueue (cost,
      // unit, or any edit), approving would silently overwrite that
      // intervening change — refuse and leave the proposal pending for
      // re-review against current state.
      const expectedRevision = (queued as { expectedMaterialUpdatedAt?: Date | null }).expectedMaterialUpdatedAt;
      if (
        Number(material.unitCost) !== Number(queued.currentUnitCost) ||
        (expectedRevision != null && material.updatedAt.getTime() !== new Date(expectedRevision).getTime())
      ) {
        throw new ApiError(409, `Material ${material.id} changed since this price update was queued; re-review against the current material before approving`);
      }
      const queuedUnit = (queued as { unit?: string | null }).unit;
      if (queuedUnit && queuedUnit.trim().toUpperCase() !== material.unitOfMeasure.trim().toUpperCase()) {
        throw new ApiError(409, `Queued price unit ${queuedUnit} does not match material unit ${material.unitOfMeasure}; re-queue with the correct unit`);
      }

      await transaction.material.update({
        where: { id: material.id },
        // The price date is the evidence observation date, never the
        // approval time. Undated evidence approves as unverified
        // (NULL date), so old evidence cannot acquire a fresh clock.
        data: { unitCost: queued.proposedUnitCost, lastPriceUpdate: (queued as { observedAt?: Date | null }).observedAt ?? null },
      });
      await transaction.materialPriceAudit.create({
        data: {
          orgId,
          materialId: material.id,
          materialName: material.name,
          oldUnitCost: material.unitCost,
          newUnitCost: queued.proposedUnitCost,
          source: queued.source,
          actorUserId: actor.userId,
          actorRole: actor.role,
        },
      });
      return toDTO({
        ...queued,
        status: "approved",
        reviewedByUserId: actor.userId,
        reviewedAt,
      });
    });
  }

  async reject(id: string, orgId: string, actor: AuthContext): Promise<SupplierPriceUpdateDTO> {
    return runInDatabaseTransaction(basePrisma, async (transaction) => {
      const queued = await transaction.supplierPriceUpdate.findFirst({ where: { id, orgId } });
      if (!queued) throw new ApiError(404, `Supplier price update ${id} not found`);
      if (queued.status !== "pending") throw new ApiError(409, `Supplier price update ${id} is already ${queued.status}`);

      const reviewedAt = new Date();
      const claimed = await transaction.supplierPriceUpdate.updateMany({
        where: { id, orgId, status: "pending" },
        data: { status: "rejected", reviewedByUserId: actor.userId, reviewedAt },
      });
      if (claimed.count !== 1) {
        throw new ApiError(409, `Supplier price update ${id} is no longer pending`);
      }

      return toDTO({ ...queued, status: "rejected", reviewedByUserId: actor.userId, reviewedAt });
    });
  }

  async syncFromFeed(input: SyncFromFeedInput): Promise<SyncFromFeedResult> {
    const supplier = await prisma.supplier.findFirst({
      where: { id: input.supplierId, orgId: input.orgId },
      select: { id: true },
    });
    if (!supplier) throw new ApiError(404, `Supplier ${input.supplierId} not found`);

    const quotes = await this.fetchFeed(input.supplierId, input.orgId);
    if (quotes.length === 0) return { proposed: 0, skipped: 0 };

    return runInDatabaseTransaction(basePrisma, async (transaction) => {
      // The pending-row check below is intentionally inside the same
      // transaction as proposal creation. Serialize one org/supplier feed
      // at a time so two scheduler ticks cannot both observe an empty
      // pending set and create duplicate proposals. This is an advisory lock,
      // not a new schema or a tenant-bypassing connection.
      // The optional guard keeps lightweight service fixtures independent of
      // Prisma's raw-query surface; the production Prisma transaction always
      // provides it, so production runs remain serialized.
      if (typeof transaction.$executeRaw === "function") {
        await transaction.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`supplier-price-sync:${input.orgId}:${input.supplierId}`}, 0))`);
      }

      const uniqueQuotes = new Map<string, number>();
      let skipped = 0;
      for (const quote of quotes) {
        if (uniqueQuotes.has(quote.materialId)) {
          skipped += 1;
          continue;
        }
        uniqueQuotes.set(quote.materialId, quote.proposedUnitCost);
      }

      const materialIds = [...uniqueQuotes.keys()];
      const [materials, pending] = await Promise.all([
        transaction.material.findMany({
          where: { orgId: input.orgId, id: { in: materialIds } },
          select: { id: true, unitCost: true, unitOfMeasure: true, updatedAt: true },
        }),
        transaction.supplierPriceUpdate.findMany({
          where: {
            orgId: input.orgId,
            supplierId: input.supplierId,
            status: "pending",
            materialId: { in: materialIds },
          },
          select: { materialId: true },
        }),
      ]);

      const materialsById = new Map(materials.map((material) => [material.id, material]));
      const pendingMaterialIds = new Set(pending.map((row) => row.materialId));
      const proposals = [];

      for (const [materialId, proposedUnitCost] of uniqueQuotes) {
        const material = materialsById.get(materialId);
        if (!material || Number(material.unitCost) === proposedUnitCost || pendingMaterialIds.has(materialId)) {
          skipped += 1;
          continue;
        }

        proposals.push({
          orgId: input.orgId,
          supplierId: input.supplierId,
          materialId,
          currentUnitCost: material.unitCost,
          proposedUnitCost,
          source: "supplier-feed",
          // The feed fetch is the observation; stamp it, not approval.
          observedAt: new Date(),
          unit: material.unitOfMeasure,
          expectedMaterialUpdatedAt: material.updatedAt,
          requestedByJob: input.requestedByJob,
        });
      }

      if (proposals.length > 0) {
        await transaction.supplierPriceUpdate.createMany({ data: proposals });
      }

      return { proposed: proposals.length, skipped };
    });
  }
}

function toDTO(row: {
  id: string;
  orgId: string;
  supplierId: string;
  materialId: string;
  currentUnitCost: unknown;
  proposedUnitCost: unknown;
  status: string;
  source: string;
  observedAt?: Date | null;
  evidenceId?: string | null;
  unit?: string | null;
  expectedMaterialUpdatedAt?: Date | null;
  requestedByJob: string | null;
  reviewedByUserId: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}): SupplierPriceUpdateDTO {
  return {
    id: row.id,
    orgId: row.orgId,
    supplierId: row.supplierId,
    materialId: row.materialId,
    currentUnitCost: Number(row.currentUnitCost),
    proposedUnitCost: Number(row.proposedUnitCost),
    status: row.status as SupplierPriceUpdateDTO["status"],
    source: row.source,
    observedAt: row.observedAt ?? null,
    evidenceId: row.evidenceId ?? null,
    unit: row.unit ?? null,
    expectedMaterialUpdatedAt: row.expectedMaterialUpdatedAt ?? null,
    requestedByJob: row.requestedByJob,
    reviewedByUserId: row.reviewedByUserId,
    reviewedAt: row.reviewedAt,
    createdAt: row.createdAt,
  };
}

function catalogField(sort: string, allowed: Record<string, string>): string {
  const field = allowed[sort];
  if (!field) throw new ApiError(400, `Unsupported catalog sort field: ${sort}`);
  return field;
}
