import fs from "node:fs";
import path from "node:path";

// Audit SEC-4 (Jan 1, 2027): eight public SECURITY DEFINER helpers
// kept default PUBLIC execute (plus anon/authenticated on Supabase).
// The migration revokes those grants and grants only tradeos_app.
// Live grant state is proved by the staging apply + catalog check;
// this static test pins the migration's shape and coverage.
const migrationName = "20270101050000_revoke_public_execute_secdef_helpers";
const migration = fs.readFileSync(
  path.resolve(__dirname, `../prisma/migrations/${migrationName}/migration.sql`),
  "utf8",
);

const HELPERS = [
  "public.app_completed_job_ids_for_project(uuid)",
  "public.app_job_belongs_to_caller_org(uuid)",
  "public.athena_finalize_web_research_budget(uuid, uuid, uuid, text, text, text, text, integer, integer, numeric, integer, integer)",
  "public.athena_org_daily_spend_usd(uuid, timestamptz, timestamptz)",
  "public.athena_org_web_research_usage(uuid, timestamptz, timestamptz)",
  "public.athena_reserve_daily_spend(uuid, uuid, text, text, text, text, numeric, numeric, timestamptz, timestamptz, timestamptz)",
  "public.athena_reserve_web_research_budget(uuid, uuid, text, text, numeric, numeric)",
  "public.athena_settle_spend_reservation(uuid, text, text, text, text, integer, integer, numeric, integer, jsonb, timestamptz)",
];

describe("SEC-4 SECURITY DEFINER execute grants migration", () => {
  it("is registered in the migration manifest", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../prisma/migration-manifest.json"), "utf8"),
    ) as { count: number; migrations: string[] };
    expect(manifest.migrations).toContain(migrationName);
    expect(manifest.count).toBe(manifest.migrations.length);
  });

  it("covers exactly the eight audited helpers", () => {
    for (const helper of HELPERS) {
      expect(migration).toContain(`'${helper}'`);
    }
    expect(migration.match(/'public\./g)).toHaveLength(HELPERS.length);
  });

  it("revokes PUBLIC/anon/authenticated and grants only tradeos_app", () => {
    expect(migration).toContain("REVOKE ALL ON FUNCTION %s FROM PUBLIC");
    expect(migration).toContain("ARRAY['anon', 'authenticated']");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION %s TO tradeos_app");
    expect(migration).not.toMatch(/GRANT EXECUTE[^;]*\b(anon|authenticated|PUBLIC)\b/);
  });

  it("fails loudly if an expected helper is missing", () => {
    expect(migration).toContain("to_regprocedure(fn) IS NULL");
    expect(migration).toContain("RAISE EXCEPTION");
  });
});
