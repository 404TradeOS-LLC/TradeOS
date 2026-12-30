# Field offline/sync — audit, dark slice, and decision packet

Date: 2026-12-26. Status: audit complete; smallest safe slice built dark
(local, unpushed); full offline scope is a founder product decision.
Context: Figma census 2026-12-26 found 7 TARGET field offline/sync
frames with no code behind them. Those frames stay TARGET — this packet
does not canonize them. Vercel serving is paused until 2027-01-23, so
nothing here is deployed or staging-proved.

## Audit — what actually happens today (main `2e0b3f224`)

| Surface | On disconnect | Queued? | Retry? | Conflict handling |
|---|---|---|---|---|
| Field job transitions (start travel / arrive / pause / resume / complete) | Server-action form submit fails; button was enabled offline, typed pause reason can be lost | No | Manual re-tap only | Strong: `expectedUpdatedAt` revision token, server 409s a stale write (`app/modules/jobs/service.ts` `assertJobRevision` / `updateJobWithRevision`) |
| Field job notes | Server-action submit fails; note text lost | No | Manual retype | None needed (append-only), but also no client-mutation dedupe |
| Field task status | Explicitly blocked: "Reconnect before saving. No changes are queued offline." | No, by design | Manual | Revision token via Today task editor |
| Job expenses (incl. receipt photo) | Server-action submit fails | No | Manual; form already carries a server `idempotencyKey` | Idempotency key exists — the only field mutation that has one |
| Project document/photo upload | Per-file sequential upload; failures listed per file, but the form resets even when files failed, so the selection must be re-picked | No | No retry button; re-select and re-upload | N/A |
| Estimate builder saves | TanStack Query default mutation mode pauses offline and sends on reconnect **while the page stays open**; banner says so honestly | In-memory only | Automatic on reconnect | Builder revision handling |
| Today | Offline banner, last-loaded records, refresh paused | Read-only | Auto-refresh resumes | Stale-view warning |
| App shell / reload | PWA manifest exists (installable) but **no service worker, no IndexedDB, no persisted query cache** — reloading offline gets nothing | No | No | N/A |

Net: connectivity awareness exists in exactly three places (Today,
field task editor, estimate builder). The field workspace itself — the
surface a contractor uses in a basement or a rural dead zone — had
none: no banner, no queue, no persistence, and silent-loss failure
modes on notes and pause reasons.

## Built dark in this slice (gate off = zero behavior change)

Gate: `FIELD_OFFLINE_QUEUE_ENABLED=true` **and** `VERCEL_ENV !==
"production"` (Team & Time precedent), resolved server-side in the
field page; also requires a known `currentUserId` so the on-device
outbox is scoped per user.

- `web/src/lib/field-outbox.ts` — pure, unit-tested outbox core:
  note entries only, dedupe by client mutation id, 50-entry cap,
  versioned/validated serialization (corrupt storage degrades to
  empty), FIFO sendable selection, parked/stale (>7 days) handling,
  flush classification (sent / retry / park), attempt cap, backoff.
- `web/src/components/field/field-connectivity-notice.tsx` — offline
  banner with honest copy (only notes queue; actions/tasks/expenses/
  photos still need a connection), queued count, flush on reconnect
  and on mount, parked/stale notes surfaced with body + discard.
- `FieldNoteForm` — intercepts submit **only** when the gate is on and
  the device already knows it is offline, so a queued note can never
  duplicate one the server already accepted. Online path untouched.
- `FieldJobActions` — while the gate is on, transitions disable
  offline with the reason inline instead of failing and losing a typed
  pause reason. Transitions are deliberately **not** queued: they
  carry a revision token and would 409 against any office-side change.
- `flushFieldJobNoteAction` — same session/tenant/validation gates as
  the note form, no redirect, so a background flush cannot hijack the
  page.
- Contract test updated: the field page may reference the outbox only
  behind the gate; banner copy must not overclaim.

Known limitation, accepted only while dark outside production: the
notes endpoint has no client-mutation-id dedupe, so a flush whose
response is lost after the server accepted it can duplicate a note on
retry. Mitigations in-slice: enqueue only when known-offline, retry
cap with park-and-review copy. Server dedupe is an enablement gate
below, not an afterthought.

## Decisions for Billy (options + recommendation)

1. **Scope of v1 offline.** A) Notes-only (built). B) Notes + task
   status. C) Notes + tasks + transitions + expenses + photos (the
   full TARGET frames). **Recommend A now, B next**: task status has a
   revision token and an assigned-user guard, so a queued toggle can
   conflict honestly; transitions and expenses touch lifecycle/money
   and need conflict UX first; photos need blob storage (IndexedDB)
   and quota handling.
2. **Server dedupe.** Add `clientMutationId` to job notes (unique per
   org) before any production enablement? **Recommend yes — hard
   gate.** Without it, duplicate notes are a when, not an if, on
   flaky connections. This is a schema change (founder-gated category)
   and the reason the slice is hard-off in production.
3. **App-shell caching (service worker).** Without it, offline reload
   is a dead end even with an outbox. A) No SW; outbox only helps
   while the page stays open. B) SW caching the field route shell +
   last field payload. **Recommend B as its own slice after A proves
   out**, with tenant-scoping review: a cached payload must never leak
   across accounts on a shared device, and cache invalidation on
   sign-out is mandatory.
4. **Conflict UX for queued transitions (if C ever).** A) Park and
   show "office changed this job — review". B) Last-writer-wins.
   **Recommend A**; B silently overwrites dispatch decisions.
5. **Photo upload retry (independent of offline).** The document
   upload form resets its file selection even when uploads fail.
   Fix regardless of the offline decision: keep failed files selected
   with a per-file retry. Small, no-regret, not built here to keep
   this slice bounded — say the word and it is its own lane.

## Enablement checklist (when serving returns)

1. Billy picks scope (decision 1) and approves the dedupe schema
   change (decision 2).
2. Staging proof with the gate on: airplane-mode note → reconnect →
   note lands once; parked-note path; second account on same browser
   sees an empty outbox; gate off = shipped behavior.
3. Only then remove the production hard-off, in the same change that
   lands dedupe — never by env var alone.
4. TARGET frames get canonized only against the shipped behavior,
   frame by frame, not in bulk.

## Update — same night, Forge recommendations proceeded (recorded)

Billy's calls were pending; per his Dec 7/20 rule Forge proceeded on
the recommendations above and recorded them here. Nothing enabled,
nothing deployed, gate stays OFF and hard-off in production.

1. Scope: **notes-only v1** (option A). Tasks/transitions/expenses/
   photos not queued. Conflicts park-and-review (existing outbox
   parked/stale surfacing with body + discard); no last-writer-wins.
2. Server dedupe **built dark**: `Comment.clientMutationId` in
   schema.prisma, additive migration at
   `app/prisma/migrations/20261226120000_add_comment_client_mutation_id/`
   (unique `(org_id, client_mutation_id)`; NULLs unaffected). CI repair
   2026-12-27 moved it in-branch from `docs/staged-migrations/`: with the
   field in schema.prisma but no tracked migration, every comment query
   failed against a migrated database (107 integration failures). It is
   **not applied** anywhere; the PR stays draft + do-not-merge. Job-note
   API accepts optional `clientMutationId`, replays return the existing
   note (200), concurrent-flush P2002 returns the winner. Flush threads
   the outbox entry's id through. Online note path unchanged (no id).
   Applying the migration + production enablement remain Billy-gated.
3. Service worker: deferred to its own slice after notes-only proves
   out on staging (recommendation B, later).
4. Honest banner already in slice: only notes queue; everything else
   states it needs a connection.

Billy clicks (later, in order): approve undraft/merge + staging apply;
staging airplane-mode proof; production-environment approval.

## Update — 2026-12-27 audit foundation (stacked on #1661, still dark)

Audit finding 2 closed as far as a foundation can close it without a
scope-promise change. Gate unchanged: `FIELD_OFFLINE_QUEUE_ENABLED=true`
outside production only; production hard-off; nothing enabled, merged,
or deployed by this slice.

1. **Dedupe scope hole fixed.** The `(orgId, clientMutationId)` replay
   previously returned the recorded note without verifying it was the
   same note: a reused id with a different job, author, or body was
   silently treated as sent (the client drops it from the outbox) and
   could return another job's/author's note body. Replay — including
   the concurrent-flush P2002 path — now verifies entity type, job,
   author, and a SHA-256 body hash; any mismatch is a 409 with no
   recorded content in the response, which the outbox parks for human
   review. Queued notes are also capped at 5,000 chars server-side on
   the dedupe path (online note contract unchanged). Client side, a
   same-id/different-content enqueue or stored entry is a surfaced
   conflict/park, never a silent duplicate drop, and attempt-exhausted
   entries no longer auto-send.
2. **Service-worker app-shell foundation.** `/field-sw.js` is served
   only as the real worker while the gate is on; gate off (including
   production) serves a kill switch that clears shell caches and
   unregisters, so disabling retires workers already on devices.
   Registration happens only from the gated field page, scoped to
   `/field`. The worker caches only content-hashed static assets and
   brand icons; `/field` navigations are network-first and the
   authenticated document is **never cached** — an offline reload gets
   a generic shell (no tenant data) stating jobs are unavailable and
   saved notes stay saved until reconnect. API/RSC/auth traffic is
   untouched and uncached.

### Still Billy's offline contract decisions

1. **Scope promise:** notes-only v1 (current build) vs adding task
   status, transitions, expenses, or photos — each changes what
   TradeOS promises a contractor in a dead zone.
2. **Cached payload vs generic shell:** may the worker ever cache the
   last authenticated `/field` payload for offline viewing? That needs
   per-account cache scoping and sign-out invalidation first; the
   foundation deliberately does not.
3. **Enablement:** approve undraft/merge of #1661 + this stack,
   staging migration apply, airplane-mode staging proof (note lands
   once, mismatch parks, second account sees empty outbox/shell,
   gate-off kill switch retires the worker), then production
   enablement as its own change — never by env var alone.
4. **Retention/conflict policy:** 7-day stale park and park-and-review
   on conflict are the built defaults; confirm or change before
   enablement.

## Update — 2026-12-30 Lane B remainder

Decision 5 (photo/document upload retry) is built: failed files stay held
in the upload form with a per-file retry that re-sends only the failures;
the selection clears only when nothing failed, so a retry can neither
force a re-pick nor duplicate a success. This is live behavior, not
gated — it changes no offline promise. Still Billy's: scope promise
(task status/transitions/expenses/photos queueing), cached-payload vs
generic shell, enablement + staging airplane-mode proof, retention
policy. Notes-only v1 + dedupe + SW foundation remain dark behind
`FIELD_OFFLINE_QUEUE_ENABLED` (hard-off in production).
