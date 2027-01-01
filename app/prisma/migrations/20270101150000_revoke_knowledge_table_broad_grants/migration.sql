-- Data audit Jan 1, 2027 (lane J): knowledge_document_passage was
-- created without explicit table grants, so Supabase default
-- privileges left anon/authenticated with broad privileges on it
-- (including TRUNCATE, which RLS does not gate). RLS policies still
-- scoped row visibility, but the Data API roles should hold no
-- privilege at all on the corpus table: runtime reads go through
-- tradeos_app (SELECT only; provision-app-role.sql already revokes
-- its DML), ingestion through the importer role. Revoke everything
-- from PUBLIC/anon/authenticated; grant SELECT to tradeos_app when
-- present. Grant-only, reversible by re-granting. Applies staging
-- first under the standing migration flow; production application
-- remains behind the founder's environment approval.

DO $migration$
DECLARE
  role_name text;
BEGIN
  IF to_regclass('public.knowledge_document_passage') IS NULL THEN
    RAISE EXCEPTION 'knowledge grants hardening: knowledge_document_passage is missing';
  END IF;
  REVOKE ALL PRIVILEGES ON TABLE public.knowledge_document_passage FROM PUBLIC;
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON TABLE public.knowledge_document_passage FROM %I',
        role_name
      );
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tradeos_app') THEN
    GRANT SELECT ON TABLE public.knowledge_document_passage TO tradeos_app;
  END IF;
END
$migration$;
