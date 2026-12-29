import fs from "node:fs";
import path from "node:path";

// Issue #927 P1: the switchable app.resend_webhook GUC boundary on the
// Resend delivery journal is replaced by narrow tradeos_private
// SECURITY DEFINER functions, following the email-outbox precedent
// (20261219160000). Live behavior is proved in
// resend.delivery-journal.integration.ts, rls.integration.ts, and the
// policy matrix; this static test pins the migration's shape.

const migrationName = "20261224230000_harden_resend_delivery_journal_rls";
const migration = fs.readFileSync(
  path.resolve(__dirname, `../prisma/migrations/${migrationName}/migration.sql`),
  "utf8",
);
const store = fs.readFileSync(path.resolve(__dirname, "../db/resendDeliveryJournalStore.ts"), "utf8");
const provision = fs.readFileSync(
  path.resolve(__dirname, "../scripts/sql/provision-app-role.sql"),
  "utf8",
);

describe("resend delivery journal SECURITY DEFINER migration (#927 P1)", () => {
  it("is registered in the migration manifest", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../prisma/migration-manifest.json"), "utf8"),
    ) as { count: number; migrations: string[] };
    expect(manifest.migrations).toContain(migrationName);
    expect(manifest.count).toBe(manifest.migrations.length);
    // Train C-M1: later batch migrations follow this one in the manifest;
    // registration (contains + count) is the durable assertion.
  });

  it("creates both journal write functions as SECURITY DEFINER with pinned search_path", () => {
    expect(migration).toContain(
      "CREATE OR REPLACE FUNCTION tradeos_private.record_email_delivery_outbound(",
    );
    expect(migration).toContain(
      "CREATE OR REPLACE FUNCTION tradeos_private.process_resend_delivery_event(",
    );
    expect(migration.match(/LANGUAGE plpgsql\nSECURITY DEFINER/g)).toHaveLength(2);
    expect(migration.match(/SET search_path = ''/g)).toHaveLength(2);
  });

  it("revokes EXECUTE from PUBLIC and grants it only via provisioning", () => {
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION tradeos_private.record_email_delivery_outbound(text, uuid, text, text) FROM PUBLIC;",
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION tradeos_private.process_resend_delivery_event(text, text, text, text, jsonb, text, boolean) FROM PUBLIC;",
    );
    expect(migration).not.toMatch(/GRANT EXECUTE/i);
    expect(provision).toContain(
      "grant execute on function tradeos_private.record_email_delivery_outbound(text, uuid, text, text)",
    );
    expect(provision).toContain(
      "grant execute on function tradeos_private.process_resend_delivery_event(text, text, text, text, jsonb, text, boolean)",
    );
  });

  it("validates arguments, including event/status/suppression consistency", () => {
    expect(migration).toContain("Invalid email delivery outbound arguments");
    expect(migration).toContain("Invalid resend delivery event arguments");
    expect(migration).toContain("Inconsistent resend delivery event outcome");
    expect(migration).toContain("'invoice_sent', 'proposal_sent', 'security_notice'");
    expect(migration).toContain("metadata_key NOT IN ('eventType', 'createdAt', 'bounceType')");
  });

  it("drops every GUC webhook policy and the flag helper, keeping tenant/portal reads", () => {
    for (const policy of [
      "email_delivery_messages_webhook_select_policy",
      "email_delivery_messages_webhook_insert_policy",
      "email_delivery_messages_webhook_update_policy",
      "email_delivery_events_webhook_select_policy",
      "email_delivery_events_webhook_insert_policy",
    ]) {
      expect(migration).toContain(`DROP POLICY IF EXISTS ${policy}`);
    }
    expect(migration).toContain("DROP FUNCTION IF EXISTS public.current_app_resend_webhook();");
    // Tenant org-scoped SELECT and portal restrictive policies are not touched.
    expect(migration).not.toContain("DROP POLICY IF EXISTS email_delivery_messages_select_policy");
    expect(migration).not.toContain("customer_portal_scope_policy ON");
    expect(migration).not.toMatch(/CREATE POLICY/i);
  });

  it("resolves org attribution inside the database and keeps duplicate svix-id a no-op", () => {
    expect(migration).toContain("ON CONFLICT (svix_id) DO NOTHING");
    expect(migration).toContain("ON CONFLICT (provider_message_id) DO NOTHING");
    expect(migration).toContain("FOR UPDATE");
  });

  it("does not alter tables or data, and does not activate a webhook", () => {
    expect(migration).not.toMatch(/DROP TABLE|DELETE FROM|ALTER TABLE/i);
    expect(migration).toContain("No webhook is registered or activated by this migration");
  });

  it("store calls the functions and never sets the legacy GUC", () => {
    expect(store).toContain("tradeos_private.record_email_delivery_outbound(");
    expect(store).toContain("tradeos_private.process_resend_delivery_event(");
    expect(store).not.toContain("set_config('app.resend_webhook'");
    expect(store).not.toContain("insert into email_delivery");
    expect(store).not.toContain("update email_delivery");
  });
});
