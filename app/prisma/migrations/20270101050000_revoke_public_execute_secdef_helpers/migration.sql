-- Audit SEC-4 (Jan 1, 2027): eight public SECURITY DEFINER helpers
-- retained the default PUBLIC execute grant (plus Supabase's
-- anon/authenticated default-privilege grants on staging). Every
-- helper enforces its own session-org check, so this was excess
-- privilege, not an open door — but a future missing check would
-- inherit Data API reachability. Revoke execute from PUBLIC, anon,
-- and authenticated; grant only the runtime role (tradeos_app,
-- which provision-app-role.sql also grants on every deploy).
-- Reversible: re-grant EXECUTE to restore. No function bodies change.

DO $migration$
DECLARE
  fn text;
  role_name text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.app_completed_job_ids_for_project(uuid)',
    'public.app_job_belongs_to_caller_org(uuid)',
    'public.athena_finalize_web_research_budget(uuid, uuid, uuid, text, text, text, text, integer, integer, numeric, integer, integer)',
    'public.athena_org_daily_spend_usd(uuid, timestamptz, timestamptz)',
    'public.athena_org_web_research_usage(uuid, timestamptz, timestamptz)',
    'public.athena_reserve_daily_spend(uuid, uuid, text, text, text, text, numeric, numeric, timestamptz, timestamptz, timestamptz)',
    'public.athena_reserve_web_research_budget(uuid, uuid, text, text, numeric, numeric)',
    'public.athena_settle_spend_reservation(uuid, text, text, text, text, integer, integer, numeric, integer, jsonb, timestamptz)'
  ]
  LOOP
    IF to_regprocedure(fn) IS NULL THEN
      RAISE EXCEPTION 'SEC-4 hardening: expected function % is missing', fn;
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, role_name);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tradeos_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO tradeos_app', fn);
    END IF;
  END LOOP;
END
$migration$;
