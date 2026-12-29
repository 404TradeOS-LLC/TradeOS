import { Request, Response } from "express";
import { z } from "zod";
import { requireRoles } from "../requestContext";
import { getPortalSessionHash, type CustomerPortalRequest } from "../middleware/customerPortal";
import { ApiError } from "../middleware/errorHandler";
import { PortalPaymentsService } from "../../modules/portal-payments/service";
import { requirePortalPaymentsConfig } from "../../modules/portal-payments/portalPayments";
import { verifyStripeWebhook } from "../../modules/billing/stripeRest";

const service = new PortalPaymentsService();
const paySchema = z.object({ amountCents: z.number().int().positive().optional() }).strict();
const reRequestSchema = z.object({ confirm: z.literal(true) }).strict();
const refundSchema = z
  .object({
    amountCents: z.number().int().positive().optional(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

function portalContext(req: Request) {
  const context = (req as CustomerPortalRequest).customerPortal;
  if (!context) throw new ApiError(401, "Customer portal session is required");
  return context;
}

export const portalPaymentsController = {
  async eligibility(req: Request, res: Response) {
    res.json(await service.eligibility(portalContext(req), String(req.params.id)));
  },

  async pay(req: Request, res: Response) {
    const input = paySchema.parse(req.body ?? {});
    res.status(201).json(await service.createCheckout(portalContext(req), String(req.params.id), input.amountCents, getPortalSessionHash(req as CustomerPortalRequest)));
  },

  async account(req: Request, res: Response) {
    const auth = requireRoles(req, ["owner", "admin"]);
    res.json(await service.getAccount(auth));
  },

  async onboardingLink(req: Request, res: Response) {
    // Owner/admin only (design §8/§9); sandbox fence inside the service.
    const auth = requireRoles(req, ["owner", "admin"]);
    res.status(201).json(await service.createOnboardingLink(auth));
  },

  async refund(req: Request, res: Response) {
    const auth = requireRoles(req, ["owner", "admin"]);
    const input = refundSchema.parse(req.body ?? {});
    const rawIdempotencyKey = req.headers["idempotency-key"];
    // Optional during independent web/API deployments (proposal-create
    // precedent): unkeyed legacy calls keep the uncertain-reservation
    // reconcile behavior; keyed retries replay the original refund.
    if (rawIdempotencyKey === undefined) {
      res.status(201).json(await service.refund(auth, String(req.params.paymentId), input));
      return;
    }
    const idempotencyKey = z.guid().parse(rawIdempotencyKey).toLowerCase();
    const result = await service.refund(auth, String(req.params.paymentId), input, idempotencyKey);
    res.setHeader("Idempotency-Replayed", String(result.replayed));
    res.status(result.replayed ? 200 : 201).json(result);
  },

  // S103 disputes (design 2026-12-26): owner/admin only, sandbox-dark.
  async invoiceDisputes(req: Request, res: Response) {
    const auth = requireRoles(req, ["owner", "admin"]);
    res.json(await service.listInvoiceDisputes(auth, String(req.params.invoiceId)));
  },

  async disputeStripeLink(req: Request, res: Response) {
    const auth = requireRoles(req, ["owner", "admin"]);
    res.status(201).json(await service.createDisputeStripeLink(auth, String(req.params.disputeId)));
  },

  async disputeReRequest(req: Request, res: Response) {
    const auth = requireRoles(req, ["owner", "admin"]);
    const input = reRequestSchema.parse(req.body ?? {});
    res.status(201).json(await service.confirmDisputeReRequest(auth, String(req.params.disputeId), input.confirm));
  },

  async connectWebhook(req: Request, res: Response) {
    if (!Buffer.isBuffer(req.body)) throw new ApiError(400, "Stripe webhook requires a raw request body");
    const config = requirePortalPaymentsConfig();
    if (!config) throw new ApiError(503, "Portal online payments are not enabled");
    const event = verifyStripeWebhook(req.body, req.header("stripe-signature") ?? undefined, config.webhookSecret);
    const result = await service.processConnectWebhook(event);
    res.json({ received: true, duplicate: result.duplicate, quarantined: result.quarantined ?? false });
  },
};
