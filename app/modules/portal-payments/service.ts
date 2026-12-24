// S103 portal online payments — sandbox service (design approved
// 2026-12-21, §16). Stripe Connect Express direct charges, hosted
// Checkout, webhook-only exactly-once recording, owner/admin refunds.
//
// LIVEMODE FENCE STAYS OFF: every entry point fails closed unless
// PORTAL_PAYMENTS_SANDBOX=true with an sk_test_ key + Connect webhook
// secret in a non-production environment (portalPayments.ts). No live
// keys, no live customer money; live activation is Billy's explicit
// word + design §13 ten-box checklist (incl. LLC/EIN).
import { Prisma } from "@prisma/client";
import type { AuthContext } from "../../backend/auth/context";
import { ApiError } from "../../backend/middleware/errorHandler";
import { basePrisma, prisma } from "../../db/client";
import { getTradeOsAppUrl } from "../billing/config";
import { stripeRequest } from "../billing/stripeRest";
import type { StripeEventEnvelope } from "../billing/types";
import type { CustomerPortalContext } from "../customer-portal/service";
import {
  centsToDollars,
  checkoutIdempotencyKey,
  classifyConnectEvent,
  decidePaymentAmount,
  decideRefund,
  deriveOnboardingStatus,
  dollarsToCents,
  eventModeAccepted,
  invoicePayable,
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
    const paidCents = payments.reduce((sum, p) => sum + dollarsToCents(String(p.amount)), 0);
    const refundedCents = refunds.reduce((sum, r) => sum + Number(r.amountCents), 0);
    return dollarsToCents(String(amount)) - paidCents + refundedCents;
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
    const enabled =
      requirePortalPaymentsConfig() !== null &&
      account?.chargesEnabled === true &&
      account.livemode === false &&
      invoicePayable(invoice.status) &&
      balanceCents > 0;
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

  async createCheckout(context: CustomerPortalContext, invoiceId: string, requestedCents?: number) {
    const config = this.config();
    const invoice = await this.assertPortalInvoice(context, invoiceId);
    if (!invoicePayable(invoice.status)) throw new ApiError(409, "This invoice is not payable online");
    const account = await prisma.orgPaymentAccount.findUnique({ where: { orgId: context.orgId } });
    if (!account?.chargesEnabled || account.livemode) {
      throw new ApiError(409, "Online payments are not enabled for this contractor");
    }
    const balanceCents = await this.invoiceBalanceCents(invoice.id, invoice.amount);
    const decision = decidePaymentAmount(balanceCents, requestedCents);
    if (!decision.ok) throw new ApiError(422, `Payment amount refused: ${decision.reason}`);

    // One active attempt per invoice (also a partial unique index):
    // expire the prior open session first; a processing ACH attempt blocks.
    const prior = await prisma.portalPaymentAttempt.findFirst({
      where: { invoiceId, status: { in: [...ACTIVE_ATTEMPT_STATUSES] } },
      orderBy: { createdAt: "desc" },
    });
    if (prior?.status === "processing") {
      throw new ApiError(409, "A bank payment for this invoice is still processing");
    }
    if (prior) {
      if (prior.checkoutSessionId) {
        await this.stripe(`/checkout/sessions/${encodeURIComponent(prior.checkoutSessionId)}/expire`, {
          method: "POST",
          secretKey: config.secretKey,
          stripeAccount: account.providerAccountId,
        });
      }
      await prisma.portalPaymentAttempt.update({
        where: { id: prior.id },
        data: { status: "expired" },
      });
    }

    const attempt = await prisma.portalPaymentAttempt.create({
      data: {
        orgId: context.orgId,
        invoiceId,
        customerId: context.customerId,
        amountCents: BigInt(decision.amountCents),
        expiresAt: new Date(Date.now() + CHECKOUT_TTL_MS),
      },
    });
    const appUrl = getTradeOsAppUrl();
    try {
      const session = await this.stripe<StripeCheckoutSession>("/checkout/sessions", {
        method: "POST",
        secretKey: config.secretKey,
        stripeAccount: account.providerAccountId,
        idempotencyKey: checkoutIdempotencyKey(attempt.id),
        body: {
          mode: "payment",
          // Direct charge on the connected account; contractor is merchant
          // of record, absorbs fees, 0% application fee (design §3/§10).
          payment_method_types: [...PORTAL_PAYMENT_METHODS],
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "usd",
                unit_amount: decision.amountCents,
                product_data: { name: `Invoice #${invoice.invoiceNumber}` },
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
      await prisma.portalPaymentAttempt.update({
        where: { id: attempt.id },
        data: { status: "checkout_open", checkoutSessionId: session.id },
      });
      return { attemptId: attempt.id, checkoutUrl: session.url, amountCents: decision.amountCents };
    } catch (error) {
      await prisma.portalPaymentAttempt
        .update({ where: { id: attempt.id }, data: { status: "failed", failureCode: "checkout_create_failed" } })
        .catch(() => undefined);
      throw error;
    }
  }

  async getAccount(orgId: string) {
    const account = await prisma.orgPaymentAccount.findUnique({ where: { orgId } });
    if (!account) return { onboardingStatus: "not_started", chargesEnabled: false, payoutsEnabled: false, sandboxEnabled: requirePortalPaymentsConfig() !== null };
    return {
      onboardingStatus: account.onboardingStatus,
      chargesEnabled: account.chargesEnabled,
      payoutsEnabled: account.payoutsEnabled,
      livemode: account.livemode,
      sandboxEnabled: requirePortalPaymentsConfig() !== null,
    };
  }

  /** Express onboarding (sandbox/test mode only via config fence). */
  async createOnboardingLink(auth: AuthContext) {
    const config = this.config();
    let account = await prisma.orgPaymentAccount.findUnique({ where: { orgId: auth.orgId } });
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
      account = await prisma.orgPaymentAccount.create({
        data: {
          orgId: auth.orgId,
          providerAccountId: created.id,
          onboardingStatus: deriveOnboardingStatus(created),
          chargesEnabled: created.charges_enabled === true,
          payoutsEnabled: created.payouts_enabled === true,
          livemode: false,
        },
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
      await prisma.orgPaymentAccount.update({
        where: { id: account.id },
        data: { onboardingStatus: "pending" },
      });
    }
    return { url: link.url, onboardingStatus: account.onboardingStatus };
  }

  /** Owner/admin refund on a recorded portal payment (design §8). */
  async refund(auth: AuthContext, paymentId: string, input: { amountCents?: number; reason: string }) {
    const config = this.config();
    const payment = await prisma.payment.findFirst({
      where: { id: paymentId, orgId: auth.orgId },
      include: { attempt: true },
    });
    if (!payment?.attempt || !payment.providerChargeId) {
      throw new ApiError(404, "Portal payment not found");
    }
    const prior = await prisma.paymentRefund.findMany({
      where: { paymentId, status: { in: ["pending", "succeeded"] } },
      select: { amountCents: true },
    });
    const collectedCents = dollarsToCents(String(payment.amount));
    const decision = decideRefund(
      collectedCents,
      prior.reduce((sum, r) => sum + Number(r.amountCents), 0),
      input.amountCents,
    );
    if (!decision.ok) throw new ApiError(422, `Refund refused: ${decision.reason}`);
    const account = await prisma.orgPaymentAccount.findUnique({ where: { orgId: auth.orgId } });
    if (!account) throw new ApiError(409, "No connected payment account");

    const refund = await prisma.paymentRefund.create({
      data: {
        orgId: auth.orgId,
        paymentId,
        attemptId: payment.attempt.id,
        amountCents: BigInt(decision.amountCents),
        reason: input.reason,
        initiatedBy: auth.userId,
      },
    });
    try {
      const created = await this.stripe<{ id: string; status?: string }>("/refunds", {
        method: "POST",
        secretKey: config.secretKey,
        stripeAccount: account.providerAccountId,
        idempotencyKey: refundIdempotencyKey(refund.id),
        body: {
          charge: payment.providerChargeId,
          amount: decision.amountCents,
          metadata: { orgId: auth.orgId, refundId: refund.id, attemptId: payment.attempt.id },
        },
      });
      const succeeded = created.status === "succeeded";
      await prisma.paymentRefund.update({
        where: { id: refund.id },
        data: { providerRefundId: created.id, status: succeeded ? "succeeded" : "pending" },
      });
      if (succeeded) await this.recomputeAfterRefund(payment.invoiceId, payment.attempt.id);
      return { refundId: refund.id, amountCents: decision.amountCents, status: succeeded ? "succeeded" : "pending" };
    } catch (error) {
      await prisma.paymentRefund
        .update({ where: { id: refund.id }, data: { status: "failed" } })
        .catch(() => undefined);
      throw error;
    }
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
    const netCents =
      payments.reduce((sum, p) => sum + dollarsToCents(String(p.amount)), 0) -
      refunds.reduce((sum, r) => sum + Number(r.amountCents), 0);
    const amountCents = dollarsToCents(String(invoice.amount));
    const status = netCents >= amountCents && amountCents > 0 ? "paid" : netCents > 0 ? "partially_paid" : "sent";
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

    // Hydrate authoritative Checkout state before opening the write tx.
    let session: StripeCheckoutSession | null = null;
    const action = classifyConnectEvent(event.type, object);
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
        await tx.$executeRaw(Prisma.sql`
          update stripe_webhook_events set outcome = 'quarantined'
          where stripe_event_id = ${event.id}
        `);
        return { duplicate: false, quarantined: true };
      };

      if (action === "account_updated") {
        const acct = object as unknown as StripeAccount;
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
      const attempt = attemptId
        ? await tx.portalPaymentAttempt.findFirst({ where: { id: attemptId, orgId } })
        : chargeId
          ? await tx.portalPaymentAttempt.findFirst({ where: { chargeId, orgId } })
          : null;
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
              data: { status: next, paymentIntentId, methodType: "us_bank_account" },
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
              method: attempt.methodType === "us_bank_account" ? "ach" : "card",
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
            data: { status: entry.status === "succeeded" ? "succeeded" : "pending" },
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

      if (action === "dispute_opened") {
        await tx.portalPaymentAttempt.update({
          where: { id: attempt.id },
          data: { failureCode: "dispute_open" },
        });
        return { duplicate: false };
      }
      if (action === "dispute_closed") {
        const lost = object.status === "lost";
        await tx.portalPaymentAttempt.update({
          where: { id: attempt.id },
          data: { failureCode: lost ? "dispute_lost" : null },
        });
        if (lost && attempt.paymentId && typeof object.amount === "number") {
          // Reversal reopens the balance with audit (design §8); the
          // dispute id fences duplicate reversal rows.
          const existing = await tx.paymentRefund.findUnique({
            where: { providerRefundId: String(object.id) },
          });
          if (!existing) {
            await tx.paymentRefund.create({
              data: {
                orgId,
                paymentId: attempt.paymentId,
                attemptId: attempt.id,
                amountCents: BigInt(object.amount),
                reason: "dispute_lost",
                status: "succeeded",
                providerRefundId: String(object.id),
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
