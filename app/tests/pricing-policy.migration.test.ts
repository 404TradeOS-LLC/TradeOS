import fs from "node:fs";
import path from "node:path";

// S081 migration contract: additive only, forced RLS, one active version
// per org, immutable versions, append-only audit, portal denied, and
// nullable applied-policy snapshot columns on estimates.
describe("organization pricing policy migration", () => {
  const migration = fs.readFileSync(
    path.join(
      __dirname,
      "../prisma/migrations/20261223160000_add_organization_pricing_policy/migration.sql",
    ),
    "utf8",
  );

  it("creates both tables with forced RLS", () => {
    for (const table of ["organization_pricing_policies", "organization_pricing_policy_audit"]) {
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
      expect(migration).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
      expect(migration).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY`);
      expect(migration).toContain(`CREATE POLICY ${table}_select_policy`);
      expect(migration).toContain(`CREATE POLICY ${table}_insert_policy`);
    }
  });

  it("enforces one active version, monotonic version uniqueness, and mode/value shape", () => {
    expect(migration).toContain("organization_pricing_policies_one_active_idx");
    expect(migration).toMatch(/UNIQUE INDEX[\s\S]*?\(org_id\) WHERE status = 'active'/);
    expect(migration).toContain("UNIQUE (org_id, version)");
    expect(migration).toContain("CHECK (status IN ('draft', 'active', 'superseded'))");
    expect(migration).toContain("CHECK (mode IN ('markup', 'targetMargin'))");
    expect(migration).toContain("target_margin_pct < 100");
    expect(migration).toContain("markup_pct >= 0");
    expect(migration).toContain("overhead_pct >= 0");
  });

  it("owner/admin write, dispatcher read of ever-activated rows, no delete anywhere", () => {
    expect(migration).toContain("CREATE POLICY organization_pricing_policies_update_policy");
    expect(migration).toContain("('dispatcher', 'estimator')");
    expect(migration).toContain("activated_at IS NOT NULL");
    expect(migration).toContain("created_by_user_id = (SELECT public.current_app_user_id())");
    expect(migration).not.toMatch(/CREATE POLICY \w+ ON public\.organization_pricing_polic\w+\s+FOR DELETE/);
    expect(migration).not.toMatch(/current_app_role\(\)[^;]*portal_customer/);
  });

  it("audit is append-only and session-bound", () => {
    expect(migration).toContain("actor_user_id = (SELECT public.current_app_user_id())");
    expect(migration).toContain("CHECK (action IN ('create', 'activate', 'supersede', 'rollback'))");
    expect(migration).not.toMatch(
      /CREATE POLICY organization_pricing_policy_audit_\w+ ON public\.organization_pricing_policy_audit\s+FOR (UPDATE|DELETE)/,
    );
  });

  it("versions are immutable and references are same-org guarded", () => {
    expect(migration).toContain("organization_pricing_policy_guard_trigger");
    expect(migration).toContain("pricing policy versions are immutable");
    expect(migration).toContain("organization_pricing_policy_audit_guard_trigger");
    expect(migration).toContain("estimate_applied_pricing_policy_guard_trigger");
    // supersedes_id is set on the draft -> active UPDATE, so the
    // same-org check must run on UPDATE as well as INSERT.
    expect(migration).toMatch(
      /NEW\.supersedes_id IS DISTINCT FROM OLD\.supersedes_id[\s\S]*?supersedes_id must reference a pricing policy in the same organization/,
    );
  });

  it("adds only nullable snapshot columns to estimates; additive overall", () => {
    for (const column of [
      "applied_pricing_policy_id",
      "applied_pricing_policy_version",
      "applied_pricing_mode",
      "applied_markup_pct",
      "applied_target_margin_pct",
      "applied_overhead_pct",
      "applied_pricing_policy_at",
    ]) {
      expect(migration).toContain(`ADD COLUMN IF NOT EXISTS ${column}`);
    }
    expect(migration).not.toMatch(/DROP TABLE|DROP COLUMN/i);
    expect(migration).not.toMatch(/UPDATE public\.estimates\s+SET/i);
  });
});
