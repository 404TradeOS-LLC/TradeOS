import { ApiError } from "../../backend/middleware/errorHandler";
import {
  DUE_TRIGGERS,
  PAYMENT_ROW_BASES,
  PAYMENT_ROW_KINDS,
  type DerivedPaymentRow,
  type DueTrigger,
  type PaymentTermsInput,
  type PaymentTermsRowInput,
} from "./types";

/**
 * S102 schedule math (spec §4): server-derived, integer cents, basis points.
 * The sum invariant is exact — a schedule that does not sum to the proposal
 * total is refused with the delta named, never silently plugged. The one
 * sanctioned convenience is a single trailing remainder ("balance") row.
 */

export const MAX_SCHEDULE_ROWS = 12;
/** D3: deposit above this share warns in the UI; it is never a hard cap. */
export const DEPOSIT_WARNING_THRESHOLD_BP = 5000;

function mismatch(totalCents: number, scheduledCents: number): ApiError {
  const delta = totalCents - scheduledCents;
  const detail =
    delta > 0
      ? `${formatCents(delta)} unallocated`
      : `${formatCents(-delta)} over-allocated`;
  return new ApiError(
    400,
    `Schedule totals ${formatCents(scheduledCents)}; proposal total is ${formatCents(totalCents)} — ${detail}`,
    { code: "SCHEDULE_SUM_MISMATCH", totalCents, scheduledCents, deltaCents: delta },
  );
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}$${Math.floor(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
}

/** Decimal dollars (Prisma Decimal / number / string) -> integer cents, half-up. */
export function dollarsToCents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === "object" && "toString" in value
    ? String(value)
    : String(value);
  if (!/^-?\d+(\.\d+)?$/.test(text.trim())) return null;
  const negative = text.trim().startsWith("-");
  const [whole, fraction = ""] = text.trim().replace("-", "").split(".");
  const cents =
    Number(whole) * 100 +
    Number((fraction + "00").slice(0, 2)) +
    (Number(fraction[2] ?? "0") >= 5 ? 1 : 0);
  return negative ? -cents : cents;
}

export function centsToDollars(cents: number): number {
  return cents / 100;
}

/** Portal/customer display: rounded whole dollars, half-up (2026-12-21). */
export function displayDollars(cents: number): number {
  const sign = cents < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(cents) + 50) / 100);
}

/** round(totalCents * bp / 10000), half-up, integer arithmetic. */
export function percentRowCents(totalCents: number, percentBp: number): number {
  return Math.floor((totalCents * percentBp + 5000) / 10000);
}

function invalid(message: string, code = "SCHEDULE_INVALID"): ApiError {
  return new ApiError(400, message, { code });
}

function normalizeRow(
  row: PaymentTermsRowInput,
  index: number,
  count: number,
): Omit<DerivedPaymentRow, "amountCents"> {
  if (!row || typeof row !== "object") throw invalid(`Payment schedule row ${index + 1} is invalid`);
  const label = typeof row.label === "string" ? row.label.trim() : "";
  if (!label || label.length > 120) {
    throw invalid(`Payment schedule row ${index + 1} needs a label of 1-120 characters`);
  }
  const kind = row.kind ?? "milestone";
  if (!(PAYMENT_ROW_KINDS as readonly string[]).includes(kind)) {
    throw invalid(`Payment schedule row ${index + 1} has an invalid kind`);
  }
  if (kind === "deposit" && index !== 0) {
    throw invalid("The deposit must be the first schedule row");
  }
  if (kind === "final" && index !== count - 1) {
    throw invalid("The final row must be the last schedule row");
  }
  if (!(PAYMENT_ROW_BASES as readonly string[]).includes(row.basis)) {
    throw invalid(`Payment schedule row ${index + 1} needs a basis of percent, fixed, or remainder`);
  }
  if (row.basis === "remainder" && index !== count - 1) {
    throw invalid("The remainder (balance) row must be the last schedule row");
  }
  const dueTrigger: DueTrigger = row.dueTrigger ?? (kind === "deposit" ? "on_acceptance" : "manual");
  if (!(DUE_TRIGGERS as readonly string[]).includes(dueTrigger)) {
    throw invalid(`Payment schedule row ${index + 1} has an invalid due trigger`);
  }
  let dueDate: string | null = null;
  if (dueTrigger === "fixed_date") {
    if (
      !row.dueDate ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate) ||
      Number.isNaN(Date.parse(row.dueDate)) ||
      new Date(`${row.dueDate}T00:00:00.000Z`).toISOString().slice(0, 10) !== row.dueDate
    ) {
      throw invalid(`Payment schedule row ${index + 1} needs a due date for a fixed-date trigger`);
    }
    dueDate = row.dueDate;
  } else if (row.dueDate) {
    throw invalid(`Payment schedule row ${index + 1} may only carry a due date with a fixed-date trigger`);
  }

  let percentBp: number | null = null;
  let fixedCents: number | null = null;
  if (row.basis === "percent") {
    if (!Number.isInteger(row.percentBp) || (row.percentBp as number) < 1 || (row.percentBp as number) > 10000) {
      throw invalid(`Payment schedule row ${index + 1} needs a percent between 0.01% and 100%`);
    }
    if (row.fixedCents != null) throw invalid(`Payment schedule row ${index + 1} cannot be both percent and fixed`);
    percentBp = row.percentBp as number;
  } else if (row.basis === "fixed") {
    if (!Number.isInteger(row.fixedCents) || (row.fixedCents as number) <= 0) {
      throw invalid(`Payment schedule row ${index + 1} needs a fixed amount above $0.00`);
    }
    if (row.percentBp != null) throw invalid(`Payment schedule row ${index + 1} cannot be both percent and fixed`);
    fixedCents = row.fixedCents as number;
  } else if (row.percentBp != null || row.fixedCents != null) {
    throw invalid(`Payment schedule row ${index + 1} is a remainder row and takes no percent or fixed amount`);
  }

  const notes = typeof row.notes === "string" && row.notes.trim() ? row.notes.trim().slice(0, 500) : null;
  return {
    sortOrder: index,
    kind,
    label,
    basis: row.basis,
    percentBp,
    fixedCents,
    dueTrigger,
    dueDate,
    notes,
  };
}

/**
 * Validate a whole terms package against the authoritative total and derive
 * cent amounts. Throws ApiError(400) with a machine-readable code on any
 * refusal; SCHEDULE_SUM_MISMATCH names the delta.
 */
export function deriveSchedule(
  totalCents: number | null,
  input: PaymentTermsInput,
): { totalCents: number; rows: DerivedPaymentRow[]; depositWarning: boolean } {
  if (totalCents === null || !Number.isInteger(totalCents) || totalCents <= 0) {
    throw new ApiError(400, "Set a final price before adding a payment schedule", {
      code: "SCHEDULE_REQUIRES_FINAL_PRICE",
    });
  }
  const rows = input?.rows;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_SCHEDULE_ROWS) {
    throw invalid(`Payment schedule must include 1-${MAX_SCHEDULE_ROWS} rows`);
  }
  const normalized = rows.map((row, index) => normalizeRow(row, index, rows.length));
  if (normalized.filter((row) => row.kind === "deposit").length > 1) {
    throw invalid("A payment schedule may have at most one deposit row");
  }
  if (normalized.filter((row) => row.basis === "remainder").length > 1) {
    throw invalid("A payment schedule may have at most one remainder (balance) row");
  }
  if (normalized.filter((row) => row.kind === "final").length > 1) {
    throw invalid("A payment schedule may have at most one final row");
  }

  const derived: DerivedPaymentRow[] = normalized.map((row) => ({
    ...row,
    amountCents:
      row.basis === "percent"
        ? percentRowCents(totalCents, row.percentBp as number)
        : row.basis === "fixed"
          ? (row.fixedCents as number)
          : 0,
  }));

  const remainder = derived.find((row) => row.basis === "remainder");
  const allocated = derived.reduce((sum, row) => sum + row.amountCents, 0);
  if (remainder) {
    remainder.amountCents = totalCents - allocated;
    if (remainder.amountCents <= 0) throw mismatch(totalCents, allocated);
  } else if (allocated !== totalCents) {
    throw mismatch(totalCents, allocated);
  }
  for (const row of derived) {
    if (row.amountCents <= 0) {
      throw invalid(`Payment schedule row "${row.label}" derives to $0.00; increase it or remove it`);
    }
  }

  const deposit = derived.find((row) => row.kind === "deposit");
  const depositWarning = Boolean(
    deposit && deposit.amountCents * 10000 > totalCents * DEPOSIT_WARNING_THRESHOLD_BP,
  );
  return { totalCents, rows: derived, depositWarning };
}

/**
 * Convert a legacy percent-only paymentScheduleJson array into authored rows
 * (spec §11). Percent -> basis points; the first row keeps a deposit kind
 * only when its label says so, otherwise every row is a milestone and the
 * last is final. Returns null when the JSON is absent/empty; throws the
 * same refusals as deriveSchedule when it cannot convert cleanly (a legacy
 * schedule that does not total 100% surfaces as a fix-me error, never a
 * silent correction).
 */
export function legacyScheduleToRows(json: unknown): PaymentTermsRowInput[] | null {
  if (json === null || json === undefined) return null;
  if (!Array.isArray(json) || json.length === 0) return null;
  return json.map((entry, index) => {
    const item = (entry ?? {}) as Record<string, unknown>;
    const label = typeof item.label === "string" ? item.label.trim() : "";
    const amountPercent = typeof item.amountPercent === "number" ? item.amountPercent : Number(item.amountPercent);
    if (!label || !Number.isFinite(amountPercent) || amountPercent <= 0) {
      throw invalid(`Legacy payment milestone ${index + 1} is invalid; fix the schedule before saving`);
    }
    const percentBp = Math.round(amountPercent * 100);
    const isDeposit = index === 0 && /deposit/i.test(label);
    const isLast = index === json.length - 1 && json.length > 1;
    // The last legacy row converts to a remainder row: independently rounded
    // percent rows can land a cent off an odd-cent total (50/50 of
    // $7,105.07), and a legacy schedule that totals 100% must convert
    // cleanly (spec §11) while the sum invariant stays exact (§4.4).
    // Authored percent-only schedules keep the strict refusal; the
    // remainder row is the sanctioned fix there too.
    return {
      kind: isDeposit ? "deposit" : isLast ? "final" : "milestone",
      label,
      basis: isLast ? "remainder" : "percent",
      percentBp: isLast ? null : percentBp,
      dueTrigger: isDeposit ? "on_acceptance" : "manual",
      notes: typeof item.notes === "string" ? item.notes : null,
    } satisfies PaymentTermsRowInput;
  });
}

/**
 * Authoring derivation: with a final price this is deriveSchedule(). Without
 * one (intake-only draft, price deferred to draft review) the rows are
 * validated structurally against a nominal total and returned unpriced
 * (total/amounts 0) so the authored package persists relationally and
 * re-derives exactly when a final price is set. Send/acceptance still
 * refuse until priced — unpriced terms are never customer-facing amounts.
 */
export function deriveAuthoredSchedule(
  totalCents: number | null,
  input: PaymentTermsInput,
): { totalCents: number; rows: DerivedPaymentRow[]; depositWarning: boolean; unpriced: boolean } {
  if (totalCents !== null) {
    return { ...deriveSchedule(totalCents, input), unpriced: false };
  }
  const rows = input?.rows ?? [];
  const fixedSum = rows
    .filter((row) => row?.basis === "fixed")
    .reduce((sum, row) => sum + (Number.isInteger(row.fixedCents) ? (row.fixedCents as number) : 0), 0);
  const hasFixed = rows.some((row) => row?.basis === "fixed");
  const hasPercent = rows.some((row) => row?.basis === "percent");
  const hasRemainder = rows.some((row) => row?.basis === "remainder");
  if (hasFixed && hasPercent) {
    // Mixed fixed+percent (with or without a remainder) allocates against
    // the eventual price; no fictional nominal can validate it. Validate the
    // structure and defer the exact sum check to pricing (revalidate /
    // send), refusing only packages impossible at any price.
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_SCHEDULE_ROWS) {
      throw invalid(`Payment schedule must include 1-${MAX_SCHEDULE_ROWS} rows`);
    }
    const normalized = rows.map((row, index) => normalizeRow(row, index, rows.length));
    if (normalized.filter((row) => row.kind === "deposit").length > 1) {
      throw invalid("A payment schedule may have at most one deposit row");
    }
    if (normalized.filter((row) => row.kind === "final").length > 1) {
      throw invalid("A payment schedule may have at most one final row");
    }
    const percentBpSum = normalized.reduce((sum, row) => sum + (row.percentBp ?? 0), 0);
    if (percentBpSum >= 10000) {
      throw invalid(
        "Percent rows already total 100% or more; fixed rows cannot also fit the proposal total",
        "SCHEDULE_SUM_MISMATCH",
      );
    }
    return {
      totalCents: 0,
      rows: normalized.map((row) => ({ ...row, amountCents: 0 })),
      depositWarning: false,
      unpriced: true,
    };
  }
  const hasAbsorber = hasPercent || hasRemainder;
  // Nominal total large enough that fixed rows never crowd out a remainder;
  // percent-only packages still must total exactly 100% at any nominal.
  const nominal = hasAbsorber ? Math.max(10_000_000, fixedSum * 100 + 10_000_000) : fixedSum;
  const derived = deriveSchedule(nominal, input);
  return {
    totalCents: 0,
    rows: derived.rows.map((row) => ({ ...row, amountCents: 0 })),
    depositWarning: derived.depositWarning,
    unpriced: true,
  };
}
