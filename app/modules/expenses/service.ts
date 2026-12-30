import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "../../generated/prisma/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import { prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import {
  AttachJobExpenseReceiptInput, CreateJobExpenseInput, ExpenseCategory,
  ExpensePaymentResponsibility, JobCostSummaryDTO, JobExpenseDTO, ProjectJobExpensesDTO,
  JobExpenseEventDTO, ReceiptContentType, UpdateJobExpenseInput,
  expenseCategories, expensePaymentResponsibilities,
} from "./types";

type JobExpenseRow = {
  id: string; orgId: string; jobId: string; amountCents: number;
  currency?: string; description?: string; idempotencyKey?: string | null;
  category: string; paymentResponsibility?: string; vendor: string;
  receiptNote: string; receiptStoragePath?: string | null;
  receiptFileName?: string | null; receiptContentType?: string | null;
  receiptSizeBytes?: number | null; incurredOn: Date; createdById: string;
  quantity?: unknown; unitRateCents?: number | null; unit?: string;
  changeOrderId?: string | null;
  createdAt: Date; updatedAt: Date; voidedAt?: Date | null;
  voidedById?: string | null; voidReason?: string;
};

const CATEGORY_SET = new Set<string>(expenseCategories);
const PAYMENT_RESPONSIBILITY_SET = new Set<string>(expensePaymentResponsibilities);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RECEIPT_FILE = /^receipt-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:png|jpg|pdf)$/i;
const RECEIPT_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "application/pdf": "pdf" };
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;
// Receipt objects live in the same private bucket the web app uploads to.
// This must match web/src/lib/job-expense-receipts.ts EXPENSE_RECEIPT_BUCKET.
const RECEIPT_BUCKET = "project-files";

export type ReceiptObjectVerification = "exists" | "missing" | "unavailable" | "skipped";

/**
 * Verify that the exact receipt object exists in storage before its path is
 * persisted, following the same authenticated Supabase storage fetch the PDF
 * logo loader uses. In every environment an absent storage URL or
 * service key is "unavailable" and must fail closed. A missing object is a 400
 * and any other verification failure is a 502. Unit tests inject an explicit
 * verifier rather than silently bypassing missing credentials.
 * The path is already constrained to
 * this expense's namespace and a receipt-UUID filename before this runs.
 */
export async function verifyReceiptObjectExists(storagePath: string): Promise<ReceiptObjectVerification> {
  const base = process.env.SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!base || !secret) return "unavailable";
  let origin: URL;
  try {
    origin = new URL(base);
    if (origin.protocol !== "https:" || origin.username || origin.password || origin.search ||
        origin.hash || origin.pathname !== "/" || !origin.hostname.endsWith(".supabase.co")) return "unavailable";
  } catch { return "unavailable"; }
  try {
    const resource = new URL(`/storage/v1/object/authenticated/${RECEIPT_BUCKET}/${storagePath}`, origin);
    const response = await fetch(resource, {
      headers: { Authorization: `Bearer ${secret}`, apikey: secret, Range: "bytes=0-0" },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4000),
    });
    await response.body?.cancel().catch(() => {});
    if (response.status === 200 || response.status === 206) return "exists";
    if (response.status === 404 || response.status === 400) return "missing";
    return "unavailable";
  } catch { return "unavailable"; }
}

function toDTO(row: JobExpenseRow): JobExpenseDTO {
  return {
    id: row.id, orgId: row.orgId, jobId: row.jobId,
    amountCents: row.amountCents, currency: "USD",
    description: row.description ?? "",
    paymentResponsibility: (row.paymentResponsibility ?? "contractor") as ExpensePaymentResponsibility,
    category: row.category as ExpenseCategory,
    vendor: row.vendor, receiptNote: row.receiptNote,
    receiptStoragePath: row.receiptStoragePath ?? null,
    receiptFileName: row.receiptFileName ?? null,
    receiptContentType: (row.receiptContentType ?? null) as ReceiptContentType | null,
    receiptSizeBytes: row.receiptSizeBytes ?? null,
    incurredOn: row.incurredOn.toISOString().slice(0, 10),
    quantity: row.quantity == null ? null : Number(row.quantity),
    unitRateCents: row.unitRateCents ?? null,
    unit: row.unit ?? "",
    changeOrderId: row.changeOrderId ?? null,
    createdById: row.createdById, createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidedById: row.voidedById ?? null,
    voidReason: row.voidReason ?? "",
  };
}

function assertValidAmountCents(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > 2147483647) {
    throw new ApiError(400, "amountCents must be a positive integer within the database cents limit");
  }
  return value;
}

/**
 * S089 remainder writes (quantity/rate, change-order attribution) are
 * dark behind JOB_ACTUALS_DETAIL_ENABLED (exact "true"), production-
 * fenced. Amount-only legacy writes are unchanged while OFF; supplying
 * detail fields while OFF fails closed instead of silently dropping.
 */
type Env = Record<string, string | undefined>;
export const isJobActualsDetailEnabled = (env: Env = process.env) =>
  env.JOB_ACTUALS_DETAIL_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" && env.TRADEOS_ENVIRONMENT !== "production";

export interface ExpenseDetail {
  quantity: number | null; unitRateCents: number | null;
  unit: string; changeOrderId: string | null;
}
const NO_DETAIL: ExpenseDetail = { quantity: null, unitRateCents: null, unit: "", changeOrderId: null };

export function normalizeExpenseDetail(
  input: { quantity?: number | null; unitRateCents?: number | null; unit?: string; changeOrderId?: string | null },
  amountCents: number,
): ExpenseDetail {
  const quantity = input.quantity ?? null;
  const unitRateCents = input.unitRateCents ?? null;
  const unit = (input.unit ?? "").trim();
  const changeOrderId = input.changeOrderId ?? null;
  if (changeOrderId !== null && !UUID.test(changeOrderId))
    throw new ApiError(400, "changeOrderId must be a UUID");
  if (quantity === null && unitRateCents === null) {
    if (unit) throw new ApiError(400, "unit requires quantity and unitRateCents");
    return { ...NO_DETAIL, changeOrderId: changeOrderId?.toLowerCase() ?? null };
  }
  if (quantity === null || unitRateCents === null)
    throw new ApiError(400, "quantity and unitRateCents must be supplied together");
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 ||
      Math.abs(Math.round(quantity * 10000) - quantity * 10000) > 1e-6)
    throw new ApiError(400, "quantity must be a positive number with at most 4 decimal places");
  if (!Number.isSafeInteger(unitRateCents) || unitRateCents < 0 || unitRateCents > 2147483647)
    throw new ApiError(400, "unitRateCents must be a non-negative integer cents value");
  if (!unit || unit.length > 32) throw new ApiError(400, "unit is required with quantity/rate (max 32 characters)");
  // Exact decimal: quantity has <=4dp, so quantity*10000 is an integer;
  // round half up on the exact product, never binary float multiplication.
  const canonicalQuantity = Math.round(quantity * 10000) / 10000;
  const scaled = BigInt(Math.round(quantity * 10000)) * BigInt(unitRateCents);
  const exactTotal = Number((scaled + 5000n) / 10000n);
  if (exactTotal !== amountCents)
    throw new ApiError(400, "amountCents must equal round(quantity * unitRateCents)");
  return { quantity: canonicalQuantity, unitRateCents, unit, changeOrderId: changeOrderId?.toLowerCase() ?? null };
}

function assertDetailEnabled(detail: ExpenseDetail): void {
  const hasDetail = detail.quantity !== null || detail.changeOrderId !== null;
  if (hasDetail && !isJobActualsDetailEnabled())
    throw new ApiError(404, "Not found");
}

function assertValidCategory(value: unknown): ExpenseCategory {
  if (typeof value !== "string" || !CATEGORY_SET.has(value)) {
    throw new ApiError(400, `category must be one of: ${expenseCategories.join(", ")}`);
  }
  return value as ExpenseCategory;
}

function assertValidPaymentResponsibility(value: unknown): ExpensePaymentResponsibility {
  if (typeof value !== "string" || !PAYMENT_RESPONSIBILITY_SET.has(value)) {
    throw new ApiError(400, "paymentResponsibility must be contractor or customer");
  }
  return value as ExpensePaymentResponsibility;
}

function normalizeText(value: string | undefined, maxLength: number, field: string): string {
  const trimmed = (value ?? "").trim();
  if (trimmed.length > maxLength) throw new ApiError(400, `${field} must be ${maxLength} characters or fewer`);
  return trimmed;
}

function assertValidDate(value: unknown, field: string): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new ApiError(400, `${field} must be a valid date`);
  return value;
}

function assertSubmissionKey(value: string | undefined): string | null {
  if (value === undefined) return null;
  if (!UUID.test(value)) throw new ApiError(400, "idempotencyKey must be a UUID");
  return value.toLowerCase();
}

function assertLive(row: JobExpenseRow): void {
  if (row.voidedAt) throw new ApiError(409, "Voided expenses cannot be changed or linked to receipts");
}

function auditSnapshot(row: JobExpenseRow) {
  return {
    amountCents: row.amountCents, currency: row.currency ?? "USD",
    description: row.description ?? "", category: row.category,
    paymentResponsibility: row.paymentResponsibility ?? "contractor",
    vendor: row.vendor, receiptNote: row.receiptNote,
    incurredOn: row.incurredOn.toISOString().slice(0, 10),
    quantity: row.quantity == null ? null : Number(row.quantity),
    unitRateCents: row.unitRateCents ?? null, unit: row.unit ?? "",
    changeOrderId: row.changeOrderId ?? null,
    receiptStoragePath: row.receiptStoragePath ?? null,
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidReason: row.voidReason ?? "",
  };
}

type SubmissionFingerprint = {
  amountCents: number; category: ExpenseCategory; paymentResponsibility: ExpensePaymentResponsibility;
  vendor: string; receiptNote: string; description: string; incurredOn: Date;
  actorUserId: string; detail?: ExpenseDetail;
};
const detailOf = (row: JobExpenseRow): ExpenseDetail => ({
  quantity: row.quantity == null ? null : Number(row.quantity),
  unitRateCents: row.unitRateCents ?? null, unit: row.unit ?? "",
  changeOrderId: row.changeOrderId ?? null,
});
const sameDetail = (a: ExpenseDetail, b: ExpenseDetail) =>
  a.quantity === b.quantity && a.unitRateCents === b.unitRateCents &&
  a.unit === b.unit && a.changeOrderId === b.changeOrderId;

function assertSameSubmission(existing: JobExpenseRow, input: SubmissionFingerprint): JobExpenseDTO {
  if (existing.voidedAt ||
      existing.amountCents !== input.amountCents || existing.category !== input.category ||
      (existing.paymentResponsibility ?? "contractor") !== input.paymentResponsibility ||
      existing.vendor !== input.vendor || existing.receiptNote !== input.receiptNote ||
      (existing.description ?? "") !== input.description ||
      existing.incurredOn.getTime() !== input.incurredOn.getTime() ||
      !sameDetail(detailOf(existing), input.detail ?? NO_DETAIL) ||
      existing.createdById !== input.actorUserId) {
    throw new ApiError(409, "Idempotency key already belongs to a different expense");
  }
  return toDTO(existing);
}

/** Immutable creation snapshot carried by the expense's `created` audit event. */
type CreatedExpenseSnapshot = {
  amountCents: number; category: string; paymentResponsibility: string;
  vendor: string; receiptNote: string; description: string; incurredOn: string;
  quantity?: number | null; unitRateCents?: number | null; unit?: string;
  changeOrderId?: string | null;
};

function asCreatedSnapshot(payload: unknown): CreatedExpenseSnapshot | null {
  if (typeof payload !== "object" || payload === null) return null;
  const after = (payload as { after?: unknown }).after;
  if (typeof after !== "object" || after === null) return null;
  const snapshot = after as Record<string, unknown>;
  if (typeof snapshot.amountCents !== "number" || typeof snapshot.category !== "string" ||
      typeof snapshot.paymentResponsibility !== "string" || typeof snapshot.vendor !== "string" ||
      typeof snapshot.receiptNote !== "string" || typeof snapshot.description !== "string" ||
      typeof snapshot.incurredOn !== "string") return null;
  return {
    amountCents: snapshot.amountCents, category: snapshot.category,
    paymentResponsibility: snapshot.paymentResponsibility, vendor: snapshot.vendor,
    receiptNote: snapshot.receiptNote, description: snapshot.description,
    incurredOn: snapshot.incurredOn,
    quantity: typeof snapshot.quantity === "number" ? snapshot.quantity : null,
    unitRateCents: typeof snapshot.unitRateCents === "number" ? snapshot.unitRateCents : null,
    unit: typeof snapshot.unit === "string" ? snapshot.unit : "",
    changeOrderId: typeof snapshot.changeOrderId === "string" ? snapshot.changeOrderId : null,
  };
}

/**
 * Compare a keyed retry against the immutable `created` event snapshot, not
 * the row's current fields: an edit, receipt link, or void after creation
 * must not turn a retry of the original submission into a 409. A matching
 * retry returns the expense row (whose DTO reflects its current state,
 * including a void); a mismatch still conflicts.
 */
function assertSameOriginalSubmission(
  existing: JobExpenseRow, snapshot: CreatedExpenseSnapshot,
  snapshotActorUserId: string, input: SubmissionFingerprint,
): JobExpenseDTO {
  if (snapshot.amountCents !== input.amountCents || snapshot.category !== input.category ||
      (snapshot.paymentResponsibility ?? "contractor") !== input.paymentResponsibility ||
      snapshot.vendor !== input.vendor || snapshot.receiptNote !== input.receiptNote ||
      (snapshot.description ?? "") !== input.description ||
      snapshot.incurredOn !== input.incurredOn.toISOString().slice(0, 10) ||
      !sameDetail({
        quantity: snapshot.quantity ?? null, unitRateCents: snapshot.unitRateCents ?? null,
        unit: snapshot.unit ?? "", changeOrderId: snapshot.changeOrderId ?? null,
      }, input.detail ?? NO_DETAIL) ||
      snapshotActorUserId !== input.actorUserId) {
    throw new ApiError(409, "Idempotency key already belongs to a different expense");
  }
  return toDTO(existing);
}

/**
 * Resolve a keyed retry: prefer the `created` event snapshot when one exists
 * (every row created through this service records one in the same
 * transaction); fall back to the current-field comparison for legacy rows
 * that predate audit events.
 */
function assertSameSubmissionForRetry(
  existing: JobExpenseRow,
  createdEvent: { actorUserId: string; payloadJson: unknown } | null,
  input: SubmissionFingerprint,
): JobExpenseDTO {
  if (createdEvent) {
    const snapshot = asCreatedSnapshot(createdEvent.payloadJson);
    if (snapshot) return assertSameOriginalSubmission(existing, snapshot, createdEvent.actorUserId, input);
  }
  return assertSameSubmission(existing, input);
}

/** Cents-exact decimal-to-cents conversion for currency fields (Decimal(14,2)). */
export function decimalToCents(value: unknown): number {
  return Math.round(Number(value) * 100);
}

/**
 * Expense writes are kept together with append-only provenance in a single
 * transaction, reusing the authenticated request transaction when present.
 */
export class JobExpensesService {
  constructor(
    private readonly db: PrismaClient = prisma,
    private readonly receiptObjectExists: (storagePath: string) => Promise<ReceiptObjectVerification> = verifyReceiptObjectExists,
  ) {}

  private async assertJobInOrg(jobId: string, orgId: string): Promise<{ id: string; projectId: string }> {
    const job = await this.db.job.findFirst({ where: { id: jobId, orgId } });
    if (!job) throw new ApiError(404, `Job ${jobId} not found`);
    return { id: job.id, projectId: job.projectId };
  }

  private async findExpenseOrThrow(id: string, orgId: string, jobId?: string): Promise<JobExpenseRow> {
    const row = await this.db.jobExpense.findFirst({ where: { id, orgId, ...(jobId ? { jobId } : {}) } });
    if (!row) throw new ApiError(404, "Job expense not found");
    return row as JobExpenseRow;
  }

  /**
   * Serialize financial mutations and reread their immediately preceding state.
   * A pre-transaction snapshot is insufficient when two requests edit/void
   * the same expense concurrently.
   */
  private async lockExpenseForMutation(
    tx: Prisma.TransactionClient, existing: JobExpenseRow, allowVoided = false,
  ): Promise<JobExpenseRow> {
    const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM public.job_expenses
      WHERE id = ${existing.id}::uuid
        AND org_id = ${existing.orgId}::uuid
        AND job_id = ${existing.jobId}::uuid
      FOR UPDATE
    `);
    if (locked.length === 0) throw new ApiError(409, "Expense is no longer available");
    const current = await tx.jobExpense.findFirst({
      where: { id: existing.id, orgId: existing.orgId, jobId: existing.jobId },
    });
    if (!current) throw new ApiError(409, "Expense is no longer available");
    if (!allowVoided) assertLive(current as JobExpenseRow);
    return current as JobExpenseRow;
  }

  /** Approved change-cost actuals only: same project, status approved. */
  private async assertApprovedChangeOrder(changeOrderId: string | null, projectId: string): Promise<void> {
    if (!changeOrderId) return;
    const co = await this.db.changeOrder.findFirst({ where: { id: changeOrderId, projectId } });
    if (!co) throw new ApiError(404, "Change order not found for this job's project");
    if (co.status !== "approved") throw new ApiError(409, "Actuals can only be attributed to an approved change order");
  }

  async list(jobId: string, orgId: string): Promise<JobExpenseDTO[]> {
    await this.assertJobInOrg(jobId, orgId);
    const rows = await this.db.jobExpense.findMany({
      where: { jobId, orgId },
      orderBy: [{ incurredOn: "desc" }, { createdAt: "desc" }],
    });
    return (rows as JobExpenseRow[]).map(toDTO);
  }

  async getById(id: string, orgId: string, jobId?: string): Promise<JobExpenseDTO> {
    return toDTO(await this.findExpenseOrThrow(id, orgId, jobId));
  }

  async listAuditEvents(id: string, orgId: string, jobId: string): Promise<JobExpenseEventDTO[]> {
    await this.findExpenseOrThrow(id, orgId, jobId);
    const rows = await this.db.jobExpenseEvent.findMany({
      where: { expenseId: id, orgId, jobId }, orderBy: { createdAt: "asc" },
    });
    return rows.map((event) => ({
      id: event.id, expenseId: event.expenseId,
      eventType: event.eventType as JobExpenseEventDTO["eventType"],
      actorUserId: event.actorUserId, createdAt: event.createdAt.toISOString(),
      payload: event.payloadJson,
    }));
  }

  async create(input: CreateJobExpenseInput): Promise<JobExpenseDTO> {
    const amountCents = assertValidAmountCents(input.amountCents);
    const category = assertValidCategory(input.category);
    const paymentResponsibility = assertValidPaymentResponsibility(input.paymentResponsibility ?? "contractor");
    if (input.currency !== undefined && input.currency !== "USD") throw new ApiError(400, "Only USD is supported");
    const description = normalizeText(input.description, 2000, "description");
    const vendor = normalizeText(input.vendor, 200, "vendor");
    const receiptNote = normalizeText(input.receiptNote, 2000, "receiptNote");
    const incurredOn = assertValidDate(input.incurredOn, "incurredOn");
    const idempotencyKey = assertSubmissionKey(input.idempotencyKey);
    const detail = normalizeExpenseDetail(input, amountCents);
    assertDetailEnabled(detail);
    const job = await this.assertJobInOrg(input.jobId, input.orgId);
    await this.assertApprovedChangeOrder(detail.changeOrderId, job.projectId);
    const expected = { amountCents, category, paymentResponsibility, description, vendor, receiptNote, incurredOn, actorUserId: input.actorUserId, detail };
    if (idempotencyKey) {
      const existing = await this.db.jobExpense.findFirst({
        where: { orgId: input.orgId, jobId: job.id, idempotencyKey },
      });
      if (existing) {
        const createdEvent = await this.db.jobExpenseEvent.findFirst({
          where: { expenseId: existing.id, orgId: input.orgId, jobId: job.id, eventType: "created" },
          orderBy: { createdAt: "asc" },
        });
        return assertSameSubmissionForRetry(existing as JobExpenseRow, createdEvent, expected);
      }
    }
    return runInDatabaseTransaction(this.db, async (tx) => {
      const candidateId = randomUUID();
      const data = {
        id: candidateId, orgId: input.orgId, jobId: job.id,
        amountCents, currency: "USD", description, category, paymentResponsibility,
        vendor, receiptNote, incurredOn, createdById: input.actorUserId,
        idempotencyKey,
        quantity: detail.quantity, unitRateCents: detail.unitRateCents,
        unit: detail.unit, changeOrderId: detail.changeOrderId,
      };
      let row;
      if (idempotencyKey) {
        // INSERT ... ON CONFLICT DO NOTHING is atomic even for concurrent
        // identical submissions. A preflight read alone cannot deduplicate.
        const inserted = await tx.jobExpense.createMany({ data: [data], skipDuplicates: true });
        row = await tx.jobExpense.findFirst({
          where: { orgId: input.orgId, jobId: job.id, idempotencyKey },
        });
        if (!row) throw new ApiError(409, "Expense retry state is unavailable");
        if (inserted.count === 0) {
          const createdEvent = await tx.jobExpenseEvent.findFirst({
            where: { expenseId: row.id, orgId: input.orgId, jobId: job.id, eventType: "created" },
            orderBy: { createdAt: "asc" },
          });
          return assertSameSubmissionForRetry(row as JobExpenseRow, createdEvent, expected);
        }
      } else {
        row = await tx.jobExpense.create({ data });
      }
      await tx.jobExpenseEvent.create({
        data: {
          orgId: input.orgId, jobId: job.id, expenseId: row.id,
          actorUserId: input.actorUserId, eventType: "created",
          payloadJson: { after: auditSnapshot(row as JobExpenseRow) },
        },
      });
      return toDTO(row as JobExpenseRow);
    });
  }

  async update(input: UpdateJobExpenseInput): Promise<JobExpenseDTO> {
    const existing = await this.findExpenseOrThrow(input.id, input.orgId, input.jobId);
    assertLive(existing);
    const data: {
      amountCents?: number; category?: ExpenseCategory; description?: string;
      paymentResponsibility?: ExpensePaymentResponsibility; vendor?: string;
      receiptNote?: string; incurredOn?: Date;
      quantity?: number | null; unitRateCents?: number | null; unit?: string;
      changeOrderId?: string | null;
    } = {};
    if (input.amountCents !== undefined) data.amountCents = assertValidAmountCents(input.amountCents);
    if (input.category !== undefined) data.category = assertValidCategory(input.category);
    if (input.description !== undefined) data.description = normalizeText(input.description, 2000, "description");
    if (input.paymentResponsibility !== undefined) data.paymentResponsibility = assertValidPaymentResponsibility(input.paymentResponsibility);
    if (input.vendor !== undefined) data.vendor = normalizeText(input.vendor, 200, "vendor");
    if (input.receiptNote !== undefined) data.receiptNote = normalizeText(input.receiptNote, 2000, "receiptNote");
    if (input.incurredOn !== undefined) data.incurredOn = assertValidDate(input.incurredOn, "incurredOn");
    const touchesDetail = input.quantity !== undefined || input.unitRateCents !== undefined ||
      input.unit !== undefined || input.changeOrderId !== undefined;
    if (touchesDetail || data.amountCents !== undefined) {
      const current = detailOf(existing);
      const merged = normalizeExpenseDetail({
        quantity: input.quantity !== undefined ? input.quantity : current.quantity,
        unitRateCents: input.unitRateCents !== undefined ? input.unitRateCents : current.unitRateCents,
        unit: input.unit !== undefined ? input.unit : current.unit,
        changeOrderId: input.changeOrderId !== undefined ? input.changeOrderId : current.changeOrderId,
      }, data.amountCents ?? existing.amountCents);
      if (touchesDetail) {
        assertDetailEnabled(merged);
        const job = await this.assertJobInOrg(existing.jobId, input.orgId);
        await this.assertApprovedChangeOrder(merged.changeOrderId, job.projectId);
        data.quantity = merged.quantity; data.unitRateCents = merged.unitRateCents;
        data.unit = merged.unit; data.changeOrderId = merged.changeOrderId;
      }
    }
    if (Object.keys(data).length === 0) return toDTO(existing);
    return runInDatabaseTransaction(this.db, async (tx) => {
      const current = await this.lockExpenseForMutation(tx, existing);
      // Revalidate detail against the locked row: a concurrent update may
      // have added/changed quantity-rate detail after the pre-read.
      if (touchesDetail || data.amountCents !== undefined) {
        const lockedDetail = detailOf(current);
        const merged = normalizeExpenseDetail({
          quantity: input.quantity !== undefined ? input.quantity : lockedDetail.quantity,
          unitRateCents: input.unitRateCents !== undefined ? input.unitRateCents : lockedDetail.unitRateCents,
          unit: input.unit !== undefined ? input.unit : lockedDetail.unit,
          changeOrderId: input.changeOrderId !== undefined ? input.changeOrderId : lockedDetail.changeOrderId,
        }, data.amountCents ?? current.amountCents);
        if (touchesDetail) {
          data.quantity = merged.quantity; data.unitRateCents = merged.unitRateCents;
          data.unit = merged.unit; data.changeOrderId = merged.changeOrderId;
        }
      }
      const row = await tx.jobExpense.update({
        where: { id: existing.id, orgId: input.orgId, jobId: existing.jobId, voidedAt: null },
        data,
      });
      await tx.jobExpenseEvent.create({
        data: {
          orgId: input.orgId, jobId: existing.jobId, expenseId: existing.id,
          actorUserId: input.actorUserId ?? existing.createdById,
          eventType: "updated", payloadJson: {
            before: auditSnapshot(current), after: auditSnapshot(row as JobExpenseRow),
          },
        },
      });
      return toDTO(row as JobExpenseRow);
    });
  }

  async attachReceipt(input: AttachJobExpenseReceiptInput): Promise<JobExpenseDTO> {
    const existing = await this.findExpenseOrThrow(input.id, input.orgId, input.jobId);
    assertLive(existing);
    const prefix = `job-expenses/${input.orgId}/${input.jobId}/${input.id}/`;
    const suffix = input.receiptStoragePath.startsWith(prefix)
      ? input.receiptStoragePath.slice(prefix.length)
      : "";
    const extension = RECEIPT_TYPES[input.receiptContentType];
    if (!extension || !RECEIPT_FILE.test(suffix) || !suffix.endsWith(`.${extension}`) ||
        input.receiptStoragePath.length > 500) {
      throw new ApiError(400, "Receipt path must belong to this organization's job and expense");
    }
    const receiptFileName = normalizeText(input.receiptFileName, 200, "receiptFileName");
    if (!receiptFileName || !Number.isInteger(input.receiptSizeBytes) ||
        input.receiptSizeBytes < 1 || input.receiptSizeBytes > MAX_RECEIPT_BYTES) {
      throw new ApiError(400, "Invalid receipt name or size");
    }
    if (existing.receiptStoragePath) {
      if (existing.receiptStoragePath === input.receiptStoragePath) return toDTO(existing);
      throw new ApiError(409, "This expense already has a receipt");
    }
    // Verify the object exists before persisting its path: a well-formed path
    // with no object behind it would otherwise persist permanently (the path
    // can neither be cleared nor replaced through this API) and 404 on download.
    const verification = await this.receiptObjectExists(input.receiptStoragePath);
    if (verification === "missing") throw new ApiError(400, "Receipt object was not found in storage");
    // Only a positively verified object can be linked. In particular a
    // legacy "skipped" result must never be interpreted as existence.
    if (verification !== "exists") throw new ApiError(502, "Receipt storage verification is unavailable");
    return runInDatabaseTransaction(this.db, async (tx) => {
      // Re-read under the same row lock as update/void. Another request may
      // have linked a receipt after the initial read; same-path retries are
      // idempotent and competing receipt paths must remain conflicts.
      const current = await this.lockExpenseForMutation(tx, existing);
      if (current.receiptStoragePath) {
        if (current.receiptStoragePath === input.receiptStoragePath) return toDTO(current);
        throw new ApiError(409, "This expense already has a receipt");
      }
      const row = await tx.jobExpense.update({
        where: { id: existing.id, orgId: input.orgId, jobId: input.jobId,
          voidedAt: null, receiptStoragePath: null },
        data: {
          receiptStoragePath: input.receiptStoragePath, receiptFileName,
          receiptContentType: input.receiptContentType, receiptSizeBytes: input.receiptSizeBytes,
        },
      });
      await tx.jobExpenseEvent.create({
        data: { orgId: input.orgId, jobId: input.jobId, expenseId: input.id,
          actorUserId: input.actorUserId ?? existing.createdById,
          eventType: "receipt_linked",
          payloadJson: { receiptFileName, receiptContentType: input.receiptContentType, receiptSizeBytes: input.receiptSizeBytes },
        },
      });
      return toDTO(row as JobExpenseRow);
    });
  }

  /** Never hard-delete financial evidence; void and retain actor/time/reason. */
  async remove(id: string, orgId: string, jobId?: string, actorUserId?: string, reason = ""): Promise<void> {
    const existing = await this.findExpenseOrThrow(id, orgId, jobId);
    if (existing.voidedAt) return;
    const voidReason = normalizeText(reason, 500, "voidReason");
    await runInDatabaseTransaction(this.db, async (tx) => {
      const current = await this.lockExpenseForMutation(tx, existing, true);
      if (current.voidedAt) return;
      const row = await tx.jobExpense.update({
        where: { id, orgId, jobId: existing.jobId, voidedAt: null },
        data: { voidedAt: new Date(), voidedById: actorUserId ?? existing.createdById, voidReason },
      });
      await tx.jobExpenseEvent.create({
        data: { orgId, jobId: existing.jobId, expenseId: id,
          actorUserId: actorUserId ?? existing.createdById,
          eventType: "voided", payloadJson: {
            before: auditSnapshot(current), after: auditSnapshot(row as JobExpenseRow),
          },
        },
      });
    });
  }

  /** Actual costs and customer-purchased materials are never conflated. */
  async getJobCostSummary(jobId: string, orgId: string): Promise<JobCostSummaryDTO> {
    const job = await this.assertJobInOrg(jobId, orgId);
    const [rows, latestEstimate] = await Promise.all([
      this.db.jobExpense.findMany({ where: { jobId, orgId, voidedAt: null } }),
      // Lane B: scope the quoted-total estimate to the caller's org —
      // projectId alone relied on RLS as the only tenant boundary.
      this.db.estimate.findFirst({
        where: { projectId: job.projectId, orgId }, orderBy: [{ version: "desc" }],
      }),
    ]);
    return summarizeJobCosts(jobId, job.projectId, rows as JobExpenseRow[], latestEstimate);
  }

  /**
   * Project Expenses-tab batch read: every job's expense list + cost
   * summary in one response, replacing the page's unbounded 2-requests-
   * per-job fan-out. Bounded at four queries regardless of job count
   * (project, jobs, expenses, latest estimate — the estimate is shared
   * because the per-job summary already derives it from the project).
   * Tenant isolation: the project must belong to the caller's org
   * (404 otherwise, identical for missing and cross-org), and the job,
   * expense, and estimate reads are org-scoped, so no other tenant's
   * rows can enter the batch. List semantics match `list` (voided rows
   * included for audit history); summary semantics match `getJobCostSummary`
   * via the shared `summarizeJobCosts`. Jobs with no expenses are
   * returned with an empty list and a zeroed summary so the page can
   * render one section per job without a second read.
   */
  async listByProject(projectId: string, orgId: string): Promise<ProjectJobExpensesDTO[]> {
    const project = await this.db.project.findFirst({
      where: { id: projectId, orgId }, select: { id: true },
    });
    if (!project) throw new ApiError(404, `Project ${projectId} not found`);
    const jobs = await this.db.job.findMany({
      where: { projectId, orgId }, select: { id: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    if (jobs.length === 0) return [];
    const jobIds = jobs.map((job) => job.id);
    const [rows, latestEstimate] = await Promise.all([
      this.db.jobExpense.findMany({
        where: { orgId, jobId: { in: jobIds } },
        orderBy: [{ incurredOn: "desc" }, { createdAt: "desc" }],
      }),
      // Tier1 item3: scope the quoted-total estimate to the caller's
      // org, matching getJobCostSummary — projectId alone relied on
      // RLS as the only tenant boundary.
      this.db.estimate.findFirst({
        where: { projectId, orgId }, orderBy: [{ version: "desc" }],
      }),
    ]);
    const rowsByJob = new Map<string, JobExpenseRow[]>(jobIds.map((id) => [id, []]));
    for (const row of rows as JobExpenseRow[]) rowsByJob.get(row.jobId)?.push(row);
    return jobIds.map((jobId) => {
      const jobRows = rowsByJob.get(jobId) ?? [];
      return {
        jobId,
        expenses: jobRows.map(toDTO),
        summary: summarizeJobCosts(jobId, projectId, jobRows, latestEstimate),
      };
    });
  }
}

/**
 * Shared cost-summary math for the per-job and project-batch reads, so
 * the two surfaces can never drift. Voided rows are excluded here even
 * when the caller loaded them for the audit-history list.
 */
function summarizeJobCosts(
  jobId: string,
  projectId: string,
  rows: JobExpenseRow[],
  latestEstimate: { id: string; totalPrice: unknown } | null,
): JobCostSummaryDTO {
  const byCategoryCents: Record<string, number> = {};
  let actualCents = 0;
  let changeOrderActualCents = 0;
  let customerPaidCents = 0;
  let activeCount = 0;
  for (const row of rows) {
    if (row.voidedAt) continue;
    activeCount++;
    if (row.paymentResponsibility === "customer") {
      customerPaidCents += row.amountCents;
      continue;
    }
    actualCents += row.amountCents;
    if (row.changeOrderId) changeOrderActualCents += row.amountCents;
    byCategoryCents[row.category] = (byCategoryCents[row.category] ?? 0) + row.amountCents;
  }
  const estimatedCents = latestEstimate ? decimalToCents(latestEstimate.totalPrice) : null;
  return {
    jobId, projectId, expenseCount: activeCount,
    actualCents, changeOrderActualCents, customerPaidCents, byCategoryCents,
    estimatedCents, estimateId: latestEstimate?.id ?? null,
    varianceCents: estimatedCents === null ? null : estimatedCents - actualCents,
    recognizedRevenueCents: null, profitCents: null,
    profitStatus: "revenue_not_attributed_to_job",
  };
}
