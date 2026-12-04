-- AIE-011 document intelligence (design
-- `docs/athena/roadmap/aie-011-document-intelligence-design.md` §2):
-- one shared PostgreSQL table, one row per searchable passage in an
-- immutable document revision.
--
-- The table is ORG-LESS BY DESIGN. It holds vetted shared publisher
-- content only (codes, ordinances, agency/manufacturer guidance and
-- other reviewed references) — no organization, customer, project, job
-- or tenant-price columns, foreign keys, or joins. Only approved
-- passages are published; withdrawn rows are invisible to the runtime
-- role. Content and source identity are immutable after publication;
-- the importer may atomically update lifecycle metadata only.
--
-- RLS model (mirrors the `abc_catalog_*` global-reference precedent,
-- 20261127010000_add_abc_shared_catalog, and the `codes_source`
-- ingestion pattern, 20261109220000_add_codes_source_ingestion_rls):
--   - ENABLE + FORCE ROW LEVEL SECURITY.
--   - Runtime SELECT for any authenticated session
--     (`current_app_org_id() IS NOT NULL`) restricted to approved,
--     published current or superseded passages. Withdrawn and
--     unapproved rows are invisible to that role. The API layer
--     additionally enforces `costbook.read`, as for other read-only
--     catalog surfaces; the service further filters historical rows
--     (superseded only on explicit research intent).
--   - Writes are INGESTION-ONLY: INSERT/UPDATE allowed only inside a
--     transaction that sets the transaction-local
--     `app.knowledge_document_ingestion` flag. Only the governed
--     importer service ever sets that flag, and only for the duration
--     of its own transaction. No tenant session, and no direct API
--     caller, can write this table.
--   - No DELETE policy: rows are withdrawn (`publication_state =
--     'withdrawn'`), never hard-deleted, so history and the evidence
--     ledger survive; a source can be withdrawn without exposing its
--     underlying text or resurrecting it during rollback.
--
-- Separate database roles for the runtime and importer are a
-- provisioning follow-up for the repository's DB owner (design §8
-- "Provisioning and audit ownership"): this migration follows the
-- repository's migration flow (policies + transaction-local session
-- flags), as the design instructs ("Match role provisioning to the
-- repository's migration flow").
--
-- This migration seeds NO passages: the table is empty after it
-- applies. The governed importer (AIE-011) fills it from an approved
-- manifest.

CREATE TABLE public.knowledge_document_passage (
  passage_id               uuid PRIMARY KEY,
  document_id              uuid NOT NULL,
  revision_id              uuid NOT NULL,
  passage_ordinal          integer NOT NULL CHECK (passage_ordinal >= 0),
  collection_key           text NOT NULL,
  publisher_source_key     text NOT NULL,
  publisher                text NOT NULL,
  canonical_url            text NOT NULL,
  title                    text NOT NULL,
  authority_kind           text NOT NULL CHECK (authority_kind IN ('regulation', 'amendment', 'ordinance', 'agency-guidance', 'manufacturer-guidance', 'other')),
  language                 text NOT NULL DEFAULT 'en',
  trade_tags               text[] NOT NULL DEFAULT '{}',
  product_keys             text[] NOT NULL DEFAULT '{}',
  jurisdiction_key         text NOT NULL,
  applicability_tags       text[] NOT NULL DEFAULT '{}',
  edition                  text,
  published_on             date,
  effective_from           date,
  effective_to             date,
  superseded_by_revision_id uuid,
  document_sha256          text NOT NULL CHECK (document_sha256 ~ '^[0-9a-f]{64}$'),
  passage_sha256           text NOT NULL CHECK (passage_sha256 ~ '^[0-9a-f]{64}$'),
  source_locator           text NOT NULL CHECK (btrim(source_locator) <> ''),
  body_text                text NOT NULL,
  search_vector            tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(body_text, ''))) STORED,
  manifest_sha256          text NOT NULL CHECK (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  import_batch_id          text NOT NULL,
  review_state             text NOT NULL DEFAULT 'pending' CHECK (review_state IN ('approved', 'pending', 'rejected')),
  publication_state        text NOT NULL DEFAULT 'current' CHECK (publication_state IN ('current', 'superseded', 'withdrawn')),
  source_checked_at        timestamptz,
  approved_at              timestamptz,
  approval_ref             text,
  ingested_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT knowledge_document_passage_effective_order CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from),
  CONSTRAINT knowledge_document_passage_unique_revision_ordinal UNIQUE (document_id, revision_id, passage_ordinal)
);

CREATE INDEX knowledge_document_passage_search_idx
  ON public.knowledge_document_passage USING gin (search_vector);
CREATE INDEX knowledge_document_passage_history_idx
  ON public.knowledge_document_passage (document_id, revision_id);
CREATE INDEX knowledge_document_passage_jurisdiction_idx
  ON public.knowledge_document_passage (jurisdiction_key, publication_state);
CREATE INDEX knowledge_document_passage_collection_idx
  ON public.knowledge_document_passage (collection_key, publication_state);

CREATE OR REPLACE FUNCTION public.current_app_knowledge_document_ingestion()
RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT coalesce(current_setting('app.knowledge_document_ingestion', true) = 'true', false)
$$;

ALTER TABLE public.knowledge_document_passage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_document_passage FORCE ROW LEVEL SECURITY;

-- Runtime reads: approved, published current or superseded passages for
-- any authenticated session. Withdrawn and unapproved rows are
-- invisible. The API layer additionally enforces `costbook.read`.
CREATE POLICY knowledge_document_passage_select_policy ON public.knowledge_document_passage
FOR SELECT USING (
  public.current_app_org_id() IS NOT NULL
  AND review_state = 'approved'
  AND publication_state IN ('current', 'superseded')
);

-- The ingestion transaction itself reads the current state without
-- depending on tenant session state (hash compare, supersession,
-- duplicate no-op).
CREATE POLICY knowledge_document_passage_ingest_select_policy ON public.knowledge_document_passage
FOR SELECT USING (public.current_app_knowledge_document_ingestion());

-- Ingestion-only writes (governed importer, under the flag).
CREATE POLICY knowledge_document_passage_ingest_insert_policy ON public.knowledge_document_passage
FOR INSERT WITH CHECK (public.current_app_knowledge_document_ingestion());
CREATE POLICY knowledge_document_passage_ingest_update_policy ON public.knowledge_document_passage
FOR UPDATE USING (public.current_app_knowledge_document_ingestion()) WITH CHECK (public.current_app_knowledge_document_ingestion());

-- No DELETE policy: rows are withdrawn, never hard-deleted.
