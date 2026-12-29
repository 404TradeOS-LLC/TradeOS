import fs from "node:fs";
import path from "node:path";

/**
 * current_app_can_write() residue narrowing, Option 1 (Billy approved
 * Dec 21, 2026). Static contract for the policy-only migration; live
 * behavior is proved by can-write-residue.rls.integration.ts and the
 * policy-matrix behavioral cells.
 */
describe("can_write residue narrowing migration", () => {
  const migration = fs.readFileSync(
    path.join(
      __dirname,
      "../prisma/migrations/20261225120000_current_app_can_write_residue_narrowing/migration.sql"
    ),
    "utf8"
  );
  const policySql = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

  const bucketA = [
    "change_order_line_items",
    "proposal_selections",
    "proposal_allowances",
    "proposal_deliveries",
    "invoice_deliveries",
    "contract_events",
    "service_addresses",
    "service_agreements",
    "customer_equipment",
    "project_tasks",
    "tags",
    "tag_assignments",
    "attachments",
  ];
  const bucketB = [
    "suppliers",
    "subcontractors",
    "regions",
    "cost_items",
    "davis_bacon_determinations",
    "davis_bacon_rates",
  ];

  function policyBlock(name: string): string {
    const start = policySql.indexOf(`create policy ${name} `);
    expect(start).toBeGreaterThanOrEqual(0);
    return policySql.slice(start, policySql.indexOf(";", start));
  }

  it("is policy-only: no table, column or row mutation, no helper redefinition", () => {
    expect(policySql).not.toMatch(
      /create table|alter table|drop table|insert into|update\s+\w+\s+set|delete from|create or replace function/i
    );
  });

  it("Bucket A: operations writer on all 13 tables, tenant scope preserved", () => {
    for (const table of bucketA) {
      const block = policyBlock(`${table}_write_policy`);
      expect(block).toContain("current_app_can_write_operations()");
      expect(block).not.toContain("current_app_can_write()");
      if (table === "change_order_line_items") {
        expect(block).toContain("change_orders.id = change_order_line_items.change_order_id");
      } else if (table === "project_tasks") {
        expect(block).toContain("p.id = project_tasks.project_id");
      } else {
        expect(block).toContain("org_id = (select public.current_app_org_id())");
      }
    }
    // The assigned-technician carve-out is not recreated or dropped.
    expect(policySql).not.toContain("project_tasks_assigned_technician_update");
  });

  it("Bucket B: costbook manage (owner/admin) on all 6 tables", () => {
    for (const table of bucketB) {
      const block = policyBlock(`${table}_write_policy`);
      expect(block).toContain("current_app_can_manage_costbook()");
      expect(block).not.toContain("current_app_can_write()");
      expect(block).toContain("org_id = (select public.current_app_org_id())");
    }
  });

  it("Bucket C: feature_flags owner/admin explicit; portal-session staff clause operations, hash/redemption clauses preserved", () => {
    const flags = policyBlock("feature_flags_write_policy");
    expect(flags).toContain("current_app_role()) in ('owner', 'admin')");
    expect(flags).not.toContain("current_app_can_write");
    expect(flags).not.toContain("current_app_can_administer");

    const lookup = policyBlock("customer_portal_sessions_lookup_policy");
    expect(lookup).toContain("session_hash = (select public.current_app_portal_session_hash())");
    expect(lookup).toContain("current_app_can_write_operations()");
    expect(lookup).not.toContain("current_app_can_write()");

    const write = policyBlock("customer_portal_sessions_write_policy");
    expect(write).toContain("current_app_can_write_operations()");
    expect(write).toContain("current_app_portal_lookup_hash()");
    expect(write).not.toContain("current_app_can_write()");
    // Revoke/touch policies are untouched.
    expect(policySql).not.toContain("customer_portal_sessions_revoke_policy");
    expect(policySql).not.toContain("customer_portal_sessions_touch_policy");
  });

  it("Bucket D: action splits keep technician field writes bounded", () => {
    // comments: insert can_write; update/delete author-or-operations.
    expect(policyBlock("comments_insert_policy")).toContain("current_app_can_write()");
    for (const name of ["comments_update_policy", "comments_delete_policy"]) {
      const block = policyBlock(name);
      expect(block).toContain("author_user_id = (select public.current_app_user_id())");
      expect(block).toContain("current_app_can_write_operations()");
    }
    // activity_events: insert can_write; update/delete owner/admin.
    expect(policyBlock("activity_events_insert_policy")).toContain("current_app_can_write()");
    for (const name of ["activity_events_update_policy", "activity_events_delete_policy"]) {
      expect(policyBlock(name)).toContain("current_app_role()) in ('owner', 'admin')");
    }
    // Portal activity insert policies untouched.
    expect(policySql).not.toContain("activity_events_portal");
    // recent_items: per-user binding, can_write retained.
    const recent = policyBlock("recent_items_write_policy");
    expect(recent).toContain("user_id = (select public.current_app_user_id())");
    expect(recent).toContain("current_app_can_write()");
    // saved_views: creator-bound insert; creator-or-operations update/delete.
    const savedInsert = policyBlock("saved_views_insert_policy");
    expect(savedInsert).toContain("created_by_user_id = (select public.current_app_user_id())");
    for (const name of ["saved_views_update_policy", "saved_views_delete_policy"]) {
      const block = policyBlock(name);
      expect(block).toContain("created_by_user_id = (select public.current_app_user_id())");
      expect(block).toContain("current_app_can_write_operations()");
    }
    // notifications: creator-bound insert (or operations), can_write
    // update (shared inbox), operations delete.
    const notifInsert = policyBlock("notifications_insert_policy");
    expect(notifInsert).toContain("created_by_user_id = (select public.current_app_user_id())");
    expect(notifInsert).toContain("current_app_can_write_operations()");
    expect(policyBlock("notifications_update_policy")).toContain("current_app_can_write()");
    expect(policyBlock("notifications_delete_policy")).toContain(
      "current_app_can_write_operations()"
    );
    // The four split FOR ALL policies are dropped, not left permissive.
    for (const table of ["comments", "activity_events", "saved_views", "notifications"]) {
      expect(policySql).toContain(`drop policy if exists ${table}_write_policy on public.${table}`);
      expect(policySql).not.toContain(`create policy ${table}_write_policy`);
    }
  });

  it("supplier_price_updates insert narrows to operations; review policy untouched", () => {
    const block = policyBlock("supplier_price_updates_insert_policy");
    expect(block).toContain("current_app_can_write_operations()");
    expect(block).not.toContain("current_app_can_write()");
    expect(policySql).not.toContain("supplier_price_updates_review_policy");
  });

  it("replaces exactly the 28 residue policies (36 creates incl. Bucket D splits)", () => {
    const creates = policySql.match(/create policy /g) ?? [];
    const drops = policySql.match(/drop policy if exists /g) ?? [];
    expect(drops.length).toBe(28);
    expect(creates.length).toBe(36);
  });

  it("is registered in the migration manifest after the email-outbox migration", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../prisma/migration-manifest.json"), "utf8")
    ) as { count: number; migrations: string[] };
    expect(manifest.migrations).toContain(
      "20261225120000_current_app_can_write_residue_narrowing"
    );
    expect(manifest.count).toBe(manifest.migrations.length);
    expect(
      manifest.migrations.indexOf("20261225120000_current_app_can_write_residue_narrowing")
    ).toBeGreaterThan(manifest.migrations.indexOf("20261219160000_add_email_outbox"));
  });
});
