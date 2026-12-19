import { Router } from "express";
import rateLimit from "express-rate-limit";
import { logError, logInfo, logWarn } from "../logging";
import { verifyResendWebhook, type ResendWebhookHeaders } from "../../modules/email/webhook";
import {
  processVerifiedResendDeliveryEvent,
  RetryableDeliveryError,
  type DeliveryJournalStore,
} from "../../modules/email/deliveryJournal";
import { resendDeliveryJournalStore } from "../../db/resendDeliveryJournalStore";

export function createResendWebhookRouter(store: DeliveryJournalStore = resendDeliveryJournalStore) {
  const router = Router();

const ATTENTION_EVENTS = new Set([
  "email.bounced",
  "email.complained",
  "email.failed",
  "email.delivery_delayed",
  "email.suppressed",
]);

// Bounded IP budget for anonymous webhook traffic. This is per-instance on
// serverless deployments; a shared edge limiter is a separate release gate.
const resendWebhookRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many webhook requests" },
});

router.post("/", resendWebhookRateLimit, async (req, res) => {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  // A missing or malformed signing secret means the endpoint is not provisioned.
  // Fail closed rather than accidentally accepting unsigned delivery notices.
  if (!secret || !secret.startsWith("whsec_")) {
    // Log the provisioning condition only; never the secret value.
    logError("email.resend_webhook_not_configured", {
      reason: secret ? "secret_malformed" : "secret_missing",
    });
    res.status(503).json({ error: "Resend webhook is not configured" });
    return;
  }

  if (!Buffer.isBuffer(req.body)) {
    res.status(415).json({ error: "Expected a raw JSON webhook payload" });
    return;
  }

  let event;
  try {
    const headers: ResendWebhookHeaders = {
      "svix-id": req.header("svix-id"),
      "svix-timestamp": req.header("svix-timestamp"),
      "svix-signature": req.header("svix-signature"),
    };
    event = verifyResendWebhook(req.body, headers, secret);
  } catch {
    res.status(400).json({ error: "Invalid Resend webhook" });
    return;
  }

  let outcome: Awaited<ReturnType<typeof processVerifiedResendDeliveryEvent>>;
  try {
    outcome = await processVerifiedResendDeliveryEvent(store, {
      svixId: req.header("svix-id") as string,
      type: event.type,
      createdAt: event.created_at,
      data: event.data,
      rawPayload: req.body,
    });
  } catch (error) {
    // Event type/id and the error only; never the payload body or recipient.
    const cause = error instanceof RetryableDeliveryError ? error.cause : undefined;
    logError("email.resend_webhook_journal_failed", {
      eventType: event.type,
      eventId: req.header("svix-id"),
      retryable: error instanceof RetryableDeliveryError,
      error: error instanceof Error
        ? { name: error.name, message: error.message, stack: error.stack }
        : String(error),
      causeMessage: cause instanceof Error ? cause.message : undefined,
    });
    if (error instanceof RetryableDeliveryError) {
      // Do not expose database/provider details. Resend will retry this event.
      res.status(503).json({ error: "Resend webhook could not be durably recorded" });
      return;
    }
    // The signed payload did not meet the delivery-journal envelope contract.
    res.status(400).json({ error: "Invalid Resend webhook" });
    return;
  }

  // Observability must not turn a successfully committed event into a failure
  // acknowledgement. No payload, recipient or action token is logged.
  const metadata = { eventType: event.type, eventId: req.header("svix-id"), outcome: outcome.outcome };
  try {
    if (ATTENTION_EVENTS.has(event.type)) {
      logWarn("email.resend_delivery_attention", metadata);
    } else {
      logInfo("email.resend_webhook_accepted", metadata);
    }
  } catch {
    // The event is already durable. A provider retry must not be caused by telemetry.
  }
  res.status(200).json({ received: true });
});

  return router;
}

export const resendWebhookRouter = createResendWebhookRouter();
