/**
 * Vercel Cron route: S074 email outbox dispatch backstop.
 *
 * GET /api/cron/email-outbox-dispatch — authorized by the shared
 * CRON_SECRET bearer (constant-time comparison, imported from the
 * Davis-Bacon cron route; one secret, one Vercel Cron configuration
 * surface). Each pass claims due outbox rows (team invitation, password
 * recovery, customer portal access), sends the sealed original payload
 * under the original provider Idempotency-Key, and records completion
 * with #927 journal correlation or a bounded retry/dead-letter
 * transition. The immediate after-response dispatch at issuance is the
 * common case; this route is the retry backstop and is also invocable
 * on demand with the CRON_SECRET bearer.
 *
 * Cadence gap, documented not hidden: the Vercel Hobby plan only accepts
 * daily cron expressions, so app/vercel.json schedules this route once
 * daily. A password-reset row whose immediate dispatch fails may only be
 * retried by this backstop after its 30-minute link TTL has passed; the
 * dispatcher dead-letters it with `link_expired_before_dispatch` instead
 * of sending a dead link, and the user re-requests. TTL policy is
 * unchanged by S074; tighten the schedule when the team moves to Pro.
 *
 * The response carries counts only — never recipient plaintext, tokens,
 * action links, or provider response bodies.
 */
import { NextFunction, Request, Response, Router } from "express";
import rateLimit from "express-rate-limit";
import { logError, logInfo, logWarn } from "../logging";
import { emailOutboxStore } from "../../db/emailOutboxStore";
import { dispatchEmailOutbox } from "../../modules/email/outboxDispatcher";
import { isAuthorizedCronRequest } from "./davisBaconSyncCron.routes";

function requireAuthorizedCronRequest(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthorizedCronRequest(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  next();
}

const emailOutboxCronRateLimit = rateLimit({
  windowMs: Number(process.env.EMAIL_OUTBOX_CRON_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  max: Number(process.env.EMAIL_OUTBOX_CRON_RATE_LIMIT_MAX) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({ error: "too_many_email_outbox_attempts" });
  },
});

export async function handleEmailOutboxCron(_req: Request, res: Response): Promise<void> {
  if (!process.env.CRON_SECRET?.trim()) {
    logError("email_outbox.cron_not_configured");
    res.status(503).json({ error: "email_outbox_cron_not_configured" });
    return;
  }

  const summary = await dispatchEmailOutbox({ store: emailOutboxStore, limit: 50 });
  if (summary.skippedConfiguration) {
    // Sealing key or provider configuration missing: rows stay pending
    // with attempts unburned. Non-2xx so the failure is visible to the
    // operator instead of silently swallowing delivery intent.
    logWarn("email_outbox.cron_configuration_missing");
    res.status(503).json({ status: "configuration_missing", ...summary });
    return;
  }

  logInfo("email_outbox.cron_completed", { ...summary });
  res.status(200).json({ status: "ok", ...summary });
}

export function createEmailOutboxCronRouter(): Router {
  const router = Router();
  router.get(
    "/email-outbox-dispatch",
    emailOutboxCronRateLimit,
    requireAuthorizedCronRequest,
    (req: Request, res: Response, next: NextFunction) => {
      handleEmailOutboxCron(req, res).catch(next);
    },
  );
  return router;
}

export const emailOutboxCronRouter = createEmailOutboxCronRouter();
