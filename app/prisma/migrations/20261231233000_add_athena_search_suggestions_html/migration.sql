-- Athena web research — Google Search Suggestions display (Dec 31, 2026).
-- Google requires searchEntryPoint.renderedContent displayed unmodified
-- alongside any grounded result. Findings re-render from the DB for
-- their 30-day life, so the HTML is persisted verbatim on the finding
-- row (dedicated nullable text column, not folded into citations_json:
-- that column is CHECK-constrained to a citations array and the
-- suggestions are display markup, not a citation). Null = Google sent
-- none, or a row predating this column.
--
-- Additive only; no existing row touched. Dark posture unchanged:
-- ATHENA_WEB_RESEARCH_ENABLED + per-org opt-in still gate every route
-- and the grounding call. Apply staging first under standing
-- governance; production only with Billy's production-environment
-- approval. The immutability guard is re-issued pinning the new column
-- so a status transition can never rewrite the suggestions either.

ALTER TABLE public.athena_web_research_findings
  ADD COLUMN IF NOT EXISTS search_suggestions_html text;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'athena_web_research_findings_search_suggestions_check'
      AND conrelid = 'public.athena_web_research_findings'::regclass
  ) THEN
    ALTER TABLE public.athena_web_research_findings
      ADD CONSTRAINT athena_web_research_findings_search_suggestions_check
      CHECK (
        search_suggestions_html IS NULL
        OR char_length(search_suggestions_html) BETWEEN 1 AND 65536
      );
  END IF;
END;
$constraint$;

CREATE OR REPLACE FUNCTION public.athena_web_research_finding_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
     OR NEW.question_class IS DISTINCT FROM OLD.question_class
     OR NEW.query_text IS DISTINCT FROM OLD.query_text
     OR NEW.claim_text IS DISTINCT FROM OLD.claim_text
     OR NEW.label IS DISTINCT FROM OLD.label
     OR NEW.citations_json IS DISTINCT FROM OLD.citations_json
     OR NEW.search_suggestions_html IS DISTINCT FROM OLD.search_suggestions_html
     OR NEW.retrieved_at IS DISTINCT FROM OLD.retrieved_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'web research findings are immutable except status'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.athena_web_research_finding_guard() FROM PUBLIC;
