import {
  DUE_TRIGGERS,
  PAYMENT_ROW_BASES,
  PAYMENT_ROW_KINDS,
  type DerivedPaymentRow,
  type PaymentTermsDTO,
} from "./types";

/**
 * Customer-visible payment terms are frozen at each gated proposal
 * transition (send/resend/acceptance), mirroring the verified estimate
 * snapshot. Staff may edit a sent proposal before acceptance, but those
 * edits must remain invisible in the portal and customer PDF until a
 * re-gated resend (or acceptance) records a newer frozen package.
 *
 * `found` distinguishes "the latest gated transition froze no terms"
 * (`terms: null`, which suppresses any live schedule) from a legacy
 * proposal whose deliveries predate S102 and carry no frozen package at
 * all (callers then fall back to the live/legacy presentation).
 */
export interface FrozenPaymentTermsState {
  found: boolean;
  terms: PaymentTermsDTO | null;
  /** Present-but-unparseable package: display suppresses it, acceptance refuses. */
  malformed?: boolean;
}

type DeliveryLike = {
  metadataJson?: unknown;
  metadata?: Record<string, unknown> | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isSafePositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function nullableString(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : undefined;
}

function parseFrozenRow(value: unknown, index: number): DerivedPaymentRow | null {
  if (!isRecord(value)) return null;
  const {
    sortOrder,
    kind,
    label,
    basis,
    percentBp,
    fixedCents,
    amountCents,
    dueTrigger,
    dueDate,
    notes,
  } = value;

  if (!isSafeNonNegativeInteger(sortOrder)) return null;
  if (typeof kind !== "string" || !(PAYMENT_ROW_KINDS as readonly string[]).includes(kind)) return null;
  if (typeof label !== "string" || label.trim().length === 0 || label.length > 120) return null;
  if (typeof basis !== "string" || !(PAYMENT_ROW_BASES as readonly string[]).includes(basis)) return null;
  if (!isSafePositiveInteger(amountCents)) return null;
  if (typeof dueTrigger !== "string" || !(DUE_TRIGGERS as readonly string[]).includes(dueTrigger)) return null;

  const parsedDueDate = nullableString(dueDate);
  const parsedNotes = nullableString(notes);
  if (parsedDueDate === undefined || parsedNotes === undefined) return null;
  if (dueTrigger === "fixed_date") {
    if (!parsedDueDate || !/^\d{4}-\d{2}-\d{2}$/.test(parsedDueDate)) return null;
  } else if (parsedDueDate !== null) {
    return null;
  }

  let parsedPercentBp: number | null = null;
  let parsedFixedCents: number | null = null;
  if (basis === "percent") {
    if (!isSafePositiveInteger(percentBp) || percentBp > 10_000) return null;
    if (fixedCents !== null && fixedCents !== undefined) return null;
    parsedPercentBp = percentBp;
  } else if (basis === "fixed") {
    if (!isSafePositiveInteger(fixedCents)) return null;
    if (percentBp !== null && percentBp !== undefined) return null;
    parsedFixedCents = fixedCents;
  } else if (
    (percentBp !== null && percentBp !== undefined) ||
    (fixedCents !== null && fixedCents !== undefined)
  ) {
    return null;
  }

  // Deposit/remainder placement is part of the frozen contract; a malformed
  // package is not partially trusted.
  if (kind === "deposit" && index !== 0) return null;
  if (basis === "remainder" && index === 0 && sortOrder !== 0) return null;

  return {
    sortOrder,
    kind: kind as DerivedPaymentRow["kind"],
    label,
    basis: basis as DerivedPaymentRow["basis"],
    percentBp: parsedPercentBp,
    fixedCents: parsedFixedCents,
    amountCents,
    dueTrigger: dueTrigger as DerivedPaymentRow["dueTrigger"],
    dueDate: parsedDueDate,
    notes: parsedNotes,
  };
}

function parseFrozenTerms(value: unknown, proposalId: string): PaymentTermsDTO | null {
  if (!isRecord(value)) return null;
  const { totalCents, paymentTermsNote, rows } = value;
  if (!isSafePositiveInteger(totalCents)) return null;
  const parsedNote = nullableString(paymentTermsNote);
  if (parsedNote === undefined) return null;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 12) return null;

  const parsedRows: DerivedPaymentRow[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = parseFrozenRow(rows[index], index);
    if (!row) return null;
    parsedRows.push(row);
  }
  parsedRows.sort((left, right) => left.sortOrder - right.sortOrder);

  if (parsedRows.some((row, index) => row.sortOrder !== index)) return null;
  if (parsedRows.filter((row) => row.kind === "deposit").length > 1) return null;
  const remainderIndexes = parsedRows
    .map((row, index) => (row.basis === "remainder" ? index : -1))
    .filter((index) => index >= 0);
  if (remainderIndexes.length > 1) return null;
  if (remainderIndexes.length === 1 && remainderIndexes[0] !== parsedRows.length - 1) return null;
  if (parsedRows.reduce((sum, row) => sum + row.amountCents, 0) !== totalCents) return null;

  const deposit = parsedRows[0]?.kind === "deposit" ? parsedRows[0] : null;
  return {
    proposalId,
    totalCents,
    paymentTermsNote: parsedNote,
    rows: parsedRows,
    legacy: false,
    depositWarning: deposit ? deposit.amountCents * 2 > totalCents : false,
  };
}

/**
 * Latest frozen terms across deliveries, newest first. Deliveries without
 * a `paymentTerms` key (viewed/declined/legacy events) do not replace the
 * frozen package. A present-but-malformed package suppresses the schedule
 * rather than leaking live post-send edits.
 */
export function latestFrozenPaymentTerms(
  deliveries: ReadonlyArray<DeliveryLike> | null | undefined,
  proposalId: string,
): FrozenPaymentTermsState {
  for (const delivery of deliveries ?? []) {
    const metadata = delivery.metadataJson ?? delivery.metadata;
    if (!isRecord(metadata) || !Object.prototype.hasOwnProperty.call(metadata, "paymentTerms")) {
      continue;
    }
    const frozen = metadata.paymentTerms;
    if (frozen === null) return { found: true, terms: null };
    const terms = parseFrozenTerms(frozen, proposalId);
    return terms ? { found: true, terms } : { found: true, terms: null, malformed: true };
  }
  return { found: false, terms: null };
}

/** PDF/customer schedule rows for a frozen package; [] suppresses a schedule. */
export function frozenPaymentScheduleRows(terms: PaymentTermsDTO | null) {
  return (terms?.rows ?? []).map((row) => ({
    label: row.label,
    kind: row.kind,
    amountCents: row.amountCents,
    dueTrigger: row.dueTrigger,
    dueDate: row.dueDate,
    notes: row.notes ?? undefined,
  }));
}
