# Athena voice/photo transport + durable multi-turn — design and slice state

Date: 2026-12-23. Status: dark-flagged slices implemented locally in this
PR; nothing enabled in any environment; no staging proof yet (signed-in
proof needs Billy watching — shape below).

## What already existed on main (verified, not rebuilt)

- **Photo attach (inline):** the workspace composer accepts one photo,
  canvas re-encodes to JPEG ≤700k base64 chars (`web/src/lib/athena-photo.ts`,
  metadata stripped), `POST /athena/chat` validates JPEG magic bytes, and
  the kernel sends it as Gemini `inline_data` on the `draft_response`
  path (photo requests bypass router/tools). Ephemeral: the photo is not
  stored, not in Documents, and never reaches material-intake extraction.
- **Dictation (client):** `athena-dictation.tsx` uses Web Speech where
  available and falls back to "use your keyboard's microphone" (the iOS
  Safari reality). The transcript lands in the composer for review — but
  the workspace always submits `channel: "text"`, so voice provenance and
  the athena-mobile voice policy (`ATHENA_VOICE_ENABLED`, confirmation
  rules) are never exercised by web.
- **Conversation:** `conversationId` is accepted by the chat API and
  echoed into context, but web never sends one, turns live in component
  state, and each submit replaces the visible exchange. No conversation
  tables; the provider sees a single message. The UI says so ("not
  preserved conversation memory").

## Slices in this PR (all dark by default)

### (a) Stored-photo → material-intake transport — `ATHENA_PHOTO_INTAKE_ENABLED`

`app/modules/athena-transport/` validates a **stored-photo reference**
(bucket `project-files` + org-scoped path + content type + size ≤4 MB)
and resolves it through an injected `StoredPhotoReader` into extraction
input (`{source: "jobsite_photo", photoBase64, mimeType}` — structurally
compatible with the live-extraction branch, no import of unmerged code).

- **#870 rule:** URLs of any form (scheme, protocol-relative, `data:`),
  traversal, foreign-org prefixes, and type/extension mismatches are
  rejected before any storage read. The server reads by reference and
  re-validates actual JPEG magic bytes + the 700k base64 extraction
  budget. A user-supplied URL is never fetched.
- PNG/WebP are valid stored attachments but intake v1 extraction is
  JPEG-only; resolution fails closed with `photo_intake_jpeg_only`
  (transcode/downscale belongs to the upload slice, not a silent server
  transcode).
- Not in this slice: the Supabase Storage reader implementation, an HTTP
  endpoint, and the extraction call itself (spend-cap fail-closed path
  lives with live extraction; Gemini cap unchanged).

### (b) Voice dictation transport shape — reuses `ATHENA_VOICE_ENABLED`

`normalizeDictation()` turns a final-transcript envelope
(`web_speech | keyboard_mic | native_ios`, BCP-47 locale, optional
confidence) into `{message, interaction: {channel: "voice", platform},
provenance}`. Interim results, empty transcripts, and out-of-range
confidence never transport. **Raw audio is never accepted or stored**
(S048 minimization); the reviewed transcript is the record.

Sending `channel: "voice"` still passes the existing athena-mobile
policy: flag off → 404, medium/high-risk tools refused, low-risk
confirm-policy tools need the exact input-hash proof. The shape grants
no tool authority by itself.

`GET /athena/capabilities` now reports
`transport: {voiceEnabled, photoIntakeEnabled, conversationsEnabled}` so
web can gate affordances instead of probing 404s. Web wiring (send
`channel: "voice"` + provenance when the composer text came from
dictation, only when `voiceEnabled`) is the next slice — deliberately
not touching the workspace while the Today hero settings PR (#1574) is
in the train.

### (c) Durable multi-turn lifecycle — `ATHENA_CONVERSATIONS_ENABLED`

Tables `athena_conversations` / `athena_conversation_turns`
(migration `20261224030000_add_athena_conversations`), Prisma models,
service + Prisma store, and flag-gated routes behind the normal
authenticated RLS middleware (controller 404s while dark):

- `POST /athena/conversations`, `GET /athena/conversations`,
  `GET /athena/conversations/:id` (with turns),
  `POST /athena/conversations/:id/turns`,
  `POST /athena/conversations/:id/archive`,
  `DELETE /athena/conversations/:id`
- **Tenant isolation:** forced RLS binds `org_id` **and** `user_id` to
  the session on every policy — a conversation is private to its author
  inside the org; same-org colleagues, foreign orgs, portal, and anon
  see nothing. A guard trigger proves each turn's org/user match its
  parent (FK checks bypass RLS). Service-layer org+user filtering is
  defense in depth; foreign ids are indistinguishable from missing.
- **Turns are immutable** (no UPDATE policy), appends dedupe on
  `clientTurnId` for retry safety, archived conversations refuse
  appends (409), attachments persist as stored-photo references only
  (re-validated at write), dictation provenance persists without audio.
- **Retention/deletion (S048-aligned):** hard delete on request
  (author DELETE, turns cascade, no tombstone text);
  `retention_expires_at` = last activity + 90 days as the ceiling, with
  `purgeExpired` for the operator/background job (RLS-scoped per owner
  session — no broad app-role delete). Beta-end deletion remains an
  operator purge on top of the ceiling.
- **Context window:** `buildContextWindow()` bounds provider context to
  the newest 20 turns / 12,000 chars and reports truncation. Feeding it
  to the provider and persisting live chat turns is the chat-integration
  slice; this PR does not change `/chat` behavior.

## Staging proof shape (prepare, do not fake)

Signed-in proof needs Billy watching (approval prompts expire ~3 min).
Sequence once this PR merges and staging promotes:

1. Apply migration on staging (staging-apply gate), confirm
   `athena_conversations` forced RLS via the live RLS evidence pattern
   (foreign-org + same-org-other-user + portal denial legs).
2. Set `ATHENA_CONVERSATIONS_ENABLED=true` on staging only; verify
   capabilities `transport` flags, then with the TEST Org staging user:
   create → append text/voice-provenance/photo-ref turns → read back →
   archive (append 409) → delete (read 404).
3. Photo intake: upload a JPEG to `project-files` under the TEST org
   prefix via Documents, resolve by reference, confirm URL and
   foreign-prefix references are rejected; extraction itself only under
   the live-extraction flag + spend cap.
4. Voice: on iPhone Safari, dictate via keyboard mic, confirm transcript
   review-before-send; with `ATHENA_VOICE_ENABLED` on staging, confirm a
   voice-channel send and a medium-risk tool refusal.
5. Retention: backdate a synthetic conversation's
   `retention_expires_at` on staging, run purge, confirm deletion.

Production enablement of any flag is a separate founder decision after
staging proof. Gemini spend cap ($1/day default) is untouched by this PR.

## Remaining slices built locally 2026-12-25 (dark, unpushed)

- **Storage reader/endpoint:** `createSupabaseStoredPhotoReader`
  (`app/modules/athena-transport/storageReader.ts`) implements the
  #1581 `StoredPhotoReader` seam over the #1599 material-intake Supabase
  reader (pinned origin, headers-only key, no redirects, 4 MB streamed
  cap, JPEG only). `POST /athena/transport/stored-photo/resolve`
  (404 while `ATHENA_PHOTO_INTAKE_ENABLED` off, `billing.read`, mounted
  before `databaseSession`) validates a stored reference and returns
  metadata only — bytes/base64/path never return to the client. Note
  #1599 already landed the project-file material-intake reader/endpoint;
  this completes the org-prefixed transport contract, it does not
  duplicate extraction.
- **Web voice wiring:** dictation emits final transcript + provenance
  (source/locale/confidence, no audio). The workspace fetches
  capabilities and sends `channel: "voice"` + `dictation` only when
  `voiceEnabled` and the draft is exactly the unedited dictated text;
  any manual edit falls back to a text send. Server re-validates that
  provenance transcript matches the sent message.
- **Chat integration:** `POST /athena/chat` accepts `dictation` and
  `storedPhoto: {projectId, fileId}` (ids only, #870; resolved
  server-side via the org-scoped ProjectFile row, mutually exclusive
  with inline `photo`). While `ATHENA_CONVERSATIONS_ENABLED` is on and
  a `conversationId` is supplied, prior turns load in a short RLS
  transaction, `buildContextWindow` history reaches only the provider
  draft prompt (labelled continuity, not verified records; router/tool
  parsers still see the raw message), and the live exchange persists
  after the answer with idempotency-key dedupe. Persistence failure
  surfaces as a warning, never a failed answer. While the flag is off,
  `conversationId` keeps legacy echo-only behavior. Web creates a
  conversation on first send and keeps the visible exchange only in
  conversations mode; legacy independent-submission behavior is
  unchanged while dark.
- **Attachment reconcile + conversation list UI built locally
  2026-12-25 (dark, unpushed):** `ProjectPhotoAttachmentRef`
  (`kind: "project_photo"`, bucket + projectId/fileId + generated
  project-prefixed path + JPEG + actual size) joins `StoredPhotoRef`
  as the turn attachment union — no migration (attachment is JSON).
  It is minted only server-side by `resolveProjectPhotoForIntake`
  after the org-scoped ProjectFile lookup and byte validation, is
  shape-validated at turn write, and readers must re-resolve by ids
  through that lookup, never trust the path (#870). Direct append-turn
  API callers still cannot mint this kind (controller schema unchanged,
  org-prefixed refs only). Chat stored-photo turns now persist the
  reference; inline-photo turns still persist none (no stored object,
  bytes never stored). Web: conversation list/resume/archive/delete
  in the Athena workspace aside, rendered and fetched only while
  `conversationsEnabled` is on and only in the full (non-compact)
  workspace; archived conversations are view-only (sending blocked
  until New/active is chosen, no unarchive exists), attachment labels
  never render a path/URL, and delete is the S048 delete-on-request
  surface. Compact/Today resume remains unbuilt.
- **Known gaps:** keyboard-mic dictation has no provenance signal
  (typed-text indistinguishable); compact-workspace conversation
  resume not built; staging proof above still owed for every flag.
