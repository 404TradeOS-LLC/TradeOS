import fs from "node:fs";
import path from "node:path";

describe("document email outbox kinds migration (Lane 1)", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../prisma/migrations/20261224010000_add_document_email_outbox_kinds/migration.sql",
    ),
    "utf8",
  );

  it("admits invoice/proposal kinds in outbox and journal checks with org scope", () => {
    expect(migration).toContain("email_outbox_kind_check");
    expect(migration).toContain("'invoice_sent', 'proposal_sent'");
    expect(migration).toContain("email_delivery_messages_kind_check");
    expect(migration).toContain("email_outbox_kind_scope_check");
    expect(migration).toContain("org_id IS NOT NULL AND user_id IS NULL");
  });

  it("keeps enqueue tenant-scoped and closed to portal sessions", () => {
    expect(migration).toContain("CREATE POLICY email_outbox_insert_policy");
    expect(migration).toContain("org_id = (SELECT public.current_app_org_id())");
    expect(migration).toContain("(SELECT public.current_app_role()) <> 'portal_customer'");
  });

  it("extends completion and operator functions to document kinds", () => {
    expect(migration).toContain("tradeos_private.complete_email_outbox");
    expect(migration).toContain("tradeos_private.list_email_outbox_for_operator");
    expect(migration).toContain("tradeos_private.make_email_outbox_due_for_operator");
    expect(migration).toContain(
      "('team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')",
    );
  });

  it("is additive: no table drops or data deletes", () => {
    expect(migration.toLowerCase()).not.toContain("drop table");
    expect(migration.toLowerCase()).not.toContain("delete from");
  });
});
