import fs from "node:fs";
import path from "node:path";

// Athena actuals learning (Q4) migration contract: additive only,
// forced RLS, owner/admin only, no portal policy, confirmation
// provenance check, same-org guard trigger, forget delete path.
describe("athena job actuals migration", () => {
  const migration = fs.readFileSync(
    path.join(
      __dirname,
      "../prisma/migrations/20261224120000_add_athena_job_actuals/migration.sql",
    ),
    "utf8",
  );

  it("creates the facts table with forced RLS", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.athena_job_actuals");
    expect(migration).toContain("ALTER TABLE public.athena_job_actuals ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("ALTER TABLE public.athena_job_actuals FORCE ROW LEVEL SECURITY");
    for (const op of ["select", "insert", "update", "delete"]) {
      expect(migration).toContain(`CREATE POLICY athena_job_actuals_${op}_policy`);
    }
  });

  it("org_id is non-null and one fact per (org, job)", () => {
    expect(migration).toContain("org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE");
    expect(migration).toContain("UNIQUE (org_id, job_id)");
  });

  it("owner/admin only; portal and other roles get no policy", () => {
    expect(migration).toContain("current_app_role()) IN ('owner', 'admin')");
    expect(migration).not.toMatch(/portal_customer/);
    expect(migration).not.toMatch(/'dispatcher'|'technician'|'estimator'|'viewer'/);
  });

  it("teachable facts must carry confirmation provenance", () => {
    expect(migration).toContain("athena_job_actuals_confirmation_check");
    expect(migration).toContain("actuals_confirmed_by IS NOT NULL");
  });

  it("same-org guard trigger covers job, estimate, and proposal", () => {
    expect(migration).toContain("athena_job_actuals_guard_trigger");
    expect(migration).toContain("must reference a job in the same organization");
    expect(migration).toContain("must reference an estimate in the same organization");
    expect(migration).toContain("must reference a proposal in the same organization");
  });

  it("additive only: no drops, no updates to existing tables, no customer columns", () => {
    expect(migration).not.toMatch(/DROP TABLE|DROP COLUMN/i);
    expect(migration).not.toMatch(/ALTER TABLE public\.(jobs|estimates|proposals|job_expenses)/);
    expect(migration).not.toMatch(/customer_id|customer_email|customer_name/);
  });
});
