// S102 deposit + payment-schedule terms (design approved 2026-12-21, D1-D9).
// Deposit is schedule row 1 with kind="deposit" (D1); a remainder ("balance")
// row may absorb the rest (D2); deposit >50% is a UI warning only (D3); due
// triggers set visibility state only, never auto-invoice (D4); org defaults
// prefill (D5); change orders append adjustment milestones (D6); the
// schedule sums to Proposal.finalPrice (D7); no legacy backfill (D8);
// triggers are on_acceptance/on_job_start/on_completion/fixed_date/manual (D9).

export const PAYMENT_ROW_KINDS = ["deposit", "milestone", "final"] as const;
export type PaymentRowKind = (typeof PAYMENT_ROW_KINDS)[number];

export const PAYMENT_ROW_BASES = ["percent", "fixed", "remainder"] as const;
export type PaymentRowBasis = (typeof PAYMENT_ROW_BASES)[number];

export const DUE_TRIGGERS = [
  "on_acceptance",
  "on_job_start",
  "on_completion",
  "fixed_date",
  "manual",
] as const;
export type DueTrigger = (typeof DUE_TRIGGERS)[number];

export const MILESTONE_STATUSES = [
  "scheduled",
  "due",
  "invoiced",
  "partially_paid",
  "paid",
  "waived",
  "void",
] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

/** One authored schedule row as accepted from the API (whole-package replace). */
export interface PaymentTermsRowInput {
  kind?: PaymentRowKind;
  label: string;
  basis: PaymentRowBasis;
  /** Basis points, 1..10000. Required iff basis="percent". */
  percentBp?: number | null;
  /** Integer cents > 0. Required iff basis="fixed". */
  fixedCents?: number | null;
  dueTrigger?: DueTrigger;
  /** ISO date (YYYY-MM-DD). Required iff dueTrigger="fixed_date". */
  dueDate?: string | null;
  notes?: string | null;
}

export interface PaymentTermsInput {
  rows: PaymentTermsRowInput[];
  /** Short payment-specific note, distinct from Proposal.termsAndConditions. */
  paymentTermsNote?: string | null;
}

/** A row after server derivation: amountCents is authoritative, cent-exact. */
export interface DerivedPaymentRow {
  sortOrder: number;
  kind: PaymentRowKind;
  label: string;
  basis: PaymentRowBasis;
  percentBp: number | null;
  fixedCents: number | null;
  amountCents: number;
  dueTrigger: DueTrigger;
  dueDate: string | null;
  notes: string | null;
}

export interface PaymentTermsDTO {
  proposalId: string;
  totalCents: number;
  paymentTermsNote: string | null;
  rows: DerivedPaymentRow[];
  /** True when presented from legacy paymentScheduleJson, not yet persisted as rows. */
  legacy: boolean;
  /** D3: warning only, never a hard cap. */
  depositWarning: boolean;
}

export interface BillingMilestoneDTO {
  id: string;
  planId: string;
  sortOrder: number;
  kind: PaymentRowKind;
  label: string;
  /** Cent-exact ledger amount (API truth). */
  amountCents: number;
  /** Portal/customer display: rounded whole dollars (Billy, 2026-12-21). */
  displayAmountDollars: number;
  dueTrigger: DueTrigger;
  dueDate: string | null;
  dueAt: string | null;
  status: MilestoneStatus;
  invoiceId: string | null;
  changeOrderId: string | null;
  paidCents: number;
  balanceCents: number;
  /** Paid exceeds the milestone amount; flagged, never silently reallocated. */
  unappliedCents: number;
  waiveReason: string | null;
  notes: string | null;
}

export interface BillingPlanDTO {
  id: string;
  projectId: string;
  proposalId: string;
  jobId: string | null;
  /** Accepted total + sum of change-order adjustment milestones (D6). */
  totalCents: number;
  displayTotalDollars: number;
  paymentTermsNote: string | null;
  acceptedAt: string;
  milestones: BillingMilestoneDTO[];
  billedCents: number;
  paidCents: number;
  /** Deposit milestone is due and not yet invoiced/paid/waived. */
  depositDue: boolean;
}

/** Org-wide due, unbilled milestone for invoices-queue visibility (spec §9). */
export interface DueBillingMilestoneDTO extends BillingMilestoneDTO {
  projectId: string;
  projectName: string;
  customerName: string | null;
  proposalId: string;
}

/** Org-level defaults (D5): prefill new proposals, never auto-apply unseen. */
export interface PaymentTermsDefaults {
  rows: PaymentTermsRowInput[];
  paymentTermsNote: string | null;
}
