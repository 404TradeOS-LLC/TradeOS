import { ApiError } from "../../backend/middleware/errorHandler";
import {
  expenseCategories,
  type CreateJobExpenseInput,
  type ExpenseCategory,
  type ExpensePaymentResponsibility,
  type JobExpenseDTO,
} from "../expenses/types";
import { parseMoneyCsv } from "./csvImport";
import type { MoneyCsvCommitDTO, MoneyCsvRowDraft } from "./types";

/**
 * Manual CSV import commit (Money, dark). The write half of the CSV
 * preview (#1778): reviewed expense rows are recorded as job expenses on
 * ONE caller-chosen job through the existing JobExpensesService, so org
 * scoping, audit events, and idempotency are the established expense
 * paths, not a parallel writer. No provider, credential, spend, payment,
 * or money movement: this records expenses the caller already incurred.
 *
 * Dark behind its OWN flag, MONEY_CSV_COMMIT_ENABLED (exact "true"),
 * fenced out of production on any host. It deliberately does not reuse
 * MONEY_CSV_IMPORT_ENABLED: enabling the write-nothing preview on
 * staging must never silently enable writes.
 *
 * Semantics (fail-closed, per row):
 * - Only expense (money-out) rows record. Income rows are skipped, never
 *   turned into payments; recording income stays in the payment flows.
 * - In-file duplicates, missing date/description, and missing/zero
 *   amounts are skipped with a reason, never guessed.
 * - Re-importing the same file to the same job is idempotent: each row's
 *   dedupeKey derives a stable idempotency UUID, so a replay returns the
 *   existing expense instead of duplicating it. The same row committed
 *   to a different job is a separate expense (unique per org+job+key).
 * - Category: the row's category when it names a real expense category,
 *   else the caller's batch category, else "other".
 */

type Env = Record<string, string | undefined>;
export const isMoneyCsvCommitEnabled = (env: Env = process.env) =>
  env.MONEY_CSV_COMMIT_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" &&
  env.TRADEOS_ENVIRONMENT !== "production";

/** Eligible expense rows attempted per commit; excess rows are skipped. */
export const MAX_CSV_COMMIT_ROWS = 500;

const CATEGORY_SET = new Set<string>(expenseCategories);

/**
 * Stable UUID from a preview dedupeKey (sha256 hex). Version/variant bits
 * are set so the value passes the expense service's UUID gate; the rest
 * is the hash, so the same row always derives the same key.
 */
export function dedupeKeyToIdempotencyUuid(dedupeKey: string): string {
  if (!/^[0-9a-f]{64}$/i.test(dedupeKey)) {
    throw new ApiError(400, "dedupeKey must be a sha256 hex digest");
  }
  const hex = dedupeKey.toLowerCase();
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

export interface MoneyCsvCommitInput {
  orgId: string;
  jobId: string;
  actorUserId: string;
  csvText: string;
  /** Batch fallback category when a row's category is not a real one. */
  category?: ExpenseCategory;
  paymentResponsibility?: ExpensePaymentResponsibility;
}

export interface MoneyCsvCommitDeps {
  createExpense: (input: CreateJobExpenseInput) => Promise<JobExpenseDTO>;
}

function resolveCategory(
  row: MoneyCsvRowDraft,
  fallback: ExpenseCategory | undefined,
): ExpenseCategory {
  const fromRow = row.category?.trim().toLowerCase();
  if (fromRow && CATEGORY_SET.has(fromRow)) return fromRow as ExpenseCategory;
  return fallback ?? "other";
}

export async function commitMoneyCsv(
  input: MoneyCsvCommitInput,
  deps: MoneyCsvCommitDeps,
): Promise<MoneyCsvCommitDTO> {
  const preview = parseMoneyCsv(input.csvText);
  const recorded: MoneyCsvCommitDTO["recorded"] = [];
  const skipped: MoneyCsvCommitDTO["skipped"] = [];
  let attempted = 0;

  for (const row of preview.rows) {
    const skip = (reason: string, detail?: string) =>
      skipped.push({ line: row.line, reason, ...(detail ? { detail } : {}) });

    if (row.duplicateOfLine !== null) { skip("duplicate_in_file"); continue; }
    if (row.direction === "income") { skip("income_row"); continue; }
    if (!row.date) { skip("missing_date"); continue; }
    if (row.amountCents === null || row.amountCents === 0) {
      skip("missing_or_zero_amount"); continue;
    }
    if (!row.description) { skip("missing_description"); continue; }
    if (attempted >= MAX_CSV_COMMIT_ROWS) { skip("commit_row_limit"); continue; }
    attempted += 1;

    const category = resolveCategory(row, input.category);
    const [y, m, d] = row.date.split("-").map(Number);
    try {
      const expense = await deps.createExpense({
        orgId: input.orgId,
        jobId: input.jobId,
        actorUserId: input.actorUserId,
        amountCents: -row.amountCents,
        description: row.description,
        vendor: row.description.slice(0, 200),
        receiptNote: "Imported from bank CSV via Money CSV commit.",
        category,
        paymentResponsibility: input.paymentResponsibility ?? "contractor",
        incurredOn: new Date(Date.UTC(y, m - 1, d)),
        idempotencyKey: dedupeKeyToIdempotencyUuid(row.dedupeKey),
      });
      recorded.push({
        line: row.line,
        expenseId: expense.id,
        amountCents: expense.amountCents,
        category: expense.category,
      });
    } catch (error) {
      // Row-level conflicts (e.g. the same file first committed by a
      // different actor, whose fingerprint the retry cannot match) skip
      // that row; anything else (job not in org, auth, infra) aborts so
      // the caller fixes the real problem. Already-recorded rows are
      // idempotent on retry, so aborting mid-file is safe.
      if (error instanceof ApiError && (error.statusCode === 400 || error.statusCode === 409)) {
        skip("conflict_or_invalid", error.message);
        continue;
      }
      throw error;
    }
  }

  return {
    jobId: input.jobId,
    writesRecords: true,
    createsExpense: true,
    // Includes idempotent replays: a re-import reports the same expense
    // ids and creates nothing new.
    recordedCount: recorded.length,
    recordedTotalCents: recorded.reduce((sum, r) => sum + r.amountCents, 0),
    skippedCount: skipped.length,
    truncated: preview.truncated,
    recorded,
    skipped,
  };
}
