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
