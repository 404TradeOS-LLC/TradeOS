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
export function onboardingIdempotencyKey(orgId: string): string {
  return `tradeos-connect-account-${orgId}`;
}

/** Fail-closed config (design §9/§13): sandbox flag + test key + test
 * webhook secret + never production. Live keys are refused outright —
 * the livemode fence stays OFF until Billy's explicit live word. */
export function requirePortalPaymentsConfig(env: NodeJS.ProcessEnv = process.env): {
  secretKey: string;
  webhookSecret: string;
} | null {
  if (!portalPaymentsEnabled(env)) return null;
  const webhookSecret = env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim() ?? "";
  if (!webhookSecret.startsWith("whsec_")) return null;
  return { secretKey: env.STRIPE_CONNECT_SECRET_KEY!.trim(), webhookSecret };
}

/** Decimal dollars (string/number from Prisma) -> integer cents, exact. */
export function dollarsToCents(value: string | number): number {
  const text = typeof value === "number" ? value.toFixed(2) : value.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error(`Cannot convert amount to cents: ${text}`);
  const cents = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] === "-" ? -cents : cents;
}
export function centsToDollars(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export const PAYABLE_INVOICE_STATUSES = ["sent", "viewed", "partially_paid", "overdue"] as const;
export function invoicePayable(status: string): boolean {
  return (PAYABLE_INVOICE_STATUSES as readonly string[]).includes(status);
}

export type RefundDecision =
  | { ok: true; amountCents: number }
  | { ok: false; reason: "not_integer_cents" | "below_minimum" | "exceeds_net_collected" };

/** Refund may not exceed net collected (collected - prior succeeded/pending refunds). */
export function decideRefund(collectedCents: number, priorRefundCents: number, requestedCents?: number): RefundDecision {
  const net = collectedCents - priorRefundCents;
  const amount = requestedCents ?? net;
  if (!Number.isInteger(amount)) return { ok: false, reason: "not_integer_cents" };
  if (amount <= 0) return { ok: false, reason: "below_minimum" };
  if (amount > net) return { ok: false, reason: "exceeds_net_collected" };
  return { ok: true, amountCents: amount };
}

/** Express onboarding status derivation from a Stripe account object. */
export function deriveOnboardingStatus(account: {
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  details_submitted?: boolean;
  requirements?: { currently_due?: string[]; disabled_reason?: string | null } | null;
}): "pending" | "complete" | "restricted" | "disabled" {
  if (account.requirements?.disabled_reason) return "disabled";
  if (account.charges_enabled && account.payouts_enabled) return "complete";
  if (account.details_submitted && (account.requirements?.currently_due?.length ?? 0) > 0) return "restricted";
  return "pending";
}

export type ConnectEventAction =
  | "record_payment" // confirmed success (card, or ACH async success)
  | "processing" // ACH initiated, not settled; balance must not move
  | "failed"
  | "expired"
  | "refund_confirmed"
  | "refund_updated" // refund.created/updated/failed: terminal states preserved
  | "dispute_opened"
  | "dispute_updated"
  | "dispute_closed"
  | "account_updated"
  | "ignore";

/** Classify a Connect webhook event; payment_status distinguishes ACH. */
export function classifyConnectEvent(type: string, object: Record<string, unknown>): ConnectEventAction {
  switch (type) {
    case "checkout.session.completed":
      return object.payment_status === "paid" ? "record_payment" : "processing";
    case "checkout.session.async_payment_succeeded":
      return "record_payment";
    case "checkout.session.async_payment_failed":
      return "failed";
    case "payment_intent.payment_failed":
      // A declined card inside hosted Checkout is retryable in the same
      // session; failing the attempt would release the one-active slot
      // while the original session stays payable (double-collect risk).
      // Only session closure (expired/async failure) ends the attempt.
      return "ignore";
    case "checkout.session.expired":
      return "expired";
    case "charge.refunded":
      return "refund_confirmed";
    case "refund.created":
    case "refund.updated":
    case "refund.failed":
      return "refund_updated";
    case "charge.dispute.created":
      return "dispute_opened";
    case "charge.dispute.updated":
    case "charge.dispute.funds_withdrawn":
    case "charge.dispute.funds_reinstated":
      return "dispute_updated";
    case "charge.dispute.closed":
      return "dispute_closed";
    case "account.updated":
      return "account_updated";
    default:
      return "ignore";
  }
}

/** Attempt status after a webhook action, or null = no transition (monotonic). */
export function nextAttemptStatus(
  current: PortalPaymentAttemptStatus,
  action: ConnectEventAction,
): PortalPaymentAttemptStatus | null {
  const target: Partial<Record<ConnectEventAction, PortalPaymentAttemptStatus>> = {
    record_payment: "succeeded",
    processing: "processing",
    failed: "failed",
    expired: "expired",
  };
  const to = target[action];
  if (!to || to === current) return null;
  return canTransition(current, to) ? to : null;
}

export type RefundStatus = "pending" | "succeeded" | "failed";

/** Stripe refund status -> local status. Terminal failure must be
 * preserved: a failed refund releases its reservation against the
 * refundable amount instead of blocking retries forever as "pending". */
export function mapRefundStatus(stripeStatus: string | undefined): RefundStatus {
  if (stripeStatus === "succeeded") return "succeeded";
  if (stripeStatus === "failed" || stripeStatus === "canceled") return "failed";
  return "pending"; // pending / requires_action / unknown: still reserved
}

/** Recorded payment method from the authoritative charge, never from
 * event order (async success can precede the processing event). */
export function methodFromChargeType(type: string | undefined): "ach" | "card" {
  return type === "us_bank_account" ? "ach" : "card";
}


// ---------------------------------------------------------------------------
// S103 disputes (design approved 2026-12-26, sandbox-only, NOT live-enabled).
// Embedded calls: owner/admin card + banner; evidence handled by Stripe
// link-out (no evidence upload in TradeOS); the customer portal stays
// silent while a dispute is open; re-requesting payment after a lost
// dispute is gated on an explicit owner/admin confirmation and NEVER
// auto-sends. Livemode fence unchanged/OFF.
// ---------------------------------------------------------------------------

/** Stripe dispute statuses (charge.dispute.* object.status). */
export const DISPUTE_STATUSES = [
  "warning_needs_response",
  "warning_under_review",
  "warning_closed",
  "needs_response",
  "under_review",
  "charge_refunded",
  "won",
  "lost",
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

const OPEN_DISPUTE_STATUSES: ReadonlySet<string> = new Set([
  "warning_needs_response",
  "warning_under_review",
  "needs_response",
  "under_review",
]);

/** Unknown statuses fail closed as "open": silence/gating beats leaking. */
export function isOpenDisputeStatus(status: string): boolean {
  if ((DISPUTE_STATUSES as readonly string[]).includes(status)) {
    return OPEN_DISPUTE_STATUSES.has(status);
  }
  return true;
}

export type DisputePresentationState =
  | "action_needed" // evidence due; owner/admin must respond in Stripe
  | "under_review" // evidence submitted / bank reviewing; wait
  | "won"
  | "lost"
  | "closed_other"; // warning_closed / charge_refunded

export function disputePresentationState(status: string): DisputePresentationState {
  switch (status) {
    case "needs_response":
    case "warning_needs_response":
      return "action_needed";
    case "under_review":
    case "warning_under_review":
      return "under_review";
    case "won":
      return "won";
    case "lost":
      return "lost";
    default:
      // warning_closed, charge_refunded, and anything unknown that is not
      // open per isOpenDisputeStatus. Unknown-open maps to action_needed
      // so it can never render as quietly resolved.
      return isOpenDisputeStatus(status) ? "action_needed" : "closed_other";
  }
}

/** Human reason label; raw Stripe reason codes stay visible for audit. */
export function disputeReasonLabel(reason: string | null | undefined): string {
  if (!reason) return "Reason not provided by Stripe";
  return reason.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export type ReRequestDecision =
  | { ok: true; autoSend: false; requiresExplicitConfirmation: true }
  | {
      ok: false;
      autoSend: false;
      reason:
        | "dispute_still_open"
        | "dispute_not_lost"
        | "no_balance_due"
        | "already_re_requested"
        | "confirmation_required";
    };

/**
 * Gated re-request (design call): only a CLOSED, LOST dispute with a real
 * reopened balance may be re-requested, only once, and only with an
 * explicit owner/admin confirmation. This decision NEVER sends anything;
 * the actual invoice send stays the existing manual owner action.
 */
export function decideDisputeReRequest(input: {
  status: string;
  balanceDueCents: number;
  alreadyReRequested: boolean;
  confirmed: boolean;
}): ReRequestDecision {
  if (isOpenDisputeStatus(input.status)) return { ok: false, autoSend: false, reason: "dispute_still_open" };
  if (input.status !== "lost") return { ok: false, autoSend: false, reason: "dispute_not_lost" };
  if (input.alreadyReRequested) return { ok: false, autoSend: false, reason: "already_re_requested" };
  if (!Number.isInteger(input.balanceDueCents) || input.balanceDueCents <= 0) {
    return { ok: false, autoSend: false, reason: "no_balance_due" };
  }
  if (!input.confirmed) return { ok: false, autoSend: false, reason: "confirmation_required" };
  return { ok: true, autoSend: false, requiresExplicitConfirmation: true };
}
