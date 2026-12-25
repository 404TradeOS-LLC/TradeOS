import fs from "node:fs";
import path from "node:path";

/**
 * Migration-level RLS pins for the assembly-catalog tables (issue #518).
 *
 * The live behavior is proven by the integration suites
 * (`costbook-assemblies.rls.integration.ts`,
 * `assembly-catalog-rls-regression.integration.ts`); this suite runs in the
 * unit gate and fails if a future migration edit drops or loosens the
 * policy shape those suites rely on: forced RLS on every catalog table,
 * org-scoped reads, owner/admin-only writes, and assembly_items inheriting
 * scope through their parent assembly plus a same-org component check.
 */

function migration(name: string): string {
  return fs.readFileSync(
    path.resolve(__dirname, `../prisma/migrations/${name}/migration.sql`),
    "utf8",
  );
}

describe("assembly catalog RLS policies (issue #518)", () => {
  const orgRls = migration("20260623180000_enable_org_rls");
  const restrictWrites = migration("20260814221000_restrict_costbook_assembly_writes");
  const recipeVersions = migration("20261125150000_version_installed_assembly_recipes");

  it("forces RLS with org-scoped select/write policies on assemblies and cost_items", () => {
    // Both tables ride the shared tenant-table loop in the org-RLS migration.
    expect(orgRls).toContain("'equipment', 'subcontractors', 'cost_items', 'assemblies', 'customers',");
    expect(orgRls).toContain("execute format('alter table %I enable row level security', tenant_table);");
    expect(orgRls).toContain("execute format('alter table %I force row level security', tenant_table);");
    expect(orgRls).toContain(
      "'create policy %I on %I for select using (org_id = (select current_app_org_id()))'",
    );
  });

  it("forces RLS on assembly_items and scopes reads through the parent assembly", () => {
    expect(orgRls).toContain("alter table assembly_items enable row level security;");
    expect(orgRls).toContain("alter table assembly_items force row level security;");
    expect(orgRls).toContain("create policy assembly_items_select_policy on assembly_items for select using (");
    expect(orgRls).toContain("exists (select 1 from assemblies where assemblies.id = assembly_items.assembly_id)");
  });

  it("restricts assembly writes to owner/admin within the session org, in USING and WITH CHECK", () => {
    expect(restrictWrites).toContain("create policy assemblies_write_policy on public.assemblies");
    // USING (which rows may be touched) and WITH CHECK (what they may become,
    // which is what refuses org reassignment) must both carry both guards.
    const assembliesPolicy = restrictWrites.slice(
      restrictWrites.indexOf("create policy assemblies_write_policy"),
      restrictWrites.indexOf("alter table public.assembly_items"),
    );
    expect(assembliesPolicy.match(/org_id = \(select public\.current_app_org_id\(\)\)/g)).toHaveLength(2);
    expect(assembliesPolicy.match(/\(select public\.current_app_can_manage_costbook\(\)\)/g)).toHaveLength(2);
    expect(assembliesPolicy).toContain("for all using (");
    expect(assembliesPolicy).toContain(") with check (");
  });

  it("requires assembly_items writes to name a same-org parent and a same-org component", () => {
    expect(restrictWrites).toContain("create policy assembly_items_write_policy on public.assembly_items");
    expect(restrictWrites).toContain("parent.org_id = (select public.current_app_org_id())");
    // Cost Item branch.
    expect(restrictWrites).toContain("from public.cost_items component");
    expect(restrictWrites).toContain("component.org_id = (select public.current_app_org_id())");
    // Child-assembly branch.
    expect(restrictWrites).toContain("from public.assemblies child");
    expect(restrictWrites).toContain("child.org_id = (select public.current_app_org_id())");
    // Exactly one of cost_item_id / child_assembly_id, enforced by constraint.
    expect(restrictWrites).toContain("assembly_items_exactly_one_component_check");
    expect(restrictWrites).toContain("check ((cost_item_id is null) <> (child_assembly_id is null))");
  });

  it("forces RLS on the recipe-upgrade audit table with actor-bound inserts", () => {
    expect(recipeVersions).toContain("ALTER TABLE public.assembly_recipe_upgrades ENABLE ROW LEVEL SECURITY;");
    expect(recipeVersions).toContain("ALTER TABLE public.assembly_recipe_upgrades FORCE ROW LEVEL SECURITY;");
    expect(recipeVersions).toContain("CREATE POLICY assembly_recipe_upgrades_select");
    expect(recipeVersions).toContain("CREATE POLICY assembly_recipe_upgrades_insert");
    expect(recipeVersions).toContain("actor_id = (SELECT public.current_app_user_id())");
    // No UPDATE/DELETE policy: the audit history is append-only for tenants.
    expect(recipeVersions).not.toMatch(/assembly_recipe_upgrades_(update|delete)/i);
    expect(recipeVersions).not.toMatch(/FOR (UPDATE|DELETE|ALL)/i);
  });

  it("never grants a permissive always-true policy on a catalog table", () => {
    for (const sql of [orgRls, restrictWrites, recipeVersions]) {
      expect(sql).not.toMatch(/using\s*\(\s*true\s*\)/i);
      expect(sql).not.toMatch(/with check\s*\(\s*true\s*\)/i);
    }
  });
});
