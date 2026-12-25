/**
 * Vercel Cron route (DARK): S102 fixed-date milestone sweep.
 *
 * GET /api/cron/payment-terms-fixed-date — authorized by the shared
 * CRON_SECRET bearer (constant-time comparison, imported from the
 * Davis-Bacon cron route; one secret, one Vercel Cron configuration
 * surface). Each pass stamps dueAt/status on fixed-date billing
 * milestones whose date has arrived (visibility only, D4 — never
 * creates or sends an invoice). Read-time derivation already shows
 * these milestones due, so this sweep is a stored-state backstop, not
 * a correctness dependency.
 *
 * Dark by default: unless PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED=true
 * the route reports disabled and touches nothing, and app/vercel.json
 * deliberately carries NO cron entry for it yet. Sequencing to enable
 * (after Vercel serving returns): staging proof of the sweep against
 * synthetic fixed-date milestones, then the flag, then the daily
 * vercel.json cron entry (Hobby accepts daily expressions only) in the
 * same change that flips the flag — never the entry before the flag,
 * so a scheduled hit can never run an unproven sweep.
 *
 * The response carries counts only.
 */
import { NextFunction, Request, Response, Router } from "express";
import rateLimit from "express-rate-limit";
import { logError, logInfo } from "../logging";
import { PaymentTermsService } from "../../modules/payment-terms/service";
import { isAuthorizedCronRequest } from "./davisBaconSyncCron.routes";

function requireAuthorizedCronRequest(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthorizedCronRequest(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  next();
}

const paymentTermsCronRateLimit = rateLimit({
  windowMs: Number(process.env.PAYMENT_TERMS_CRON_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  max: Number(process.env.PAYMENT_TERMS_CRON_RATE_LIMIT_MAX) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({ error: "too_many_payment_terms_cron_attempts" });
  },
});

export function paymentTermsFixedDateCronEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED === "true";
}

export async function handlePaymentTermsFixedDateCron(
  _req: Request,
  res: Response,
  service: Pick<PaymentTermsService, "sweepFixedDateMilestones"> = new PaymentTermsService(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (!env.CRON_SECRET?.trim()) {
    logError("payment_terms.cron_not_configured");
    res.status(503).json({ error: "payment_terms_cron_not_configured" });
    return;
  }
  if (!paymentTermsFixedDateCronEnabled(env)) {
    res.status(200).json({ status: "disabled", stampedDue: 0, stampedInvoiced: 0 });
    return;
  }
  const summary = await service.sweepFixedDateMilestones();
  logInfo("payment_terms.fixed_date_cron_completed", { ...summary });
  res.status(200).json({ status: "ok", ...summary });
}

export function createPaymentTermsCronRouter(): Router {
  const router = Router();
  router.get(
    "/payment-terms-fixed-date",
    paymentTermsCronRateLimit,
    requireAuthorizedCronRequest,
    (req: Request, res: Response, next: NextFunction) => {
      handlePaymentTermsFixedDateCron(req, res).catch(next);
    },
  );
  return router;
}

export const paymentTermsCronRouter = createPaymentTermsCronRouter();
