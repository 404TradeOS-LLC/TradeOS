import type { InvoiceStatus } from "../../domain";
import type { ResolvedDocumentEstimator, StoredEstimatorOverride } from "../documents/estimator";

export interface InvoiceQueueFilters {
  orgId: string;
  statuses?: InvoiceStatus[];
  sent?: boolean;
  overdue?: boolean;
  partiallyPaid?: boolean;
  unpaid?: boolean;
  updatedAfter?: string;
  updatedBefore?: string;
  limit?: number;
  cursor?: string;
}

export interface InvoiceQueueItemDTO {
  id: string;
  documentNumber: number;
  projectId: string;
  projectName: string;
  customerName: string | null;
  status: InvoiceStatus;
  amount: number;
  paidAmount: number;
  balanceDue: number;
  dueDate: string | null;
  updatedAt: string;
  /** S102: payment-schedule milestone this invoice bills, when linked. */
  billingMilestoneId: string | null;
  milestoneKind: "deposit" | "milestone" | "final" | null;
  milestoneLabel: string | null;
}

export interface InvoiceLineItemInput {
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitPrice: number;
  /** Customer-facing allocated line total when created from an estimate. */
  lineTotal?: number;
}

/**
 * Explicit authorization to bill past the cumulative billing cap
 * (estimate/contract + approved change orders; see app/domain/billingCap).
 * Only the reason is caller-supplied: who is the authenticated actor and
 * the overage amount is server-derived at evaluation time, so the recorded
 * override can never understate what was authorized.
 */
export interface BillingCapOverrideInput {
  reason: string;
}

/** The override as recorded on the invoice; null when none was needed. */
export interface BillingCapOverrideDTO {
  reason: string;
  actorUserId: string | null;
  basisKind: string;
  capCents: number;
  priorBilledCents: number;
  overageCents: number;
  recordedAt: Date;
}

export interface CreateInvoiceInput {
  orgId: string;
  actorUserId?: string;
  actorRole?: string;
  projectId: string;
  estimateId?: string;
  proposalId?: string;
  type?: "full" | "progress";
  percentComplete?: number;
  dueDate?: string;
  /** Customer-facing note printed on the PDF; blank/omitted stores null. */
  notes?: string;
  lineItems?: InvoiceLineItemInput[];
  /** Required only when this invoice would exceed the cumulative cap. */
  billingCapOverride?: BillingCapOverrideInput;
  /** D10 per-invoice estimator override; omitted/null = inherit. */
  estimatorOverride?: StoredEstimatorOverride;
}

export interface UpdateInvoiceInput {
  id: string;
  orgId: string;
  actorUserId?: string;
  actorRole?: string;
  /** Replacement line items. Only allowed for manual (estimate-less) full invoices; omitted for due-date-only edits. */
  lineItems?: InvoiceLineItemInput[];
  /** Undefined leaves the due date unchanged; null clears it. */
  dueDate?: string | null;
  /** Undefined leaves notes unchanged; null or blank clears them. */
  notes?: string | null;
  /** Required only when the edit would exceed the cumulative cap. */
  billingCapOverride?: BillingCapOverrideInput;
  /** D10 override: undefined unchanged, null clears to inherit. */
  estimatorOverride?: StoredEstimatorOverride;
}

export interface InvoiceLineItemDTO {
  id: string;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitPrice: number;
  lineTotal: number;
  sortOrder: number;
}

export interface InvoiceDeliveryDTO {
  id: string;
  eventType: string;
  deliveryChannel: string;
  recipientEmail: string | null;
  actorUserId: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
  createdAt: string;
}

export interface InvoicePaymentDTO {
  id: string;
  amount: number;
  paymentDate: Date;
  method: string;
  createdAt: Date;
}

/**
 * How the invoice relates to a contract on its project. Invoices carry no
 * contract foreign key, so the relation is resolved at read time (see
 * resolveInvoiceContractRelation): the most recent signed contract wins;
 * "ambiguous" (equally recent signed contracts) and "none" (no signed
 * contract) deliberately resolve to no contract rather than guessing.
 */
export interface InvoiceContractRelationDTO {
  resolution: "resolved" | "ambiguous" | "none";
  contractId: string | null;
  status: "signed" | null;
  signedAt: Date | null;
}

export interface InvoiceDTO {
  id: string;
  projectId: string;
  estimateId: string | null;
  proposalId: string | null;
  /** S102: milestone this invoice bills, when billed from a schedule. */
  billingMilestoneId?: string | null;
  // Optional like viewedAt so hand-built fixtures keep compiling;
  // toInvoiceDTO always sets it.
  contractRelation?: InvoiceContractRelationDTO;
  invoiceNumber: number;
  type: string;
  status: string;
  percentComplete: number | null;
  amount: number;
  subtotal: number;
  taxPct: number;
  taxAmount: number;
  dueDate: Date | null;
  // Optional like viewedAt so hand-built fixtures keep compiling;
  // toInvoiceDTO always sets it.
  notes?: string | null;
  /** Cumulative-cap override record; null when billed within the cap. */
  billingCapOverride?: BillingCapOverrideDTO | null;
  /** D10 stored override; null = inherit Settings default. */
  estimatorOverride?: StoredEstimatorOverride;
  /** D10 display estimator: frozen at send, else override/Settings.
   * Null = no Estimator block. Portal + office render this. */
  estimator?: ResolvedDocumentEstimator | null;
  sentAt: Date | null;
  // DES-7 (c): first portal view, null until the customer views the
  // invoice in the portal. Optional on the DTO so hand-built fixtures
  // (which predate the field) keep compiling; toInvoiceDTO always sets it.
  viewedAt?: Date | null;
  paidAt: Date | null;
  createdAt: Date;
  paidAmount: number;
  balanceDue: number;
  payments: InvoicePaymentDTO[];
  deliveries: InvoiceDeliveryDTO[];
}

export interface InvoiceDocument {
  buffer: Buffer;
  filename: string;
  contentType: string;
}
