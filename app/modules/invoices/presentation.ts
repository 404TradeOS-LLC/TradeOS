import { computeInvoiceBalanceCents, dollarsToCentsExact } from "./balance";
import { normalizeContractStatus, normalizeInvoiceStatus } from "../../domain/contracts";
import { InvoiceContractRelationDTO, InvoicePaymentDTO } from "./types";

export interface InvoicePaymentRecord {
  id: string;
  amount: unknown;
  paymentDate: Date;
  method: string;
  createdAt: Date;
  /** S103 succeeded refunds/reversals against this payment (audit rows). */
  refunds?: readonly { amountCents: bigint | number; status: string }[];
}

export interface InvoiceFinancials {
  paidAmount: number;
  balanceDue: number;
}

/**
 * Derives customer-facing invoice financials from the persisted invoice
 * amount and already-recorded payment rows.
 */
export function calculateInvoiceFinancials(
  amount: unknown,
  status: string,
  payments: readonly Pick<InvoicePaymentRecord, "amount" | "refunds">[],
): InvoiceFinancials {
  // Shared cent arithmetic (balance.ts): succeeded refunds/reversals
  // reduce net paid; pending/failed refunds do not move the balance;
  // persisted "paid" is authoritative even with no Payment row.
  const balance = computeInvoiceBalanceCents({
    amountCents: dollarsToCentsExact(String(amount)),
    recordedPaymentCents: payments.map((payment) => dollarsToCentsExact(String(payment.amount))),
    succeededRefundCents: payments.flatMap((payment) =>
      (payment.refunds ?? [])
        .filter((refund) => refund.status === "succeeded")
        .map((refund) => Number(refund.amountCents)),
    ),
    status: normalizeInvoiceStatus(status),
  });
  return { paidAmount: balance.paidCents / 100, balanceDue: balance.balanceCents / 100 };
}

export function toInvoicePaymentDTO(row: InvoicePaymentRecord): InvoicePaymentDTO {
  return {
    id: row.id,
    amount: Number(row.amount),
    paymentDate: row.paymentDate,
    method: row.method,
    createdAt: row.createdAt,
  };
}

export interface InvoiceContractCandidate {
  id: string;
  status: string;
  signedAt: Date | null;
  createdAt: Date;
}

/**
 * Selection rule for the contract shown on an invoice (Forge's
 * recommendation under Billy's Dec 7, 2026 use-the-recommendation rule;
 * invoices have no contract FK, and #1409 left this relation unlinked
 * for lack of a rule):
 *
 * - Only signed contracts are eligible — a draft/sent/viewed/voided
 *   contract does not govern billing yet (or any longer).
 * - The most recently signed eligible contract wins. A signed contract
 *   with no signedAt (legacy rows) ranks by createdAt.
 * - If the top rank is tied, the relation is "ambiguous" and resolves
 *   to no contract: picking one of two equally eligible agreements
 *   would misstate which terms govern the invoice. The UI links to the
 *   project's contracts list instead.
 * - No eligible contract is "none", likewise linking to the list.
 */
export function resolveInvoiceContractRelation(
  contracts: readonly InvoiceContractCandidate[]
): InvoiceContractRelationDTO {
  const eligible = contracts
    .filter((contract) => normalizeContractStatus(contract.status) === "signed")
    .map((contract) => ({
      contract,
      rankedAt: (contract.signedAt ?? contract.createdAt).getTime(),
    }))
    .sort((a, b) => b.rankedAt - a.rankedAt);

  const [winner, runnerUp] = eligible;
  if (!winner) {
    return { resolution: "none", contractId: null, status: null, signedAt: null };
  }
  if (runnerUp && runnerUp.rankedAt === winner.rankedAt) {
    return { resolution: "ambiguous", contractId: null, status: null, signedAt: null };
  }
  return {
    resolution: "resolved",
    contractId: winner.contract.id,
    status: "signed",
    signedAt: winner.contract.signedAt,
  };
}
