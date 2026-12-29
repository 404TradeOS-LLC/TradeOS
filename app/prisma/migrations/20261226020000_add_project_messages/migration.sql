-- In-app project messaging (dark behind PROJECT_MESSAGING_ENABLED).
-- Additive only: one new table, no existing row touched.
--
-- One append-only thread per Project between staff and the linked
-- customer (customer portal). No email/SMS dispatch rides this table in
-- this slice: a message is visible in the staff Project/Lead workspace
-- and in the customer's portal project page, nowhere else. Sending to a
-- real customer therefore stays behind the enablement gate until a
-- notification channel and Billy's word exist.
--
-- RLS posture follows the takeoffs pattern (20261222120000): forced RLS,
-- org-scoped staff reads, crm.write roles spelled out for staff inserts
-- (owner/admin/estimator/dispatcher — technicians hold crm.read only).
-- Portal sessions are the deliberate exception to the usual restrictive
-- deny: a portal_customer may SELECT and INSERT only rows whose Project
-- belongs to their own customer record in the session org, and may only
-- author as author_kind='customer' with customer_id = their own id and
-- no author_user_id. Staff inserts must author as author_kind='staff'
-- with author_user_id = the session user. Every write policy EXISTS-
-- checks the parent Project because foreign-key checks bypass RLS.
--
-- Messages are append-only: there is no DELETE policy, and a BEFORE
-- UPDATE trigger rejects any change except the two read stamps
-- (staff_read_at / customer_read_at), so neither side can rewrite a
-- sent message through the update policy that read-stamping needs.
-- No grants to anon/authenticated: the backend request-scoped session
-- (app.org_id / app.user_id / app.role / app.portal_customer_id) is the
-- only access path.

CREATE TABLE IF NOT EXISTS public.project_messages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  author_kind text NOT NULL CONSTRAINT project_messages_author_kind_check
    CHECK (author_kind IN ('staff', 'customer')),
  author_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  author_name text NOT NULL CONSTRAINT project_messages_author_name_check
    CHECK (char_length(btrim(author_name)) >= 1 AND char_length(author_name) <= 200),
  body text NOT NULL CONSTRAINT project_messages_body_check
    CHECK (char_length(btrim(body)) >= 1 AND char_length(body) <= 2000),
  staff_read_at timestamptz,
  customer_read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_messages_pkey PRIMARY KEY (id),
  CONSTRAINT project_messages_author_shape_check CHECK (
    (author_kind = 'staff' AND author_user_id IS NOT NULL)
    OR (author_kind = 'customer' AND author_user_id IS NULL AND customer_id IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS project_messages_org_project_created_idx
  ON public.project_messages (org_id, project_id, created_at);

ALTER TABLE public.project_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_messages FORCE ROW LEVEL SECURITY;

-- Reads: org-scoped for staff; portal sessions additionally restricted
-- to their own customer's Projects.
CREATE POLICY project_messages_select_policy ON public.project_messages
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
);

CREATE POLICY project_messages_customer_portal_scope_policy ON public.project_messages
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  OR EXISTS (
    SELECT 1 FROM public.projects
    WHERE projects.id = project_messages.project_id
      AND projects.org_id = (SELECT public.current_app_org_id())
      AND projects.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

-- Staff insert: crm.write roles, authored as the session user, Project
-- in the session org, and any named customer is the Project's customer.
CREATE POLICY project_messages_staff_insert_policy ON public.project_messages
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin', 'estimator', 'dispatcher')
  AND author_kind = 'staff'
  AND author_user_id = (SELECT public.current_app_user_id())
  AND EXISTS (
    SELECT 1 FROM public.projects
    WHERE projects.id = project_messages.project_id
      AND projects.org_id = (SELECT public.current_app_org_id())
      AND (project_messages.customer_id IS NULL OR projects.customer_id = project_messages.customer_id)
  )
);

-- Portal insert: own-customer Project only, authored as that customer.
CREATE POLICY project_messages_portal_insert_policy ON public.project_messages
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) = 'portal_customer'
  AND author_kind = 'customer'
  AND author_user_id IS NULL
  AND customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  AND EXISTS (
    SELECT 1 FROM public.projects
    WHERE projects.id = project_messages.project_id
      AND projects.org_id = (SELECT public.current_app_org_id())
      AND projects.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

-- Update exists only for read stamps; the trigger below rejects every
-- other column change. Staff stamp staff_read_at on customer messages,
-- portal stamps customer_read_at on staff messages (app-enforced; the
-- trigger keeps the rest of the row immutable either way).
CREATE POLICY project_messages_staff_update_policy ON public.project_messages
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin', 'estimator', 'dispatcher')
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
);

CREATE POLICY project_messages_portal_update_policy ON public.project_messages
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) = 'portal_customer'
  AND EXISTS (
    SELECT 1 FROM public.projects
    WHERE projects.id = project_messages.project_id
      AND projects.org_id = (SELECT public.current_app_org_id())
      AND projects.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
);

-- No DELETE policy: the thread is the record.

CREATE OR REPLACE FUNCTION public.project_messages_read_stamp_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.org_id IS DISTINCT FROM OLD.org_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.author_kind IS DISTINCT FROM OLD.author_kind
    OR NEW.author_user_id IS DISTINCT FROM OLD.author_user_id
    OR NEW.author_name IS DISTINCT FROM OLD.author_name
    OR NEW.body IS DISTINCT FROM OLD.body
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'project_messages are append-only; only read stamps may change';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS project_messages_read_stamp_only_trigger ON public.project_messages;
CREATE TRIGGER project_messages_read_stamp_only_trigger
BEFORE UPDATE ON public.project_messages
FOR EACH ROW EXECUTE FUNCTION public.project_messages_read_stamp_only();

REVOKE ALL ON public.project_messages FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.project_messages FROM %I', role_name);
    END IF;
  END LOOP;
END
$roles$;
