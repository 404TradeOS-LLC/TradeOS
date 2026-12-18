import { logError, logInfo, logWarn } from "../../backend/logging";
import type { OutboundEmailKind } from "./deliveryJournal";
import {
  classifyEmailOutboxFailure,
  emailOutboxNextAttemptAt,
  isEmailOutboxSealingConfigured,
  unsealEmailOutboxPayload,
  type EmailOutboxPayload,
} from "./outbox";
import { emailService, isTransactionalEmailConfigured, type EmailSendResult } from "./service";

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
}

export interface EmailOutboxSender {
  send(kind: OutboundEmailKind, payload: EmailOutboxPayload): Promise<EmailSendResult>;
}

export const defaultEmailOutboxSender: EmailOutboxSender = {
  async send(kind, payload) {
    const expiresAt = new Date(payload.expiresAt);
    switch (kind) {
      case "password_reset":
        return emailService.sendPasswordReset({ to: payload.to, token: payload.token, expiresAt });
      case "team_invite":
        return emailService.sendTeamInvite({
          to: payload.to,
          role: payload.role ?? "dispatcher",
          token: payload.token,
          expiresAt,
        });
      case "customer_portal_access":
        return emailService.sendCustomerPortalAccess({ to: payload.to, token: payload.token, expiresAt });
    }
  },
};

export interface EmailOutboxDispatchSummary {
  claimed: number;
  sent: number;
  retryScheduled: number;
  deadLettered: number;
  skippedConfiguration: boolean;
}

export async function dispatchEmailOutbox(input: {
  store: EmailOutboxStore;
  sender?: EmailOutboxSender;
  limit?: number;
  onlyId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): Promise<EmailOutboxDispatchSummary> {
  const env = input.env ?? process.env;
  const summary: EmailOutboxDispatchSummary = {
    claimed: 0,
    sent: 0,
    retryScheduled: 0,
    deadLettered: 0,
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
  const now = input.now ?? new Date();

  for (const row of rows) {
    try {
      const payload = unsealEmailOutboxPayload(row.kind, row.dedupeKey, row.sealedPayload, row.sealKeyId, env);
      if (Date.parse(payload.expiresAt) <= now.getTime()) {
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
      const result = await sender.send(row.kind, payload);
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
        nextAttemptAt: emailOutboxNextAttemptAt(row.attempts, now),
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
