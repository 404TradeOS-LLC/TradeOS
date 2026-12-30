-- Field offline photo queue + office review (dark, 2026-12-30).
-- Packet: jobs-field-target-remainder-dec29.md phases 2-3. Additive
-- only: nullable dedupe columns on project_files (org backfilled from
-- the parent project) and one new field_sync_records table. Nothing
-- enables here: the receipt endpoint stays behind
-- FIELD_SYNC_RECEIPT_ENABLED + FIELD_JOBS_FIELD_TARGET_ENABLED with a
-- host-independent production fence, OFF by default. Apply via the
-- normal migration process (staging first; production only with
-- Billy's production-environment approval at Vercel restore).
--
-- Dedupe: unique (org_id, client_mutation_id) on BOTH project_files
-- and field_sync_records. A replayed flush verifies content hash +
-- submitter + target in the controller; a mismatch is a 409 that
-- parks on-device, never a silent drop or overwrite.
--
-- RLS: forced on field_sync_records. Staff org-scoped reads (portal
-- sessions excluded), insert authored as the session user with the
-- parent project in the session org (technicians additionally need an
-- active assignment, mirroring project_files technician capture),
-- update restricted to office roles for review decisions, no DELETE
-- policy: the receipt/review record is the audit trail. Every write
-- policy EXISTS-checks parents because FK checks bypass RLS.
-- No grants to anon/authenticated: the backend request-scoped session
-- (app.org_id / app.user_id / app.role) is the only access path.

ALTER TABLE public.project_files ADD COLUMN IF NOT EXISTS org_id uuid;
ALTER TABLE public.project_files ADD COLUMN IF NOT EXISTS client_mutation_id text;
ALTER TABLE public.project_files ADD COLUMN IF NOT EXISTS content_hash text;

UPDATE public.project_files pf
SET org_id = p.org_id
FROM public.projects p
WHERE p.id = pf.project_id AND pf.org_id IS NULL;

ALTER TABLE public.project_files
  ADD CONSTRAINT project_files_org_id_fkey
  FOREIGN KEY (org_id) REFERENCES public.organizations(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS project_files_org_id_client_mutation_id_key
  ON public.project_files (org_id, client_mutation_id);

-- org_id, when present, must be the parent project's org. The app sets
-- it from the verified session org; this trigger makes a mismatched
-- stamp impossible at the DB layer even if a future caller forgets.
CREATE OR REPLACE FUNCTION public.project_files_org_matches_project()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.org_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.projects
    WHERE projects.id = NEW.project_id AND projects.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'project_files.org_id must match the parent project org';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS project_files_org_matches_project_trigger ON public.project_files;
CREATE TRIGGER project_files_org_matches_project_trigger
  BEFORE INSERT OR UPDATE OF org_id, project_id ON public.project_files
  FOR EACH ROW EXECUTE FUNCTION public.project_files_org_matches_project();

CREATE TABLE IF NOT EXISTS public.field_sync_records (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  submitted_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  client_mutation_id text NOT NULL
    CONSTRAINT field_sync_records_client_mutation_id_check
    CHECK (char_length(btrim(client_mutation_id)) >= 1 AND char_length(client_mutation_id) <= 128),
  kind text NOT NULL CONSTRAINT field_sync_records_kind_check
    CHECK (kind IN ('photo')),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  project_file_id uuid UNIQUE REFERENCES public.project_files(id) ON DELETE SET NULL,
  label text NOT NULL CONSTRAINT field_sync_records_label_check
    CHECK (char_length(btrim(label)) >= 1 AND char_length(label) <= 300),
  content_hash text NOT NULL CONSTRAINT field_sync_records_content_hash_check
    CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  byte_size integer NOT NULL CONSTRAINT field_sync_records_byte_size_check
    CHECK (byte_size > 0 AND byte_size <= 4194304),
  mime_type text NOT NULL CONSTRAINT field_sync_records_mime_type_check
    CHECK (mime_type LIKE 'image/%' AND mime_type <> 'image/svg+xml'),
  status text NOT NULL DEFAULT 'accepted'
    CONSTRAINT field_sync_records_status_check
    CHECK (status IN ('accepted', 'parked', 'applied', 'discarded')),
  parked_reason text,
  queued_at timestamptz NOT NULL,
  reviewed_by_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  discard_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT field_sync_records_pkey PRIMARY KEY (id),
  CONSTRAINT field_sync_records_parked_reason_check CHECK (
    status <> 'parked' OR (parked_reason IS NOT NULL AND char_length(btrim(parked_reason)) >= 1)
  ),
  CONSTRAINT field_sync_records_discard_reason_check CHECK (
    status <> 'discarded' OR (discard_reason IS NOT NULL AND char_length(btrim(discard_reason)) >= 1)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS field_sync_records_org_id_client_mutation_id_key
  ON public.field_sync_records (org_id, client_mutation_id);
CREATE INDEX IF NOT EXISTS field_sync_records_org_status_created_idx
  ON public.field_sync_records (org_id, status, created_at);

ALTER TABLE public.field_sync_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_sync_records FORCE ROW LEVEL SECURITY;

-- Reads: staff in the session org only; portal sessions never see
-- field receipts.
CREATE POLICY field_sync_records_select_policy ON public.field_sync_records
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin', 'dispatcher', 'estimator', 'technician')
);

-- Insert: authored as the session user, project (and job, when named)
-- in the session org; technicians need an active assignment on a job
-- of that project. An archived job is reachable only as a parked
-- receipt (queued evidence for office review), never as accepted.
CREATE POLICY field_sync_records_insert_policy ON public.field_sync_records
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND submitted_by_id = (SELECT public.current_app_user_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin', 'dispatcher', 'estimator', 'technician')
  AND EXISTS (
    SELECT 1 FROM public.projects
    WHERE projects.id = field_sync_records.project_id
      AND projects.org_id = (SELECT public.current_app_org_id())
  )
  AND (
    field_sync_records.job_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.jobs
      WHERE jobs.id = field_sync_records.job_id
        AND jobs.org_id = (SELECT public.current_app_org_id())
        AND jobs.project_id = field_sync_records.project_id
    )
  )
  AND (
    (SELECT public.current_app_role()) <> 'technician'
    OR EXISTS (
      SELECT 1
      FROM public.jobs j
      JOIN public.job_assignments a ON a.job_id = j.id
      WHERE j.project_id = field_sync_records.project_id
        AND j.org_id = (SELECT public.current_app_org_id())
        AND (j.archived_at IS NULL OR field_sync_records.status = 'parked')
        AND (field_sync_records.job_id IS NULL OR field_sync_records.job_id = j.id)
        AND a.org_id = (SELECT public.current_app_org_id())
        AND a.user_id = (SELECT public.current_app_user_id())
        AND a.removed_at IS NULL
        AND a.declined_at IS NULL
    )
  )
);

-- Update: office review decisions only (apply / discard-with-reason),
-- office roles in the session org. Identity columns are pinned by the
-- trigger below so a review can never rewrite the receipt itself.
CREATE POLICY field_sync_records_office_update_policy ON public.field_sync_records
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin', 'dispatcher', 'estimator')
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
);

CREATE OR REPLACE FUNCTION public.field_sync_records_receipt_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.org_id IS DISTINCT FROM OLD.org_id
    OR NEW.submitted_by_id IS DISTINCT FROM OLD.submitted_by_id
    OR NEW.client_mutation_id IS DISTINCT FROM OLD.client_mutation_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR (NEW.job_id IS DISTINCT FROM OLD.job_id AND NEW.job_id IS NOT NULL)
    OR (NEW.project_file_id IS DISTINCT FROM OLD.project_file_id AND NEW.project_file_id IS NOT NULL)
    OR NEW.label IS DISTINCT FROM OLD.label
    OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
    OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
    OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
    OR NEW.queued_at IS DISTINCT FROM OLD.queued_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'field_sync_records receipt fields are immutable; only review state may change';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS field_sync_records_receipt_immutable_trigger ON public.field_sync_records;
CREATE TRIGGER field_sync_records_receipt_immutable_trigger
  BEFORE UPDATE ON public.field_sync_records
  FOR EACH ROW EXECUTE FUNCTION public.field_sync_records_receipt_immutable();

-- Queued-photo file inserts for an archived job: the technician
-- photo policy (20261227120000) excludes archived jobs, which would
-- block preserving parked evidence. Widen it only for rows carrying
-- a client mutation id (the offline receipt path); ordinary capture
-- on archived jobs stays refused.
DROP POLICY IF EXISTS project_files_technician_photo_insert_policy ON public.project_files;
CREATE POLICY project_files_technician_photo_insert_policy ON public.project_files
FOR INSERT WITH CHECK (
  (SELECT public.current_app_role()) = 'technician'
  AND (project_files.file_type = 'photo' OR project_files.file_type LIKE 'image/%')
  AND EXISTS (
    SELECT 1
    FROM public.jobs j
    JOIN public.job_assignments a ON a.job_id = j.id
    WHERE j.project_id = project_files.project_id
      AND j.org_id = (SELECT public.current_app_org_id())
      AND (j.archived_at IS NULL OR project_files.client_mutation_id IS NOT NULL)
      AND a.org_id = (SELECT public.current_app_org_id())
      AND a.user_id = (SELECT public.current_app_user_id())
      AND a.removed_at IS NULL
      AND a.declined_at IS NULL
  )
);

-- No DELETE policy: receipts and review decisions are the audit trail.
