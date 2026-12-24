-- Durable Athena multi-turn conversations (dark behind
-- ATHENA_CONVERSATIONS_ENABLED; design:
-- docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md).
-- Additive only: two new tables, no existing row touched.
--
-- RLS posture: FORCE ROW LEVEL SECURITY on both tables. A conversation is
-- private to its author inside the org: every policy binds org_id AND
-- user_id to the request session (current_app_org_id/current_app_user_id),
-- so another member of the same org, a foreign org, portal, and anon all
-- see nothing. DELETE is allowed for the author (S048 delete-on-request,
-- turns cascade). Retention purge runs as a background session scoped per
-- conversation owner (no broad delete policy for app roles).
-- A guard trigger proves each turn's org/user match its conversation
-- (PostgreSQL foreign-key checks bypass RLS).

CREATE TABLE IF NOT EXISTS public.athena_conversations (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text CONSTRAINT athena_conversations_title_check
    CHECK (title IS NULL OR char_length(title) <= 120),
  status text NOT NULL DEFAULT 'active' CONSTRAINT athena_conversations_status_check
    CHECK (status IN ('active', 'archived')),
  selected_scope_json jsonb,
  turn_count integer NOT NULL DEFAULT 0 CONSTRAINT athena_conversations_turn_count_check
    CHECK (turn_count >= 0),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  retention_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT athena_conversations_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS athena_conversations_org_user_activity_idx
  ON public.athena_conversations (org_id, user_id, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS athena_conversations_retention_idx
  ON public.athena_conversations (retention_expires_at);

CREATE TABLE IF NOT EXISTS public.athena_conversation_turns (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.athena_conversations(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role text NOT NULL CONSTRAINT athena_conversation_turns_role_check
    CHECK (role IN ('user', 'athena')),
  channel text NOT NULL DEFAULT 'text' CONSTRAINT athena_conversation_turns_channel_check
    CHECK (channel IN ('text', 'voice', 'photo')),
  text text NOT NULL CONSTRAINT athena_conversation_turns_text_check
    CHECK (char_length(text) BETWEEN 1 AND 8000),
  -- Stored-photo reference only (bucket + path, #870 rule): the service
  -- rejects URLs before write; attachment_json never holds inline bytes.
  attachment_json jsonb,
  -- Dictation provenance (source/locale/confidence); never audio.
  dictation_json jsonb,
  client_turn_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT athena_conversation_turns_pkey PRIMARY KEY (id),
  CONSTRAINT athena_conversation_turns_client_turn_key UNIQUE (conversation_id, client_turn_id)
);
CREATE INDEX IF NOT EXISTS athena_conversation_turns_conversation_idx
  ON public.athena_conversation_turns (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS athena_conversation_turns_org_user_idx
  ON public.athena_conversation_turns (org_id, user_id, created_at);

ALTER TABLE public.athena_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.athena_conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.athena_conversation_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.athena_conversation_turns FORCE ROW LEVEL SECURITY;

CREATE POLICY athena_conversations_select_policy ON public.athena_conversations
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND user_id = (SELECT public.current_app_user_id())
);
CREATE POLICY athena_conversations_insert_policy ON public.athena_conversations
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND user_id = (SELECT public.current_app_user_id())
);
CREATE POLICY athena_conversations_update_policy ON public.athena_conversations
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND user_id = (SELECT public.current_app_user_id())
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND user_id = (SELECT public.current_app_user_id())
);
-- Author delete is the S048 delete-on-request path.
CREATE POLICY athena_conversations_delete_policy ON public.athena_conversations
FOR DELETE USING (
  org_id = (SELECT public.current_app_org_id())
  AND user_id = (SELECT public.current_app_user_id())
);

CREATE POLICY athena_conversation_turns_select_policy ON public.athena_conversation_turns
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND user_id = (SELECT public.current_app_user_id())
);
CREATE POLICY athena_conversation_turns_insert_policy ON public.athena_conversation_turns
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND user_id = (SELECT public.current_app_user_id())
);
-- Deliberately no UPDATE policy: turns are immutable once appended.
-- DELETE is author-scoped for explicit cleanup; conversation cascade
-- (author delete / retention purge of the parent) removes the rest.
CREATE POLICY athena_conversation_turns_delete_policy ON public.athena_conversation_turns
FOR DELETE USING (
  org_id = (SELECT public.current_app_org_id())
  AND user_id = (SELECT public.current_app_user_id())
);

REVOKE ALL ON public.athena_conversations FROM PUBLIC;
REVOKE ALL ON public.athena_conversation_turns FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.athena_conversations FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON public.athena_conversation_turns FROM %I', role_name);
    END IF;
  END LOOP;
END;
$roles$;

-- Turn org/user must match the parent conversation (FK checks bypass RLS,
-- so conversation_id alone cannot prove ownership).
CREATE OR REPLACE FUNCTION public.athena_conversation_turn_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.athena_conversations
    WHERE id = NEW.conversation_id AND org_id = NEW.org_id AND user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'conversation turn must belong to a conversation of the same organization and user'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.athena_conversation_turn_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS athena_conversation_turn_guard_trigger
  ON public.athena_conversation_turns;
CREATE TRIGGER athena_conversation_turn_guard_trigger
  BEFORE INSERT ON public.athena_conversation_turns
  FOR EACH ROW EXECUTE FUNCTION public.athena_conversation_turn_guard();
