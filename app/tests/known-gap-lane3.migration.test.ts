import fs from "node:fs";
import path from "node:path";

describe("KNOWN-GAP Lane 3 RLS hardening migration", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../prisma/migrations/20261219070000_known_gap_lane3_rls_hardening/migration.sql"),
    "utf8"
  );
  const policySql = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

  it("is policy-only: no table, column or row mutation", () => {
    expect(policySql).not.toMatch(/create table|alter table|drop table|insert into|update\s+\w+\s+set|delete from/i);
  });

  it("defines the operations-writer predicate without technician or viewer", () => {
    expect(migration).toContain("create or replace function public.current_app_can_write_operations()");
    expect(migration).toContain("public.current_app_role() in ('owner', 'admin', 'dispatcher', 'estimator')");
    expect(policySql).not.toContain("current_app_can_write()");
  });

  it("moves every GAP-TECHNICIAN-WRITE table to the operations-writer predicate", () => {
    for (const table of [
      "customers",
      "projects",
      "project_files",
      "estimates",
      "estimate_line_items",
      "proposals",
      "contracts",
      "change_orders",
      "change_order_billings",
      "invoices",
      "invoice_line_items",
      "payments",
      "site_visits",
    ]) {
      expect(migration).toContain(`drop policy if exists ${table}_write_policy on public.${table}`);
      expect(migration).toContain(`create policy ${table}_write_policy on public.${table}`);
    }
    // The ledger same-project guard survives the policy replacement.
    expect(migration).toContain("change_orders.project_id = invoices.project_id");
  });

  it("restricts membership writes to owner/admin or provisioning, keeping reads untouched", () => {
    expect(migration).toContain("create policy memberships_write_policy on public.organization_memberships");
    expect(migration).toContain("(select current_app_role()) in ('owner', 'admin')");
    expect(policySql).not.toContain("memberships_select_policy");
    expect(policySql).not.toContain("current_app_can_administer()");
  });

  it("makes user creation provisioning-only and org-binds user updates", () => {
    const insertStart = policySql.indexOf("create policy users_insert_policy");
    const insertPolicy = policySql.slice(insertStart, policySql.indexOf(";", insertStart));
    expect(insertPolicy).toContain("(select current_app_is_provisioning())");
    expect(insertPolicy).not.toContain("owner");
    const updatePolicy = policySql.slice(policySql.indexOf("create policy users_update_policy"));
    expect(updatePolicy).toContain("id = current_app_user_id()");
    expect(updatePolicy).toContain("membership.org_id = (select current_app_org_id())");
  });

  it("aligns crew write policies with the service manager set, without estimator", () => {
    for (const table of ["crew_groups", "crew_group_members", "job_crew_assignments", "site_visit_crew_assignments"]) {
      for (const op of ["insert", "update", "delete"]) {
        expect(migration).toContain(`create policy ${table}_${op}_policy on public.${table}`);
      }
    }
    expect(policySql).not.toContain("'estimator', 'dispatcher'");
    expect(migration).toContain("current_app_role() in ('owner', 'admin', 'dispatcher')");
    // Parent-org guards and the soft-remove carve-out survive.
    expect(migration).toContain("public.app_job_belongs_to_caller_org(job_crew_assignments.job_id)");
    expect(migration).toContain("crew_group_members.removed_at is not null or organization_memberships.status = 'active'");
  });

  it("is registered in the migration manifest", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../prisma/migration-manifest.json"), "utf8")
    ) as { count: number; migrations: string[] };
    expect(manifest.migrations).toContain("20261219070000_known_gap_lane3_rls_hardening");
    expect(manifest.count).toBe(manifest.migrations.length);
    expect(
      manifest.migrations.indexOf("20261219070000_known_gap_lane3_rls_hardening")
    ).toBeGreaterThan(manifest.migrations.indexOf("20261219060000_scope_portal_session_rls"));
  });
});
