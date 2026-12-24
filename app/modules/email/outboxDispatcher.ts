import { logError, logInfo, logWarn } from "../../backend/logging";
import { isDocumentEmailKind, type OutboundEmailKind } from "./deliveryJournal";
import {
  classifyEmailOutboxFailure,
  emailOutboxNextAttemptAt,
  isEmailOutboxSealingConfigured,
  sealEmailOutboxPayload,
  unsealEmailOutboxPayload,
  EMAIL_OUTBOX_CLAIM_LEASE_MS,
  EMAIL_OUTBOX_IDEMPOTENCY_WINDOW_MS,
  type EmailOutboxPayload,
} from "./outbox";
import {
  buildDocumentEmailProviderRequest,
  buildEmailProviderRequest,
  isTransactionalEmailConfigured,
  sendEmailProviderRequest,
  RESEND_SEND_TIMEOUT_MS,
  type EmailSendResult,
} from "./service";

/**
 * S074 outbox dispatcher. One bounded pass: claim due rows, unseal, send
 * the original payload under the original provider Idempotency-Key, then
 * record completion (outbox sent + #927 journal correlation in one store
 * transaction) or a bounded failure transition (retry with deterministic
 * backoff, or dead-letter at the S038 five-attempt bound).
 *
 * No token is ever re-issued here. A retry after an ambiguous provider
 * result replays the same Idempotency-Key, which is how the provider
 * reconciles whether the first request was accepted; a portal retry can
 * therefore never revoke the link already returned to staff.
 *
 * Configuration is checked before claiming so a missing sealing key or
 * provider configuration leaves rows pending without burning attempts.
 */

export interface ClaimedEmailOutboxRow {
  id: string;
  kind: OutboundEmailKind;
  orgId: string | null;
  dedupeKey: string;
  providerIdempotencyKey: string;
  recipientDigest: string;
  sealedPayload: string;
  sealKeyId: string;
  attempts: number;
  /** When this claim's lease started (ISO); lease is EMAIL_OUTBOX_CLAIM_LEASE_MS. */
  claimedAt: string;
  /**
   * When the first potentially-accepted attempt was claimed (ISO), set by
   * the claim function and never moved by later claims. Bounds automatic
   * resend to the provider's 24-hour Idempotency-Key retention window.
   */
  firstAttemptAt: string | null;
}

export interface EmailOutboxStore {
  claimDue(input: { limit: number; claimToken: string; onlyId?: string }): Promise<ClaimedEmailOutboxRow[]>;
  complete(input: {
    id: string;
    claimToken: string;
    providerMessageId: string | null;
    kind: OutboundEmailKind;
    orgId: string | null;
    recipientDigest: string;
  }): Promise<boolean>;
  fail(input: {
    id: string;
    claimToken: string;
    failureCode: string;
    retryable: boolean;
    nextAttemptAt: Date;
  }): Promise<"pending" | "dead_letter" | "not_claimed">;
  /**
   * Return an unstarted claimed row to pending without burning its attempt
   * (claim lease too near expiry to start another send). The row is
   * immediately claimable by the next dispatch; it is not failed.
   */
  release(input: { id: string; claimToken: string }): Promise<boolean>;
  /**
   * Persist a re-sealed payload (provider request frozen before the first
   * send) for a row this dispatcher still claims. False means the claim
   * was lost and the caller must not send.
   */
  updateSealedPayload(input: {
    id: string;
    claimToken: string;
    sealedPayload: string;
    sealKeyId: string;
  }): Promise<boolean>;
}

export interface EmailOutboxSender {
  send(
    kind: OutboundEmailKind,
    payload: EmailOutboxPayload,
    providerIdempotencyKey: string,
    env: NodeJS.ProcessEnv,
  ): Promise<EmailSendResult>;
}

/**
 * Sends only the frozen provider request representation sealed in the
 * payload, byte-identically under the original Idempotency-Key. The
 * dispatcher guarantees providerRequest is present (frozen at enqueue or
 * before the first send); rebuilding from current configuration here is
 * exactly the invalid_idempotent_request failure this prevents.
 */
export const defaultEmailOutboxSender: EmailOutboxSender = {
  async send(_kind, payload, providerIdempotencyKey, env) {
    if (!payload.providerRequest) {
      throw Object.assign(new Error("Transactional email is not configured"), { code: "provider_not_configured" });
    }
    return sendEmailProviderRequest(payload.providerRequest, providerIdempotencyKey, env);
  },
};

export interface EmailOutboxDispatchSummary {
  claimed: number;
  sent: number;
  retryScheduled: number;
  deadLettered: number;
  /** Claimed but unstarted rows returned to pending (lease budget). */
  released: number;
  skippedConfiguration: boolean;
}

export async function dispatchEmailOutbox(input: {
  store: EmailOutboxStore;
  sender?: EmailOutboxSender;
  limit?: number;
  onlyId?: string;
  /** Fixed instant, or a clock read fresh for every row. Defaults to wall time. */
  now?: Date | (() => Date);
  env?: NodeJS.ProcessEnv;
}): Promise<EmailOutboxDispatchSummary> {
  const env = input.env ?? process.env;
  const summary: EmailOutboxDispatchSummary = {
    claimed: 0,
    sent: 0,
    retryScheduled: 0,
    deadLettered: 0,
    released: 0,
    skippedConfiguration: false,
  };

  if (!isEmailOutboxSealingConfigured(env) || !isTransactionalEmailConfigured(env)) {
    // Fail closed without claiming: rows stay pending, attempts unburned,
    // and the bounded reason is operator-visible in logs and the cron
    // response. No plaintext fallback exists.
    summary.skippedConfiguration = true;
    logWarn("email_outbox.dispatch_skipped_configuration", {
      sealingConfigured: isEmailOutboxSealingConfigured(env),
      providerConfigured: isTransactionalEmailConfigured(env),
    });
    return summary;
  }

  const claimToken = crypto.randomUUID();
  const rows = await input.store.claimDue({
    limit: Math.min(Math.max(input.limit ?? 50, 1), 200),
    claimToken,
    ...(input.onlyId ? { onlyId: input.onlyId } : {}),
  });
  summary.claimed = rows.length;
  const sender = input.sender ?? defaultEmailOutboxSender;
  // The clock is read fresh for every row: a batch can run for minutes, and
  // link expiry, claim-lease budget, and the idempotency window must be
  // judged at the moment each row is started, not when the batch began.
  const readNow = (): Date =>
    typeof input.now === "function" ? input.now() : input.now ?? new Date();
  // A send may occupy the full provider timeout, plus completion write
  // time. Starting a send that cannot finish inside the claim lease risks
  // a duplicate dispatcher reclaiming the row mid-send.
  const sendBudgetMs = RESEND_SEND_TIMEOUT_MS + 5_000;

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const now = readNow();
    const leaseExpiresAt = Date.parse(row.claimedAt) + EMAIL_OUTBOX_CLAIM_LEASE_MS;
    if (Number.isFinite(leaseExpiresAt) && leaseExpiresAt - now.getTime() < sendBudgetMs) {
      // Stop starting sends in this batch. Unstarted rows return to
      // pending with their attempt unburned, immediately claimable by the
      // next dispatch — never failed or dead-lettered for our own pacing.
      for (const unstarted of rows.slice(index)) {
        try {
          if (await input.store.release({ id: unstarted.id, claimToken })) {
            summary.released += 1;
          } else {
            logWarn("email_outbox.release_claim_lost", { kind: unstarted.kind, attempts: unstarted.attempts });
          }
        } catch (error) {
          // Release is best-effort: an unreleased row is recovered by lease
          // expiry under the same Idempotency-Key.
          logError("email_outbox.release_failed", {
            kind: unstarted.kind,
            attempts: unstarted.attempts,
            failureCode: classifyEmailOutboxFailure(error).code,
          });
        }
      }
      logWarn("email_outbox.batch_stopped_lease_budget", {
        claimed: summary.claimed,
        released: summary.released,
      });
      break;
    }
    try {
      let payload = unsealEmailOutboxPayload(row.kind, row.dedupeKey, row.sealedPayload, row.sealKeyId, env);
      // Document email carries no expiring link; only bearer kinds dead-letter on expiry.
      if (payload.expiresAt !== undefined && Date.parse(payload.expiresAt) <= now.getTime()) {
        // Never send a dead link. This is the daily-cron vs 30-minute
        // reset-TTL gap made explicit: the immediate dispatch is the
        // common case; a row that only becomes dispatchable after expiry
        // dead-letters with a bounded code and the user re-requests.
        // TTL policy itself is unchanged.
        const outcome = await input.store.fail({
          id: row.id,
          claimToken,
          failureCode: "link_expired_before_dispatch",
          retryable: false,
          nextAttemptAt: now,
        });
        if (outcome === "dead_letter") summary.deadLettered += 1;
        logWarn("email_outbox.link_expired_before_dispatch", { kind: row.kind, attempts: row.attempts });
        continue;
      }
      if (
        row.attempts > 1 &&
        row.firstAttemptAt !== null &&
        now.getTime() + RESEND_SEND_TIMEOUT_MS >= Date.parse(row.firstAttemptAt) + EMAIL_OUTBOX_IDEMPOTENCY_WINDOW_MS
      ) {
        // The provider retains the Idempotency-Key for 24 hours from the
        // first potentially-accepted attempt. A retry starting outside
        // that window (daily cron cadence makes ~48h reachable) could
        // duplicate a still-valid bearer link with no replay protection,
        // so automatic resend stops here: dead-letter, payload wiped, no
        // re-issue. Staff/user re-request is the recovery path.
        const outcome = await input.store.fail({
          id: row.id,
          claimToken,
          failureCode: "idempotency_window_expired",
          retryable: false,
          nextAttemptAt: now,
        });
        if (outcome === "dead_letter") summary.deadLettered += 1;
        logWarn("email_outbox.idempotency_window_expired", { kind: row.kind, attempts: row.attempts });
        continue;
      }
      if (!payload.providerRequest) {
        // Configuration was incomplete at enqueue, so no request was
        // frozen then. Freeze it from the (now complete) configuration
        // and persist the re-sealed payload before the first send, so
        // every retry re-sends this exact representation even if
        // EMAIL_FROM / APP_BASE_URL / template mode change afterwards.
        const providerRequest = isDocumentEmailKind(row.kind)
          ? payload.document
            ? buildDocumentEmailProviderRequest(row.kind, { to: payload.to, document: payload.document }, env)
            : null
          : buildEmailProviderRequest(
              row.kind,
              { to: payload.to, token: payload.token ?? "", expiresAt: new Date(payload.expiresAt ?? 0), role: payload.role, notice: payload.notice },
              env,
            );
        if (!providerRequest) {
          throw Object.assign(new Error("Transactional email is not configured"), { code: "provider_not_configured" });
        }
        payload = { ...payload, providerRequest };
        const resealed = sealEmailOutboxPayload(row.kind, row.dedupeKey, payload, env);
        const persisted = await input.store.updateSealedPayload({
          id: row.id,
          claimToken,
          sealedPayload: resealed.sealedPayload,
          sealKeyId: resealed.sealKeyId,
        });
        if (!persisted) {
          // Claim lost before any send: the owning dispatcher freezes and
          // sends; sending here too would race its freeze.
          logWarn("email_outbox.freeze_claim_lost", { kind: row.kind, attempts: row.attempts });
          continue;
        }
        // Persistence took time: re-read the clock and recheck link
        // expiry immediately before sending, so a link that expired
        // during the freeze is dead-lettered, never sent. The persisted
        // frozen request is unchanged.
        const beforeSend = readNow();
        if (payload.expiresAt !== undefined && Date.parse(payload.expiresAt) <= beforeSend.getTime()) {
          const outcome = await input.store.fail({
            id: row.id,
            claimToken,
            failureCode: "link_expired_before_dispatch",
            retryable: false,
            nextAttemptAt: beforeSend,
          });
          if (outcome === "dead_letter") summary.deadLettered += 1;
          logWarn("email_outbox.link_expired_before_dispatch", { kind: row.kind, attempts: row.attempts });
          continue;
        }
      }
      const result = await sender.send(row.kind, payload, row.providerIdempotencyKey, env);
      if (!result.sent) {
        // Provider layer skipped (non-production missing configuration).
        // Never claim a send that did not happen.
        throw Object.assign(new Error("Transactional email is not configured"), { code: "provider_not_configured" });
      }
      const completed = await input.store.complete({
        id: row.id,
        claimToken,
        providerMessageId: result.providerMessageId ?? null,
        kind: row.kind,
        orgId: row.orgId,
        recipientDigest: row.recipientDigest,
      });
      if (completed) {
        summary.sent += 1;
      } else {
        // Claim lease was lost (a duplicate dispatcher owns the row now).
        // The provider Idempotency-Key makes the duplicate send a replay,
        // not a second email.
        logWarn("email_outbox.completion_claim_lost", { kind: row.kind, attempts: row.attempts });
      }
    } catch (error) {
      const failure = classifyEmailOutboxFailure(error);
      const outcome = await input.store.fail({
        id: row.id,
        claimToken,
        failureCode: failure.code,
        retryable: failure.retryable,
        nextAttemptAt: emailOutboxNextAttemptAt(row.attempts, readNow()),
      });
      if (outcome === "dead_letter") summary.deadLettered += 1;
      if (outcome === "pending") summary.retryScheduled += 1;
      logError("email_outbox.dispatch_failed", {
        kind: row.kind,
        attempts: row.attempts,
        failureCode: failure.code,
        outcome,
      });
    }
  }

  if (summary.claimed > 0) {
    logInfo("email_outbox.dispatch_completed", { ...summary });
  }
  return summary;
}

/**
 * Immediate dispatch for the common case, scheduled after the issuance
 * response. Invite/portal issuance commits with the request transaction,
 * which commits after the response finishes, so the row may not be
 * visible to the claim for a brief window; poll the claim briefly, then
 * leave the row to the cron dispatcher. Never throws into the caller.
 */
export async function dispatchEmailOutboxRowImmediately(
  store: EmailOutboxStore,
  outboxId: string,
  options: { sender?: EmailOutboxSender; env?: NodeJS.ProcessEnv; waitMs?: number } = {},
): Promise<EmailOutboxDispatchSummary> {
  const deadline = Date.now() + (options.waitMs ?? 10_000);
  for (;;) {
    const summary = await dispatchEmailOutbox({ store, onlyId: outboxId, limit: 1, sender: options.sender, env: options.env });
    if (summary.claimed > 0 || summary.skippedConfiguration || Date.now() >= deadline) return summary;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
