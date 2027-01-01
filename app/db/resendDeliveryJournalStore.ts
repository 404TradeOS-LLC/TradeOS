import { Prisma } from "../generated/prisma/client";
import { basePrisma } from "./client";
import type { DeliveryJournalStore } from "../modules/email/deliveryJournal";

/**
 * Durable Prisma adapter for the Resend delivery journal (issue #927).
 *
 * The module in `app/modules/email/deliveryJournal.ts` owns the processing
 * contract; database access stays here, mirroring
 * `app/db/emailOutboxStore.ts`, so the email module keeps its import
 * boundary.
 *
 * Privileged boundary (#927 P1): both tables have FORCE ROW LEVEL
 * SECURITY, tenant sessions read only their own org's rows, and no
 * session can write either table directly. Writes go only through the
 * narrow `tradeos_private` SECURITY DEFINER functions
 * (`record_email_delivery_outbound` / `process_resend_delivery_event`,
 * migration 20261224230000), following the email-outbox precedent:
 * search_path pinned, arguments validated in the database, EXECUTE
 * revoked from PUBLIC and granted to the application role only by the
 * reviewed provisioning script. There is deliberately no switchable
 * GUC widening journal access — the former `app.resend_webhook` flag
 * policies were dropped because any application-role session could set
 * that flag itself. The store is server-only: its only callers are the
 * Svix-verified webhook route and the outbound send call sites, which
 * record a sent message after Resend returns a provider id. (Outbox
 * sends record their journal row inside `complete_email_outbox`
 * instead, atomically with completion.)
 *
 * Atomicity: each function call is one statement, so the inbox insert
 * and the journal status update commit together and the route
 * acknowledges an event only after the durable write commits. A
 * duplicate `svix-id` is serialized by the unique constraint inside the
 * function and changes nothing. Any failure propagates, so the caller
 * must answer 5xx rather than acknowledge.
 */
export function createPrismaResendDeliveryJournalStore(
  client: typeof basePrisma = basePrisma,
): DeliveryJournalStore {
  return {
    async recordOutbound(input) {
      const rows = await client.$queryRaw<Array<{ created: boolean }>>(Prisma.sql`
        select tradeos_private.record_email_delivery_outbound(
          ${input.providerMessageId},
          ${input.orgId ? Prisma.sql`${input.orgId}::uuid` : Prisma.sql`NULL`},
          ${input.kind},
          ${input.recipientDigest ?? null}
        ) as created
      `);
      return { created: rows[0]?.created === true };
    },

    async processVerifiedEvent(input) {
      const rows = await client.$queryRaw<
        Array<{ is_duplicate: boolean; is_matched: boolean; result_org_id: string | null }>
      >(Prisma.sql`
        select is_duplicate, is_matched, result_org_id::text as result_org_id
        from tradeos_private.process_resend_delivery_event(
          ${input.svixId},
          ${input.eventType},
          ${input.providerMessageId},
          ${input.payloadDigest},
          ${JSON.stringify(input.metadata)}::jsonb,
          ${input.nextStatus},
          ${input.markSuppressionCandidate}
        )
      `);
      const row = rows[0];
      if (!row) {
        throw new Error("Resend delivery event processing returned no result");
      }
      return {
        duplicate: row.is_duplicate === true,
        matched: row.is_matched === true,
        orgId: row.result_org_id ?? null,
      };
    },
  };
}

/** Stateless singleton for the outbound send call sites. */
export const resendDeliveryJournalStore: DeliveryJournalStore = createPrismaResendDeliveryJournalStore();
