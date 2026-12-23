import fs from "node:fs";
import path from "node:path";

// S077 migration contract: additive only, forced RLS, append-only audit,
// redacted definer email reads, terminal email never made dispatchable.
describe("operations migration", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../prisma/migrations/20261223120000_add_operator_controls/migration.sql"),
    "utf8",
  );

  it("creates both tables with forced RLS and owner/admin reads", () => {
    for (const table of ["background_job_runs", "operator_action_audit"]) {
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
      expect(migration).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
      expect(migration).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY`);
      expect(migration).toContain(`CREATE POLICY ${table}_select_policy`);
    }
    expect(migration).toContain("CHECK (status IN ('running', 'succeeded', 'retryable_failure', 'terminal_failure', 'skipped_unconfigured'))");
  });

  it("keeps operator_action_audit append-only and session-bound", () => {
    expect(migration).toContain("CREATE POLICY operator_action_audit_insert_policy");
    expect(migration).toContain("actor_user_id = (SELECT public.current_app_user_id())");
    expect(migration).not.toContain("operator_action_audit_update_policy");
    expect(migration).not.toContain("operator_action_audit_delete_policy");
    expect(migration).not.toMatch(/CREATE POLICY operator_action_audit_\w+ ON public\.operator_action_audit\s+FOR (UPDATE|DELETE)/);
  });

  it("adds nullable dead-letter resolution fields and an owner/admin update policy", () => {
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS resolved_at");
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS replay_delivery_id");
    expect(migration).toContain("CREATE POLICY athena_event_dead_letters_update_policy");
  });

  it("email definer reads are org-filtered, invite/portal only, and redacted", () => {
    for (const fn of ["list_email_outbox_for_operator", "get_email_outbox_for_operator", "make_email_outbox_due_for_operator"]) {
      expect(migration).toContain(`tradeos_private.${fn}`);
      expect(migration).toContain("SECURITY DEFINER");
      expect(migration).toMatch(new RegExp(`REVOKE ALL ON FUNCTION tradeos_private\\.${fn}\\(`));
    }
    // The operator read path must never return bearer material.
    const operatorSection = migration.slice(migration.indexOf("list_email_outbox_for_operator"));
    expect(operatorSection).not.toContain("sealed_payload,");
    expect(operatorSection).not.toContain("recipient_digest,");
    expect(operatorSection).not.toContain("dedupe_key,");
    expect(operatorSection).toContain("kind IN ('team_invite', 'customer_portal_access')");
    expect(operatorSection).not.toContain("password_reset', 'team_invite'");
  });

  it("make-due only touches pending rows (terminal email can never resend)", () => {
    const makeDue = migration.slice(migration.indexOf("make_email_outbox_due_for_operator"));
    expect(makeDue).toContain("status = 'pending'");
    expect(makeDue).toContain("attempts < 5");
  });

  it("is additive: no drops, no email_outbox policy widening", () => {
    expect(migration).not.toMatch(/DROP TABLE|DROP COLUMN/i);
    expect(migration).not.toMatch(/CREATE POLICY \w+ ON public\.email_outbox/);
    expect(migration).not.toMatch(/ALTER TABLE public\.email_outbox/);
  });
});
