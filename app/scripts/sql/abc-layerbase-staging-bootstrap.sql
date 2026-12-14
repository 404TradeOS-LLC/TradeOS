-- ABC #735 / design #1271; dedicated Layerbase staging bootstrap ONLY.
-- Run once via a reviewed operator using hostname-verified TLS and -X -v ON_ERROR_STOP=1.
-- Must start with three existing NOLOGIN roles and no existing catalog tables.
-- Does not provision credentials, fetch supplier data, apply the app's migration chain, or seed rows.
-- Table/index contract ported from app/prisma/migrations/20261127010000_add_abc_shared_catalog/migration.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(7351271);
DO $$ BEGIN
  IF current_database() NOT IN ('tradeos_abc_catalog_staging') THEN
    RAISE EXCEPTION 'Abort: not the dedicated ABC Layerbase staging database';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN
      ('abc_catalog_items','abc_catalog_hierarchy','abc_catalog_sync_runs','abc_catalog_sync_state')
  ) THEN
    RAISE EXCEPTION 'Abort: catalog bootstrap is for an empty dedicated staging database';
  END IF;
  -- rolinherit is intentionally NOT checked: INHERIT is the Postgres
  -- default and confers nothing without a role membership, and the
  -- pg_auth_members check below is the enforced no-inheritance invariant
  -- (design #1271 §3). Checking it would abort on default-provisioned roles.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('tradeos_abc_catalog_reader', 'tradeos_abc_catalog_writer', 'tradeos_abc_catalog_owner')
    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolcanlogin))
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('tradeos_abc_catalog_reader', 'tradeos_abc_catalog_writer', 'tradeos_abc_catalog_owner')) <> 3
    OR EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles p ON p.oid IN (m.member,m.roleid)
               WHERE p.rolname IN ('tradeos_abc_catalog_reader', 'tradeos_abc_catalog_writer', 'tradeos_abc_catalog_owner')) THEN
    RAISE EXCEPTION 'Abort: staging roles differ from the initial locked-down setup';
  END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------------
-- abc_catalog_items: one row per ABC item number (the provider identity).
-- ---------------------------------------------------------------------------
CREATE TABLE public.abc_catalog_items (
  item_number           text PRIMARY KEY,
  description           text,
  marketing_description text,
  manufacturer          text,
  family_id             text,
  family_name           text,
  status                text NOT NULL DEFAULT 'Active',
  is_dimensional        boolean NOT NULL DEFAULT false,
  uoms                  jsonb NOT NULL DEFAULT '[]'::jsonb,
  dimensions            jsonb,
  color                 jsonb,
  finish                jsonb,
  weights               jsonb NOT NULL DEFAULT '[]'::jsonb,
  variations            jsonb NOT NULL DEFAULT '[]'::jsonb,
  prop65_warnings       jsonb NOT NULL DEFAULT '[]'::jsonb,
  hierarchy_path        jsonb,
  content_hash          text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  first_seen_at         timestamptz NOT NULL DEFAULT now(),
  last_seen_at          timestamptz NOT NULL DEFAULT now(),
  last_synced_at        timestamptz NOT NULL DEFAULT now(),
  is_displayable        boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.abc_catalog_items IS
  'Shared ABC Supply reference catalog (issue #735). Org-less by design; no tenant data and NO PRICES — prices stay live via the pricing lane.';

-- Trigram search across description + manufacturer + family_name for
-- Costbook search (scope §2).
CREATE INDEX abc_catalog_items_search_trgm_idx ON public.abc_catalog_items
  USING gin ((
    coalesce(description, '') || ' ' ||
    coalesce(manufacturer, '') || ' ' ||
    coalesce(family_name, '')
  ) gin_trgm_ops);

-- Hierarchy browse/filter without re-reading the provider.
CREATE INDEX abc_catalog_items_hierarchy_path_idx ON public.abc_catalog_items
  USING gin (hierarchy_path);

-- ---------------------------------------------------------------------------
-- abc_catalog_hierarchy: one row per distinct six-level hierarchy path.
-- path_key is the six level codes joined with '/'; a missing/empty code
-- collapses to '' (Phase 0 found 8 empty nodes per level in the sample).
-- Provider codes contain no '/', so the join is unambiguous; the full level
-- objects (code/label/name) are preserved in `levels`.
-- ---------------------------------------------------------------------------
CREATE TABLE public.abc_catalog_hierarchy (
  path_key      text PRIMARY KEY,
  level1_code   text,
  level1_label  text,
  level1_name   text,
  level2_code   text,
  level2_label  text,
  level2_name   text,
  level3_code   text,
  level3_label  text,
  level3_name   text,
  level4_code   text,
  level4_label  text,
  level4_name   text,
  level5_code   text,
  level5_label  text,
  level5_name   text,
  level6_code   text,
  level6_label  text,
  level6_name   text,
  levels        jsonb NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.abc_catalog_hierarchy IS
  'Distinct ABC hierarchy paths (issue #735). Seeded from GET /api/product/v1/hierarchy and from item payloads; org-less reference data.';

CREATE INDEX abc_catalog_hierarchy_levels_idx ON public.abc_catalog_hierarchy
  USING gin (levels);

-- ---------------------------------------------------------------------------
-- abc_catalog_sync_runs: one row per import/delta run (the audit trail).
-- ---------------------------------------------------------------------------
CREATE TABLE public.abc_catalog_sync_runs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                  text NOT NULL CHECK (kind IN ('full', 'delta')),
  status                text NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'partial')),
  started_at            timestamptz NOT NULL DEFAULT now(),
  finished_at           timestamptz,
  provider_total_items  integer CHECK (provider_total_items IS NULL OR provider_total_items >= 0),
  provider_total_pages  integer CHECK (provider_total_pages IS NULL OR provider_total_pages >= 0),
  pages_processed       integer NOT NULL DEFAULT 0 CHECK (pages_processed >= 0),
  items_seen            integer NOT NULL DEFAULT 0 CHECK (items_seen >= 0),
  items_added           integer NOT NULL DEFAULT 0 CHECK (items_added >= 0),
  items_updated         integer NOT NULL DEFAULT 0 CHECK (items_updated >= 0),
  items_deactivated     integer NOT NULL DEFAULT 0 CHECK (items_deactivated >= 0),
  items_failed          integer NOT NULL DEFAULT 0 CHECK (items_failed >= 0),
  checkpoint_page       integer CHECK (checkpoint_page IS NULL OR checkpoint_page >= 0),
  hierarchy_checkpoint_page integer NOT NULL DEFAULT 0 CHECK (hierarchy_checkpoint_page >= 0),
  hierarchy_total_items integer CHECK (hierarchy_total_items IS NULL OR hierarchy_total_items >= 0),
  hierarchy_total_pages integer CHECK (hierarchy_total_pages IS NULL OR hierarchy_total_pages >= 0),
  hierarchy_paths_seen  integer NOT NULL DEFAULT 0 CHECK (hierarchy_paths_seen >= 0),
  hierarchy_added       integer NOT NULL DEFAULT 0 CHECK (hierarchy_added >= 0),
  hierarchy_updated     integer NOT NULL DEFAULT 0 CHECK (hierarchy_updated >= 0),
  hierarchy_skipped     integer NOT NULL DEFAULT 0 CHECK (hierarchy_skipped >= 0),
  correlation_id        text,
  error                 text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.abc_catalog_sync_runs IS
  'ABC catalog import/delta run reports (issue #735). checkpoint_page and hierarchy_checkpoint_page are the item/seed resume points; error is sanitized (no tokens, no payloads).';

CREATE INDEX abc_catalog_sync_runs_started_at_idx ON public.abc_catalog_sync_runs (started_at DESC);

-- ---------------------------------------------------------------------------
-- abc_catalog_sync_state: a single-row checkpoint read by the scheduler.
-- The id CHECK enforces exactly one row.
-- ---------------------------------------------------------------------------
CREATE TABLE public.abc_catalog_sync_state (
  id                    text PRIMARY KEY DEFAULT 'abc-catalog' CHECK (id = 'abc-catalog'),
  last_full_sync_at     timestamptz,
  last_delta_at         timestamptz,
  last_seen_total_items integer,
  last_seen_total_pages integer,
  last_successful_run_id uuid REFERENCES public.abc_catalog_sync_runs (id) ON DELETE SET NULL,
  updated_at            timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.abc_catalog_sync_state IS
  'Single-row ABC catalog sync checkpoint (issue #735). Written only by the importer; read by the scheduler.';


REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tradeos_abc_catalog_reader, tradeos_abc_catalog_writer, tradeos_abc_catalog_owner;
REVOKE ALL ON public.abc_catalog_items FROM PUBLIC, tradeos_abc_catalog_reader, tradeos_abc_catalog_writer;
GRANT SELECT ON public.abc_catalog_items TO tradeos_abc_catalog_reader;
GRANT SELECT, INSERT, UPDATE ON public.abc_catalog_items TO tradeos_abc_catalog_writer;
ALTER TABLE public.abc_catalog_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.abc_catalog_items FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON public.abc_catalog_items FOR SELECT TO tradeos_abc_catalog_reader, tradeos_abc_catalog_writer USING (true);
CREATE POLICY ingestion_insert ON public.abc_catalog_items FOR INSERT TO tradeos_abc_catalog_writer WITH CHECK (current_setting('app.abc_catalog_ingestion', true) = 'true');
CREATE POLICY ingestion_update ON public.abc_catalog_items FOR UPDATE TO tradeos_abc_catalog_writer USING (current_setting('app.abc_catalog_ingestion', true) = 'true') WITH CHECK (current_setting('app.abc_catalog_ingestion', true) = 'true');
ALTER TABLE public.abc_catalog_items OWNER TO tradeos_abc_catalog_owner;
REVOKE ALL ON public.abc_catalog_hierarchy FROM PUBLIC, tradeos_abc_catalog_reader, tradeos_abc_catalog_writer;
GRANT SELECT ON public.abc_catalog_hierarchy TO tradeos_abc_catalog_reader;
GRANT SELECT, INSERT, UPDATE ON public.abc_catalog_hierarchy TO tradeos_abc_catalog_writer;
ALTER TABLE public.abc_catalog_hierarchy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.abc_catalog_hierarchy FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON public.abc_catalog_hierarchy FOR SELECT TO tradeos_abc_catalog_reader, tradeos_abc_catalog_writer USING (true);
CREATE POLICY ingestion_insert ON public.abc_catalog_hierarchy FOR INSERT TO tradeos_abc_catalog_writer WITH CHECK (current_setting('app.abc_catalog_ingestion', true) = 'true');
CREATE POLICY ingestion_update ON public.abc_catalog_hierarchy FOR UPDATE TO tradeos_abc_catalog_writer USING (current_setting('app.abc_catalog_ingestion', true) = 'true') WITH CHECK (current_setting('app.abc_catalog_ingestion', true) = 'true');
ALTER TABLE public.abc_catalog_hierarchy OWNER TO tradeos_abc_catalog_owner;
REVOKE ALL ON public.abc_catalog_sync_runs FROM PUBLIC, tradeos_abc_catalog_reader, tradeos_abc_catalog_writer;
GRANT SELECT ON public.abc_catalog_sync_runs TO tradeos_abc_catalog_reader;
GRANT SELECT, INSERT, UPDATE ON public.abc_catalog_sync_runs TO tradeos_abc_catalog_writer;
ALTER TABLE public.abc_catalog_sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.abc_catalog_sync_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON public.abc_catalog_sync_runs FOR SELECT TO tradeos_abc_catalog_reader, tradeos_abc_catalog_writer USING (true);
CREATE POLICY ingestion_insert ON public.abc_catalog_sync_runs FOR INSERT TO tradeos_abc_catalog_writer WITH CHECK (current_setting('app.abc_catalog_ingestion', true) = 'true');
CREATE POLICY ingestion_update ON public.abc_catalog_sync_runs FOR UPDATE TO tradeos_abc_catalog_writer USING (current_setting('app.abc_catalog_ingestion', true) = 'true') WITH CHECK (current_setting('app.abc_catalog_ingestion', true) = 'true');
ALTER TABLE public.abc_catalog_sync_runs OWNER TO tradeos_abc_catalog_owner;
REVOKE ALL ON public.abc_catalog_sync_state FROM PUBLIC, tradeos_abc_catalog_reader, tradeos_abc_catalog_writer;
GRANT SELECT ON public.abc_catalog_sync_state TO tradeos_abc_catalog_reader;
GRANT SELECT, INSERT, UPDATE ON public.abc_catalog_sync_state TO tradeos_abc_catalog_writer;
ALTER TABLE public.abc_catalog_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.abc_catalog_sync_state FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON public.abc_catalog_sync_state FOR SELECT TO tradeos_abc_catalog_reader, tradeos_abc_catalog_writer USING (true);
CREATE POLICY ingestion_insert ON public.abc_catalog_sync_state FOR INSERT TO tradeos_abc_catalog_writer WITH CHECK (current_setting('app.abc_catalog_ingestion', true) = 'true');
CREATE POLICY ingestion_update ON public.abc_catalog_sync_state FOR UPDATE TO tradeos_abc_catalog_writer USING (current_setting('app.abc_catalog_ingestion', true) = 'true') WITH CHECK (current_setting('app.abc_catalog_ingestion', true) = 'true');
ALTER TABLE public.abc_catalog_sync_state OWNER TO tradeos_abc_catalog_owner;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN LATERAL aclexplode(c.relacl) AS a
    WHERE n.nspname='public' AND c.relname IN
      ('abc_catalog_items','abc_catalog_hierarchy','abc_catalog_sync_runs','abc_catalog_sync_state')
    AND (
      a.grantee=0 OR
      a.grantee NOT IN (c.relowner, 'tradeos_abc_catalog_reader'::regrole, 'tradeos_abc_catalog_writer'::regrole)
      OR (a.grantee<>c.relowner AND a.is_grantable)
    )
  ) THEN
    RAISE EXCEPTION 'Abort: unexpected catalog table ACL';
  END IF;
END $$;
COMMIT;
