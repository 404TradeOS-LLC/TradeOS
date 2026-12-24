import { readFileSync } from "node:fs";
import { join } from "node:path";

// Migration contract for the TOTP full implementation (dark-flagged).
// Behavioral RLS proof lives in tests/totp-rls.integration.ts.
describe("TOTP full implementation migration", () => {
  const sql = readFileSync(
    join(__dirname, "../prisma/migrations/20261224020000_add_totp_full_implementation/migration.sql"),
    "utf8",
  );
  const manifest = JSON.parse(
    readFileSync(join(__dirname, "../prisma/migration-manifest.json"), "utf8"),
  ) as { migrations: string[] };

  it("is registered in the migration manifest", () => {
    expect(manifest.migrations).toContain("20261224020000_add_totp_full_implementation");
  });

  it("is additive: no drops of tables or columns, no data rewrite", () => {
    expect(sql.toLowerCase()).not.toMatch(/drop table/);
    expect(sql.toLowerCase()).not.toMatch(/drop column/);
    expect(sql.toLowerCase()).not.toMatch(/^\s*delete from/m);
    // The only UPDATE is inside the recreated complete_email_outbox
    // function body, not a migration-time data rewrite.
    const topLevel = sql.slice(0, sql.indexOf("create or replace function"));
    expect(topLevel.toLowerCase()).not.toMatch(/^\s*update public\./m);
  });

  it.each([
    "user_totp_recovery_codes",
    "auth_mfa_challenges",
    "auth_mfa_sessions",
    "auth_security_events",
  ])("forces RLS on %s with self-bound policies", (table) => {
    expect(sql).toContain(`alter table public.${table} enable row level security`);
    expect(sql).toContain(`alter table public.${table} force row level security`);
    const section = sql.slice(sql.indexOf(`create table if not exists public.${table}`));
    expect(section).toContain("user_id = public.current_app_user_id()");
    expect(section).not.toContain("current_app_can_administer");
  });

  it("keeps challenges login-lookup capable but recovery/sessions self-only", () => {
    const challenges = sql.slice(
      sql.indexOf("create table if not exists public.auth_mfa_challenges"),
      sql.indexOf("create table if not exists public.auth_mfa_sessions"),
    );
    expect(challenges).toContain("current_app_login_lookup()");
    const recovery = sql.slice(
      sql.indexOf("create table if not exists public.user_totp_recovery_codes"),
      sql.indexOf("create table if not exists public.auth_mfa_challenges"),
    );
    expect(recovery).not.toContain("current_app_login_lookup()");
    const sessions = sql.slice(
      sql.indexOf("create table if not exists public.auth_mfa_sessions"),
      sql.indexOf("create table if not exists public.auth_security_events"),
    );
    expect(sessions).not.toContain("current_app_login_lookup()");
  });

  it("adds org policy columns defaulting to optional with a check constraint", () => {
    expect(sql).toContain("mfa_policy text not null default 'optional'");
    expect(sql).toContain("check (mfa_policy in ('optional', 'required_privileged', 'required_all'))");
    expect(sql).toContain("mfa_verified_at timestamptz");
  });

  it("extends the outbox with the tokenless security_notice kind", () => {
    expect(sql).toContain("'security_notice'");
    expect(sql).toContain("kind in ('password_reset', 'security_notice')");
  });
});
