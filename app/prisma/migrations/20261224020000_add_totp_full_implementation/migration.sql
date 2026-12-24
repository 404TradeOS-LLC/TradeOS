-- TOTP full implementation (design 2026-12-21; Billy 2026-12-23
-- "Let's finish all of them"). Additive only: no column drops, no data
-- rewrite, existing scaffold rows untouched. Dark by default:
-- TOTP_ENROLLMENT_ENABLED / TOTP_ENFORCEMENT_ENABLED gate enrollment and
-- the enforcement gate in code; this migration alone changes no login
-- behavior (no credential can become enabled while enrollment is dark,
-- and challenge verification for an enabled credential is never
-- flag-gated in code, so rollback cannot strand an enrolled user).
--
-- RLS contract (keeps 20261219080000 self-only posture):
--   user_totp_credentials      self only (unchanged policies)
--   user_totp_recovery_codes   self only
--   auth_mfa_sessions          self only
--   auth_mfa_challenges        self or login-lookup (post-password local
--                              login plane; token-hash lookup before the
--                              session exists), no delete
--   auth_security_events       self select; insert self or login-lookup;
--                              no update/delete (append-only)
-- No administer session of any org can read/write another user's rows.
--
-- security_notice email kind: tokenless notice riding the S074 outbox.
-- Scope mirrors password_reset (user-wide, no org). The sealed payload
-- carries only recipient + allowlisted notice label + expiry; never a
-- code, secret, or token.

-- Extend the scaffold credential: pending enrollment/replace secret is
-- separate from the active secret so replace keeps the old factor live
-- until confirm swaps atomically (design §3.1).
alter table public.user_totp_credentials
  add column if not exists secret_key_id text,
  add column if not exists pending_secret_encrypted text,
  add column if not exists pending_secret_key_id text,
  add column if not exists pending_expires_at timestamptz,
  add column if not exists pending_attempts integer not null default 0,
  add column if not exists last_used_step bigint,
  add column if not exists failed_attempts integer not null default 0,
  add column if not exists locked_until timestamptz,
  add column if not exists lockout_count integer not null default 0,
  add column if not exists last_lockout_at timestamptz;

create table if not exists public.user_totp_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint user_totp_recovery_codes_user_code_key unique (user_id, code_hash)
);
create index if not exists user_totp_recovery_codes_user_idx
  on public.user_totp_recovery_codes (user_id, used_at);

alter table public.user_totp_recovery_codes enable row level security;
alter table public.user_totp_recovery_codes force row level security;
drop policy if exists user_totp_recovery_codes_select_policy on public.user_totp_recovery_codes;
create policy user_totp_recovery_codes_select_policy on public.user_totp_recovery_codes
  for select using (user_id = public.current_app_user_id());
drop policy if exists user_totp_recovery_codes_write_policy on public.user_totp_recovery_codes;
create policy user_totp_recovery_codes_write_policy on public.user_totp_recovery_codes
  for all using (user_id = public.current_app_user_id())
  with check (user_id = public.current_app_user_id());

create table if not exists public.auth_mfa_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  token_hash text not null unique,
  org_id uuid references public.organizations(id) on delete cascade,
  membership_id uuid,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists auth_mfa_challenges_user_idx
  on public.auth_mfa_challenges (user_id, expires_at);

alter table public.auth_mfa_challenges enable row level security;
alter table public.auth_mfa_challenges force row level security;
drop policy if exists auth_mfa_challenges_select_policy on public.auth_mfa_challenges;
create policy auth_mfa_challenges_select_policy on public.auth_mfa_challenges
  for select using (
    user_id = public.current_app_user_id()
    or public.current_app_login_lookup()
  );
drop policy if exists auth_mfa_challenges_insert_policy on public.auth_mfa_challenges;
create policy auth_mfa_challenges_insert_policy on public.auth_mfa_challenges
  for insert with check (
    user_id = public.current_app_user_id()
    or public.current_app_login_lookup()
  );
drop policy if exists auth_mfa_challenges_update_policy on public.auth_mfa_challenges;
create policy auth_mfa_challenges_update_policy on public.auth_mfa_challenges
  for update using (
    user_id = public.current_app_user_id()
    or public.current_app_login_lookup()
  ) with check (
    user_id = public.current_app_user_id()
    or public.current_app_login_lookup()
  );

-- Supabase-plane MFA proof, bound to sha256(session_id).
create table if not exists public.auth_mfa_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  session_id_hash text not null,
  verified_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint auth_mfa_sessions_user_session_key unique (user_id, session_id_hash)
);
create index if not exists auth_mfa_sessions_user_idx
  on public.auth_mfa_sessions (user_id, expires_at);

alter table public.auth_mfa_sessions enable row level security;
alter table public.auth_mfa_sessions force row level security;
drop policy if exists auth_mfa_sessions_select_policy on public.auth_mfa_sessions;
create policy auth_mfa_sessions_select_policy on public.auth_mfa_sessions
  for select using (user_id = public.current_app_user_id());
drop policy if exists auth_mfa_sessions_write_policy on public.auth_mfa_sessions;
create policy auth_mfa_sessions_write_policy on public.auth_mfa_sessions
  for all using (user_id = public.current_app_user_id())
  with check (user_id = public.current_app_user_id());

-- User-wide security audit (design §9). Metadata is allowlisted in code;
-- never codes, secrets, challenge tokens, or recovery codes.
create table if not exists public.auth_security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete set null,
  event_type text not null,
  outcome text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists auth_security_events_user_idx
  on public.auth_security_events (user_id, created_at desc);

alter table public.auth_security_events enable row level security;
alter table public.auth_security_events force row level security;
drop policy if exists auth_security_events_select_policy on public.auth_security_events;
create policy auth_security_events_select_policy on public.auth_security_events
  for select using (user_id = public.current_app_user_id());
drop policy if exists auth_security_events_insert_policy on public.auth_security_events;
create policy auth_security_events_insert_policy on public.auth_security_events
  for insert with check (
    user_id = public.current_app_user_id()
    or public.current_app_login_lookup()
  );

-- Refresh chains inherit MFA proof; a pre-TOTP chain cannot mint mfa:true.
alter table public.auth_refresh_tokens
  add column if not exists mfa_verified_at timestamptz;

-- Org policy (typed columns, not settingsJson; default optional).
alter table public.organizations
  add column if not exists mfa_policy text not null default 'optional',
  add column if not exists mfa_policy_grace_days integer not null default 14,
  add column if not exists mfa_policy_changed_at timestamptz;
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'organizations_mfa_policy_check'
  ) then
    alter table public.organizations
      add constraint organizations_mfa_policy_check
      check (mfa_policy in ('optional', 'required_privileged', 'required_all'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'organizations_mfa_policy_grace_check'
  ) then
    alter table public.organizations
      add constraint organizations_mfa_policy_grace_check
      check (mfa_policy_grace_days between 0 and 90);
  end if;
end $$;

-- security_notice outbox kind (tokenless, user-wide like password_reset).
alter table public.email_outbox drop constraint if exists email_outbox_kind_check;
alter table public.email_outbox
  add constraint email_outbox_kind_check
  check (kind in ('password_reset', 'team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent', 'security_notice'));
alter table public.email_outbox drop constraint if exists email_outbox_kind_scope_check;
alter table public.email_outbox
  add constraint email_outbox_kind_scope_check check (
    (kind in ('password_reset', 'security_notice') and org_id is null and user_id is not null)
    or (kind in ('team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent') and org_id is not null and user_id is null)
  );

drop policy if exists email_outbox_insert_policy on public.email_outbox;
create policy email_outbox_insert_policy on public.email_outbox
for insert with check (
  (
    kind in ('team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')
    and org_id is not null
    and org_id = (select public.current_app_org_id())
    and (select public.current_app_role()) <> 'portal_customer'
  )
  or (
    kind = 'password_reset'
    and org_id is null
    and user_id is not null
    and user_id = (select public.current_app_user_id())
    and public.current_app_login_lookup()
  )
  or (
    kind = 'security_notice'
    and org_id is null
    and user_id is not null
    and user_id = (select public.current_app_user_id())
  )
);

alter table public.email_delivery_messages drop constraint if exists email_delivery_messages_kind_check;
alter table public.email_delivery_messages
  add constraint email_delivery_messages_kind_check
  check (kind in ('password_reset', 'team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent', 'security_notice'));

-- complete_email_outbox: same body as 20261219160000, kind list extended.
create or replace function tradeos_private.complete_email_outbox(
  p_id uuid,
  p_claim_token uuid,
  p_provider_message_id text,
  p_kind text,
  p_org_id uuid,
  p_recipient_digest text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_updated integer;
begin
  if p_id is null or p_claim_token is null
     or p_kind not in ('password_reset', 'team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent', 'security_notice')
     or (p_provider_message_id is not null and char_length(p_provider_message_id) not between 1 and 256)
     or p_recipient_digest is null or p_recipient_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid email outbox completion arguments' using errcode = '22023';
  end if;
  update public.email_outbox
  set status = 'sent',
      sealed_payload = null,
      provider_message_id = p_provider_message_id,
      sent_at = now(),
      claimed_at = null,
      claim_token = null,
      updated_at = now()
  where id = p_id and status = 'sending' and claim_token = p_claim_token;
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    return false;
  end if;
  if p_provider_message_id is not null then
    insert into public.email_delivery_messages (
      provider_message_id, org_id, kind, recipient_digest, status
    ) values (
      p_provider_message_id, p_org_id, p_kind, p_recipient_digest, 'sent'
    )
    on conflict (provider_message_id) do nothing;
  end if;
  return true;
end;
$function$;
revoke all on function tradeos_private.complete_email_outbox(uuid, uuid, text, text, uuid, text) from public;
