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
 * Tenant scope: /api/cron mounts outside the authenticated database
 * session, and billing_milestones is forced-RLS, so an unscoped sweep
 * would see zero rows and report false success. The sweep therefore
 * runs per configured tenant inside a validated background database
 * session (PAYMENT_TERMS_FIXED_DATE_CRON_JOBS="orgId:userId,...", the
 * same spec shape as the other tenant-backed cron jobs), with the
 * query additionally filtered to that org. Flag on but no jobs
 * configured is a loud 503, never a zero-count success.
 *
 * The response carries counts only.
 */
import { NextFunction, Request, Response, Router } from "express";
import rateLimit from "express-rate-limit";
import { logError, logInfo } from "../logging";
import { basePrisma } from "../../db/client";
import { runWithBackgroundDatabaseSession } from "../../db/requestSession";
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

export interface PaymentTermsCronJobSpec {
  orgId: string;
  userId: string;
}

export function parsePaymentTermsCronJobSpecs(
  raw: string | undefined,
): PaymentTermsCronJobSpec[] {
  if (!raw || raw.trim().length === 0) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const parts = entry.split(":").map((part) => part.trim());
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        throw new Error(
          `PAYMENT_TERMS_FIXED_DATE_CRON_JOBS entry "${entry}" must be in "orgId:userId" format`,
        );
      }
      const [orgId, userId] = parts;
      return { orgId, userId };
    });
}

export type PaymentTermsCronSessionRunner = <T>(
  spec: PaymentTermsCronJobSpec,
  operation: () => Promise<T>,
) => Promise<T>;

const runInTenantBackgroundSession: PaymentTermsCronSessionRunner = (
  spec,
  operation,
) =>
  runWithBackgroundDatabaseSession(
    basePrisma,
    { jobName: "payment-terms-fixed-date", orgId: spec.orgId, userId: spec.userId },
    async () => operation(),
  );

export async function handlePaymentTermsFixedDateCron(
  _req: Request,
  res: Response,
  service: Pick<PaymentTermsService, "sweepFixedDateMilestones"> = new PaymentTermsService(),
  env: NodeJS.ProcessEnv = process.env,
  runInTenantSession: PaymentTermsCronSessionRunner = runInTenantBackgroundSession,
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
  let jobSpecs: PaymentTermsCronJobSpec[];
  try {
    jobSpecs = parsePaymentTermsCronJobSpecs(
      env.PAYMENT_TERMS_FIXED_DATE_CRON_JOBS,
    );
  } catch (error) {
    logError("payment_terms.cron_configuration_invalid", {
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ error: "payment_terms_cron_configuration_invalid" });
    return;
  }
  if (jobSpecs.length === 0) {
    logError("payment_terms.cron_jobs_not_configured");
    res.status(503).json({ error: "payment_terms_cron_jobs_not_configured" });
    return;
  }
  let stampedDue = 0;
  let stampedInvoiced = 0;
  let failedJobs = 0;
  for (const spec of jobSpecs) {
    try {
      const summary = await runInTenantSession(spec, () =>
        service.sweepFixedDateMilestones(new Date(), 500, spec.orgId),
      );
      stampedDue += summary.stampedDue;
      stampedInvoiced += summary.stampedInvoiced;
    } catch (error) {
      failedJobs += 1;
      logError("payment_terms.fixed_date_cron_job_failed", {
        orgId: spec.orgId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const summary = { stampedDue, stampedInvoiced, failedJobs };
  logInfo("payment_terms.fixed_date_cron_completed", { ...summary });
  if (failedJobs > 0) {
    res.status(500).json({ status: "partial_failure", ...summary });
    return;
  }
  res.status(200).json({ status: "ok", stampedDue, stampedInvoiced });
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
