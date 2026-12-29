-- Athena web-research Slice S-C (approved design Dec 23, 2026): atomic D4
-- budget reservation, closing the S-B check-then-call race. Additive only:
-- two functions, no table altered, no existing row touched. Dark:
-- ATHENA_WEB_RESEARCH_ENABLED and the per-org opt-in both default OFF.
--
-- Before dispatch the service reserves a bounded worst case: this function
-- takes a per-org/per-UTC-day advisory transaction lock, re-checks the D4
-- limits (25% of the daily cap, max 20 research attempts/day/org, the
-- daily cap itself, cap 0 = kill switch) against the generation ledger,
-- and inserts the counted ledger row in the same locked step. Concurrent
-- automatic-on-miss calls serialize on the lock, so they cannot overshoot
-- any D4 limit. The reservation row is status 'failed' with failure_code
-- 'web_research_reserved' and the reserved estimate, so both the org daily
-- spend function and the research usage function count it immediately.
--
-- Finalize updates that same row in place with actuals (status, failure
-- code, model, tokens, estimate, latency). It is idempotent — only a row
-- still in the reserved state can finalize — and a never-dispatched
-- preflight refusal finalizes as 'denied' at $0, releasing the allowance.
-- If finalize never lands, the reservation stays counted at the reserved
-- bound: accounting overstates rather than understates.
--
-- Both functions are SECURITY DEFINER with pinned search_path (the
-- generation-runs table has no UPDATE policy and actor-scoped SELECT, so
-- the app role cannot do this directly) and fail closed unless the
-- requested org/actor equal the session org/user and the session is not a
-- portal customer. The day window is computed from now() in UTC inside
-- the function, never supplied by the caller. No query, claim, or citation
-- text is accepted or stored here — attribution only, like the S-B ledger.

CREATE OR REPLACE FUNCTION public.athena_reserve_web_research_budget(
  p_org_id uuid,
  p_actor_user_id uuid,
  p_request_id text,
  p_trace_id text,
  p_reserved_usd numeric,
  p_daily_cap_usd numeric
)
RETURNS TABLE (reservation_id uuid, refusal_reason text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_day_end timestamptz := v_day_start + interval '1 day';
  v_org_spent numeric;
  v_research_count bigint;
  v_research_spent numeric;
  v_id uuid;
BEGIN
  IF public.current_app_org_id() IS NULL
     OR public.current_app_org_id() IS DISTINCT FROM p_org_id
     OR public.current_app_user_id() IS NULL
     OR public.current_app_user_id() IS DISTINCT FROM p_actor_user_id
     OR public.current_app_role() IS NOT DISTINCT FROM 'portal_customer' THEN
    RAISE EXCEPTION 'Athena web research reservation requires the caller''s own organization session'
      USING ERRCODE = '42501';
  END IF;

  -- Invalid money inputs refuse, mirroring evaluateWebResearchBudget.
  -- A reserved bound above the sub-budget (small daily cap) refuses as
  -- sub-budget-exhausted below, not as invalid input.
  IF p_reserved_usd IS NULL OR p_daily_cap_usd IS NULL
     OR p_reserved_usd <= 0 OR p_daily_cap_usd < 0 OR p_daily_cap_usd > 1000 THEN
    RETURN QUERY SELECT NULL::uuid, 'invalid-input'::text;
    RETURN;
  END IF;
  IF p_daily_cap_usd = 0 THEN
    RETURN QUERY SELECT NULL::uuid, 'daily-cap-disabled'::text;
    RETURN;
  END IF;

  -- Serialize reservations for this org/day; released at transaction end.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_org_id::text || ':' || v_day_start::text, 0)
  );

  SELECT COALESCE(SUM(estimated_usd), 0) INTO v_org_spent
  FROM public.athena_generation_runs
  WHERE org_id = p_org_id
    AND status IN ('succeeded', 'failed')
    AND created_at >= v_day_start
    AND created_at < v_day_end
    AND estimated_usd IS NOT NULL;

  SELECT COUNT(*)::bigint, COALESCE(SUM(estimated_usd), 0)
    INTO v_research_count, v_research_spent
  FROM public.athena_generation_runs
  WHERE org_id = p_org_id
    AND status IN ('succeeded', 'failed')
    AND created_at >= v_day_start
    AND created_at < v_day_end
    AND provenance_json ->> 'kind' = 'web_research';

  IF v_research_count >= 20 THEN
    RETURN QUERY SELECT NULL::uuid, 'daily-count-cap-reached'::text;
    RETURN;
  END IF;
  IF v_research_spent + p_reserved_usd > p_daily_cap_usd * 0.25 THEN
    RETURN QUERY SELECT NULL::uuid, 'sub-budget-exhausted'::text;
    RETURN;
  END IF;
  IF v_org_spent + p_reserved_usd > p_daily_cap_usd THEN
    RETURN QUERY SELECT NULL::uuid, 'daily-cap-exhausted'::text;
    RETURN;
  END IF;

  v_id := gen_random_uuid();
  INSERT INTO public.athena_generation_runs (
    id, org_id, actor_user_id, request_id, trace_id, provider, model,
    status, failure_code, estimated_usd, latency_ms, tool_names_json,
    provenance_json, retention_expires_at, created_at, completed_at
  ) VALUES (
    v_id, p_org_id, p_actor_user_id, p_request_id, p_trace_id, 'google',
    'gemini-grounding', 'failed', 'web_research_reserved', p_reserved_usd, 0,
    '["tradeos.athena.tools.research.web"]'::jsonb,
    jsonb_build_object(
      'kind', 'web_research',
      'reservationState', 'reserved',
      'reservedUsd', p_reserved_usd
    ),
    now() + interval '90 days', now(), NULL
  );

  RETURN QUERY SELECT v_id, NULL::text;
END;
$function$;

CREATE OR REPLACE FUNCTION public.athena_finalize_web_research_budget(
  p_reservation_id uuid,
  p_org_id uuid,
  p_actor_user_id uuid,
  p_status text,
  p_failure_code text,
  p_model text,
  p_provider_version text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_estimated_usd numeric,
  p_grounding_query_count integer,
  p_latency_ms integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF public.current_app_org_id() IS NULL
     OR public.current_app_org_id() IS DISTINCT FROM p_org_id
     OR public.current_app_user_id() IS NULL
     OR public.current_app_user_id() IS DISTINCT FROM p_actor_user_id
     OR public.current_app_role() IS NOT DISTINCT FROM 'portal_customer' THEN
    RAISE EXCEPTION 'Athena web research finalize requires the caller''s own organization session'
      USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('succeeded', 'failed', 'denied')
     OR p_estimated_usd IS NULL OR p_estimated_usd < 0 OR p_estimated_usd > 1000
     OR p_latency_ms IS NULL OR p_latency_ms < 0
     OR (p_input_tokens IS NOT NULL AND p_input_tokens < 0)
     OR (p_output_tokens IS NOT NULL AND p_output_tokens < 0)
     OR (p_grounding_query_count IS NOT NULL AND p_grounding_query_count < 0)
     OR (p_status = 'denied' AND p_estimated_usd <> 0) THEN
    RAISE EXCEPTION 'Athena web research finalize input is invalid'
      USING ERRCODE = '22023';
  END IF;

  -- Only a still-reserved row belonging to the session org/actor can
  -- finalize; a second finalize (or a foreign row) updates nothing.
  UPDATE public.athena_generation_runs
  SET status = p_status,
      failure_code = p_failure_code,
      model = COALESCE(NULLIF(p_model, ''), model),
      provider_version = p_provider_version,
      input_tokens = p_input_tokens,
      output_tokens = p_output_tokens,
      estimated_usd = p_estimated_usd,
      latency_ms = p_latency_ms,
      provenance_json = provenance_json || jsonb_build_object(
        'reservationState', 'finalized',
        'groundingQueryCount', COALESCE(p_grounding_query_count, 0)
      ),
      completed_at = now()
  WHERE id = p_reservation_id
    AND org_id = p_org_id
    AND actor_user_id = p_actor_user_id
    AND provenance_json ->> 'kind' = 'web_research'
    AND provenance_json ->> 'reservationState' = 'reserved';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;

-- Default PUBLIC execute grant, like athena_org_daily_spend_usd:
-- migrations run before role provisioning, and both functions fail closed
-- on session org/actor mismatch, so execute alone grants nothing cross-org.
