// S103 portal online payments — sandbox build prep (approved design 2026-12-21).
// Pure logic only: no Stripe calls, no DB, no keys. HARD GATE: live activation
// remains Billy's explicit word + design §13 checklist. Feature fails closed
// unless explicitly enabled with test-mode configuration in non-production.

export const PORTAL_PAYMENT_MIN_CENTS = 100; // $1.00 floor (design §6)
export const PORTAL_PAYMENT_METHODS = ["card", "us_bank_account"] as const;

export type PortalPaymentAttemptStatus =
  | "created" | "checkout_open" | "processing" | "succeeded"
  | "failed" | "expired" | "canceled" | "refunded" | "partially_refunded";

// Monotonic transitions (design §7): succeeded is terminal except refunds.
const TRANSITIONS: Record<PortalPaymentAttemptStatus, PortalPaymentAttemptStatus[]> = {
  created: ["checkout_open", "expired", "canceled", "failed"],
  checkout_open: ["processing", "succeeded", "failed", "expired", "canceled"],
  processing: ["succeeded", "failed"], // ACH async settlement
  succeeded: ["refunded", "partially_refunded"],
  partially_refunded: ["refunded"],
  failed: [], expired: [], canceled: [], refunded: [],
};

export function canTransition(from: PortalPaymentAttemptStatus, to: PortalPaymentAttemptStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export type AmountDecision =
  | { ok: true; amountCents: number }
  | { ok: false; reason: "no_balance" | "below_minimum" | "exceeds_balance" | "not_integer_cents" };

/** Server-derived amount validation; client amount is a request, never truth. */
export function decidePaymentAmount(balanceCents: number, requestedCents?: number): AmountDecision {
  if (!Number.isInteger(balanceCents) || balanceCents <= 0) return { ok: false, reason: "no_balance" };
  const amount = requestedCents ?? balanceCents;
  if (!Number.isInteger(amount)) return { ok: false, reason: "not_integer_cents" };
  if (amount < PORTAL_PAYMENT_MIN_CENTS && amount < balanceCents) return { ok: false, reason: "below_minimum" };
  if (amount > balanceCents) return { ok: false, reason: "exceeds_balance" };
  if (amount <= 0) return { ok: false, reason: "below_minimum" };
  return { ok: true, amountCents: amount };
}

/** Mode fence (design §7): staging/test accepts test-mode events only. */
export function eventModeAccepted(livemode: boolean, env: string | undefined): boolean {
  if (env === "production") return false; // flag-off until §13 gate; fail closed
  return livemode === false;
}

export function portalPaymentsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  // Sandbox only: explicit flag + test-mode key present + never production.
  if (env.NODE_ENV === "production") return false;
  if (env.PORTAL_PAYMENTS_SANDBOX !== "true") return false;
  const key = env.STRIPE_CONNECT_SECRET_KEY?.trim() ?? "";
  return key.startsWith("sk_test_");
}

export function checkoutIdempotencyKey(attemptId: string): string {
  return `tradeos-portal-pay-${attemptId}`;
}
export function refundIdempotencyKey(refundId: string): string {
  return `tradeos-refund-${refundId}`;
}
