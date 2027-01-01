import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/prisma/client";
import { basePrisma } from "./client";
import { getDatabaseTransactionMaxWait } from "./requestSession";
import { hashRecipientAddress, isDocumentEmailKind, type OutboundEmailKind } from "../modules/email/deliveryJournal";
import { sealEmailOutboxPayload, type EmailOutboxPayload } from "../modules/email/outbox";
import type { ClaimedEmailOutboxRow, EmailOutboxStore } from "../modules/email/outboxDispatcher";
import { buildDocumentEmailProviderRequest, buildEmailProviderRequest, providerIdempotencyKeyFor } from "../modules/email/service";

/**
 * S074 email outbox persistence.
 *
 * Enqueue runs on the caller's issuance transaction client, so the
 * issuance row and the delivery intent commit atomically: no issued link
 * without a delivery record, no delivery record without issuance. The
 * insert is gated by forced RLS (org match for invite/portal, user match
 * under the login-lookup flag for password reset, which carries no org).
 * Sealing happens before the insert and fails closed when
 * EMAIL_OUTBOX_SEALING_KEY is absent, rolling the issuance back with it.
 *
 * Dispatch transitions go through narrow SECURITY DEFINER functions in
 * tradeos_private (claim / complete / fail / release / update-sealed),
 * following the supplier-cron
 * rate-limit precedent. There is deliberately no switchable GUC widening
 * writes on this table — that pattern is issue #927's open P1 disposition
 * and is not inherited here. Tenant sessions have no SELECT/UPDATE/DELETE
 * policy on the table at all, so sealed payloads are unreachable from any
 * tenant session; only the definer claim function returns them, to the
 * server-only dispatcher.
 */

export interface EnqueueEmailOutboxInput {
  kind: OutboundEmailKind;
  orgId: string | null;
  userId: string | null;
  payload: EmailOutboxPayload;
  /**
   * Document kinds only: the caller-derived dedupe / provider
   * Idempotency-Key naming the exact send transition. Bearer kinds derive
   * theirs from the token digest and must not pass this.
   */
  dedupeKey?: string;
}

type RawExecutor = Pick<Prisma.TransactionClient, "$executeRaw">;

export async function enqueueEmailOutbox(
  transaction: RawExecutor,
  input: EnqueueEmailOutboxInput,
): Promise<{ id: string; dedupeKey: string }> {
  const dedupeKey = isDocumentEmailKind(input.kind)
    ? input.dedupeKey
    : providerIdempotencyKeyFor(input.kind, input.payload.token ?? "");
  if (!dedupeKey) {
    throw new Error("Document email enqueue requires a dedupe key");
  }
  // Freeze the exact provider request representation into the sealed
  // payload at enqueue when configuration is complete, so retries send a
  // byte-identical body under the original Idempotency-Key even if
  // EMAIL_FROM / APP_BASE_URL / template mode change after an ambiguous
  // provider result. When configuration is incomplete the dispatcher
  // freezes it before the first send instead; issuance is not blocked on
  // provider configuration, only on the sealing key.
  const providerRequest = isDocumentEmailKind(input.kind)
    ? input.payload.document
      ? buildDocumentEmailProviderRequest(input.kind, { to: input.payload.to, document: input.payload.document })
      : null
    : buildEmailProviderRequest(input.kind, {
        to: input.payload.to,
        token: input.payload.token ?? "",
        expiresAt: new Date(input.payload.expiresAt ?? 0),
        role: input.payload.role,
        notice: input.payload.notice,
      });
  const sealed = sealEmailOutboxPayload(input.kind, dedupeKey, {
    ...input.payload,
    ...(providerRequest ? { providerRequest } : {}),
  });
  const id = randomUUID();
  await transaction.$executeRaw(Prisma.sql`
    insert into public.email_outbox (
      id, kind, org_id, user_id, dedupe_key, provider_idempotency_key,
      recipient_digest, sealed_payload, seal_key_id, status, attempts,
      next_attempt_at
    ) values (
      ${id}::uuid,
      ${input.kind},
      ${input.orgId ? Prisma.sql`${input.orgId}::uuid` : Prisma.sql`NULL`},
      ${input.userId ? Prisma.sql`${input.userId}::uuid` : Prisma.sql`NULL`},
      ${dedupeKey},
      ${dedupeKey},
      ${hashRecipientAddress(input.payload.to)},
      ${sealed.sealedPayload},
      ${sealed.sealKeyId},
      'pending',
      0,
      now()
    )
  `);
  return { id, dedupeKey };
}

interface ClaimRow {
  id: string;
  kind: OutboundEmailKind;
  org_id: string | null;
  dedupe_key: string;
  provider_idempotency_key: string;
  recipient_digest: string;
  sealed_payload: string;
  seal_key_id: string;
  attempts: number;
  claimed_at: Date;
  first_attempt_at: Date | null;
}

export function createPrismaEmailOutboxStore(client: typeof basePrisma = basePrisma): EmailOutboxStore {
  return {
    async claimDue({ limit, claimToken, onlyId }) {
      const rows = await client.$queryRaw<ClaimRow[]>(Prisma.sql`
        select id::text as id, kind, org_id::text as org_id, dedupe_key,
               provider_idempotency_key, recipient_digest, sealed_payload,
               seal_key_id, attempts, claimed_at, first_attempt_at
        from tradeos_private.claim_email_outbox(
          ${limit}::integer,
          ${claimToken}::uuid,
          ${onlyId ? Prisma.sql`${onlyId}::uuid` : Prisma.sql`NULL`}
        )
      `);
      return rows.map((row): ClaimedEmailOutboxRow => ({
        id: row.id,
        kind: row.kind,
        orgId: row.org_id,
        dedupeKey: row.dedupe_key,
        providerIdempotencyKey: row.provider_idempotency_key,
        recipientDigest: row.recipient_digest,
        sealedPayload: row.sealed_payload,
        sealKeyId: row.seal_key_id,
        attempts: row.attempts,
        claimedAt: new Date(row.claimed_at).toISOString(),
        firstAttemptAt: row.first_attempt_at ? new Date(row.first_attempt_at).toISOString() : null,
      }));
    },

    async complete({ id, claimToken, providerMessageId, kind, orgId, recipientDigest }) {
      // Outbox completion and the #927 journal correlation row commit in
      // one transaction inside the definer function — the journal write is
      // part of completion, not a best-effort afterthought.
      return client.$transaction(
        async (transaction) => {
          const rows = await transaction.$queryRaw<Array<{ completed: boolean }>>(Prisma.sql`
            select tradeos_private.complete_email_outbox(
              ${id}::uuid,
              ${claimToken}::uuid,
              ${providerMessageId},
              ${kind},
              ${orgId ? Prisma.sql`${orgId}::uuid` : Prisma.sql`NULL`},
              ${recipientDigest}
            ) as completed
          `);
          return rows[0]?.completed === true;
        },
        { maxWait: getDatabaseTransactionMaxWait() },
      );
    },

    async fail({ id, claimToken, failureCode, retryable, nextAttemptAt }) {
      const rows = await client.$queryRaw<Array<{ outcome: string }>>(Prisma.sql`
        select tradeos_private.fail_email_outbox(
          ${id}::uuid,
          ${claimToken}::uuid,
          ${failureCode},
          ${retryable},
          ${nextAttemptAt}::timestamptz
        ) as outcome
      `);
      const outcome = rows[0]?.outcome;
      return outcome === "pending" || outcome === "dead_letter" ? outcome : "not_claimed";
    },

    async release({ id, claimToken }) {
      const rows = await client.$queryRaw<Array<{ released: boolean }>>(Prisma.sql`
        select tradeos_private.release_email_outbox(
          ${id}::uuid,
          ${claimToken}::uuid
        ) as released
      `);
      return rows[0]?.released === true;
    },

    async updateSealedPayload({ id, claimToken, sealedPayload, sealKeyId }) {
      const rows = await client.$queryRaw<Array<{ updated: boolean }>>(Prisma.sql`
        select tradeos_private.update_email_outbox_sealed_payload(
          ${id}::uuid,
          ${claimToken}::uuid,
          ${sealedPayload},
          ${sealKeyId}
        ) as updated
      `);
      return rows[0]?.updated === true;
    },
  };
}

/** Stateless singleton for issuance call sites and the cron route. */
export const emailOutboxStore: EmailOutboxStore = createPrismaEmailOutboxStore();
