-- Issue #927 P1: close the switchable-GUC privilege boundary on the Resend
-- delivery journal (email_delivery_messages / email_delivery_events).
--
-- Before this migration, migration 20261105220000 based permissive
-- cross-tenant SELECT/INSERT/UPDATE policies on the transaction-local
-- app.resend_webhook flag. Any session running as the application role
-- (tradeos_app) could set_config('app.resend_webhook', 'true', true) and
-- gain journal reads/writes outside its tenant: the flag proved nothing
-- about the caller, because the caller sets it.
--
-- Fix, following the email-outbox precedent (migration
-- 20261219160000_add_email_outbox): all journal writes move behind two
-- narrow tradeos_private SECURITY DEFINER functions with search_path
-- pinned, arguments validated (including event-type/status/suppression
-- consistency, so the functions cannot be used to write a state the
-- verified-event processor would never produce), and EXECUTE revoked
-- from PUBLIC. The application role receives EXECUTE only through the
-- reviewed provisioning script (app/scripts/sql/provision-app-role.sql).
-- Direct writes stay denied by forced RLS: no INSERT/UPDATE/DELETE
-- policy remains on either table, while SELECT stays granted for
-- org-scoped tenant reads. The five GUC webhook policies and
-- public.current_app_resend_webhook() are dropped: nothing else
-- references the helper (the portal-session restrictive policies from
-- 20261219060000 key only on current_app_role() and stay in force, so
-- portal sessions remain denied journal reads).
--
-- What does not change:
--   * Tenant reads stay org-scoped (email_delivery_*_select_policy);
--     NULL-org password-reset/security-notice rows stay invisible to
--     every tenant session.
--   * tradeos_private.complete_email_outbox keeps inserting the journal
--     correlation row inside its own SECURITY DEFINER body in the same
--     transaction as outbox completion. It never depended on the GUC
--     policies (it sets no flag); it runs as the function owner, exactly
--     like the two functions below.
--   * No table, column, constraint, or row is altered. Inbox rows stay
--     append-only and journal rows keep having no DELETE policy.
--   * No webhook is registered or activated by this migration;
--     production webhook activation remains a separate approval.
--
-- Rollout coupling: the store (app/db/resendDeliveryJournalStore.ts)
-- calls these functions, so this migration must be applied before or
-- with the code that calls them, and the old GUC-setting store must not
-- run against a database where this migration has applied (its writes
-- would be denied). Outbound journal recording is best-effort and the
-- webhook route answers a retryable 503 on store failure, so a brief
-- mismatch degrades safely rather than acknowledging unrecorded events.

CREATE SCHEMA IF NOT EXISTS tradeos_private;
REVOKE ALL ON SCHEMA tradeos_private FROM PUBLIC;

-- Record one outbound send in the journal. Idempotent on
-- provider_message_id: a re-record never overwrites kind or org
-- attribution and returns false. Returns true only when a row was
-- created. Kind allowlist mirrors OUTBOUND_EMAIL_KINDS in
-- app/modules/email/deliveryJournal.ts and the table check constraint
-- as extended by 20261224010000 / 20261224020000.
CREATE OR REPLACE FUNCTION tradeos_private.record_email_delivery_outbound(
  p_provider_message_id text,
  p_org_id uuid,
  p_kind text,
  p_recipient_digest text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_inserted integer;
BEGIN
  IF p_provider_message_id IS NULL
     OR char_length(p_provider_message_id) NOT BETWEEN 1 AND 256
     OR p_kind NOT IN ('password_reset', 'team_invite', 'customer_portal_access',
                       'invoice_sent', 'proposal_sent', 'security_notice')
     OR (p_recipient_digest IS NOT NULL AND p_recipient_digest !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'Invalid email delivery outbound arguments' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.email_delivery_messages (
    provider_message_id, org_id, kind, recipient_digest, status
  ) VALUES (
    p_provider_message_id, p_org_id, p_kind, p_recipient_digest, 'sent'
  )
  ON CONFLICT (provider_message_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted = 1;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.record_email_delivery_outbound(text, uuid, text, text) FROM PUBLIC;

-- Process one already-verified Resend delivery event atomically: insert
-- the inbox row (duplicate svix-id is a no-op that reports the original
-- row's attribution) and, for a new event naming a known journal row,
-- apply the delivery-state change. Org attribution is resolved here,
-- inside the database, from the journal row matched by
-- provider_message_id — never from caller-supplied or payload-supplied
-- org claims. Status only advances when no later known delivery event
-- is already recorded, using provider occurrence time
-- (metadata.createdAt) rather than callback arrival time; the
-- suppression-candidate flag is sticky (OR) even for an older bounce.
-- Unknown event types are recorded in the inbox and change no delivery
-- state, but still report whether the message is known.
--
-- Argument validation mirrors app/modules/email/deliveryJournal.ts so a
-- direct caller cannot write a state the processor would never produce:
-- metadata is the allowlisted {eventType, createdAt, bounceType?} shape
-- only, next status must equal the status the event type maps to, and
-- the suppression flag must equal the hard-bounce/complaint rule.
CREATE OR REPLACE FUNCTION tradeos_private.process_resend_delivery_event(
  p_svix_id text,
  p_event_type text,
  p_provider_message_id text,
  p_payload_digest text,
  p_metadata jsonb,
  p_next_status text,
  p_mark_suppression_candidate boolean
) RETURNS TABLE (
  is_duplicate boolean,
  is_matched boolean,
  result_org_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_created_at timestamptz;
  v_expected_status text;
  v_expected_suppression boolean;
  v_inserted integer;
  v_inserted_org_id uuid;
  v_existing_provider_message_id text;
  v_existing_org_id uuid;
  v_updated integer;
BEGIN
  IF p_svix_id IS NULL OR char_length(p_svix_id) NOT BETWEEN 1 AND 256
     OR p_svix_id !~ '^[!-~]+$'
     OR p_event_type IS NULL OR p_event_type !~ '^[a-z][a-z._-]{0,63}$'
     OR (p_provider_message_id IS NOT NULL
         AND char_length(p_provider_message_id) NOT BETWEEN 1 AND 256)
     OR p_payload_digest IS NULL OR p_payload_digest !~ '^[0-9a-f]{64}$'
     OR p_metadata IS NULL OR pg_catalog.jsonb_typeof(p_metadata) <> 'object'
     OR pg_catalog.octet_length(p_metadata::text) > 1024
     OR p_mark_suppression_candidate IS NULL THEN
    RAISE EXCEPTION 'Invalid resend delivery event arguments' USING ERRCODE = '22023';
  END IF;
  -- Allowlisted metadata keys only, and the stored eventType must be the
  -- event being processed (no payload fields ride along).
  IF EXISTS (
       SELECT 1 FROM pg_catalog.jsonb_object_keys(p_metadata) AS metadata_key
       WHERE metadata_key NOT IN ('eventType', 'createdAt', 'bounceType')
     )
     OR p_metadata ->> 'eventType' IS DISTINCT FROM p_event_type
     OR p_metadata ->> 'createdAt' IS NULL
     OR (p_metadata ? 'bounceType'
         AND (p_event_type <> 'email.bounced'
              OR p_metadata ->> 'bounceType' NOT IN ('Permanent', 'Transient', 'Undetermined'))) THEN
    RAISE EXCEPTION 'Invalid resend delivery event metadata' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_created_at := (p_metadata ->> 'createdAt')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Invalid resend delivery event createdAt' USING ERRCODE = '22023';
  END;
  v_expected_status := CASE p_event_type
    WHEN 'email.sent' THEN 'sent'
    WHEN 'email.delivered' THEN 'delivered'
    WHEN 'email.delivery_delayed' THEN 'delayed'
    WHEN 'email.failed' THEN 'failed'
    WHEN 'email.bounced' THEN 'bounced'
    WHEN 'email.complained' THEN 'complained'
    WHEN 'email.suppressed' THEN 'suppressed'
    ELSE NULL
  END;
  v_expected_suppression := COALESCE(
    p_event_type = 'email.complained'
    OR (p_event_type = 'email.bounced' AND p_metadata ->> 'bounceType' = 'Permanent'),
    false);
  IF p_next_status IS DISTINCT FROM v_expected_status
     OR p_mark_suppression_candidate IS DISTINCT FROM v_expected_suppression THEN
    RAISE EXCEPTION 'Inconsistent resend delivery event outcome' USING ERRCODE = '22023';
  END IF;

  -- Serialize known-message callbacks before inserting their inbox rows.
  -- A later transaction then sees the earlier committed event when
  -- choosing the current status, regardless of arrival order.
  IF p_provider_message_id IS NOT NULL THEN
    PERFORM 1
    FROM public.email_delivery_messages AS journal
    WHERE journal.provider_message_id = p_provider_message_id
    FOR UPDATE;
  END IF;

  INSERT INTO public.email_delivery_events (
    svix_id, event_type, provider_message_id, org_id, payload_digest, metadata
  ) VALUES (
    p_svix_id,
    p_event_type,
    p_provider_message_id,
    (
      SELECT journal.org_id
      FROM public.email_delivery_messages AS journal
      WHERE journal.provider_message_id = p_provider_message_id
    ),
    p_payload_digest,
    p_metadata
  )
  ON CONFLICT (svix_id) DO NOTHING
  RETURNING org_id INTO v_inserted_org_id;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 0 THEN
    SELECT inbox.provider_message_id, inbox.org_id
    INTO v_existing_provider_message_id, v_existing_org_id
    FROM public.email_delivery_events AS inbox
    WHERE inbox.svix_id = p_svix_id;
    RETURN QUERY SELECT true, v_existing_provider_message_id IS NOT NULL, v_existing_org_id;
    RETURN;
  END IF;

  is_matched := false;
  IF p_provider_message_id IS NOT NULL THEN
    IF p_next_status IS NOT NULL THEN
      UPDATE public.email_delivery_messages AS journal
      SET status = CASE WHEN NOT EXISTS (
            SELECT 1 FROM public.email_delivery_events AS inbox
            WHERE inbox.provider_message_id = p_provider_message_id
              AND inbox.event_type IN (
                'email.sent', 'email.delivered', 'email.delivery_delayed',
                'email.failed', 'email.bounced', 'email.complained',
                'email.suppressed'
              )
              AND (inbox.metadata ->> 'createdAt')::timestamptz > v_created_at
          ) THEN p_next_status ELSE journal.status END,
          suppression_candidate = journal.suppression_candidate OR p_mark_suppression_candidate,
          updated_at = now()
      WHERE journal.provider_message_id = p_provider_message_id;
      GET DIAGNOSTICS v_updated = ROW_COUNT;
      is_matched := v_updated = 1;
    ELSE
      -- Unknown event type: the inbox row is the audit trail; no
      -- delivery state changes, but still report whether the message
      -- is known.
      SELECT EXISTS (
        SELECT 1 FROM public.email_delivery_messages AS journal
        WHERE journal.provider_message_id = p_provider_message_id
      ) INTO is_matched;
    END IF;
  END IF;
  RETURN QUERY SELECT false, is_matched, v_inserted_org_id;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.process_resend_delivery_event(text, text, text, text, jsonb, text, boolean) FROM PUBLIC;

-- Drop the switchable-GUC boundary. Setting app.resend_webhook now
-- gains a session nothing: the only remaining permissive policies are
-- the org-scoped tenant SELECT policies, and the portal restrictive
-- SELECT policies from 20261219060000 stay in force.
DROP POLICY IF EXISTS email_delivery_messages_webhook_select_policy ON public.email_delivery_messages;
DROP POLICY IF EXISTS email_delivery_messages_webhook_insert_policy ON public.email_delivery_messages;
DROP POLICY IF EXISTS email_delivery_messages_webhook_update_policy ON public.email_delivery_messages;
DROP POLICY IF EXISTS email_delivery_events_webhook_select_policy ON public.email_delivery_events;
DROP POLICY IF EXISTS email_delivery_events_webhook_insert_policy ON public.email_delivery_events;
DROP FUNCTION IF EXISTS public.current_app_resend_webhook();

-- No direct table access for PUBLIC or the Supabase Data API roles.
-- Tenant reads run as the application role under the org-scoped SELECT
-- policies; writes run only inside the SECURITY DEFINER functions
-- above (and complete_email_outbox).
REVOKE ALL ON public.email_delivery_messages FROM PUBLIC;
REVOKE ALL ON public.email_delivery_events FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.email_delivery_messages FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON public.email_delivery_events FROM %I', role_name);
    END IF;
  END LOOP;
END;
$roles$;
