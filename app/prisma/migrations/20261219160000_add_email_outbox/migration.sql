-- S074: durable authentication and portal email delivery (transactional
-- outbox). Additive only: one new table plus five narrow SECURITY DEFINER
-- dispatch functions. No existing table is altered.
--
-- Bearer-material contract (founder decision 2026-12-18): the delivery
-- payload (recipient, raw token, expiry, invite role) is sealed with
-- AES-256-GCM under the dedicated EMAIL_OUTBOX_SEALING_KEY before insert;
-- only ciphertext (sealed_payload) and the sealing key's identifier
-- (seal_key_id, for rotation) are stored. No plaintext token, action link,
-- or recipient address is retained at rest: recipient_digest is a SHA-256
-- hex digest only. The sealed payload is wiped on completion and on
-- dead-letter, so bearer material is not retained beyond delivery need.
-- dedupe_key is unique and equals the provider Idempotency-Key derived
-- from the token digest at issuance; every retry re-sends the sealed
-- original under that same key. No token is ever re-issued by dispatch
-- (re-issuing would revoke the portal link already returned to staff, and
-- would change the provider request identity so an ambiguous result could
-- not be reconciled).
--
-- Password-reset rows are user-wide by design: org_id is NULL and user_id
-- names the account; a tenant is never guessed. Invite and portal rows
-- carry the known org_id and no user_id. The kind/org/user check enforces
-- exactly that shape.
--
-- Access boundary: FORCE ROW LEVEL SECURITY with an INSERT-only policy
-- tied to the issuance session (org match for invite/portal; user match
-- under the existing login-lookup flag for password reset). There is no
-- SELECT, UPDATE, or DELETE policy, so no tenant session can read sealed
-- payloads or mutate delivery state. Dispatch transitions run only
-- through the tradeos_private SECURITY DEFINER functions below (claim /
-- complete / fail), following the supplier-cron rate-limit precedent:
-- search_path pinned, arguments validated, EXECUTE revoked from PUBLIC
-- and granted to the application role only by the reviewed provisioning
-- script. There is deliberately no switchable GUC widening writes on this
-- table; that pattern is issue #927's open P1 disposition and is not
-- inherited here. complete_email_outbox writes the #927 journal row
-- (email_delivery_messages) in the same transaction as outbox completion,
-- so provider correlation is part of completion, not best-effort.
--
-- Retry contract (S038): five attempts maximum, deterministic exponential
-- backoff computed by the dispatcher, terminal dead_letter state with a
-- bounded failure code. A claim lease lets a later dispatcher recover a
-- row whose dispatcher died mid-send; the stable Idempotency-Key makes
-- that recovery send a provider replay, not a second email. The sealed
-- payload also freezes the exact provider request representation (sender,
-- action-link base, template mode, rendered body) so retries are
-- byte-identical even if configuration changes after an ambiguous result.
-- first_attempt_at records the first potentially-accepted attempt; the
-- provider retains Idempotency-Keys for 24 hours, so the dispatcher
-- dead-letters (idempotency_window_expired, payload wiped, no re-issue)
-- rather than automatically resending outside that window. A dispatcher
-- whose claim lease cannot cover another send releases unstarted rows
-- back to pending with the attempt unburned (release_email_outbox).

CREATE TABLE IF NOT EXISTS public.email_outbox (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CONSTRAINT email_outbox_kind_check CHECK (kind IN ('password_reset', 'team_invite', 'customer_portal_access')),
  org_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  dedupe_key text NOT NULL CONSTRAINT email_outbox_dedupe_key_check CHECK (char_length(dedupe_key) BETWEEN 1 AND 256),
  provider_idempotency_key text NOT NULL CONSTRAINT email_outbox_provider_idempotency_key_check CHECK (char_length(provider_idempotency_key) BETWEEN 1 AND 256),
  recipient_digest text NOT NULL CONSTRAINT email_outbox_recipient_digest_check CHECK (recipient_digest ~ '^[0-9a-f]{64}$'),
  sealed_payload text CONSTRAINT email_outbox_sealed_payload_check CHECK (sealed_payload IS NULL OR char_length(sealed_payload) BETWEEN 1 AND 16384),
  seal_key_id text NOT NULL CONSTRAINT email_outbox_seal_key_id_check CHECK (seal_key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  status text NOT NULL DEFAULT 'pending' CONSTRAINT email_outbox_status_check CHECK (status IN ('pending', 'sending', 'sent', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0 CONSTRAINT email_outbox_attempts_check CHECK (attempts BETWEEN 0 AND 5),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  claimed_at timestamptz,
  claim_token uuid,
  provider_message_id text CONSTRAINT email_outbox_provider_message_id_check CHECK (provider_message_id IS NULL OR char_length(provider_message_id) BETWEEN 1 AND 256),
  last_failure_code text CONSTRAINT email_outbox_last_failure_code_check CHECK (last_failure_code IS NULL OR last_failure_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_outbox_pkey PRIMARY KEY (id),
  CONSTRAINT email_outbox_dedupe_key_key UNIQUE (dedupe_key),
  CONSTRAINT email_outbox_kind_scope_check CHECK (
    (kind = 'password_reset' AND org_id IS NULL AND user_id IS NOT NULL)
    OR (kind IN ('team_invite', 'customer_portal_access') AND org_id IS NOT NULL AND user_id IS NULL)
  ),
  CONSTRAINT email_outbox_sealed_payload_state_check CHECK (
    (status IN ('pending', 'sending') AND sealed_payload IS NOT NULL)
    OR (status IN ('sent', 'dead_letter') AND sealed_payload IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS email_outbox_due_idx
  ON public.email_outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS email_outbox_org_created_idx
  ON public.email_outbox (org_id, created_at DESC);

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_outbox FORCE ROW LEVEL SECURITY;

-- Enqueue only, inside the issuance transaction. Invite/portal rows must
-- belong to the session's own org and never come from a portal-customer
-- session; password-reset rows must name the session's own user under the
-- login-lookup flag and carry no org. No SELECT/UPDATE/DELETE policy:
-- delivery state and sealed payloads are unreachable from tenant sessions.
CREATE POLICY email_outbox_insert_policy ON public.email_outbox
FOR INSERT WITH CHECK (
  (
    kind IN ('team_invite', 'customer_portal_access')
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

REVOKE ALL ON public.email_outbox FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.email_outbox FROM %I', role_name);
    END IF;
  END LOOP;
END;
$roles$;

CREATE SCHEMA IF NOT EXISTS tradeos_private;
REVOKE ALL ON SCHEMA tradeos_private FROM PUBLIC;

-- Claim due rows for one dispatcher pass. Attempts increment at claim so a
-- dispatcher that dies mid-send still counts against the bound; a sending
-- row whose lease (5 minutes) expired is claimable again under the same
-- provider Idempotency-Key. Rows at the attempt bound are never claimed;
-- a sending row already at the bound whose lease expired (dispatcher died
-- during its final attempt) is dead-lettered by the sweep below so the
-- sealed payload is wiped instead of stuck in 'sending' forever.
CREATE OR REPLACE FUNCTION tradeos_private.claim_email_outbox(
  p_limit integer,
  p_claim_token uuid,
  p_only_id uuid
) RETURNS TABLE (
  id uuid,
  kind text,
  org_id uuid,
  dedupe_key text,
  provider_idempotency_key text,
  recipient_digest text,
  sealed_payload text,
  seal_key_id text,
  attempts integer,
  claimed_at timestamptz,
  first_attempt_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 OR p_claim_token IS NULL THEN
    RAISE EXCEPTION 'Invalid email outbox claim arguments' USING ERRCODE = '22023';
  END IF;
  -- Recovery sweep: terminalize final-attempt claims whose dispatcher died
  -- before completing or recording failure. Runs on every dispatcher pass
  -- (including targeted ones) so no row stays 'sending' past its lease.
  UPDATE public.email_outbox AS expired
  SET status = 'dead_letter',
      sealed_payload = NULL,
      last_failure_code = 'claim_lease_expired',
      claimed_at = NULL,
      claim_token = NULL,
      updated_at = now()
  WHERE expired.status = 'sending'
    AND expired.attempts >= 5
    AND expired.claimed_at < now() - interval '5 minutes';
  RETURN QUERY
  UPDATE public.email_outbox AS outbox
  SET status = 'sending',
      attempts = outbox.attempts + 1,
      first_attempt_at = COALESCE(outbox.first_attempt_at, now()),
      claimed_at = now(),
      claim_token = p_claim_token,
      updated_at = now()
  WHERE outbox.id IN (
    SELECT candidate.id
    FROM public.email_outbox AS candidate
    WHERE candidate.attempts < 5
      AND (p_only_id IS NULL OR candidate.id = p_only_id)
      AND (
        (candidate.status = 'pending' AND candidate.next_attempt_at <= now())
        OR (candidate.status = 'sending' AND candidate.claimed_at < now() - interval '5 minutes')
      )
    ORDER BY candidate.next_attempt_at ASC, candidate.created_at ASC
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  RETURNING outbox.id, outbox.kind, outbox.org_id, outbox.dedupe_key,
            outbox.provider_idempotency_key, outbox.recipient_digest,
            outbox.sealed_payload, outbox.seal_key_id, outbox.attempts,
            outbox.claimed_at, outbox.first_attempt_at;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.claim_email_outbox(integer, uuid, uuid) FROM PUBLIC;

-- Complete a claimed row and record #927 provider correlation atomically.
-- The sealed payload is wiped; only the provider message id, kind, org
-- attribution, and recipient digest remain. Returns false when the claim
-- is no longer owned by the caller (lease lost to a duplicate dispatcher).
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
     OR p_kind NOT IN ('password_reset', 'team_invite', 'customer_portal_access')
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

-- Record a bounded failure: retry as pending with the dispatcher's
-- deterministic next attempt, or dead-letter (terminal, sealed payload
-- wiped) when the failure is not retryable or the attempt bound is hit.
CREATE OR REPLACE FUNCTION tradeos_private.fail_email_outbox(
  p_id uuid,
  p_claim_token uuid,
  p_failure_code text,
  p_retryable boolean,
  p_next_attempt_at timestamptz
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_status text;
BEGIN
  IF p_id IS NULL OR p_claim_token IS NULL
     OR p_failure_code IS NULL OR p_failure_code !~ '^[a-z][a-z0-9_]{0,63}$'
     OR p_retryable IS NULL OR p_next_attempt_at IS NULL THEN
    RAISE EXCEPTION 'Invalid email outbox failure arguments' USING ERRCODE = '22023';
  END IF;
  UPDATE public.email_outbox
  SET status = CASE WHEN p_retryable AND attempts < 5 THEN 'pending' ELSE 'dead_letter' END,
      sealed_payload = CASE WHEN p_retryable AND attempts < 5 THEN sealed_payload ELSE NULL END,
      next_attempt_at = p_next_attempt_at,
      last_failure_code = p_failure_code,
      claimed_at = NULL,
      claim_token = NULL,
      updated_at = now()
  WHERE id = p_id AND status = 'sending' AND claim_token = p_claim_token
  RETURNING status INTO v_status;
  IF v_status IS NULL THEN
    RETURN 'not_claimed';
  END IF;
  RETURN v_status;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.fail_email_outbox(uuid, uuid, text, boolean, timestamptz) FROM PUBLIC;

-- Release an unstarted claimed row back to pending without burning its
-- attempt: the dispatcher stops starting sends when the remaining claim
-- lease cannot cover another provider send, and the row must stay
-- claimable by the next dispatch rather than failed or dead-lettered for
-- dispatcher pacing. A first claim that never sent also clears
-- first_attempt_at (no provider contact happened, so no idempotency
-- window has started); a released retry keeps the original window.
CREATE OR REPLACE FUNCTION tradeos_private.release_email_outbox(
  p_id uuid,
  p_claim_token uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF p_id IS NULL OR p_claim_token IS NULL THEN
    RAISE EXCEPTION 'Invalid email outbox release arguments' USING ERRCODE = '22023';
  END IF;
  UPDATE public.email_outbox
  SET status = 'pending',
      attempts = GREATEST(attempts - 1, 0),
      first_attempt_at = CASE WHEN attempts <= 1 THEN NULL ELSE first_attempt_at END,
      next_attempt_at = now(),
      claimed_at = NULL,
      claim_token = NULL,
      updated_at = now()
  WHERE id = p_id AND status = 'sending' AND claim_token = p_claim_token;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.release_email_outbox(uuid, uuid) FROM PUBLIC;

-- Persist a re-sealed payload for a claimed row before its first send.
-- Used when provider configuration was incomplete at enqueue: the
-- dispatcher freezes the exact provider request representation into the
-- sealed payload and stores it here, so every retry re-sends that
-- representation byte-identically. Only the claiming dispatcher may
-- update, and only while the row is still sending under its claim.
CREATE OR REPLACE FUNCTION tradeos_private.update_email_outbox_sealed_payload(
  p_id uuid,
  p_claim_token uuid,
  p_sealed_payload text,
  p_seal_key_id text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF p_id IS NULL OR p_claim_token IS NULL
     OR p_sealed_payload IS NULL OR char_length(p_sealed_payload) NOT BETWEEN 1 AND 16384
     OR p_seal_key_id IS NULL OR p_seal_key_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' THEN
    RAISE EXCEPTION 'Invalid email outbox sealed payload arguments' USING ERRCODE = '22023';
  END IF;
  UPDATE public.email_outbox
  SET sealed_payload = p_sealed_payload,
      seal_key_id = p_seal_key_id,
      updated_at = now()
  WHERE id = p_id AND status = 'sending' AND claim_token = p_claim_token;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.update_email_outbox_sealed_payload(uuid, uuid, text, text) FROM PUBLIC;
