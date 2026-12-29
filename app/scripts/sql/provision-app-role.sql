-- Idempotently creates (or updates the password/attributes of) the
-- restricted application role, then grants it the same permissions on
-- every existing table/sequence/function in the public schema, and sets
-- default privileges so future migrations don't silently leave new objects
-- ungranted until someone remembers to re-run this script.
--
-- Invoked via psql -v role_name=... -v role_password=... — never edit this
-- file to hardcode a real password.
-- psql variable interpolation (:'var') doesn't happen inside dollar-quoted
-- (DO $$ ... $$) blocks, so the create-or-alter branch is built and run via
-- \gexec instead of PL/pgSQL — substitution works normally here since
-- nothing below is dollar-quoted.
--
-- The ALTER branch deliberately omits nosuperuser/nocreatedb/nocreaterole
-- (only re-asserted on CREATE, where they're required to be specified at
-- all): PostgreSQL requires the *executing* role to itself be a true
-- superuser to touch the SUPERUSER/NOSUPERUSER clause in an ALTER ROLE
-- statement, regardless of direction or the target's current value — even
-- though CREATEROLE alone is sufficient to specify it on CREATE ROLE. On
-- Supabase, the admin `postgres` role has CREATEROLE but is not a true
-- superuser, so re-running this script against an already-provisioned
-- role failed with "permission denied to alter role" until this was split.
select format('alter role %I with login password %L', :'role_name', :'role_password')
where exists (select 1 from pg_roles where rolname = :'role_name')
union all
select format('create role %I login password %L nosuperuser nocreatedb nocreaterole noinherit', :'role_name', :'role_password')
where not exists (select 1 from pg_roles where rolname = :'role_name')
\gexec

grant usage on schema public to :"role_name";
grant select, insert, update, delete on all tables in schema public to :"role_name";

-- Prisma migration history is an administrator-only control plane. Keep this
-- explicit exception after the broad table grant so every idempotent role
-- reprovision preserves the boundary for both existing and newly-created
-- application roles.
revoke all privileges on table public._prisma_migrations from :"role_name";

-- Live crew GPS points are service-role-only: the migration revokes the
-- application role, but this script's broad table grant runs after every
-- deploy and would silently re-grant it. Keep this explicit exception after
-- the broad table grant (same pattern as _prisma_migrations) so every
-- idempotent role reprovision preserves the boundary. Conditional so
-- standalone provisioning still works before the migration exists.
select format('revoke all privileges on table public.team_time_live_locations from %I', :'role_name')
where to_regclass('public.team_time_live_locations') is not null
\gexec

select format('revoke all privileges on table public.team_time_location_stops from %I', :'role_name')
where to_regclass('public.team_time_location_stops') is not null
\gexec

-- AIE-011 §2 (CodeRabbit round on PR #1280): the runtime role must
-- have no effective DML on `knowledge_document_passage` on EVERY
-- provisioning run. The broad grant above re-grants it, and the
-- importer-only revoke below used to be skipped on a runtime-only
-- re-run (a normal deployment), silently restoring runtime writes.
-- This unconditional revoke runs whether or not the importer
-- variables are passed, so a deployment re-run can never re-grant
-- runtime writes. Default privileges still cannot be scoped to one
-- table: if the passage table is ever dropped and recreated, the
-- broad default-privileges grant re-applies — re-run this script
-- with the importer variables after any such migration.
select format('revoke insert, update, delete on table public.knowledge_document_passage from %I', :'role_name')
where exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'knowledge_document_passage')
\gexec

grant usage, select on all sequences in schema public to :"role_name";
grant execute on all functions in schema public to :"role_name";

select format('revoke execute on function public.stop_team_time_location(uuid, uuid) from %I', :'role_name')
where to_regprocedure('public.stop_team_time_location(uuid,uuid)') is not null
\gexec

alter default privileges in schema public grant select, insert, update, delete on tables to :"role_name";
alter default privileges in schema public grant usage, select on sequences to :"role_name";
alter default privileges in schema public grant execute on functions to :"role_name";

-- Private operational helpers are not part of the Data API/public schema.
-- Keep this conditional so standalone role provisioning still works before a
-- deployment has applied the supplier-credential migration. Grant only the two
-- reviewed helper signatures rather than every future function in the schema.
select format('grant usage on schema tradeos_private to %I', :'role_name')
where exists (select 1 from pg_namespace where nspname = 'tradeos_private')
\gexec

select format(
  'grant execute on function tradeos_private.get_abc_supply_refresh_token(uuid, uuid) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.get_abc_supply_refresh_token(uuid,uuid)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.put_abc_supply_refresh_token(uuid, uuid, text) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.put_abc_supply_refresh_token(uuid,uuid,text)') is not null
\gexec

-- The Vercel Cron limiter shares one atomic budget between function instances.
-- The app role can execute only this private wrapper, never write its table.
select format(
  'grant execute on function tradeos_private.consume_supplier_cron_rate_limit(text, integer) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.consume_supplier_cron_rate_limit(text,integer)') is not null
\gexec

-- ABC OAuth reauthorization states (issue #711). The migration revokes the
-- default PUBLIC execute privilege on both wrappers, so the app role needs
-- explicit grants or the authorize/callback endpoints fail with
-- "permission denied for function" under the restricted connection. The
-- role can only create states bound to its active tenant session and
-- consume them through the SECURITY DEFINER wrappers; it never touches the
-- state table directly.
select format(
  'grant execute on function tradeos_private.create_abc_oauth_state(uuid, uuid, uuid, text, text, text, text, integer) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.create_abc_oauth_state(uuid,uuid,uuid,text,text,text,text,integer)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.consume_abc_oauth_state(text, text) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.consume_abc_oauth_state(text,text)') is not null
\gexec

-- S074 email outbox. The runtime role may only INSERT delivery intent
-- inside the issuance transaction (forced RLS gates the row shape); it
-- must never read sealed payloads or mutate delivery state directly.
-- The broad table grant above would re-grant SELECT/UPDATE/DELETE on
-- every reprovision, so revoke them here on every run (same pattern as
-- team_time_live_locations). Dispatch transitions go only through the
-- five reviewed SECURITY DEFINER wrappers.
select format('revoke select, update, delete on table public.email_outbox from %I', :'role_name')
where to_regclass('public.email_outbox') is not null
\gexec

select format(
  'grant execute on function tradeos_private.claim_email_outbox(integer, uuid, uuid) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.claim_email_outbox(integer,uuid,uuid)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.complete_email_outbox(uuid, uuid, text, text, uuid, text) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.complete_email_outbox(uuid,uuid,text,text,uuid,text)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.fail_email_outbox(uuid, uuid, text, boolean, timestamptz) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.fail_email_outbox(uuid,uuid,text,boolean,timestamptz)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.release_email_outbox(uuid, uuid) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.release_email_outbox(uuid,uuid)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.update_email_outbox_sealed_payload(uuid, uuid, text, text) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.update_email_outbox_sealed_payload(uuid,uuid,text,text)') is not null
\gexec

-- #927 P1 Resend delivery journal. Journal writes go only through the
-- two reviewed SECURITY DEFINER wrappers; there is no switchable
-- app.resend_webhook GUC boundary anymore (migration 20261224230000).
-- Direct INSERT/UPDATE/DELETE stay denied by forced RLS (no write
-- policies remain on either table) while SELECT stays granted for
-- org-scoped tenant reads, so the policy matrix keeps distinguishing a
-- policy denial from a grant regression.
select format(
  'grant execute on function tradeos_private.record_email_delivery_outbound(text, uuid, text, text) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.record_email_delivery_outbound(text,uuid,text,text)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.process_resend_delivery_event(text, text, text, text, jsonb, text, boolean) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.process_resend_delivery_event(text,text,text,text,jsonb,text,boolean)') is not null
\gexec

-- S077 operator controls: redacted email reads + make-due go through the
-- reviewed SECURITY DEFINER wrappers; the audit table is append-only and
-- the run ledger is never deleted by the runtime role (grant-level
-- boundary on top of forced RLS, re-applied on every reprovision).
select format(
  'grant execute on function tradeos_private.list_email_outbox_for_operator(uuid, text, integer, integer) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.list_email_outbox_for_operator(uuid,text,integer,integer)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.get_email_outbox_for_operator(uuid, uuid) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.get_email_outbox_for_operator(uuid,uuid)') is not null
\gexec

select format(
  'grant execute on function tradeos_private.make_email_outbox_due_for_operator(uuid, uuid) to %I',
  :'role_name'
)
where to_regprocedure('tradeos_private.make_email_outbox_due_for_operator(uuid,uuid)') is not null
\gexec

select format('revoke update, delete on table public.operator_action_audit from %I', :'role_name')
where to_regclass('public.operator_action_audit') is not null
\gexec

select format('revoke delete on table public.background_job_runs from %I', :'role_name')
where to_regclass('public.background_job_runs') is not null
\gexec

-- AIE-011 §2 (CodeRabbit round on PR #1280): separate database roles
-- for the document runtime and the document importer. The runtime
-- role must have no effective mutation grants on
-- `knowledge_document_passage` — the RLS ingestion-flag policies
-- alone do not establish that, because the runtime role can set the
-- flag itself. The grant is the effective boundary: a role without
-- a DML grant cannot write even with the flag set, while the flag
-- policies stay as defense in depth.
--
-- This block runs ONLY when the script is invoked with the importer
-- role variables. A plain re-run without them skips it entirely, so
-- re-provisioning the runtime role alone never breaks the importer
-- before its role exists. Operator step — one invocation, no gap
-- (the importer role is created and granted in the same run; the
-- runtime DML revoke above runs on every invocation), then set
-- KNOWLEDGE_IMPORTER_DATABASE_URL for the operator running
-- scripts/import-documents.ts:
--   psql "$DATABASE_ADMIN_URL" -v ON_ERROR_STOP=1 \
--     -v role_name="tradeos_app" -v role_password="..." \
--     -v importer_role_name="tradeos_importer" \
--     -v importer_role_password="..." \
--     -f app/scripts/sql/provision-app-role.sql
-- Both importer variables must be passed together; the script fails
-- loudly if the password is missing rather than creating a role
-- with no usable password. Passwords come from the secret manager /
-- CI variable store, never from this file.
--
-- The importer role gets SELECT/INSERT/UPDATE (no DELETE) on the
-- passage table only — withdrawals update `publication_state`, they
-- never delete — and no grants on any other table. The runtime role
-- keeps SELECT on the passage table (its reads go through the
-- approved/published RLS policy) and loses INSERT/UPDATE/DELETE on
-- it. Neither role is a member of the other, and the importer role
-- has no BYPASSRLS attribute, so the ingestion-flag policies still
-- gate its writes.
--
-- Limitation, recorded: the `ALTER DEFAULT PRIVILEGES` grant above
-- covers future tables, and default privileges cannot be scoped to
-- one table — if `knowledge_document_passage` is ever dropped and
-- recreated, the broad grant would re-apply to it. The unconditional
-- revoke above runs on every invocation of this script, so re-run
-- it after any such migration to re-apply the revoke.
--
-- The ingestion SELECT policy is also bound to the importer role
-- here, where its name is known (the migration cannot name it): the
-- migration's flag-only policy is permissive, and permissive
-- policies combine with OR, so it would otherwise let any session
-- that sets the flag — including the runtime role — read pending and
-- withdrawn rows. After this runs once, the binding persists across
-- runtime-only re-runs; the runtime role keeps only the approved
-- current/superseded SELECT policy. Until importer provisioning
-- runs once, the migration's permissive policy stands — provision
-- the importer role before relying on this boundary.
\if :{?importer_role_name}
select format('alter role %I with login password %L', :'importer_role_name', :'importer_role_password')
where exists (select 1 from pg_roles where rolname = :'importer_role_name')
union all
select format('create role %I login password %L nosuperuser nocreatedb nocreaterole noinherit', :'importer_role_name', :'importer_role_password')
where not exists (select 1 from pg_roles where rolname = :'importer_role_name')
\gexec

select format('grant usage on schema public to %I', :'importer_role_name')
\gexec

select format('grant select, insert, update on table public.knowledge_document_passage to %I', :'importer_role_name')
where exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'knowledge_document_passage')
\gexec

select format('alter policy knowledge_document_passage_ingest_select_policy on public.knowledge_document_passage to %I', :'importer_role_name')
where exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'knowledge_document_passage' and policyname = 'knowledge_document_passage_ingest_select_policy')
\gexec
\endif
