// Cumulative billing cap (audit finding 10, Dec 27 2026).
//
// Progress and full invoices priced from the same estimate/contract had no
// cumulative ceiling: a 50% progress invoice followed by a full invoice
// billed 150% of the agreed price, and two full invoices billed 200%.
// Approved change orders were already capped per change order by the
// Option A ledger (`app/domain/changeOrderBilling.ts`); the base
// estimate/contract amount was not capped at all.
//
// The rule (Forge recommendation under Billy's Dec 7 use-the-recommendation
// rule): cumulative non-voided invoicing on a project may not exceed
//
//   cap = basis + sum(approved change orders)
//
// where basis is the signed contract amount when a signed contract governs
// the priced proposal, else the accepted proposal's final price, else the
// estimate's stated total when one was stated (Billy's number governs over
// the line sum), else the estimate total. Exceeding the cap is possible
// only with an explicit override: a named actor and a written reason,
// recorded on the invoice with the exact overage (see
// `InvoicesService.assertWithinBillingCap`). The overage amount is always
// server-derived from this evaluation — a caller can never state a smaller
// overage than the one being authorized.
//
// All math is integer cents. Dollar inputs are Decimal(14,2) columns or
// already-rounded invoice amounts, so converting through a decimal-string
// parse keeps the conversion cent-exact instead of trusting binary floats.

export type BillingCapBasisKind = "contract" | "proposal" | "estimate_stated_total" | "estimate_total";

export interface BillingCapBasis {
  kind: BillingCapBasisKind;
  /** Basis amount in integer cents, before approved change orders. */
  amountCents: number;
}

export interface BillingCapEvaluation {
  basisKind: BillingCapBasisKind;
  basisCents: number;
  approvedChangeOrderCents: number;
  /** basis + approved change orders: the cumulative ceiling. */
  capCents: number;
  /** Non-voided invoices already on the project (excluding the candidate). */
  priorBilledCents: number;
  /** The invoice being created/edited/sent. */
  invoiceCents: number;
  cumulativeCents: number;
  /** Cap still available before this invoice; negative once already over. */
  remainingBeforeCents: number;
  /** Amount by which this invoice exceeds the cap; 0 when within it. */
  overageCents: number;
  withinCap: boolean;
}

/**
 * Convert a dollar amount (number, numeric string, or Prisma Decimal-like
 * with toString) to integer cents, cent-exact for two-decimal values.
 * Returns null for non-finite or unparseable input so callers fail closed
 * instead of capping against NaN.
 */
export function dollarsToBillingCents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === "string" ? value.trim() : String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    // Numbers in exponent form or with float noise (e.g. 0.1 + 0.2) fall
    // back to rounded multiplication; persisted Decimal(14,2) values and
    // roundCurrency outputs always take the exact path above.
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return null;
    return Math.round((numeric + Number.EPSILON * Math.sign(numeric)) * 100);
  }
  const [, sign, whole, fraction = ""] = match;
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  // A third decimal digit rounds half away from zero, matching
  // roundCurrency in the invoice service.
  const rounded = fraction.length > 2 && Number(fraction[2]) >= 5 ? cents + 1 : cents;
  if (!Number.isSafeInteger(rounded)) return null;
  return sign === "-" ? -rounded : rounded;
}

export function evaluateBillingCap(input: {
  basis: BillingCapBasis;
  approvedChangeOrderCents: number;
  priorBilledCents: number;
  invoiceCents: number;
}): BillingCapEvaluation {
  const capCents = input.basis.amountCents + input.approvedChangeOrderCents;
  const cumulativeCents = input.priorBilledCents + input.invoiceCents;
  const overageCents = Math.max(0, cumulativeCents - capCents);
  return {
    basisKind: input.basis.kind,
    basisCents: input.basis.amountCents,
    approvedChangeOrderCents: input.approvedChangeOrderCents,
    capCents,
    priorBilledCents: input.priorBilledCents,
    invoiceCents: input.invoiceCents,
    cumulativeCents,
    remainingBeforeCents: capCents - input.priorBilledCents,
    overageCents,
    withinCap: overageCents === 0,
  };
}

/** "$1,234.56" / "-$1,234.56" for cap messages; always cent-exact. */
export function formatBillingCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  const dollars = Math.floor(absolute / 100).toLocaleString("en-US");
  const remainder = String(absolute % 100).padStart(2, "0");
  return `${sign}$${dollars}.${remainder}`;
}

export const BILLING_CAP_BASIS_LABELS: Record<BillingCapBasisKind, string> = {
  contract: "signed contract amount",
  proposal: "accepted proposal price",
  estimate_stated_total: "estimate stated total",
  estimate_total: "estimate total",
};
