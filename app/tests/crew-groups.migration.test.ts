import fs from "node:fs";
import path from "node:path";

describe("crew groups migration", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../prisma/migrations/20261214040000_add_crew_groups/migration.sql"),
    "utf8"
  );

  it("adds the three crew tables additively with org scope", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.crew_groups");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.crew_group_members");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.job_crew_assignments");
    expect(migration).not.toMatch(/DROP TABLE|ALTER TABLE public\.(jobs|job_assignments|organizations|users)\b/);
  });

  it("forces RLS on every crew table with explicit manager write roles", () => {
    for (const table of ["crew_groups", "crew_group_members", "job_crew_assignments"]) {
      expect(migration).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
      expect(migration).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY`);
      expect(migration).toContain(`CREATE POLICY ${table}_select_policy`);
      expect(migration).toContain(`CREATE POLICY ${table}_insert_policy`);
      expect(migration).toContain(`CREATE POLICY ${table}_update_policy`);
      expect(migration).toContain(`CREATE POLICY ${table}_delete_policy`);
      // Crew composition is internal dispatch data: portal sessions denied.
      expect(migration).toContain(`CREATE POLICY ${table}_customer_portal_scope_policy`);
    }
    expect(migration).toContain("current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher')");
    // The deployed current_app_can_write() also includes technician; crew
    // writes must never be widened through it. (The header comment names
    // it as a warning; no policy may call it.)
    const policySql = migration
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    expect(policySql).not.toContain("current_app_can_write()");
  });

  it("proves parent org ownership in write policies (FK checks bypass RLS)", () => {
    expect(migration).toContain("crew_groups.org_id = (SELECT current_app_org_id())");
    expect(migration).toContain("public.app_job_belongs_to_caller_org(job_crew_assignments.job_id)");
    expect(migration).toContain("organization_memberships.status = 'active'");
  });

  it("permits soft-removing a member whose org membership was disabled", () => {
    // The member update policy requires an active org membership only
    // for active (removed_at IS NULL) rows; a soft-removed row may
    // reference a membership of any status, so disabling a user never
    // strands their crew membership. Insert still requires active.
    expect(migration).toContain(
      "(crew_group_members.removed_at IS NOT NULL OR organization_memberships.status = 'active')"
    );
    const insertPolicy = migration.slice(
      migration.indexOf("CREATE POLICY crew_group_members_insert_policy"),
      migration.indexOf("CREATE POLICY crew_group_members_update_policy")
    );
    expect(insertPolicy).toContain("organization_memberships.status = 'active'");
    expect(insertPolicy).not.toContain("removed_at IS NOT NULL OR");
  });

  it("snapshots assignment incarnations alongside assignment ids", () => {
    // Declined assignments reactivate in place under the same id with a
    // fresh assigned_at; the index-aligned snapshot lets crew removal
    // tell its own incarnation from a newer reactivation.
    expect(migration).toContain("assignment_assigned_ats timestamptz[] NOT NULL DEFAULT '{}'");
  });

  it("keeps one active crew per name, one active membership, one active crew per job", () => {
    expect(migration).toContain("crew_groups_org_name_active_key");
    expect(migration).toContain("crew_group_members_active_key");
    expect(migration).toContain("job_crew_assignments_active_key");
  });

  it("is registered in the migration manifest", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../prisma/migration-manifest.json"), "utf8")
    ) as { count: number; migrations: string[] };
    expect(manifest.migrations).toContain("20261214040000_add_crew_groups");
    expect(manifest.count).toBe(manifest.migrations.length);
  });
});

describe("site visit crew assignments migration", () => {
  const migration = fs.readFileSync(
    path.join(
      __dirname,
      "../prisma/migrations/20261214160000_add_site_visit_crew_assignments/migration.sql"
    ),
    "utf8"
  );

  it("adds the assignment table additively with org scope and member snapshot", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.site_visit_crew_assignments");
    expect(migration).toContain("org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE");
    expect(migration).toContain("site_visit_id uuid NOT NULL REFERENCES public.site_visits(id) ON DELETE CASCADE");
    expect(migration).toContain("crew_group_id uuid NOT NULL REFERENCES public.crew_groups(id) ON DELETE CASCADE");
    expect(migration).toContain("assigned_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT");
    expect(migration).toContain("member_user_ids uuid[] NOT NULL DEFAULT '{}'");
    expect(migration).not.toMatch(/DROP TABLE|ALTER TABLE public\.(site_visits|projects|crew_groups|organizations|users)\b/);
  });

  it("indexes org+visit and org+group, one active crew per site visit", () => {
    expect(migration).toContain("site_visit_crew_assignments_org_visit_idx");
    expect(migration).toContain("(org_id, site_visit_id, removed_at)");
    expect(migration).toContain("site_visit_crew_assignments_org_group_idx");
    expect(migration).toContain("(org_id, crew_group_id, removed_at)");
    expect(migration).toContain("site_visit_crew_assignments_active_key");
    expect(migration).toContain("(site_visit_id, crew_group_id) WHERE removed_at IS NULL");
  });

  it("forces RLS with explicit manager write roles and portal deny", () => {
    expect(migration).toContain("ALTER TABLE public.site_visit_crew_assignments ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("ALTER TABLE public.site_visit_crew_assignments FORCE ROW LEVEL SECURITY");
    for (const kind of ["select", "insert", "update", "delete", "customer_portal_scope"]) {
      expect(migration).toContain(`CREATE POLICY site_visit_crew_assignments_${kind}_policy`);
    }
    expect(migration).toContain("current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher')");
    const policySql = migration
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    expect(policySql).not.toContain("current_app_can_write()");
  });

  it("proves parent org ownership in write policies (FK checks bypass RLS)", () => {
    // Crew group: direct org check. Site visit: no org_id of its own, so
    // ownership is proven through the project join. Projects are
    // org-visible to staff (unlike assignment-scoped jobs), so no
    // SECURITY DEFINER probe is needed for dispatcher writes.
    expect(migration).toContain("crew_groups.org_id = (SELECT current_app_org_id())");
    expect(migration).toContain(
      "JOIN public.projects ON projects.id = site_visits.project_id"
    );
    expect(migration).toContain("projects.org_id = (SELECT current_app_org_id())");
    const policySql = migration
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    expect(policySql).not.toContain("SECURITY DEFINER");
  });

  it("is registered in the migration manifest", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../prisma/migration-manifest.json"), "utf8")
    ) as { count: number; migrations: string[] };
    expect(manifest.migrations).toContain("20261214160000_add_site_visit_crew_assignments");
    expect(manifest.count).toBe(manifest.migrations.length);
  });
});

describe("site visit crew assignment lead snapshot migration", () => {
  const migration = fs.readFileSync(
    path.join(
      __dirname,
      "../prisma/migrations/20261214180000_add_site_visit_crew_assignment_lead_snapshot/migration.sql"
    ),
    "utf8"
  );
  const sql = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

  it("adds a nullable snapshot lead column additively, no FK to strip it", () => {
    expect(sql).toContain("ALTER TABLE public.site_visit_crew_assignments");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS lead_user_id uuid");
    // Snapshot semantics: no ON DELETE SET NULL FK, no policy/RLS
    // rewrite — forced RLS from the table migration covers the column.
    expect(sql).not.toContain("REFERENCES");
    expect(sql).not.toMatch(/DROP|CREATE POLICY|ROW LEVEL SECURITY/);
  });

  it("backfills from the group lead only where it is in the member snapshot", () => {
    expect(sql).toContain("SET lead_user_id = crew_group.lead_user_id");
    expect(sql).toContain("assignment.lead_user_id IS NULL");
    expect(sql).toContain("crew_group.lead_user_id = ANY (assignment.member_user_ids)");
  });

  it("is registered in the migration manifest", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../prisma/migration-manifest.json"), "utf8")
    ) as { count: number; migrations: string[] };
    expect(manifest.migrations).toContain(
      "20261214180000_add_site_visit_crew_assignment_lead_snapshot"
    );
    expect(manifest.count).toBe(manifest.migrations.length);
  });
});
