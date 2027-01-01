// S103 portal online payments — sandbox service (design approved
// 2026-12-21, §16). Stripe Connect Express direct charges, hosted
// Checkout, webhook-only exactly-once recording, owner/admin refunds.
//
// LIVEMODE FENCE STAYS OFF: every entry point fails closed unless
// PORTAL_PAYMENTS_SANDBOX=true with an sk_test_ key + Connect webhook
// secret in a non-production environment (portalPayments.ts). No live
// keys, no live customer money; live activation is Billy's explicit
// word + design §13 ten-box checklist (incl. LLC/EIN).
import { createHash } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import type { AuthContext } from "../../backend/auth/context";
import { ApiError } from "../../backend/middleware/errorHandler";
import { basePrisma, prisma } from "../../db/client";
import { runWithDatabaseSession, runWithPortalDatabaseSession } from "../../db/requestSession";
import { getTradeOsAppUrl } from "../billing/config";
import { stripeRequest } from "../billing/stripeRest";
import type { StripeEventEnvelope } from "../billing/types";
import type { CustomerPortalContext } from "../customer-portal/service";
import { computeInvoiceBalanceCents, deriveInvoicePaymentStatus } from "../invoices/balance";
import {
  centsToDollars,
  checkoutIdempotencyKey,
  classifyConnectEvent,
  decideDisputeReRequest,
  disputePresentationState,
  disputeReasonLabel,
  isOpenDisputeStatus,
  DISPUTE_STATUSES,
  decidePaymentAmount,
  decideRefund,
  deriveOnboardingStatus,
  dollarsToCents,
  eventModeAccepted,
  invoicePayable,
  mapRefundStatus,
  methodFromChargeType,
  nextAttemptStatus,
  onboardingIdempotencyKey,
  refundIdempotencyKey,
  requirePortalPaymentsConfig,
  PORTAL_PAYMENT_METHODS,
  type PortalPaymentAttemptStatus,
} from "./portalPayments";

type StripeFn = typeof stripeRequest;
const CHECKOUT_TTL_MS = 2 * 60 * 60 * 1000; // design §6: ~2h session expiry
const ACTIVE_ATTEMPT_STATUSES = ["created", "checkout_open", "processing"] as const;

interface StripeAccount {
  id: string;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  details_submitted?: boolean;
  requirements?: { currently_due?: string[]; disabled_reason?: string | null } | null;
}
interface StripeCheckoutSession {
  id: string;
  url?: string | null;
  amount_total?: number | null;
  currency?: string | null;
  payment_status?: string | null;
  payment_intent?: string | { id: string; latest_charge?: string | { id: string } | null } | null;
  metadata?: Record<string, string> | null;
  client_reference_id?: string | null;
}

export class PortalPaymentsService {
  constructor(private readonly stripe: StripeFn = stripeRequest) {}

  private config() {
    const config = requirePortalPaymentsConfig();
    if (!config) throw new ApiError(503, "Portal online payments are not enabled");
    return config;
  }

  /** Balance in exact cents: invoice amount - recorded payments + succeeded refunds. */
  private async invoiceBalanceCents(invoiceId: string, amount: unknown): Promise<number> {
    const [payments, refunds] = await Promise.all([
      prisma.payment.findMany({ where: { invoiceId, status: "recorded" }, select: { amount: true } }),
      prisma.paymentRefund.findMany({
        where: { status: "succeeded", payment: { invoiceId } },
        select: { amountCents: true },
      }),
    ]);
    // Shared cent arithmetic with office presentation/queue (balance.ts):
    // clamped so overpayment/refund-excess matches office exactly.
    return computeInvoiceBalanceCents({
      amountCents: dollarsToCents(String(amount)),
      recordedPaymentCents: payments.map((p) => dollarsToCents(String(p.amount))),
      succeededRefundCents: refunds.map((r) => Number(r.amountCents)),
    }).balanceCents;
  }

  private async assertPortalInvoice(context: CustomerPortalContext, invoiceId: string) {
    // Org/customer resolve from the portal session, never request ids;
    // a foreign invoice is indistinguishable from nonexistent (design §9).
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, project: { orgId: context.orgId, customerId: context.customerId } },
      select: { id: true, status: true, amount: true, invoiceNumber: true, projectId: true },
    });
    if (!invoice || invoice.status === "draft") throw new ApiError(404, `Invoice ${invoiceId} not found`);
    return invoice;
  }

  async eligibility(context: CustomerPortalContext, invoiceId: string) {
    const invoice = await this.assertPortalInvoice(context, invoiceId);
    const balanceCents = await this.invoiceBalanceCents(invoice.id, invoice.amount);
    const account = await prisma.orgPaymentAccount.findUnique({
      where: { orgId: context.orgId },
      select: { chargesEnabled: true, livemode: true },
    });
    // Portal silent while a dispute is open (design 2026-12-26): online
    // payment hides with no dispute mention, so the customer cannot
    // double-pay while Stripe holds the disputed funds. The signal is
    // the attempt failure_code (portal-readable own row); dispute rows
    // themselves have no portal RLS policy and never reach the portal.
    const openDisputeAttempt = await prisma.portalPaymentAttempt.findFirst({
      where: { invoiceId, failureCode: "dispute_open" },
      select: { id: true },
    });
    const enabled =
      requirePortalPaymentsConfig() !== null &&
      account?.chargesEnabled === true &&
      account.livemode === false &&
      invoicePayable(invoice.status) &&
      balanceCents > 0 &&
      !openDisputeAttempt;
    const processing = await prisma.portalPaymentAttempt.findFirst({
      where: { invoiceId, status: "processing" },
      select: { id: true, amountCents: true },
    });
    return {
      enabled,
      invoiceId,
      status: invoice.status,
      // Portal display is rounded whole dollars; the charge is cent-exact
      // and the confirmation step shows exact cents (design §6).
      balanceDueRoundedDollars: Math.round(balanceCents / 100),
      balanceDueCents: balanceCents,
      processing: processing
        ? { attemptId: processing.id, amountCents: Number(processing.amountCents) }
        : null,
    };
  }

  /**
   * Checkout with commit-before-provider identity: the attempt row is
   * committed in a short portal transaction BEFORE the Stripe call, so
   * a timeout/rollback can never orphan a payable session. A retry
   * reuses the same attempt id (and therefore the same Stripe
   * idempotency key) instead of minting a second session.
   */
  async createCheckout(
    context: CustomerPortalContext,
    invoiceId: string,
    requestedCents?: number,
    portalSessionHash = "",
  ) {
    const config = this.config();
    const portalTx = <T>(operation: () => Promise<T>) =>
      runWithPortalDatabaseSession(basePrisma, context, operation, "customer_portal", portalSessionHash);

    const plan = await portalTx(async () => {
      const invoice = await this.assertPortalInvoice(context, invoiceId);
      if (!invoicePayable(invoice.status)) throw new ApiError(409, "This invoice is not payable online");
      // Portal silent while a dispute is open: generic refusal, no
      // dispute detail ever reaches the customer portal.
      const openDisputeAttempt = await prisma.portalPaymentAttempt.findFirst({
        where: { invoiceId, failureCode: "dispute_open" },
        select: { id: true },
      });
      if (openDisputeAttempt) throw new ApiError(409, "This invoice is not payable online");
      const account = await prisma.orgPaymentAccount.findUnique({ where: { orgId: context.orgId } });
      if (!account?.chargesEnabled || account.livemode) {
        throw new ApiError(409, "Online payments are not enabled for this contractor");
      }
      const balanceCents = await this.invoiceBalanceCents(invoice.id, invoice.amount);
      const decision = decidePaymentAmount(balanceCents, requestedCents);
      if (!decision.ok) throw new ApiError(422, `Payment amount refused: ${decision.reason}`);
      const prior = await prisma.portalPaymentAttempt.findFirst({
        where: { invoiceId, status: { in: [...ACTIVE_ATTEMPT_STATUSES] } },
        orderBy: { createdAt: "desc" },
      });
      if (prior?.status === "processing") {
        throw new ApiError(409, "A bank payment for this invoice is still processing");
      }
      return { invoice, account, decision, prior };
    });

    // Retire a prior open session at the provider first (outside any
    // transaction); only then release its active-attempt slot locally.
    if (plan.prior?.status === "checkout_open" && plan.prior.checkoutSessionId) {
      await this.stripe(`/checkout/sessions/${encodeURIComponent(plan.prior.checkoutSessionId)}/expire`, {
        method: "POST",
        secretKey: config.secretKey,
        stripeAccount: plan.account.providerAccountId,
      });
    }

    const attempt = await portalTx(async () => {
      const prior = plan.prior
        ? await prisma.portalPaymentAttempt.findUnique({ where: { id: plan.prior.id } })
        : null;
      if (prior && prior.status === "created" && prior.expiresAt.getTime() > Date.now()) {
        // Uncertain earlier provider call: reuse its identity when the
        // amount matches; never mint a competing session beside it.
        if (Number(prior.amountCents) === plan.decision.amountCents) return prior;
        throw new ApiError(409, "A checkout for a different amount is already in progress; retry shortly");
      }
      if (prior && (prior.status === "checkout_open" || prior.status === "created")) {
        await prisma.portalPaymentAttempt.update({ where: { id: prior.id }, data: { status: "expired" } });
      } else if (prior) {
        throw new ApiError(409, "A payment for this invoice is already in progress");
      }
      // Re-validate balance inside the reservation transaction.
      const invoice = await this.assertPortalInvoice(context, invoiceId);
      const balanceCents = await this.invoiceBalanceCents(invoice.id, invoice.amount);
      const decision = decidePaymentAmount(balanceCents, plan.decision.amountCents);
      if (!decision.ok) throw new ApiError(422, `Payment amount refused: ${decision.reason}`);
      try {
        return await prisma.portalPaymentAttempt.create({
          data: {
            orgId: context.orgId,
            invoiceId,
            customerId: context.customerId,
            amountCents: BigInt(decision.amountCents),
            expiresAt: new Date(Date.now() + CHECKOUT_TTL_MS),
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new ApiError(409, "A payment for this invoice is already in progress");
        }
        throw error;
      }
    });

    const appUrl = getTradeOsAppUrl();
    // Provider call outside every transaction; the committed attempt id
    // is the idempotency identity. On error the attempt stays 'created'
    // so a retry replays/reconciles this same operation.
    const session = await this.stripe<StripeCheckoutSession>("/checkout/sessions", {
      method: "POST",
      secretKey: config.secretKey,
      stripeAccount: plan.account.providerAccountId,
      idempotencyKey: checkoutIdempotencyKey(attempt.id),
      body: {
        mode: "payment",
        payment_method_types: [...PORTAL_PAYMENT_METHODS],
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: Number(attempt.amountCents),
              product_data: { name: `Invoice #${plan.invoice.invoiceNumber}` },
            },
          },
        ],
        client_reference_id: attempt.id,
        metadata: { orgId: context.orgId, invoiceId, attemptId: attempt.id },
        payment_intent_data: {
          metadata: { orgId: context.orgId, invoiceId, attemptId: attempt.id },
        },
        success_url: `${appUrl}/customer-portal/invoices/${invoiceId}?payment=return`,
        cancel_url: `${appUrl}/customer-portal/invoices/${invoiceId}?payment=cancelled`,
        expires_at: Math.floor(attempt.expiresAt.getTime() / 1000),
      },
    });
    if (!session.url) throw new ApiError(502, "Stripe did not return a Checkout URL");
    await portalTx(() =>
      prisma.portalPaymentAttempt.update({
        where: { id: attempt.id },
        data: { status: "checkout_open", checkoutSessionId: session.id },
      }),
    );
    return { attemptId: attempt.id, checkoutUrl: session.url, amountCents: Number(attempt.amountCents) };
  }

  async getAccount(auth: AuthContext) {
    return runWithDatabaseSession(basePrisma, auth, async () => {
      const account = await prisma.orgPaymentAccount.findUnique({ where: { orgId: auth.orgId } });
      if (!account) return { onboardingStatus: "not_started", chargesEnabled: false, payoutsEnabled: false, sandboxEnabled: requirePortalPaymentsConfig() !== null };
      return {
        onboardingStatus: account.onboardingStatus,
        chargesEnabled: account.chargesEnabled,
        payoutsEnabled: account.payoutsEnabled,
        livemode: account.livemode,
        sandboxEnabled: requirePortalPaymentsConfig() !== null,
      };
    });
  }

  /** Express onboarding (sandbox/test mode only via config fence).
   * Provider calls run outside transactions; the org-scoped
   * idempotency key makes account creation safely retryable. */
  async createOnboardingLink(auth: AuthContext) {
    const config = this.config();
    const staffTx = <T>(operation: () => Promise<T>) => runWithDatabaseSession(basePrisma, auth, operation);
    let account = await staffTx(() => prisma.orgPaymentAccount.findUnique({ where: { orgId: auth.orgId } }));
    if (!account) {
      const created = await this.stripe<StripeAccount>("/accounts", {
        method: "POST",
        secretKey: config.secretKey,
        idempotencyKey: onboardingIdempotencyKey(auth.orgId),
        body: {
          type: "express",
          country: "US",
          capabilities: {
            card_payments: { requested: true },
            transfers: { requested: true },
            us_bank_account_ach_payments: { requested: true },
          },
          metadata: { orgId: auth.orgId },
        },
      });
      account = await staffTx(async () => {
        try {
          return await prisma.orgPaymentAccount.create({
            data: {
              orgId: auth.orgId,
              providerAccountId: created.id,
              onboardingStatus: deriveOnboardingStatus(created),
              chargesEnabled: created.charges_enabled === true,
              payoutsEnabled: created.payouts_enabled === true,
              livemode: false,
            },
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            const existing = await prisma.orgPaymentAccount.findUnique({ where: { orgId: auth.orgId } });
            if (existing) return existing;
          }
          throw error;
        }
      });
    }
    const appUrl = getTradeOsAppUrl();
    const link = await this.stripe<{ url?: string }>("/account_links", {
      method: "POST",
      secretKey: config.secretKey,
      body: {
        account: account.providerAccountId,
        type: "account_onboarding",
        refresh_url: `${appUrl}/settings/payments?onboarding=refresh`,
        return_url: `${appUrl}/settings/payments?onboarding=return`,
      },
    });
    if (!link.url) throw new ApiError(502, "Stripe did not return an onboarding URL");
    if (account.onboardingStatus === "not_started") {
      await staffTx(() =>
        prisma.orgPaymentAccount.update({
          where: { id: account!.id },
          data: { onboardingStatus: "pending" },
        }),
      );
    }
    return { url: link.url, onboardingStatus: account.onboardingStatus };
  }

  /**
   * Owner/admin refund (design §8) with commit-before-provider
   * identity: the pending reservation row commits in a short staff
   * transaction BEFORE the Stripe call. A timeout leaves the
   * reservation pending (never rolled back, never marked failed on
   * uncertainty); a retry reuses the same row + idempotency key and
   * reconciles the original operation instead of refunding twice.
   * Terminal failure arrives via refund.failed/updated and releases
   * the reservation.
   *
   * A caller-supplied request key (audit Dec 27, lane 03 finding 4)
   * additionally binds the HTTP operation itself: a keyed retry after
   * the provider call committed replays the original refund row
   * instead of reserving a second refund, and the same key with
   * different details is a 409. Unkeyed legacy calls keep the
   * uncertain-reservation reconcile behavior above.
   */
  async refund(
    auth: AuthContext,
    paymentId: string,
    input: { amountCents?: number; reason: string },
    requestKey?: string,
  ) {
    const config = this.config();
    const staffTx = <T>(operation: () => Promise<T>) => runWithDatabaseSession(basePrisma, auth, operation);
    const createRequestKey = requestKey?.toLowerCase();
    const createRequestHash = createRequestKey ? refundRequestHash(input) : null;

    const reserve = () =>
      staffTx(async () => {
        const payment = await prisma.payment.findFirst({
          where: { id: paymentId, orgId: auth.orgId },
          include: { attempt: true },
        });
        if (!payment?.attempt || !payment.providerChargeId) {
          throw new ApiError(404, "Portal payment not found");
        }
        const account = await prisma.orgPaymentAccount.findUnique({ where: { orgId: auth.orgId } });
        if (!account) throw new ApiError(409, "No connected payment account");

        // Keyed replay: this exact operation already reserved a refund.
        // With a provider id the operation is settled/pending at Stripe,
        // so return the row without another provider call; without one
        // the earlier call is uncertain and falls through to reconcile
        // under the same refund id (same Stripe idempotency key).
        if (createRequestKey) {
          const existing = await prisma.paymentRefund.findFirst({
            where: { orgId: auth.orgId, paymentId, createRequestKey },
          });
          if (existing) {
            if (existing.createRequestHash !== createRequestHash) {
              throw new ApiError(
                409,
                "This refund request key was already used with different details. Check the payment refunds before starting another refund.",
              );
            }
            return { refund: existing, payment, account, replayed: true as const };
          }
        }

        // No refund while a dispute is open on this payment: Stripe holds
        // the disputed funds; refunding beside it double-returns money.
        const openDispute = await prisma.paymentDispute.findFirst({
          where: { paymentId, status: { in: ["warning_needs_response", "warning_under_review", "needs_response", "under_review"] } },
          select: { id: true },
        });
        if (openDispute || payment.attempt.failureCode === "dispute_open") {
          throw new ApiError(409, "A dispute is open on this payment; resolve it in Stripe before refunding");
        }

        // Uncertain earlier operation: same identity, reconcile first.
        const uncertain = await prisma.paymentRefund.findFirst({
          where: { paymentId, status: "pending", providerRefundId: null },
          orderBy: { createdAt: "asc" },
        });
        if (uncertain) {
          if (input.amountCents !== undefined && input.amountCents !== Number(uncertain.amountCents)) {
            throw new ApiError(409, "An earlier refund is still being reconciled; retry it before starting another");
          }
          if (createRequestKey && uncertain.createRequestKey && uncertain.createRequestKey !== createRequestKey) {
            throw new ApiError(409, "An earlier refund is still being reconciled; retry it before starting another");
          }
          // Stamp an unkeyed uncertain reservation with this caller's key
          // so their later retry replays this row instead of reserving a
          // second refund once the provider call lands.
          const refund =
            createRequestKey && !uncertain.createRequestKey
              ? await prisma.paymentRefund.update({
                  where: { id: uncertain.id },
                  data: { createRequestKey, createRequestHash },
                })
              : uncertain;
          return { refund, payment, account, replayed: Boolean(createRequestKey) };
        }

        const prior = await prisma.paymentRefund.findMany({
          where: { paymentId, status: { in: ["pending", "succeeded"] } },
          select: { amountCents: true },
        });
        const decision = decideRefund(
          dollarsToCents(String(payment.amount)),
          prior.reduce((sum, r) => sum + Number(r.amountCents), 0),
          input.amountCents,
        );
        if (!decision.ok) throw new ApiError(422, `Refund refused: ${decision.reason}`);
        const refund = await prisma.paymentRefund.create({
          data: {
            orgId: auth.orgId,
            paymentId,
            attemptId: payment.attempt.id,
            amountCents: BigInt(decision.amountCents),
            reason: input.reason,
            initiatedBy: auth.userId,
            ...(createRequestKey ? { createRequestKey, createRequestHash } : {}),
          },
        });
        return { refund, payment, account, replayed: false as const };
      });

    // Concurrent keyed submits can both miss the replay lookup; the
    // (org, payment, key) unique index rejects the loser, whose fresh
    // reservation then finds the winner's row and replays it.
    let reserved: Awaited<ReturnType<typeof reserve>> | undefined;
    for (let attempt = 0; attempt < 3 && !reserved; attempt += 1) {
      try {
        reserved = await reserve();
      } catch (error) {
        const isKeyRace =
          createRequestKey &&
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002";
        if (!isKeyRace || attempt === 2) throw error;
      }
    }
    if (!reserved) throw new ApiError(409, "An earlier refund is still being reconciled; retry it before starting another");

    if (reserved.replayed && reserved.refund.providerRefundId) {
      return {
        refundId: reserved.refund.id,
        amountCents: Number(reserved.refund.amountCents),
        status: reserved.refund.status,
        replayed: true,
      };
    }

    const created = await this.stripe<{ id: string; status?: string }>("/refunds", {
      method: "POST",
      secretKey: config.secretKey,
      stripeAccount: reserved.account.providerAccountId,
      idempotencyKey: refundIdempotencyKey(reserved.refund.id),
      body: {
        charge: reserved.payment.providerChargeId!,
        amount: Number(reserved.refund.amountCents),
        metadata: { orgId: auth.orgId, refundId: reserved.refund.id, attemptId: reserved.payment.attempt!.id },
      },
    });
    const status = mapRefundStatus(created.status);
    await staffTx(async () => {
      await prisma.paymentRefund.update({
        where: { id: reserved.refund.id },
        data: { providerRefundId: created.id, status },
      });
      if (status === "succeeded") {
        await this.recomputeAfterRefund(reserved.payment.invoiceId, reserved.payment.attempt!.id);
      }
    });
    return {
      refundId: reserved.refund.id,
      amountCents: Number(reserved.refund.amountCents),
      status,
      replayed: reserved.replayed,
    };
  }

  /**
   * Owner/admin dispute read model for the invoice card + banner
   * (design 2026-12-26). Dark/sandbox-fail-closed: with the livemode
   * fence off this returns enabled:false and no rows, so the UI hides
   * entirely. Controller restricts to owner/admin; RLS does too.
   */
  async listInvoiceDisputes(auth: AuthContext, invoiceId: string) {
    if (requirePortalPaymentsConfig() === null) return { enabled: false, disputes: [] as unknown[] };
    return runWithDatabaseSession(basePrisma, auth, async () => {
      const invoice = await prisma.invoice.findFirst({
        where: { id: invoiceId, project: { orgId: auth.orgId } },
        select: { id: true, amount: true },
      });
      if (!invoice) throw new ApiError(404, `Invoice ${invoiceId} not found`);
      const [rows, balanceCents] = await Promise.all([
        prisma.paymentDispute.findMany({ where: { invoiceId, orgId: auth.orgId }, orderBy: { openedAt: "desc" } }),
        this.invoiceBalanceCents(invoice.id, invoice.amount),
      ]);
      return {
        enabled: true,
        disputes: rows.map((row) => ({
          id: row.id,
          providerDisputeId: row.providerDisputeId,
          amountCents: Number(row.amountCents),
          currency: row.currency,
          reason: row.reason,
          reasonLabel: disputeReasonLabel(row.reason),
          status: row.status,
          state: disputePresentationState(row.status),
          open: isOpenDisputeStatus(row.status),
          evidenceDueBy: row.evidenceDueBy?.toISOString() ?? null,
          openedAt: row.openedAt.toISOString(),
          closedAt: row.closedAt?.toISOString() ?? null,
          reRequestedAt: row.reRequestedAt?.toISOString() ?? null,
          // Gated re-request preview: never auto-sends (design call).
          reRequest: decideDisputeReRequest({
            status: row.status,
            balanceDueCents: balanceCents,
            alreadyReRequested: row.reRequestedAt !== null,
            confirmed: true,
          }),
        })),
      };
    });
  }

  /**
   * Stripe link-out for evidence (design call): TradeOS never collects
   * evidence. Mints a single-use Express Dashboard login link for the
   * connected account; the owner/admin responds to the dispute there.
   * Sandbox fence applies; no live dashboard links while fence is off.
   */
  async createDisputeStripeLink(auth: AuthContext, disputeId: string) {
    const config = this.config();
    const account = await runWithDatabaseSession(basePrisma, auth, async () => {
      const dispute = await prisma.paymentDispute.findFirst({
        where: { id: disputeId, orgId: auth.orgId },
        select: { id: true, providerDisputeId: true },
      });
      if (!dispute) throw new ApiError(404, "Dispute not found");
      const acct = await prisma.orgPaymentAccount.findUnique({ where: { orgId: auth.orgId } });
      if (!acct || acct.livemode) throw new ApiError(409, "No sandbox connected payment account");
      return { acct, dispute };
    });
    const link = await this.stripe<{ url?: string }>(
      `/accounts/${encodeURIComponent(account.acct.providerAccountId)}/login_links`,
      { method: "POST", secretKey: config.secretKey },
    );
    if (!link.url) throw new ApiError(502, "Stripe did not return a dashboard link");
    return { url: link.url, providerDisputeId: account.dispute.providerDisputeId };
  }

  /**
   * Gated re-request after a lost dispute (design call): explicit
   * owner/admin confirmation, recorded once, and it NEVER sends
   * anything — no email, no portal message. Sending the invoice again
   * stays the existing manual owner action after this gate.
   */
  async confirmDisputeReRequest(auth: AuthContext, disputeId: string, confirmed: boolean) {
    this.config(); // sandbox fence: dark while livemode fence is off
    return runWithDatabaseSession(basePrisma, auth, async () => {
      const dispute = await prisma.paymentDispute.findFirst({ where: { id: disputeId, orgId: auth.orgId } });
      if (!dispute) throw new ApiError(404, "Dispute not found");
      const invoice = await prisma.invoice.findUnique({
        where: { id: dispute.invoiceId },
        select: { id: true, amount: true },
      });
      if (!invoice) throw new ApiError(404, "Invoice not found");
      const balanceCents = await this.invoiceBalanceCents(invoice.id, invoice.amount);
      const decision = decideDisputeReRequest({
        status: dispute.status,
        balanceDueCents: balanceCents,
        alreadyReRequested: dispute.reRequestedAt !== null,
        confirmed,
      });
      if (!decision.ok) throw new ApiError(409, `Re-request refused: ${decision.reason}`);
      const updated = await prisma.paymentDispute.update({
        where: { id: dispute.id },
        data: { reRequestedAt: new Date(), reRequestedBy: auth.userId },
      });
      return {
        disputeId: updated.id,
        reRequestedAt: updated.reRequestedAt?.toISOString() ?? null,
        balanceDueCents: balanceCents,
        autoSend: false as const,
        sent: false as const,
        nextStep: "Send the invoice again manually when ready — nothing was sent automatically.",
      };
    });
  }

  private async recomputeAfterRefund(invoiceId: string, attemptId: string) {
    const attempt = await prisma.portalPaymentAttempt.findUnique({ where: { id: attemptId } });
    if (attempt && (attempt.status === "succeeded" || attempt.status === "partially_refunded")) {
      const refunds = await prisma.paymentRefund.findMany({
        where: { attemptId, status: "succeeded" },
        select: { amountCents: true },
      });
      const refunded = refunds.reduce((sum, r) => sum + Number(r.amountCents), 0);
      const status = refunded >= Number(attempt.amountCents) ? "refunded" : "partially_refunded";
      if (status !== attempt.status) {
        await prisma.portalPaymentAttempt.update({ where: { id: attemptId }, data: { status } });
      }
    }
    await this.recomputeInvoiceStatus(prisma, invoiceId);
  }

  private async recomputeInvoiceStatus(db: typeof prisma | Prisma.TransactionClient, invoiceId: string) {
    const invoice = await db.invoice.findUnique({
      where: { id: invoiceId },
      select: { id: true, status: true, amount: true },
    });
    if (!invoice || invoice.status === "draft" || invoice.status === "void") return;
    const payments = await db.payment.findMany({
      where: { invoiceId, status: "recorded" },
      select: { amount: true },
    });
    const refunds = await db.paymentRefund.findMany({
      where: { status: "succeeded", payment: { invoiceId } },
      select: { amountCents: true },
    });
    const amountCents = dollarsToCents(String(invoice.amount));
    const { netPaidCents } = computeInvoiceBalanceCents({
      amountCents,
      recordedPaymentCents: payments.map((p) => dollarsToCents(String(p.amount))),
      succeededRefundCents: refunds.map((r) => Number(r.amountCents)),
    });
    const status = deriveInvoicePaymentStatus(amountCents, netPaidCents);
    if (status !== invoice.status) {
      await db.invoice.update({
        where: { id: invoiceId },
        data: { status, paidAt: status === "paid" ? new Date() : null },
      });
    }
  }

  /**
   * Connect webhook: verify-then-dedupe-then-process. Events are hints;
   * authoritative session state is re-retrieved from Stripe (S090
   * doctrine). Exactly-once is structural: event-id PK, unique
   * attempt/payment/charge constraints, monotonic attempt transitions.
   */
  async processConnectWebhook(event: StripeEventEnvelope): Promise<{ duplicate: boolean; quarantined?: boolean }> {
    const config = this.config();
    if (!eventModeAccepted(event.livemode === true, process.env.NODE_ENV)) {
      throw new ApiError(400, "Stripe event mode does not match this environment");
    }
    const object = event.data.object;
    const providerAccountId =
      event.type === "account.updated" ? String(object.id ?? "") : (event.account ?? "");
    if (!providerAccountId) throw new ApiError(422, "Connect event is missing its account id");

    // Account -> org resolution on the narrow lookup plane; metadata is
    // cross-checked inside the org session, never trusted for tenancy.
    const account = await basePrisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`
        select set_config('app.session_source', 'stripe_connect_webhook_lookup', true)
      `);
      return tx.orgPaymentAccount.findUnique({ where: { provider_providerAccountId: { provider: "stripe_connect", providerAccountId } } });
    });
    if (!account) throw new ApiError(422, "Connect event account is not a TradeOS payment account");
    const orgId = account.orgId;

    // Hydrate authoritative state before opening the write tx. Events
    // are hints only: account.updated snapshots can arrive out of
    // order, so the connected account is re-retrieved; the charge is
    // retrieved so the recorded method never depends on event order.
    let session: StripeCheckoutSession | null = null;
    let authoritativeAccount: StripeAccount | null = null;
    let authoritativeDispute: Record<string, unknown> | null = null;
    let chargeMethodType: string | undefined;
    const action = classifyConnectEvent(event.type, object);
    if (action === "account_updated") {
      authoritativeAccount = await this.stripe<StripeAccount>(
        `/accounts/${encodeURIComponent(providerAccountId)}`,
        { secretKey: config.secretKey },
      );
    }
    if (
      (action === "dispute_opened" || action === "dispute_updated" || action === "dispute_closed") &&
      typeof object.id === "string" &&
      object.id.startsWith("dp_")
    ) {
      // Authoritative dispute state (status/amount/evidence deadline),
      // never the event payload alone (S090 doctrine).
      authoritativeDispute = await this.stripe<Record<string, unknown>>(
        `/disputes/${encodeURIComponent(object.id)}`,
        { secretKey: config.secretKey, stripeAccount: providerAccountId },
      );
    }
    if (typeof object.id === "string" && object.id.startsWith("cs_")) {
      session = await this.stripe<StripeCheckoutSession>(
        `/checkout/sessions/${encodeURIComponent(object.id)}`,
        { secretKey: config.secretKey, stripeAccount: providerAccountId },
      );
      // Expand the PaymentIntent so the charge id (exactly-once fence +
      // refund target) is authoritative, not event-payload-derived.
      if (typeof session.payment_intent === "string") {
        const pi = await this.stripe<{ id: string; latest_charge?: string | { id: string } | null }>(
          `/payment_intents/${encodeURIComponent(session.payment_intent)}`,
          { secretKey: config.secretKey, stripeAccount: providerAccountId },
        );
        session = { ...session, payment_intent: pi };
      }
      const piObject = session.payment_intent;
      const chargeIdForMethod =
        piObject && typeof piObject === "object"
          ? typeof piObject.latest_charge === "string"
            ? piObject.latest_charge
            : (piObject.latest_charge?.id ?? null)
          : null;
      if (chargeIdForMethod) {
        const charge = await this.stripe<{ payment_method_details?: { type?: string } | null }>(
          `/charges/${encodeURIComponent(chargeIdForMethod)}`,
          { secretKey: config.secretKey, stripeAccount: providerAccountId },
        );
        chargeMethodType = charge.payment_method_details?.type;
      }
    }

    return basePrisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`
        select
          set_config('app.org_id', ${orgId}, true),
          set_config('app.role', 'owner', true),
          set_config('app.session_source', 'stripe_connect_webhook', true)
      `);
      const inserted = await tx.$queryRaw<Array<{ stripeEventId: string }>>(Prisma.sql`
        insert into stripe_webhook_events
          (stripe_event_id, org_id, event_type, stripe_created_at, endpoint, livemode, outcome)
        values (
          ${event.id}, ${orgId}::uuid, ${event.type},
          ${event.created ? new Date(event.created * 1000) : null},
          'connect', ${event.livemode === true}, 'processed'
        )
        on conflict (stripe_event_id) do nothing
        returning stripe_event_id as "stripeEventId"
      `);
      if (inserted.length === 0) return { duplicate: true };

      const quarantine = async () => {
        const affected = await tx.$executeRaw(Prisma.sql`
          update stripe_webhook_events set outcome = 'quarantined'
          where stripe_event_id = ${event.id} and org_id = ${orgId}::uuid
        `);
        if (affected !== 1) {
          // Never acknowledge a quarantine that did not persist; the
          // transaction (incl. the journal insert) rolls back and
          // Stripe redelivers.
          throw new ApiError(500, "Quarantine outcome could not be recorded");
        }
        return { duplicate: false, quarantined: true };
      };

      if (action === "account_updated") {
        const acct = authoritativeAccount ?? (object as unknown as StripeAccount);
        await tx.orgPaymentAccount.update({
          where: { id: account.id },
          data: {
            onboardingStatus: deriveOnboardingStatus(acct),
            chargesEnabled: acct.charges_enabled === true,
            payoutsEnabled: acct.payouts_enabled === true,
            requirementsDue: (acct.requirements?.currently_due ?? []) as Prisma.InputJsonValue,
          },
        });
        return { duplicate: false };
      }
      if (action === "ignore") return { duplicate: false };

      // Resolve the attempt within the resolved org only.
      const attemptId =
        session?.client_reference_id ??
        session?.metadata?.attemptId ??
        (typeof (object.metadata as Record<string, unknown> | undefined)?.attemptId === "string"
          ? String((object.metadata as Record<string, unknown>).attemptId)
          : null);
      const chargeId =
        typeof object.id === "string" && object.id.startsWith("ch_")
          ? object.id
          : typeof object.charge === "string"
            ? object.charge
            : null;
      let attempt = attemptId
        ? await tx.portalPaymentAttempt.findFirst({ where: { id: attemptId, orgId } })
        : chargeId
          ? await tx.portalPaymentAttempt.findFirst({ where: { chargeId, orgId } })
          : null;
      if (!attempt && action === "refund_updated" && typeof object.id === "string") {
        const refundRow = await tx.paymentRefund.findFirst({
          where: { providerRefundId: object.id, orgId },
          select: { attemptId: true },
        });
        if (refundRow) {
          attempt = await tx.portalPaymentAttempt.findFirst({ where: { id: refundRow.attemptId, orgId } });
        }
      }
      if (!attempt) return quarantine();
      if (session?.metadata?.orgId && session.metadata.orgId !== orgId) return quarantine();
      if (session?.metadata?.attemptId && session.metadata.attemptId !== attempt.id) return quarantine();

      if (action === "record_payment" || action === "processing") {
        if (!session) return quarantine();
        // Amount cross-check at the last possible point (design §7).
        if (session.amount_total !== Number(attempt.amountCents) || session.currency !== "usd") {
          await tx.portalPaymentAttempt.update({
            where: { id: attempt.id },
            data: { status: "failed", failureCode: "amount_mismatch" },
          });
          return quarantine();
        }
        const pi = session.payment_intent;
        const paymentIntentId = typeof pi === "string" ? pi : (pi?.id ?? null);
        const latestCharge =
          pi && typeof pi === "object"
            ? typeof pi.latest_charge === "string"
              ? pi.latest_charge
              : (pi.latest_charge?.id ?? null)
            : null;
        if (action === "processing") {
          const next = nextAttemptStatus(attempt.status as PortalPaymentAttemptStatus, action);
          if (next) {
            await tx.portalPaymentAttempt.update({
              where: { id: attempt.id },
              data: { status: next, paymentIntentId, methodType: chargeMethodType ?? "us_bank_account" },
            });
          }
          return { duplicate: false };
        }
        if (attempt.paymentId) return { duplicate: false }; // already recorded
        let payment;
        try {
          payment = await tx.payment.create({
            data: {
              orgId,
              invoiceId: attempt.invoiceId,
              amount: centsToDollars(Number(attempt.amountCents)),
              paymentDate: new Date(),
              method: methodFromChargeType(chargeMethodType ?? attempt.methodType ?? undefined),
              status: "recorded",
              reference: latestCharge,
              notes: "Portal online payment (S103 sandbox)",
              attemptId: attempt.id,
              providerChargeId: latestCharge,
            },
          });
        } catch (error) {
          // Unique attempt/charge fence: a concurrent delivery won.
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            return { duplicate: true };
          }
          throw error;
        }
        await tx.portalPaymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "succeeded",
            methodType: chargeMethodType ?? attempt.methodType,
            paymentId: payment.id,
            paymentIntentId,
            chargeId: latestCharge,
            checkoutSessionId: session.id,
          },
        });
        await this.recomputeInvoiceStatus(tx, attempt.invoiceId);
        return { duplicate: false };
      }

      if (action === "failed" || action === "expired") {
        const next = nextAttemptStatus(attempt.status as PortalPaymentAttemptStatus, action);
        if (next) {
          await tx.portalPaymentAttempt.update({
            where: { id: attempt.id },
            data: { status: next, failureCode: action === "failed" ? "payment_failed" : "checkout_expired" },
          });
        }
        return { duplicate: false };
      }

      if (action === "refund_confirmed") {
        const refundsData = (object.refunds as { data?: Array<{ id: string; amount: number; status?: string }> } | undefined)?.data ?? [];
        for (const entry of refundsData) {
          await tx.paymentRefund.updateMany({
            where: { providerRefundId: entry.id, orgId },
            data: { status: mapRefundStatus(entry.status) },
          });
        }
        const succeeded = await tx.paymentRefund.findMany({
          where: { attemptId: attempt.id, status: "succeeded" },
          select: { amountCents: true },
        });
        const refunded = succeeded.reduce((sum, r) => sum + Number(r.amountCents), 0);
        if (refunded > 0 && (attempt.status === "succeeded" || attempt.status === "partially_refunded")) {
          await tx.portalPaymentAttempt.update({
            where: { id: attempt.id },
            data: { status: refunded >= Number(attempt.amountCents) ? "refunded" : "partially_refunded" },
          });
        }
        await this.recomputeInvoiceStatus(tx, attempt.invoiceId);
        return { duplicate: false };
      }

      if (action === "refund_updated") {
        // refund.created/updated/failed: preserve terminal failure so
        // the reservation releases; recompute when it succeeds.
        const providerRefundId = typeof object.id === "string" ? object.id : null;
        const metadataRefundId =
          typeof (object.metadata as Record<string, unknown> | undefined)?.refundId === "string"
            ? String((object.metadata as Record<string, unknown>).refundId)
            : null;
        const refundRow = providerRefundId
          ? ((await tx.paymentRefund.findFirst({ where: { providerRefundId, orgId } })) ??
            (metadataRefundId
              ? await tx.paymentRefund.findFirst({ where: { id: metadataRefundId, orgId } })
              : null))
          : null;
        if (!refundRow || refundRow.attemptId !== attempt.id) return quarantine();
        const status = mapRefundStatus(typeof object.status === "string" ? object.status : undefined);
        await tx.paymentRefund.update({
          where: { id: refundRow.id },
          data: { status, providerRefundId: providerRefundId ?? refundRow.providerRefundId },
        });
        const succeeded = await tx.paymentRefund.findMany({
          where: { attemptId: attempt.id, status: "succeeded" },
          select: { amountCents: true },
        });
        const refunded = succeeded.reduce((sum, r) => sum + Number(r.amountCents), 0);
        if (refunded > 0 && (attempt.status === "succeeded" || attempt.status === "partially_refunded")) {
          await tx.portalPaymentAttempt.update({
            where: { id: attempt.id },
            data: { status: refunded >= Number(attempt.amountCents) ? "refunded" : "partially_refunded" },
          });
        }
        await this.recomputeInvoiceStatus(tx, attempt.invoiceId);
        return { duplicate: false };
      }

      if (action === "dispute_opened" || action === "dispute_updated" || action === "dispute_closed") {
        const disputeObject = authoritativeDispute ?? object;
        const providerDisputeId = typeof disputeObject.id === "string" ? disputeObject.id : null;
        const status = typeof disputeObject.status === "string" ? disputeObject.status : "";
        const amount = typeof disputeObject.amount === "number" ? disputeObject.amount : null;
        if (
          !providerDisputeId?.startsWith("dp_") ||
          !(DISPUTE_STATUSES as readonly string[]).includes(status) ||
          amount === null ||
          !Number.isInteger(amount) ||
          amount <= 0 ||
          disputeObject.currency !== "usd" ||
          disputeObject.livemode === true
        ) {
          return quarantine();
        }
        const evidence = disputeObject.evidence_details as { due_by?: number | null } | null | undefined;
        const evidenceDueBy =
          typeof evidence?.due_by === "number" ? new Date(evidence.due_by * 1000) : null;
        const open = isOpenDisputeStatus(status);
        const existing = await tx.paymentDispute.findUnique({ where: { providerDisputeId } });
        if (existing && (existing.orgId !== orgId || existing.attemptId !== attempt.id)) {
          return quarantine();
        }
        const disputeData = {
          orgId,
          invoiceId: attempt.invoiceId,
          attemptId: attempt.id,
          paymentId: attempt.paymentId,
          providerChargeId:
            typeof disputeObject.charge === "string" ? disputeObject.charge : attempt.chargeId,
          amountCents: BigInt(amount),
          currency: "usd",
          reason: typeof disputeObject.reason === "string" ? disputeObject.reason : null,
          status,
          evidenceDueBy,
          isChargeRefundable:
            typeof disputeObject.is_charge_refundable === "boolean"
              ? disputeObject.is_charge_refundable
              : null,
          livemode: false,
          closedAt: open ? null : (existing?.closedAt ?? new Date()),
        };
        if (existing) {
          await tx.paymentDispute.update({ where: { id: existing.id }, data: disputeData });
        } else {
          await tx.paymentDispute.create({ data: { providerDisputeId, ...disputeData } });
        }
        // Portal-silent signal + owner visibility on the attempt row.
        await tx.portalPaymentAttempt.update({
          where: { id: attempt.id },
          data: { failureCode: open ? "dispute_open" : status === "lost" ? "dispute_lost" : null },
        });
        if (status === "lost" && attempt.paymentId) {
          // Reversal reopens the balance with audit (design §8); the
          // dispute id fences duplicate reversal rows. Capped at the
          // attempt amount so net paid can never go negative.
          const reversal = await tx.paymentRefund.findUnique({
            where: { providerRefundId: providerDisputeId },
          });
          if (!reversal) {
            await tx.paymentRefund.create({
              data: {
                orgId,
                paymentId: attempt.paymentId,
                attemptId: attempt.id,
                amountCents: BigInt(Math.min(amount, Number(attempt.amountCents))),
                reason: "dispute_lost",
                status: "succeeded",
                providerRefundId: providerDisputeId,
                initiatedBy: "system:stripe_connect_webhook",
              },
            });
          }
          await this.recomputeInvoiceStatus(tx, attempt.invoiceId);
        }
        return { duplicate: false };
      }
      return { duplicate: false };
    });
  }
}

function refundRequestHash(input: { amountCents?: number; reason: string }): string {
  return createHash("sha256")
    .update(JSON.stringify({ amountCents: input.amountCents ?? null, reason: input.reason.trim() }))
    .digest("hex");
}
