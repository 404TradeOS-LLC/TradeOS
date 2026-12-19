import fs from "node:fs";
import path from "node:path";

// KNOWN-GAP Lane 1 (GAP-FOREIGN-TOTP / GAP-FOREIGN-RESET): the binding
// migration must remove the unbound current_app_can_administer()
// allowance from both credential tables and state the self /
// self+login-lookup contract, without touching table structure.
// Behavioral proof lives in tests/totp-reset-token-rls.integration.ts.
describe("TOTP / reset-token RLS binding migration", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../prisma/migrations/20261219080000_bind_totp_and_reset_token_rls/migration.sql"
    ),
    "utf8"
  );
  const policySql = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

  it("never admits an administer session to either credential table", () => {
    expect(policySql).not.toContain("current_app_can_administer");
    expect(policySql).not.toContain("with check (true)");
  });

  it("binds TOTP credentials to the owner user only", () => {
    expect(migration).toContain(
      "alter table public.user_totp_credentials force row level security"
    );
    expect(migration).toContain(
      "create policy user_totp_credentials_select_policy on public.user_totp_credentials"
    );
    expect(migration).toContain(
      "create policy user_totp_credentials_write_policy on public.user_totp_credentials"
    );
    const totpPolicies = policySql.slice(
      policySql.indexOf("user_totp_credentials_select_policy"),
      policySql.indexOf("password_reset_tokens enable")
    );
    expect(totpPolicies).toContain("user_id = public.current_app_user_id()");
    expect(totpPolicies).not.toContain("current_app_login_lookup");
    expect(totpPolicies).not.toContain("current_app_org_id");
  });

  it("binds reset tokens to self or the login-lookup plane, with no delete policy", () => {
    expect(migration).toContain(
      "alter table public.password_reset_tokens force row level security"
    );
    for (const policy of [
      "password_reset_tokens_select_policy",
      "password_reset_tokens_insert_policy",
      "password_reset_tokens_update_policy",
    ]) {
      expect(migration).toContain(`create policy ${policy} on public.password_reset_tokens`);
    }
    expect(policySql).not.toContain("password_reset_tokens_delete_policy");
    const resetPolicies = policySql.slice(
      policySql.indexOf("password_reset_tokens_select_policy")
    );
    expect(resetPolicies).toContain("user_id = public.current_app_user_id()");
    expect(resetPolicies).toContain("public.current_app_login_lookup()");
  });

  it("is additive policy replacement only and is in the migration manifest", () => {
    expect(policySql).not.toMatch(/drop table|alter table public\.\w+ (add|drop) column/i);
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../prisma/migration-manifest.json"), "utf8")
    ) as { count: number; migrations: string[] };
    expect(manifest.migrations).toContain("20261219080000_bind_totp_and_reset_token_rls");
    expect(manifest.count).toBe(manifest.migrations.length);
  });
});
