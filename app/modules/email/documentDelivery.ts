import { emailOutboxStore, enqueueEmailOutbox } from "../../db/emailOutboxStore";
import { getRequestDatabaseClient } from "../../db/requestSession";
import { logError } from "../../backend/logging";
import type { DocumentEmailKind } from "./deliveryJournal";
import { isEmailOutboxSealingConfigured, type EmailDocumentPayload } from "./outbox";
import { dispatchEmailOutboxRowImmediately } from "./outboxDispatcher";
import { documentProviderIdempotencyKeyFor, scheduleEmailInBackground } from "./service";

/**
 * Real email delivery for invoice/proposal send, through the S074 durable
 * outbox. The send transition and the sealed delivery intent commit in the
 * same request transaction: an invoice/proposal is never marked "sent"
 * without a durable email record, and no email is queued for a transition
 * that rolls back.
 *
 * Fail-closed, mirroring bearer issuance: without the sealing key (or
 * without the request-scoped RLS transaction the insert policy requires)
 * the caller must refuse the send instead of claiming delivery that will
 * never happen. There is no in-app-only fallback and no plaintext path.
 */

export class DocumentEmailNotConfiguredError extends Error {
  constructor() {
    super("Email delivery is not configured; the document was not sent");
    this.name = "DocumentEmailNotConfiguredError";
  }
}

/** Pre-mutation check so a refusal leaves the draft untouched. */
export function assertDocumentEmailConfigured(): void {
  if (!isEmailOutboxSealingConfigured() || !getRequestDatabaseClient()) {
    throw new DocumentEmailNotConfiguredError();
  }
}

export interface EnqueueDocumentEmailInput {
  kind: DocumentEmailKind;
  orgId: string;
  to: string;
  /**
   * Names the exact send transition (org + document + sentAt instant).
   * Dispatch retries replay the derived Idempotency-Key; a resend is a new
   * transition and therefore a new email.
   */
  dedupeSeed: string;
  document: EmailDocumentPayload;
}

export async function enqueueDocumentEmail(
  input: EnqueueDocumentEmailInput,
): Promise<{ id: string; dedupeKey: string }> {
  assertDocumentEmailConfigured();
  const transaction = getRequestDatabaseClient();
  if (!transaction) throw new DocumentEmailNotConfiguredError();
  const outbox = await enqueueEmailOutbox(transaction, {
    kind: input.kind,
    orgId: input.orgId,
    userId: null,
    dedupeKey: documentProviderIdempotencyKeyFor(input.kind, input.dedupeSeed),
    payload: { to: input.to, document: input.document },
  });
  // Immediate dispatch is the common case; the row becomes visible when
  // the request transaction commits after the response, so the dispatcher
  // polls briefly and otherwise leaves the row to the 10-minute cron.
  // A rolled-back transition simply never appears — nothing is sent.
  scheduleEmailInBackground(async () => {
    try {
      await dispatchEmailOutboxRowImmediately(emailOutboxStore, outbox.id);
    } catch (error) {
      logError("email.document_dispatch_failed", {
        kind: input.kind,
        error: error instanceof Error ? error.name : "UnknownError",
      });
    }
  });
  return outbox;
}

/** Cap sealed-payload size: at most 20 lines, descriptions truncated. */
export function capDocumentEmailLines(
  lines: Array<{ description: string; amountLabel: string; label?: string | null }>,
): { lines: Array<{ description: string; amountLabel: string; label?: string | null }>; omittedLineCount: number } {
  const capped = lines.slice(0, 20).map((line) => ({
    description: line.description.slice(0, 200),
    amountLabel: line.amountLabel,
    ...(line.label ? { label: line.label.slice(0, 300) } : {}),
  }));
  return { lines: capped, omittedLineCount: Math.max(0, lines.length - capped.length) };
}
