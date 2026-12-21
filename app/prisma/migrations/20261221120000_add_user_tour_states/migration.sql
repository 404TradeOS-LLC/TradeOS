-- S101 guided first-run tour: per-user tour progress. Additive only: one
-- new table, no existing table is altered and no existing row is touched.
--
-- UserTourState is one row per (org, user, tour). It is deliberately NOT
-- the org-level OrganizationOnboardingState: the wizard is setup done
-- once per company, the tour is orientation offered once per user, and
-- neither flow marks the other done.
-- - status: not_started | in_progress | skipped | completed | dismissed.
--   skipped/completed/dismissed are terminal: never auto-offered again,
--   including after a tour_version bump (founder decision D4, 2026-12-21);
--   Settings -> Help relaunch is the only way back to in_progress.
-- - current_step: a stable step id (welcome, project, estimate-costbook,
--   ...), never an array index, so inserting the S102 deposit-schedule
--   step later cannot corrupt a saved resume point. The service validates
--   it against the active tour definition; the check constraint here only
--   bounds its shape.
-- - tour_version: definition version the row was last written against.
--
-- The table carries direct org_id + user_id with forced RLS scoped to
-- BOTH: org_id = current_app_org_id() AND user_id = current_app_user_id()
-- on every command. A user can only ever read/write their own tour state
-- in their active org; there is no manager/admin read of another user's
-- progress (orientation state is personal, not a team record) and no
-- role list — technician/viewer members get the tour too. The service
-- sets org_id/user_id from the authenticated session, never caller input.
-- No grants to anon/authenticated: the backend's request-scoped session
-- (app.org_id / app.user_id / app.role) is the only access path.

CREATE TABLE IF NOT EXISTS public.user_tour_states (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tour_key text NOT NULL CONSTRAINT user_tour_states_tour_key_check CHECK (char_length(tour_key) BETWEEN 1 AND 64),
  tour_version integer NOT NULL CONSTRAINT user_tour_states_tour_version_check CHECK (tour_version >= 1),
  status text NOT NULL DEFAULT 'not_started' CONSTRAINT user_tour_states_status_check CHECK (status IN ('not_started', 'in_progress', 'skipped', 'completed', 'dismissed')),
  current_step text CONSTRAINT user_tour_states_current_step_check CHECK (current_step IS NULL OR char_length(current_step) BETWEEN 1 AND 64),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_tour_states_pkey PRIMARY KEY (id),
  CONSTRAINT user_tour_states_org_user_tour_key UNIQUE (org_id, user_id, tour_key)
);
CREATE INDEX IF NOT EXISTS user_tour_states_org_user_idx
  ON public.user_tour_states (org_id, user_id);

-- Forced RLS on the new table.
ALTER TABLE public.user_tour_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_tour_states FORCE ROW LEVEL SECURITY;

-- Own-row only, every command: org AND user must match the session.
CREATE POLICY user_tour_states_select_policy ON public.user_tour_states
FOR SELECT USING (
  org_id = (SELECT current_app_org_id())
  AND user_id = (SELECT current_app_user_id())
);

CREATE POLICY user_tour_states_insert_policy ON public.user_tour_states
FOR INSERT WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND user_id = (SELECT current_app_user_id())
);

CREATE POLICY user_tour_states_update_policy ON public.user_tour_states
FOR UPDATE USING (
  org_id = (SELECT current_app_org_id())
  AND user_id = (SELECT current_app_user_id())
) WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND user_id = (SELECT current_app_user_id())
);

CREATE POLICY user_tour_states_delete_policy ON public.user_tour_states
FOR DELETE USING (
  org_id = (SELECT current_app_org_id())
  AND user_id = (SELECT current_app_user_id())
);
