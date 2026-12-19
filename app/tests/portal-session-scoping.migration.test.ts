import fs from "node:fs";
import path from "node:path";

// KNOWN-GAP Lane 2 (policy-matrix Suite A, PR #1480): the portal
// session scoping migration adds nine restrictive SELECT policies and
// nothing else. Live behavior is proved in
// portal-session-scoping.rls.integration.ts; this static test pins the
// migration's shape so a later edit cannot silently widen it.

describe("portal session scoping migration", () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "../prisma/migrations/20261219060000_scope_portal_session_rls/migration.sql"),
    "utf8"
  );

  const scopedTables = [
    "estimates",
    "estimate_line_items",
    "payments",
    "organization_billing",
    "email_delivery_messages",
    "email_delivery_events",
    "athena_memories",
    "organization_settings",
    "settings_asset_uploads",
  ];

  it("adds exactly one restrictive select policy per gap table", () => {
    for (const table of scopedTables) {
      expect(migration).toContain(
        `CREATE POLICY ${table}_customer_portal_scope_policy ON public.${table}\nAS RESTRICTIVE FOR SELECT USING (`
      );
    }
    expect(migration.match(/CREATE POLICY/g)).toHaveLength(scopedTables.length);
  });

  it("is additive only: no policy drops, table alters, or data writes", () => {
    expect(migration).not.toMatch(/DROP POLICY|ALTER TABLE|DROP TABLE|DELETE FROM|UPDATE\s+\w+\s+SET|INSERT INTO/i);
  });

  it("passes non-portal planes with IS DISTINCT FROM so null-role webhook sessions survive", () => {
    const occurrences = migration.match(
      /\(SELECT public\.current_app_role\(\)\) IS DISTINCT FROM 'portal_customer'/g
    );
    expect(occurrences).toHaveLength(scopedTables.length);
    // The <> form would evaluate to NULL (deny) for the Resend webhook
    // plane, which sets app.resend_webhook and no app.role.
    expect(migration).not.toMatch(/current_app_role\(\)\) <> 'portal_customer'/);
  });

  it("scopes estimates, lines, and payments to the portal session's own customer", () => {
    expect(migration).toContain("projects.customer_id = (SELECT public.current_app_portal_customer_id())::uuid");
    expect(migration.match(/current_app_portal_customer_id\(\)\)::uuid/g)).toHaveLength(3);
  });

  it("preserves only the logoUrl brand-asset row for portal PDF rendering", () => {
    expect(migration).toContain("OR asset_key = 'logoUrl'");
  });

  it("records the settings decision: raw settings_json denied, brand tables preserved", () => {
    expect(migration).toContain("deny the raw organization_settings row to portal sessions");
    expect(migration).toContain("taxId");
  });
});
