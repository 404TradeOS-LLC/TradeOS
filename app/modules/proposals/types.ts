import type { ProposalStatus } from "../../domain";
import type { SendSnapshot } from "./sendClaims";
import type { PaymentTermsDTO, PaymentTermsInput } from "../payment-terms/types";
import type { StoredEstimatorOverride } from "../documents/estimator";

export type { PaymentTermsDTO, PaymentTermsInput };

export type ProposalSelectionStatus = "action_required" | "confirmed";

export interface ProposalSelectionDTO {
  id: string;
  proposalId: string;
  label: string;
  detail: string | null;
  status: ProposalSelectionStatus;
  dueDate: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  /**
   * The parent proposal's revision after a child mutation (create/update
   * responses only): the staff editor adopts exactly this token after its
   * own selection/allowance change, so unsaved editor fields survive the
   * revalidation without adopting another writer's revision. Omitted on
   * list/read representations.
   */
  proposalUpdatedAt?: string;
}

export interface ProposalAllowanceDTO {
  id: string;
  proposalId: string;
  description: string;
  amount: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  /** Parent proposal revision after a child mutation; see ProposalSelectionDTO. */
  proposalUpdatedAt?: string;
}

export interface CreateProposalSelectionInput {
  label: string;
  detail?: string | null;
  status?: ProposalSelectionStatus;
  dueDate?: string | null;
  /**
   * Optimistic concurrency: the proposal revision the staff editor
   * rendered. When supplied, the child write refuses with 409
   * `proposal_revision_conflict` if another writer advanced the proposal
   * first — that refusal is what lets the editor safely adopt the
   * returned `proposalUpdatedAt` after its own child change. Omitted by
   * older clients, which keep the previous unguarded behavior.
   */
  expectedUpdatedAt?: string;
}

export interface UpdateProposalSelectionInput {
  label?: string;
  detail?: string | null;
  status?: ProposalSelectionStatus;
  dueDate?: string | null;
  /** See CreateProposalSelectionInput.expectedUpdatedAt. */
  expectedUpdatedAt?: string;
}

export interface CreateProposalAllowanceInput {
  description: string;
  amount: number;
  /** See CreateProposalSelectionInput.expectedUpdatedAt. */
  expectedUpdatedAt?: string;
}

export interface UpdateProposalAllowanceInput {
  description?: string;
  amount?: number;
  /** See CreateProposalSelectionInput.expectedUpdatedAt. */
  expectedUpdatedAt?: string;
}

/** Delete child-mutation result: the parent revision after the bump. */
export interface ProposalChildDeleteResult {
  proposalUpdatedAt: string;
}

export interface ProposalQueueFilters {
  orgId: string;
  statuses?: ProposalStatus[];
  sent?: boolean;
  viewed?: boolean;
  unsigned?: boolean;
  staleBefore?: string;
  updatedAfter?: string;
  updatedBefore?: string;
  limit?: number;
  cursor?: string;
}

export interface ProposalQueueItemDTO {
  id: string;
  projectId: string;
  projectName: string;
  customerName: string | null;
  status: ProposalStatus;
  amount: number | null;
  contractId: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  updatedAt: string;
}

export interface ProposalDeliveryDTO {
  id: string;
  proposalId: string;
  eventType: string;
  deliveryChannel: string;
  recipientEmail: string | null;
  actorUserId: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: Date;
  createdAt: Date;
}

export interface CreateProposalInput {
  orgId?: string;
  estimateId?: string;
  projectId?: string;
  companyName?: string;
  showLineItemDetail?: boolean;
  scopeOfWork?: string;
  assumptions?: string;
  exclusions?: string;
  timeline?: string;
  priceLow?: number | null;
  priceHigh?: number | null;
  finalPrice?: number | null;
  paymentScheduleJson?: unknown;
  /** D10 per-proposal estimator override: null clears to inherit the
   * Settings default; {suppressed:true} hides the block on this
   * proposal; a named estimator overrides for this proposal only. */
  estimatorOverride?: StoredEstimatorOverride;
  /** S102 terms package; null clears terms on update. */
  paymentTerms?: PaymentTermsInput | null;
  termsAndConditions?: string;
  // DES-10 Status Check: set when the contractor explicitly confirmed on
  // the Status Check screen that no proposal for this project and estimate
  // was present in the loaded list, then created again. Recorded as an
  // activity event on a fresh create; never part of the idempotency hash,
  // so a retry with or without the flag still replays the same draft.
  confirmedNoMatch?: boolean;
}

export interface UpdateProposalInput extends Omit<CreateProposalInput, "estimateId" | "projectId" | "confirmedNoMatch"> {
  /**
   * Optimistic concurrency (pages audit §5.3): the proposal revision
   * (updatedAt ISO string) the editor rendered. When supplied, the
   * update refuses with 409 `proposal_revision_conflict` if another
   * tab/staff edit (or a selections/allowances change, which bumps the
   * revision) landed first, instead of silently last-write-wins on
   * price/scope/terms. Omitted by older clients — the accepted/contract
   * immutability predicate remains the guard then.
   */
  expectedUpdatedAt?: string;
}

export interface ProposalDTO {
  id: string;
  projectId: string;
  estimateId: string | null;
  // DES-10 Status Check: the create-attempt identity. Exposed so the web
  // status-check screen can match a recovery attempt to the proposal that
  // attempt created, instead of matching any proposal with the same
  // estimateId (several intake proposals can share one project). The key
  // is unique per project; it is already carried in the status-check URL.
  idempotencyKey: string | null;
  status: ProposalStatus;
  companyName: string | null;
  showLineItemDetail: boolean;
  scopeOfWork: string | null;
  assumptions: string | null;
  exclusions: string | null;
  timeline: string | null;
  priceLow: number | null;
  priceHigh: number | null;
  finalPrice: number | null;
  paymentScheduleJson: unknown;
  /** D10 stored override; null = inherit Settings default. */
  estimatorOverride: StoredEstimatorOverride;
  /** S102 cent-exact terms; null when no schedule. Set by getById. */
  paymentTerms?: PaymentTermsDTO | null;
  pdfUrl: string | null;
  termsAndConditions: string | null;
  sentAt: Date | null;
  viewedAt: Date | null;
  respondedAt: Date | null;
  // DES-10-F7: portal approval record. signerName/signerEmail/signedAt are
  // set by a governed portal accept; declinedReason by a portal decline.
  // signatureDataUrl is the drawn signature (never a free-text field alone);
  // it is the customer's own signature on their own proposal, so the portal
  // may show it back, mirroring ContractDTO.
  signerName: string | null;
  signerEmail: string | null;
  signatureDataUrl: string | null;
  signedAt: Date | null;
  declinedReason: string | null;
  changeRequestNote: string | null;
  changesRequestedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deliveries: ProposalDeliveryDTO[];
  selections: ProposalSelectionDTO[];
  allowances: ProposalAllowanceDTO[];
  // Display-only sum of the allowance rows (Copperline section 04 total,
  // e.g. $2,800). This is NOT added to finalPrice: the proposal total
  // pipeline has no clean hook for allowance sums, and wiring it in is a
  // separate follow-up (see docs/modules/proposals.md).
  allowancesTotal: number;
  // Send-path design §2: the frozen verified amounts + labels from the
  // last gated transition, when one exists. The customer portal renders
  // these labels next to the Investment and allowance amounts; staff
  // views show the same record the customer sees. Null for drafts and
  // for proposals sent before the gate landed (live render fallback).
  sendSnapshot: SendSnapshot | null;
}

export interface ProposalDraftPreviewDTO {
  companyName: string;
  normalizedJobType: string | null;
  confidenceScore: number | null;
  missingInfo: string[];
  aiQuestions: string[];
  scopeOfWork: string;
  assumptions: string;
  exclusions: string;
  timeline: string;
  priceLow: number | null;
  priceHigh: number | null;
  paymentSchedule: Array<{ label: string; amountPercent: number; notes?: string }>;
}
