-- Athena spend reservation (audit Dec 27 lane 07 finding A3): the daily
-- Gemini cap was check-then-act — concurrent attempts each read the
-- pre-spend total and overshot. Reserve-before-call, settle-after:
-- a 'reserved' generation-ledger row carrying a conservative per-call
-- estimate is inserted atomically (advisory xact lock per org+day)
-- before the provider call, then settled to succeeded/failed with the
-- actual estimatedUsd, or released to cancelled when nothing chargeable
-- happened. Cap value unchanged ($1/day default, founder-approved).
-- A reservation abandoned by a crashed process stops counting after
-- 15 minutes (provider deadline is far shorter), so it cannot wedge
-- the org's budget. Additive: one status value, spend function counts
-- active reservations, two SECURITY DEFINER functions mirroring
-- athena_org_daily_spend_usd (session-org enforced, 42501 fail-closed,
-- pinned search_path, default PUBLIC execute like its siblings —
-- provision-app-role.sql grants tradeos_app on every deploy).

ALTER TABLE public.athena_generation_runs
  DROP CONSTRAINT IF EXISTS athena_generation_runs_status_check;
ALTER TABLE public.athena_generation_runs
  ADD CONSTRAINT athena_generation_runs_status_check
  CHECK (status IN ('succeeded', 'failed', 'cancelled', 'expired', 'denied', 'reserved'));

CREATE OR REPLACE FUNCTION public.athena_org_daily_spend_usd(
  p_org_id uuid,
  p_day_start timestamptz,
  p_day_end timestamptz
)
RETURNS numeric
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.current_app_org_id() IS NULL
     OR public.current_app_org_id() IS DISTINCT FROM p_org_id THEN
    RAISE EXCEPTION 'Athena spend lookup requires the caller''s own organization session'
      USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT COALESCE(SUM(estimated_usd), 0)
    FROM public.athena_generation_runs
    WHERE org_id = p_org_id
      AND created_at >= p_day_start
      AND created_at < p_day_end
      AND estimated_usd IS NOT NULL
      AND (
        status IN ('succeeded', 'failed')
        OR (status = 'reserved' AND created_at > clock_timestamp() - interval '15 minutes')
      )
  );
END;
$function$;

-- Atomically reserve p_reserve_usd against the org's daily cap.
-- Returns the reservation row id, or NULL when settled + active
-- reserved spend has already reached the cap (same reached semantics
-- as the old check: spend >= cap pauses; a call starting below the
-- cap may still settle slightly over it by its actual cost).
CREATE OR REPLACE FUNCTION public.athena_reserve_daily_spend(
  p_org_id uuid,
  p_execution_id uuid,
  p_request_id text,
  p_trace_id text,
  p_provider text,
  p_model text,
  p_reserve_usd numeric,
  p_cap_usd numeric,
  p_day_start timestamptz,
  p_day_end timestamptz,
  p_retention_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_spent numeric;
  v_id uuid;
BEGIN
  IF public.current_app_org_id() IS NULL
     OR public.current_app_org_id() IS DISTINCT FROM p_org_id
     OR public.current_app_user_id() IS NULL THEN
    RAISE EXCEPTION 'Athena spend reservation requires the caller''s own organization session'
      USING ERRCODE = '42501';
  END IF;
  IF p_reserve_usd IS NULL OR p_reserve_usd <= 0 OR p_cap_usd IS NULL OR p_cap_usd < 0 THEN
    RAISE EXCEPTION 'Athena spend reservation amounts must be positive'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize reservers for this org+day so the check and the insert
  -- are one atomic step; released at transaction end.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || p_day_start::text, 0));

  SELECT COALESCE(SUM(estimated_usd), 0) INTO v_spent
  FROM public.athena_generation_runs
  WHERE org_id = p_org_id
    AND created_at >= p_day_start
    AND created_at < p_day_end
    AND estimated_usd IS NOT NULL
    AND (
      status IN ('succeeded', 'failed')
      OR (status = 'reserved' AND created_at > clock_timestamp() - interval '15 minutes')
    );

  IF v_spent >= p_cap_usd THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.athena_generation_runs (
    org_id, actor_user_id, execution_id, request_id, trace_id,
    provider, model, status, estimated_usd, latency_ms,
    provenance_json, retention_expires_at
  ) VALUES (
    p_org_id, public.current_app_user_id(), p_execution_id, p_request_id,
    p_trace_id, p_provider, p_model, 'reserved', p_reserve_usd, 0,
    '{"source":"athena_kernel","executionState":"reserved"}'::jsonb,
    p_retention_expires_at
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

-- Settle (succeeded/failed with actuals) or release (cancelled, no
-- charge) a reservation. Only the reserving actor in their own org
-- session may settle, and only while the row is still 'reserved' —
-- a second settle is a no-op returning false, never a double count.
CREATE OR REPLACE FUNCTION public.athena_settle_spend_reservation(
  p_reservation_id uuid,
  p_status text,
  p_model text,
  p_failure_code text,
  p_provider_version text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_estimated_usd numeric,
  p_latency_ms integer,
  p_provenance_json jsonb,
  p_completed_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF public.current_app_org_id() IS NULL OR public.current_app_user_id() IS NULL THEN
    RAISE EXCEPTION 'Athena spend settlement requires an organization session'
      USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('succeeded', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'Athena spend settlement status is invalid'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.athena_generation_runs
  SET status = p_status,
      model = COALESCE(p_model, model),
      failure_code = p_failure_code,
      provider_version = COALESCE(p_provider_version, provider_version),
      input_tokens = p_input_tokens,
      output_tokens = p_output_tokens,
      estimated_usd = CASE WHEN p_status = 'cancelled' THEN NULL ELSE p_estimated_usd END,
      latency_ms = GREATEST(p_latency_ms, 0),
      provenance_json = COALESCE(p_provenance_json, provenance_json),
      completed_at = p_completed_at
  WHERE id = p_reservation_id
    AND org_id = public.current_app_org_id()
    AND actor_user_id = public.current_app_user_id()
    AND status = 'reserved';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;
