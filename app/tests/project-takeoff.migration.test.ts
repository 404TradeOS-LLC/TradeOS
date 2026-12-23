import fs from "node:fs";
import path from "node:path";

describe("S065 project takeoffs migration", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../prisma/migrations/20261222120000_add_project_takeoffs/migration.sql"),
    "utf8",
  );
  const policySql = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

  it("adds the three takeoff tables additively with org scope", () => {
    for (const table of ["project_takeoffs", "project_takeoff_revisions", "project_takeoff_applications"]) {
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
    }
    expect(policySql).not.toMatch(/DROP TABLE|ALTER TABLE public\.(projects|estimates|organizations|users)\b/);
  });

  it("forces RLS with explicit crm.write roles and portal denial", () => {
    for (const table of ["project_takeoffs", "project_takeoff_revisions", "project_takeoff_applications"]) {
      expect(migration).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
      expect(migration).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY`);
      expect(migration).toContain(`CREATE POLICY ${table}_select_policy`);
      expect(migration).toContain(`CREATE POLICY ${table}_insert_policy`);
      expect(migration).toContain(`CREATE POLICY ${table}_customer_portal_scope_policy`);
    }
    expect(migration).toContain("current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher')");
    // Technicians hold crm.read only; the deployed current_app_can_write()
    // also includes technician and must never widen takeoff writes.
    expect(policySql).not.toContain("current_app_can_write()");
  });

  it("keeps revisions and applications append-only (no update/delete policy)", () => {
    expect(policySql).not.toContain("CREATE POLICY project_takeoff_revisions_update_policy");
    expect(policySql).not.toContain("CREATE POLICY project_takeoff_revisions_delete_policy");
    expect(policySql).not.toContain("CREATE POLICY project_takeoff_applications_update_policy");
    expect(policySql).not.toContain("CREATE POLICY project_takeoff_applications_delete_policy");
    expect(policySql).not.toContain("CREATE POLICY project_takeoffs_delete_policy");
  });

  it("proves parent org ownership in write policies (FK checks bypass RLS)", () => {
    expect(migration).toContain(
      "EXISTS (SELECT 1 FROM public.projects WHERE projects.id = project_takeoffs.project_id",
    );
    expect(migration).toContain(
      "EXISTS (SELECT 1 FROM public.project_takeoffs WHERE project_takeoffs.id = project_takeoff_revisions.takeoff_id",
    );
    expect(migration).toContain(
      "EXISTS (SELECT 1 FROM public.estimates WHERE estimates.id = project_takeoff_applications.estimate_id",
    );
  });

  it("constrains status, revision uniqueness, and one application per revision+estimate", () => {
    expect(migration).toContain("CHECK (status IN ('draft', 'reviewed'))");
    expect(migration).toContain("UNIQUE (takeoff_id, revision)");
    expect(migration).toContain("UNIQUE (revision_id, estimate_id)");
  });
});
