-- Lane 1 (2026-12-23): real email delivery for invoice/proposal send.
--
-- Extends the S074 durable outbox with two document kinds
-- ('invoice_sent', 'proposal_sent'). Document payloads carry a sealed
-- document summary (company, project, pre-formatted total, D2 label,
-- capped lines) instead of bearer material: no token, no expiry, no
-- portal link. Everything else inherits S074 unchanged — AES-256-GCM
-- sealing under EMAIL_OUTBOX_SEALING_KEY, recipient digest only at rest,
-- frozen provider request, stable provider Idempotency-Key per send
-- transition, five-attempt bound, payload wiped on completion/dead-letter.
--
-- Scope shape matches invite/portal: org_id required, user_id NULL.
-- The INSERT policy admits document kinds only for the session's own org
-- and never from a portal-customer session, so a tenant can queue document
-- email only for itself. complete_email_outbox accepts the new kinds so
-- the #927 delivery journal correlates document mail like bearer mail.
-- Additive constraint/policy/function replacement only; no table or data
-- is altered and existing rows keep validating.

ALTER TABLE public.email_outbox
  DROP CONSTRAINT email_outbox_kind_check,
  ADD CONSTRAINT email_outbox_kind_check CHECK (
    kind IN ('password_reset', 'team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')
  ),
  DROP CONSTRAINT email_outbox_kind_scope_check,
  ADD CONSTRAINT email_outbox_kind_scope_check CHECK (
    (kind = 'password_reset' AND org_id IS NULL AND user_id IS NOT NULL)
    OR (kind IN ('team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')
        AND org_id IS NOT NULL AND user_id IS NULL)
  );

ALTER TABLE public.email_delivery_messages
  DROP CONSTRAINT email_delivery_messages_kind_check,
  ADD CONSTRAINT email_delivery_messages_kind_check CHECK (
    kind IN ('password_reset', 'team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')
  );

DROP POLICY email_outbox_insert_policy ON public.email_outbox;
CREATE POLICY email_outbox_insert_policy ON public.email_outbox
FOR INSERT WITH CHECK (
  (
    kind IN ('team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')
    AND org_id IS NOT NULL
    AND org_id = (SELECT public.current_app_org_id())
    AND (SELECT public.current_app_role()) <> 'portal_customer'
  )
  OR (
    kind = 'password_reset'
    AND org_id IS NULL
    AND user_id IS NOT NULL
    AND user_id = (SELECT public.current_app_user_id())
    AND public.current_app_login_lookup()
  )
);

-- Same body as 20261219160000 with the kind allowlist extended.
CREATE OR REPLACE FUNCTION tradeos_private.complete_email_outbox(
  p_id uuid,
  p_claim_token uuid,
  p_provider_message_id text,
  p_kind text,
  p_org_id uuid,
  p_recipient_digest text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF p_id IS NULL OR p_claim_token IS NULL
     OR p_kind NOT IN ('password_reset', 'team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')
     OR (p_provider_message_id IS NOT NULL AND char_length(p_provider_message_id) NOT BETWEEN 1 AND 256)
     OR p_recipient_digest IS NULL OR p_recipient_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid email outbox completion arguments' USING ERRCODE = '22023';
  END IF;
  UPDATE public.email_outbox
  SET status = 'sent',
      sealed_payload = NULL,
      provider_message_id = p_provider_message_id,
      sent_at = now(),
      claimed_at = NULL,
      claim_token = NULL,
      updated_at = now()
  WHERE id = p_id AND status = 'sending' AND claim_token = p_claim_token;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RETURN false;
  END IF;
  IF p_provider_message_id IS NOT NULL THEN
    INSERT INTO public.email_delivery_messages (
      provider_message_id, org_id, kind, recipient_digest, status
    ) VALUES (
      p_provider_message_id, p_org_id, p_kind, p_recipient_digest, 'sent'
    )
    ON CONFLICT (provider_message_id) DO NOTHING;
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.complete_email_outbox(uuid, uuid, text, text, uuid, text) FROM PUBLIC;

-- S077 operator controls see and can make-due document rows too (same
-- bodies as 20261223120000, kind allowlist extended; org filter and
-- redacted column list unchanged, terminal rows still never resent).
CREATE OR REPLACE FUNCTION tradeos_private.list_email_outbox_for_operator(
  p_org_id uuid,
  p_status text,
  p_limit integer,
  p_offset integer
) RETURNS TABLE (
  id uuid,
  kind text,
  status text,
  attempts integer,
  next_attempt_at timestamptz,
  first_attempt_at timestamptz,
  last_failure_code text,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_org_id IS NULL
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 200
     OR p_offset IS NULL OR p_offset < 0 OR p_offset > 100000
     OR (p_status IS NOT NULL AND p_status NOT IN ('pending', 'sending', 'sent', 'dead_letter')) THEN
    RAISE EXCEPTION 'Invalid email outbox operator list arguments' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT outbox.id, outbox.kind, outbox.status, outbox.attempts,
         outbox.next_attempt_at, outbox.first_attempt_at,
         outbox.last_failure_code, outbox.provider_message_id,
         outbox.sent_at, outbox.created_at, outbox.updated_at
  FROM public.email_outbox AS outbox
  WHERE outbox.org_id = p_org_id
    AND outbox.kind IN ('team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')
    AND (p_status IS NULL OR outbox.status = p_status)
  ORDER BY outbox.created_at DESC, outbox.id DESC
  LIMIT p_limit OFFSET p_offset;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.list_email_outbox_for_operator(uuid, text, integer, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION tradeos_private.get_email_outbox_for_operator(
  p_org_id uuid,
  p_id uuid
) RETURNS TABLE (
  id uuid,
  kind text,
  status text,
  attempts integer,
  next_attempt_at timestamptz,
  first_attempt_at timestamptz,
  last_failure_code text,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_org_id IS NULL OR p_id IS NULL THEN
    RAISE EXCEPTION 'Invalid email outbox operator get arguments' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT outbox.id, outbox.kind, outbox.status, outbox.attempts,
         outbox.next_attempt_at, outbox.first_attempt_at,
         outbox.last_failure_code, outbox.provider_message_id,
         outbox.sent_at, outbox.created_at, outbox.updated_at
  FROM public.email_outbox AS outbox
  WHERE outbox.id = p_id
    AND outbox.org_id = p_org_id
    AND outbox.kind IN ('team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent');
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.get_email_outbox_for_operator(uuid, uuid) FROM PUBLIC;

-- Operator dispatch-now: make a pending org row due immediately so the
-- existing targeted claim seam (claim_email_outbox onlyId) can claim it
-- under the same claim/idempotency guards. Terminal rows (sent/dead_letter)
-- and in-flight rows (sending) are never touched: returns false, so a
-- terminal row can never be resent through this path. Attempts are not
-- reset and the provider Idempotency-Key is unchanged.
CREATE OR REPLACE FUNCTION tradeos_private.make_email_outbox_due_for_operator(
  p_org_id uuid,
  p_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF p_org_id IS NULL OR p_id IS NULL THEN
    RAISE EXCEPTION 'Invalid email outbox operator make-due arguments' USING ERRCODE = '22023';
  END IF;
  UPDATE public.email_outbox
  SET next_attempt_at = now(),
      updated_at = now()
  WHERE id = p_id
    AND org_id = p_org_id
    AND kind IN ('team_invite', 'customer_portal_access', 'invoice_sent', 'proposal_sent')
    AND status = 'pending'
    AND attempts < 5;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.make_email_outbox_due_for_operator(uuid, uuid) FROM PUBLIC;
