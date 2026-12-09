CREATE TABLE public.team_time_live_locations (
  shift_id uuid PRIMARY KEY REFERENCES public.team_time_shifts(id) ON DELETE CASCADE,
  share_id uuid NOT NULL,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_meters double precision NOT NULL CHECK (accuracy_meters BETWEEN 0 AND 1000),
  seen_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

-- Keep only stop IDs, with no coordinates, until the shift closes.
CREATE TABLE public.team_time_location_stops (
  shift_id uuid REFERENCES public.team_time_shifts(id) ON DELETE CASCADE,
  share_id uuid,
  PRIMARY KEY (shift_id, share_id)
);

ALTER TABLE public.team_time_location_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_time_location_stops FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.team_time_location_stops FROM PUBLIC;

ALTER TABLE public.team_time_live_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_time_live_locations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.team_time_live_locations FROM PUBLIC;

DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'tradeos_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.team_time_live_locations FROM %I', role_name);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.team_time_live_locations TO service_role;
  END IF;
END;
$roles$;

-- Serialize starting a share with clock-out. Refreshes only patch an
-- existing share; they cannot recreate a point after clock-out or Stop.
CREATE FUNCTION tradeos_private.guard_live_location_start()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  PERFORM id FROM public.team_time_shifts
    WHERE id = NEW.shift_id AND status = 'open' AND ended_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Location sharing requires an open shift' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.team_time_location_stops
    WHERE shift_id = NEW.shift_id AND share_id = NEW.share_id) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION tradeos_private.guard_live_location_start() FROM PUBLIC;

CREATE TRIGGER team_time_live_location_open_shift
BEFORE INSERT ON public.team_time_live_locations
FOR EACH ROW EXECUTE FUNCTION tradeos_private.guard_live_location_start();

-- Both Start and Stop lock the same open shift before reading or writing
-- share state. A retry of a stopped Start therefore cannot recreate a point.
CREATE FUNCTION public.stop_team_time_location(target_shift uuid, target_share uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  PERFORM id FROM public.team_time_shifts
    WHERE id = target_shift AND status = 'open' AND ended_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  INSERT INTO public.team_time_location_stops (shift_id, share_id)
    VALUES (target_shift, target_share) ON CONFLICT DO NOTHING;
  DELETE FROM public.team_time_live_locations
    WHERE shift_id = target_shift AND share_id = target_share;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.stop_team_time_location(uuid, uuid) FROM PUBLIC;

DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'tradeos_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.team_time_location_stops FROM %I', role_name);
      EXECUTE format('REVOKE EXECUTE ON FUNCTION public.stop_team_time_location(uuid, uuid) FROM %I', role_name);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.team_time_location_stops FROM service_role;
    GRANT EXECUTE ON FUNCTION public.stop_team_time_location(uuid, uuid) TO service_role;
  END IF;
END;
$roles$;

CREATE FUNCTION tradeos_private.remove_closed_shift_location()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  DELETE FROM public.team_time_live_locations WHERE shift_id = NEW.id;
  DELETE FROM public.team_time_location_stops WHERE shift_id = NEW.id;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION tradeos_private.remove_closed_shift_location() FROM PUBLIC;

CREATE TRIGGER team_time_live_location_clock_out
AFTER UPDATE OF status, ended_at ON public.team_time_shifts
FOR EACH ROW WHEN (NEW.status <> 'open' OR NEW.ended_at IS NOT NULL)
EXECUTE FUNCTION tradeos_private.remove_closed_shift_location();
