-- KNOWN-GAP Lane 1 (GAP-FOREIGN-TOTP / GAP-FOREIGN-RESET, policy-matrix
-- Suite A): bind TOTP credentials and password-reset tokens to their
-- owner instead of to any administer session.
--
-- The original policies (20260706120000_add_beta_backend_foundation,
-- update policy re-created by 20260804020000_harden_database_security_
-- boundaries) admitted public.current_app_can_administer() -- owner /
-- admin / dispatcher of ANY organization -- with no user or org
-- binding, so at the database layer a foreign-org administer session
-- could select/update/delete any user's TOTP credential
-- (secret_encrypted) and select/update any user's reset-token hashes.
--
-- Reachability today is defense-in-depth: the app role is server-only,
-- app.* GUCs are set by server code from the validated membership, and
-- no API/Athena/web path queries these tables for another user (the
-- only callers are AuthService login/status and password-reset
-- request/confirm). RLS is nevertheless the tenant-isolation backstop,
-- so the policies now state the intended contract directly:
--
--   user_totp_credentials: self only. No legitimate admin flow reads
--     or writes another user's credential (enroll/verify/disable do
--     not exist yet; status and the login scaffold check read the
--     caller's own row), so no same-org admin allowance is kept.
--   password_reset_tokens: self, or the pre-auth login-lookup plane
--     the request/confirm flows run on (token-hash lookup before an
--     identity is known, then claim). No delete policy, as before.
--
-- Additive policy replacement only: no table, column, or data change.
-- Rollback is re-creating the previous policy predicates.

alter table public.user_totp_credentials enable row level security;
alter table public.user_totp_credentials force row level security;

drop policy if exists user_totp_credentials_select_policy on public.user_totp_credentials;
create policy user_totp_credentials_select_policy on public.user_totp_credentials
for select using (
  user_id = public.current_app_user_id()
);

drop policy if exists user_totp_credentials_write_policy on public.user_totp_credentials;
create policy user_totp_credentials_write_policy on public.user_totp_credentials
for all using (
  user_id = public.current_app_user_id()
) with check (
  user_id = public.current_app_user_id()
);

alter table public.password_reset_tokens enable row level security;
alter table public.password_reset_tokens force row level security;

drop policy if exists password_reset_tokens_select_policy on public.password_reset_tokens;
create policy password_reset_tokens_select_policy on public.password_reset_tokens
for select using (
  user_id = public.current_app_user_id()
  or public.current_app_login_lookup()
);

drop policy if exists password_reset_tokens_insert_policy on public.password_reset_tokens;
create policy password_reset_tokens_insert_policy on public.password_reset_tokens
for insert with check (
  user_id = public.current_app_user_id()
  or public.current_app_login_lookup()
);

drop policy if exists password_reset_tokens_update_policy on public.password_reset_tokens;
create policy password_reset_tokens_update_policy on public.password_reset_tokens
for update using (
  user_id = public.current_app_user_id()
  or public.current_app_login_lookup()
) with check (
  user_id = public.current_app_user_id()
  or public.current_app_login_lookup()
);
