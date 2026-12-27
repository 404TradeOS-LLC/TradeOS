# Flow-Proof Backlog

Tracked checklist of which user flows carry a real-permission proof on
record, which are partial, and which rest on tests only. Created as
audit fix-order **Step 8** from the bug-class audit of Dec 19, 2026
(Sweep 4 unproven-flow checklist, Sweep 5 policy-matrix design;
recommended fix order item 8). Billy approved the fix order
Dec 19, 2026 01:59 EST.

Sibling steps: Step 1 merged (#1474, main `82228681`); Step 2a #1475,
Step 3 #1476, Step 4 #1477, Step 5 #1478, Step 7 Suite A #1480 were
open and CI-green when this file was written (Dec 19, 2026). Step 2b
waits on the #1475 merge; Step 6 staging proofs run after the merges
and staging promotion. #1472 (S074 durable email) is held untouched
on the founder-placed sealing key.

## Proof levels and the update rule

- **(a) Proven** — real-permission proof on record: the flow ran end
  to end as a real signed-in identity (synthetic staging fixture or a
  real production record, stated per entry), not a mocked unit test.
- **(b) Partial** — some real-permission evidence exists, but a named
  leg, state, or environment is unexercised.
- **(c) Tests only** — unit/integration coverage exists; no
  real-permission run on record.
- **(d) None** — no proof and no meaningful test coverage, or the
  capability itself is a known gap.

**Update rule.** An entry flips level only with recorded evidence:
date, environment (staging synthetic / production real record),
fixture or record used, exact steps or run id, and result. A skipped
case is not a pass; a green unit suite does not raise a level; a
production real-record proof does not substitute for the synthetic
staging proof where one is listed as owed (and vice versa). When
evidence lands, edit the entry in the same PR that records it and
keep the prior level's history in the entry text.

## 1. Proven flows (level a)

Evidence dates are the dates the proof was recorded, per the audit
and the session records it cites.

- [x] **Deactivated-member lockout (S052)** — PASS/certified on
  staging Dec 18, 2026 (run 50249491463).
- [x] **Customer portal issue / redeem / revoke / expire / replay /
  cross-tenant (S059)** — 23/23 PASS on staging Dec 18, 2026
  (run 50258352150).
- [x] **Documents upload (post-#1473)** — two distinct proofs, do not
  conflate:
  - *Staging, synthetic:* Dec 19, 2026 ~00:17 EST, synthetic JPG and
    PDF uploaded through Documents on staging (promoted to
    `b803c097`, carrying the #1473 service-role storage fix) — PASS.
  - *Production, real record:* Dec 19, 2026 ~00:31 EST, all 24
    listing photos plus the 13-page portfolio PDF attached via
    Documents to the real Condo #3 project and verified after reload
    (25 documents listed, spot-checked photos render, PDF opens);
    the project invoice was unchanged ($970 / $200 paid / $770 due,
    Partially Paid). This proves the production path on a real
    record; it is not a synthetic fixture and must not be repeated as
    a test procedure on customer records.
  - Documents download proved Dec 21, 2026 (Step 6, §3); documents
    delete still owed — no delete control exists on the documents
    tab (§2 partial, §3).
- [x] **Onboarding at 390px** — staging proof on record (audit
  Sweep 4).
- [x] **Customer and project CRUD** — staging proof on record.
- [x] **Punch list** — re-proved on staging Dec 17, 2026.
- [x] **Estimate create / finalize; markup prompt** — staging proof
  on record (markup prompt staging-proved with #1400).
- [x] **Proposal create / send (in-app status)** — staging proof on
  record. Email delivery of proposals is separate and unproven
  (§2, level d as email).
- [x] **Change order, and approved-CO → invoice** — staging proof on
  record.
- [x] **Invoice create from estimate + change order** — staging
  proof on record.
- [x] **Site visits; org-wide scheduling; crew groups; crew-to-site-
  visit assignment** — staging-proved Dec 11–14, 2026.
- [x] **Weather card, all three states** (including
  forecast-unavailable) — staging PASS Dec 17, 2026.
- [x] **Athena read-only cases 12b / 12a / 12e** — staging PASS
  Dec 17, 2026.
- [x] **Athena assign-crew / assign-technician** — merged Dec 14,
  2026 (#1428/#1431), staging-proved Dec 14 (duplicate assignment
  returns a clean 409, also staging-proved).
- [x] **Costbook search** — staging proof on record.
- [x] **Two-tenant isolation reads** — staging proof on record
  (foreign-tenant synthetic org).
- [x] **Job expense receipts upload / download** — PASS on staging
  Dec 21, 2026, synthetic TEST Org fixture `STEP6-b01cd588 Delete
  Me`, staging API SHA `d8f43f0b` (`/health` before/after, `/ready`
  green, schema 43). Real UI expense+receipt submit, receipt path in
  own org/job/expense namespace, proxy download byte-identical
  (attachment + nosniff + CSP sandbox), wrong-job 404, unauthenticated
  401, invalid-bytes receipt rejected with visible form error and no
  persisted expense. Expense voided in cleanup; storage object
  orphaned by design (void has no storage-delete path) and recorded
  for the synthetic sweep. Open legs, not claimed: foreign-org
  identity and the storage-error logged-5xx/404 leg (§3). Was (c).
- [x] **Logo / settings-asset upload + PDF logo; brand-asset
  proxy** — PASS on staging Dec 21, 2026, synthetic TEST Org,
  staging API SHA `d8f43f0b`. Real Brand Studio logo upload,
  `logoUrl` = own-org `/api/brand-assets/<org>/logoUrl`, proxy
  download byte-identical, unauthenticated 401, foreign-org path
  404, synthetic invoice PDF embeds the logo image XObject,
  external-URL logo renders the PDF with no image (company-name
  fallback, never fetched), SVG upload rejected with `logoUrl`
  unchanged. Cleanup note: the external-URL save cleared the asset
  slot by design, so restoring the prior `logoUrl` string alone left
  the proxy 404; the logo was re-uploaded and the proxy verified
  200 byte-identical (TEST Org logo image is now the Step 6 fixture
  image). Open leg, not claimed: non-admin upload denial (§3).
  #870 check 7 remains separately blocked. Was (c).
- [x] **Intake photo save / delete** — PASS on staging Dec 21,
  2026, synthetic TEST Org fixture `STEP6-87094e8f Delete Me`,
  staging API SHA `d8f43f0b`. Real UI intake save with two photos,
  both persisted and byte-identical via the project-files proxy,
  UI "Delete photo" removed exactly one, survivor still downloads
  byte-identical, deleted photo proxy 404. Survivor metadata removed
  in cleanup; its storage object orphaned and recorded. Open leg,
  not claimed: uncertain-path preservation (fault injection; unit
  coverage only, §3). Was (c).
- [x] **Documents download** — PASS on staging Dec 21, 2026,
  synthetic TEST Org fixture `STEP6-ffd68771 Delete Me`, staging
  API SHA `d8f43f0b`. Real UI upload fixture, proxy download
  byte-identical with inline disposition + nosniff + CSP sandbox +
  `private, no-store`, cross-project file id 404, unauthenticated
  401. Documents delete is **not** proved — see §2/§3. Was (c) as
  part of "Documents download / delete".

## 2. Partial (b) and tests-only / none (c/d) flows

Each item: flow, current level, exact proof needed, blocker if any.
"Synthetic staging" means a TEST Org fixture driven through the real
signed-in permission path on staging; no customer records, no
production writes.

### Partial (b)

- [ ] **Signup / bootstrap** (b) — no signup-to-first-estimate record.
  Proof needed: synthetic staging signup → org bootstrap → first
  customer → first estimate, one continuous run. Blocker: none known.
- [ ] **Password reset** (b) — reset flow exists; delivery depends on
  S074 durable email. Proof needed: synthetic staging reset email
  delivered, link redeemed, old password rejected. Blocker: S074
  sealing key placement (Billy) before #1472 can merge.
- [ ] **Portal accept / signature** (b) — partial; the customer-only
  shell / change-order / offline-signature remainder is not merged.
  Proof needed: after that remainder merges, synthetic staging
  portal accept + signature including offline path. Blocker: portal
  remainder unmerged.
- [ ] **Intake classifier** (b) — partial evidence. Proof needed:
  synthetic staging intake run exercising classifier accept/correct
  paths with photo save (pairs with §3 intake photo item).
  Blocker: none known.
- [ ] **Athena scope draft** (b) — partial. Proof needed: synthetic
  staging scope-draft generation reviewed end to end, including a
  refusal/empty case. Blocker: none known.
- [ ] **Athena stated-total** (b) — §10 acceptance PASS on staging
  Dec 17, 2026; badge/wording and post-review send not run. Proof
  needed: synthetic staging run covering badge/wording render and
  the review-gated send after a stated-total draft. Blocker: none
  known.
- [ ] **Catalog estimate send gate** (b) — send gate partially
  proved; catalog families pending (4 families at last record).
  Proof needed: synthetic staging send attempts per pending family,
  blocked and allowed cases. Blocker: catalog family readiness.
- [ ] **Proposal PDF, desktop path** (b) — mobile/other paths proved;
  desktop render path partial. Proof needed: synthetic staging
  desktop proposal PDF generated and visually verified (totals,
  logo slot, pagination). Blocker: none known.
- [ ] **Contract sign** (b) — partial. Proof needed: synthetic
  staging contract signature end to end, signed state persisted and
  visible to both sides. Blocker: none known.
- [ ] **Invoice PDF fidelity** (b) — partial (a real-record PDF was
  generated and verified Dec 14, 2026; synthetic staging fidelity
  matrix not run). Proof needed: synthetic staging invoice PDF with
  multi-line, tax, partial-payment, and logo cases verified.
  Blocker: none known.
- [ ] **Invoice notes** (b) — notes field shipped and live Dec 15,
  2026 (#1449, /ready 42 Dec 17); synthetic staging proof of note
  create/edit/render on PDF not recorded. Proof needed: synthetic
  staging note round-trip including PDF render. Blocker: none known.
- [ ] **Invoice send / record-payment** (b) — existing proof is a
  real production record (Condo #3, Dec 14, 2026: marked sent
  in-app, $200 cash recorded), **not** a synthetic staging proof.
  Proof needed: synthetic staging invoice marked sent and payment
  recorded (full and partial), balances and statuses verified, no
  customer money touched. Blocker: none known. This is a named
  Step 8 item.
- [ ] **Jobs / dispatch certification (S056)** (b) — implemented and
  merged Dec 18, 2026 (#1469), IN_REVIEW; retained staging evidence
  run not yet passed. Proof needed: the S056 evidence scenario PASS
  on staging with retained artifact. Blocker: fixture secrets only
  Billy can provision (synthetic technician identity and
  foreign-tenant job fixture) plus foreign-owner identity.
- [ ] **Athena references / spend states** (b) — states unexercised.
  Proof needed: synthetic staging runs hitting reference-citation
  and spend-cap states (including cap refusal). Blocker: none known.
- [ ] **Athena observability alerts** (b) — authenticated staging
  probe PASS Dec 17, 2026; test-alert delivery NOT PASSED. Proof
  needed: controlled firing condition delivers the test alert to
  the configured recipient. Blocker: staging CRON_SECRET creation
  (Billy) plus a caller presenting it.
- [ ] **ABC Supply pricing** (b) — sandbox pricing partially proved;
  SKU 654210 still returns "Call for pricing" (#711) and the
  #1331 reader RLS proof is unrun. Proof needed: Settings →
  Costbook → Test ABC connection returns price + stocking unit for
  the agreed SKU; dispatch-only RLS evidence workflow PASS.
  Blockers: Penny Simpson's reply (#711); `ABC_CATALOG_READ_DATABASE_URL`
  placement in the GitHub abc-sandbox environment (Billy) for #1331.
- [ ] **Settings save** (b) — partial. Proof needed: synthetic
  staging settings save round-trip across the main sections,
  including a rejected invalid value. Blocker: none known.
- [ ] **Documents delete** (b) — download proved Dec 21, 2026 (§1,
  §3); delete partial. Finding Dec 21: the project documents tab
  has **no delete control** for non-photo files (live button
  inventory: "More", "Upload document"; only the photo panel
  exposes `deleteProjectFileAction`). Metadata DELETE via API
  returned 204 and the proxy then 404s, but that orphans the
  storage object; storage removal through `deleteProjectFileAction`
  is proved for photos (§1 intake), not for a document. Proof
  needed: a documents-tab delete control (product gap) exercised
  end to end — metadata and storage object both gone — plus
  read-only-identity denial. Was (c) as "Documents download /
  delete".

### Tests only (c) / none (d)

- [ ] **Team invite delivery** (c) — fix is S074, held. Proof needed:
  synthetic staging invite email delivered and accepted into the
  correct org/role. Blocker: S074 sealing key (Billy), #1472 merge.
- [ ] **Portal invoice view** (c). Proof needed: synthetic staging
  portal session views own invoice; another customer's invoice in
  the same org is not reachable (see also §4 portal gaps).
  Blocker: none known.
- [ ] **Portal self-pay** (d) — known gap; no portal pay button
  (manual record-payment only). Proof needed: none until built;
  when built, synthetic staging payment end to end. Blocker:
  feature not built; customer-money gate applies to any live test.
- [ ] **Portal closeout** (c). Proof needed: synthetic staging
  portal closeout view/sign path. Blocker: none known.
- [ ] **Customer import** (c). Proof needed: synthetic staging import
  with valid, duplicate, and malformed rows; counts and errors
  verified. Blocker: none known.
- [ ] **Project tasks / notes** (c). Proof needed: synthetic staging
  task and note create/edit/complete round-trip. Blocker: none
  known.
- [ ] **Closeout workspace** (c). Proof needed: synthetic staging
  closeout workspace end to end. Blocker: none known.
- [ ] **Proposal email delivery** (d as email) — "send" is in-app
  status today (`ProposalsService.send()`/`resend()` update status
  and record events only). This is **not** unblocked by S074: the
  S074 plan limits durable delivery to team invitations, password
  recovery, and portal-access email and explicitly forbids
  proposal/invoice delivery expansion. Proof needed: none until
  proposal-email delivery is separately decided and implemented;
  then synthetic staging proposal email delivered with working
  link. Blocker: feature not implemented; needs its own scope
  decision (the S074 sealing key / #1472 merge do not cover it).
- [ ] **Change-order portal approve** (d) — per ADR-010 not built.
  Proof needed: none until built. Blocker: feature not built.
- [ ] **Stripe billing / webhooks** (c). Proof needed: synthetic
  staging subscription lifecycle with webhook events applied
  (test-mode keys only). Blocker: none known; no live billing
  changes without Billy.
- [ ] **Team time** (c, live-DB integration). Proof needed: synthetic
  staging clock-in/out round-trip as a real member identity.
  Blocker: deployed team-time Edge Function version unverified
  (repo copy is a not-yet-deployed candidate, per audit Sweep 3).
- [ ] **Athena mutating tools beyond assign / stated-total** (c).
  Proof needed: synthetic staging run per mutating tool (create/
  update paths), including permission-denied identity. Blocker:
  none known. Named Step 8 item.

## 3. Step 6 queue — storage-flow staging proofs

Run after Steps 2a–5 and 7 merge and staging is promoted to contain
them. All items: synthetic TEST Org fixtures on staging, real
signed-in permission path, no customer records. Record per flow:
date, staging SHA, fixture ids, steps, result, and cleanup
verification. A flow flips to (a) in §1 only when that record exists.

**Run record Dec 21, 2026** (order c→d→a→b): staging API
`/health` SHA `d8f43f0b5f694015bd580982444a20344fb2246a` before and
after every proof (unchanged; staging not promoted by this lane),
`/ready` green (schema 43) throughout. Synthetic TEST Org fixtures
only, real signed-in UI legs for uploads/deletes. Result files
(operator workspace): `c-documents-ffd68771.json` (download PASS,
delete FAIL — no UI control), `d-intake-87094e8f.json` PASS,
`a-receipts-b01cd588.json` PASS, `b-logo-pdf-ac5c7bcf.json` PASS.
Cleanup: expenses voided, survivor/document metadata deleted,
TEST Org logo re-uploaded after slot-clear (see §1); storage
objects with no delete path (receipt, intake survivor, document)
recorded as orphans for the logged synthetic sweep, and
TAG-labelled customer/project fixtures remain for the same sweep.
Legs named "open" below were not run (fixtures for non-admin /
read-only / foreign-org identities not provisioned; fault
injection not attempted) and are not claimed as passes.

- [x] **Receipts upload** — PASS Dec 21, 2026 (§1). Forced-failure
  leg: invalid receipt bytes rejected with the visible form error
  "Receipt content does not match the supplied file format" and no
  expense persisted; server-log line confirmation not recorded.
- [x] **Receipts download** — PASS Dec 21, 2026 (§1): proxy
  byte-identical, wrong-job 404, unauthenticated 401. Open legs:
  foreign-org identity, storage-error logged-5xx/404 behavior.
- [x] **Logo / settings-asset upload** — PASS Dec 21, 2026 (§1):
  admin upload renders via brand-asset proxy, foreign-org path
  404. Open leg: non-admin upload denied.
- [x] **PDF logo** — PASS Dec 21, 2026 (§1): invoice PDF embeds
  the uploaded logo via the storage-reference path; external-URL
  logo falls back to company name with no image; SVG rejected.
  (#870 check 7 backfill dry run remains separately blocked on
  Billy's staging operator shell.)
- [x] **Documents download** — PASS Dec 21, 2026 (§1): proxy
  byte-identical, cross-project 404, unauthenticated 401. Open
  leg: foreign-org identity.
- [ ] **Documents delete** — NOT proved Dec 21, 2026: no delete
  control exists on the documents tab for non-photo files (see
  §2 partial). Metadata DELETE + proxy 404 verified; storage
  object orphaned. Read-only denial not run.
- [x] **Intake photo save** — PASS Dec 21, 2026 (§1): two photos
  saved end to end via intake, byte-identical via proxy.
- [x] **Intake photo delete / cleanup** — PASS Dec 21, 2026 (§1):
  exactly one photo removed, survivor intact, deleted proxy 404.
  Open leg: uncertain-path preservation (fault injection; unit
  coverage only).

## 4. Policy-matrix KNOWN-GAP findings (Step 7 Suite A, #1480)

Suite A declares the RLS permission surface and asserts actual
behavior; where actual behavior is broader (or, for one item,
narrower) than intended, cells carry a `KNOWN-GAP` tag from the
registry in `app/tests/policy-matrix/matrix.ts` (on the #1480
branch, pending merge when this file was written — referenced, not
copied). Each gap below is a tracked security item requiring a fix
decision; none is fixed by this document. **Before any fix, assess
DB-layer exposure vs app-layer reachability per item**: the matrix
proves what a session with those GUCs can do at the database layer;
whether any real request path issues such a session and reaches the
table is a separate question that decides severity and fix shape.
Fixing a gap means flipping the matrix cell and removing the tag in
the same PR.

Severity is stated for the DB-layer exposure as proved; app-layer
reachability may lower (or confirm) it.

- [ ] **GAP-PORTAL-ESTIMATES** — portal session can select every
  estimate and estimate line in the org (org-scoped policy, no
  customer restriction), including other customers' estimates.
  Expected: own-customer scope like proposals/contracts.
  Severity: high at DB layer (cross-customer pricing exposure);
  assess whether any portal request path can issue arbitrary selects
  under the portal session.
- [ ] **GAP-PORTAL-PAYMENTS** — portal session can select every
  payment in the org; cross-customer payment visibility proved by
  the matrix cells. Expected: own-customer scope. Severity: high at
  DB layer (cross-customer money data); same reachability assessment
  as estimates.
- [ ] **GAP-PORTAL-BILLING** — portal session can select the org
  billing row (Stripe customer/subscription ids, plan, status).
  Expected: staff-only. Severity: medium-high at DB layer
  (billing identifiers); assess portal reachability.
- [ ] **GAP-PORTAL-EMAIL-JOURNAL** — portal session can select the
  org email delivery journal (messages/events). Expected:
  staff/webhook only. Severity: medium at DB layer (recipient
  metadata); assess portal reachability.
- [ ] **GAP-PORTAL-ATHENA-MEMORY** — portal session can select
  organization-scope Athena memories. Expected: staff-only.
  Severity: medium at DB layer (org-internal AI memory content);
  assess portal reachability.
- [ ] **GAP-PORTAL-SETTINGS** — portal session can select
  `organization_settings` and `settings_asset_uploads` metadata.
  Brand assets are customer-facing by design; raw `settings_json`
  exposure needs an intent decision. Severity: low-medium, pending
  the intent decision.
- [ ] **Portal `athena_events` insert — verify** — flagged during
  Step 7 review as a portal-insert question. At the #1480 head read
  for this file, the matrix insert cell for `athena_events` asserts
  portal **deny**, and no KNOWN-GAP tag covers it. Tracked here so
  the discrepancy is resolved explicitly: either the deny cell is
  the intended behavior (close this item citing the cell) or a
  reachable insert path exists (open a gap tag and fix). Do not
  assume either way.
- [ ] **GAP-FOREIGN-TOTP** — `user_totp_credentials` policies allow
  `current_app_can_administer()` with no org binding: a foreign
  org owner/admin/dispatcher session can select/update/delete any
  user's TOTP credential row (`secret_encrypted`). Expected: self,
  or same-org owner/admin at most. Severity: high at DB layer
  (credential material, cross-tenant); assess whether a foreign
  administer session can be issued against these tables by any
  request path.
- [ ] **GAP-FOREIGN-RESET** — `password_reset_tokens` policies allow
  `current_app_can_administer()` with no org binding: a foreign
  session can select/update any user's reset token hashes.
  Expected: self / login-lookup plane only. Severity: high at DB
  layer (account-takeover material, cross-tenant); same reachability
  assessment as TOTP.
- [ ] **GAP-TECHNICIAN-WRITE** — `current_app_can_write()` includes
  technician, so at the DB layer a technician session can
  insert/update/delete customers, projects, files, estimates,
  proposals, contracts, change orders, invoices, payments, and site
  visits — broader than app RBAC (technician: crm.read /
  billing.read / notes.write). App permission gates are the only
  boundary; the DB layer does not backstop them for technician.
  Severity: medium-high (defense-in-depth loss on money/customer
  tables; a single app-gate miss becomes a write). Note the open
  owner decision on narrowing `current_app_can_write()`.
- [ ] **GAP-DISPATCHER-TEAM** — `current_app_can_administer()`
  includes dispatcher, so a dispatcher session can
  insert/update/delete organization memberships at the DB layer —
  broader than app RBAC (`team.manage` is owner/admin). Severity:
  medium-high at DB layer (membership manipulation); assess
  dispatcher-session reachability to membership writes. (Dispatcher
  counting as admin elsewhere is by design where app and RLS agree;
  this item is specifically the `team.manage` mismatch.)
- [ ] **GAP-USERS-INSERT-FOREIGN** — `users_insert_policy` allows
  `current_app_can_administer()` with no org binding on the new row:
  any org's owner/admin/dispatcher session can insert arbitrary user
  rows. Expected: provisioning plane / same-org admin flow only.
  Severity: medium at DB layer; assess reachability.
- [ ] **GAP-ESTIMATOR-CREW-MEMBER** — crew-group-member write
  policies list estimator, but the membership EXISTS subquery is
  filtered by `organization_memberships` RLS, which estimator cannot
  see for other users; estimator crew-member insert/update fails
  with an RLS error unless the member is the estimator themself.
  Functional gap, fail-closed. Severity: low (availability of one
  role's action, no exposure); fix decision is whether estimator
  crew management is intended at all.

## 5. Suite B remaining work (audit Sweep 5)

Suite A (#1480) covers the app-table RLS plane only. Suite B covers
the Storage/PostgREST plane — the blind spot where #1473 hid. Design
detail lives in `app/tests/policy-matrix/README.md` on the #1480
branch (pending merge when this file was written). Remaining work,
exact:

- [ ] **Local Supabase stack CI job** on PRs touching storage code or
  migrations: bucket created per declared spec (single private
  `project-files` bucket, zero Storage policies by design);
  anon / authenticated / service-role matrix asserted against
  `storage.objects`. *Implemented Dec 21, 2026 (local commit, not yet
  landed): `.github/workflows/storage-policy-matrix-local.yml` +
  shared `scripts/storage-policy-matrix-probe.mjs`; probe unit tests
  15/15 against a fake Storage/Auth surface. Box stays unchecked
  until the lane runs green in CI on a real local stack (no Docker in
  the authoring VM).*
- [ ] **Staging probe** modeled on `abc-catalog-rls-evidence.yml`:
  dispatch-only, staging secrets, non-production assertion,
  synthetic `policy-matrix/<run-id>/` objects; assert bucket is
  private and the zero-policy inventory matches the declaration;
  anon and authenticated denied, service allowed; fixtures deleted
  and verified gone; fail-closed on absent secrets; nightly plus
  on-demand. *Implemented Dec 21, 2026 (local commit, not yet
  landed): `.github/workflows/storage-policy-matrix-staging-probe.yml`
  (nightly + dispatch, staging ref pinned, production refused).
  BLOCKED until Billy provisions `STAGING_SUPABASE_ANON_KEY` /
  `STAGING_SUPABASE_SERVICE_ROLE_KEY` in the GitHub staging
  environment; box stays unchecked until a green staging run.*
- [x] **App-layer companion:** foreign calls and read-only
  upload/removal calls to the file proxies and upload actions must
  return 404/403 before any service-role storage touch (pairs with
  the §3 Step 6 denial legs; same-org read-only brand-asset downloads
  remain permitted and are not denied).
  *Done Dec 21, 2026 (local commit): behavioral tests beside the
  project-files proxy (5), brand-assets proxy (4), settings
  upload/remove actions (4), and project document upload/delete
  actions (7) — 20/20 locally, real domain permission contracts,
  joining the pre-existing receipt-proxy tests (5). Live Step 6
  denial legs (§3) remain the staging-side pair.*
- [ ] **Behavioral coverage extension:** Suite A declares 81 tables
  `coverage: "pending"` (policy inventory guard-enforced, behavioral
  cells pending) against 41 behavioral tables at the #1480 head;
  extend behavioral cells table by table, money/token/tenant
  surfaces first. (Counts as read Dec 19, 2026; re-verify at merge.)
- [ ] Until Suite B lands, Storage drift coverage depends on the
  Step 4 scheduled bucket/policy verification (#1477); record its
  first staging + production results here when they exist.

## 6. Named Step 8 follow-through

From the audit's recommended order item 8, the proof work this
backlog tracks to completion:

- [ ] S056 evidence run after Billy provisions fixtures (§2).
- [ ] Synthetic invoice send / record-payment staging proof (§2).
- [ ] Athena mutating-tool staging proofs (§2).
- [ ] Portal remainder proofs when the customer-only shell / CO /
  offline-signature work merges (§2).
- [ ] Step 6 storage proofs (§3) — run Dec 21, 2026: receipts,
  logo/PDF, intake, and documents download proved (§1); documents
  delete remains, blocked on a documents-tab delete control (§2),
  plus the open denial/fault-injection legs named in §3.
- [ ] KNOWN-GAP fix decisions (§4), each with the DB-vs-app
  reachability assessment recorded before the fix PR.
- [ ] Suite B (§5).
