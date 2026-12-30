# Beta Evidence

Canonical reference for the `Beta Evidence` workflow
(`.github/workflows/beta-evidence.yml`) and the scripts under
`app/scripts/beta-evidence/`.


## Live staging source and data-plane correlation (2026-11-13)

When staging evidence specifies `expected_sha`, the resolver now reads the
canonical staging web `/api/staging-runtime-identity` plus API `/health` and
`/ready` before authentication or synthetic writes. Both runtime SHAs must equal
the full approved 40-character SHA; web branch, public Supabase binding,
backend origin and the API database project must identify canonical staging.
Redirects, non-success responses, unavailable identity and any mismatch fail
closed. Transport errors and fetched payloads are not printed.

This removes the need to populate `BETA_RC_DEPLOYMENT_SHA` merely to run
staging evidence at all: on the staging path the resolver no longer
consults the variable — it is set but updated only out-of-band (no workflow
sets it), and a stale value used to fail every staging push before any live
check ran. The variable is still consulted, as defence in depth, when
`require_sha_correlation` is set (`s052`, `s053`, `s054`, `s055`, `s056`, `s057`, `s058`, `s060`, `s061`, `s062`, `s063`, `s064`, `s065`, `s066`, `s067`, `s076`, `s077`, `s081`, `s094`, `s097`, `s102`, `beta_pdf`): if it is
supplied there and conflicts, the resolver still refuses it.
`rc-target.json` records `shaCorrelationSource=live-staging-web-api`. Preview correlation retains its
existing configured-metadata path. This is live configuration/source binding,
not proof of tenant authorization; authenticated owner/admin/inactive/foreign
checks remain required. The orchestrator's immutable deployment and alias guards
also remain in force. Older text below about the resolver having no live staging
identity applies to historical runs only.

## Purpose

Beta evidence proves that a TradeOS release candidate can execute the real
authenticated contractor workflow — customer → project → estimate → line items →
pricing → save/reload → finalize → proposal → contract → invoice — safely,
reproducibly, and legibly across desktop, small desktop, tablet, and mobile.

The workflow also supports an opt-in `s052` scenario for Customer → ServiceAddress → Project certification. It is certification-only: it reuses the shipped Customer/Project contracts and requires dedicated synthetic owner, admin, inactive-membership, and foreign-tenant fixtures. Missing fixtures are **NOT READY**, never a reason to substitute a founder account or weaken tenant checks. A full S052 result must carry exact deployment-SHA correlation and explicit passing evidence for owner/admin Customer→Project persistence plus inactive-membership denial before the validator can report scenario PASS.

The workflow also supports an opt-in `s056` scenario for project-to-job
scheduling and dispatch certification. It is certification-only: it reuses the
shipped Job/schedule/assignment contracts and requires a dedicated synthetic
technician fixture plus a foreign-tenant job fixture. Missing fixtures are
**NOT READY**, never a reason to substitute a founder account or weaken tenant
checks. A full S056 result must carry exact deployment-SHA correlation and
explicit passing dispatch evidence before the validator can report scenario
PASS. See the S056 certification scenario section below.

The workflow also supports an opt-in `s057` scenario for mobile field
execution certification. It is certification-only: it reuses the shipped Job
lifecycle, field-note, and assignment-scoped Field workspace contracts plus
the S056 synthetic technician and foreign-tenant job fixtures unchanged (no
new fixture secret). Missing fixtures are **NOT READY**, never a reason to
substitute a founder account or weaken tenant checks. A full S057 result
must carry exact deployment-SHA correlation and explicit passing field
evidence at 390/768 before the validator can report scenario PASS. See the
S057 certification scenario section below.

The workflow also supports opt-in `s061` (Today page structural
completion), `s062` (Universal Create continuity), and `s063` (CRM
lead/proposal-pipeline workspace) scenarios. They are certification-only,
reuse existing fixtures with no new secret (foreign project + foreign
owner for all three; S056 technician additionally for `s062`), and require
exact deployment-SHA correlation plus explicit passing scenario evidence
before the validator can report PASS. Ordering caveats: `s063`'s
prerequisites (S052, S054) are DONE and it dispatches first; `s062`'s
retained PASS flips S062 only after S058 is DONE; `s061`'s only after
S060 is DONE. Contracts: `docs/testing/S061_TODAY_PAGE_EVIDENCE.md`,
`docs/testing/S062_UNIVERSAL_CREATE_EVIDENCE.md`, and
`docs/testing/S063_CRM_PIPELINE_EVIDENCE.md`.

The workflow also supports opt-in `s066` (mobile job action workspace),
`s067` (scheduling calendar and Site Visit continuity), `s064` (embedded
assembly picker in estimate Items), `s065` (project planning and
quantity takeoff), and `s060` (Today command board
live-data) scenarios. They are certification-only,
reuse existing fixtures with no new secret (S056 technician + foreign job for
`s060`/`s066`/`s067`; foreign estimate + foreign owner for `s064`; S056
technician + foreign project + foreign owner for `s065`), and require exact
deployment-SHA correlation plus explicit passing scenario evidence before the
validator can report PASS. Contracts:
`docs/testing/S066_MOBILE_JOB_WORKSPACE_EVIDENCE.md`,
`docs/testing/S067_SCHEDULE_VISIT_CONTINUITY_EVIDENCE.md`,
`docs/testing/S064_ASSEMBLY_PICKER_EVIDENCE.md`,
`docs/testing/S065_PROJECT_TAKEOFF_EVIDENCE.md`, and
`docs/testing/S060_TODAY_COMMAND_BOARD_EVIDENCE.md`.

The workflow also supports an opt-in `s076` scenario for SLO and
error-budget instrumentation certification. It is staging-only and
certification-only: it asserts the exact named-journey registry,
dependency signals, threshold configuration, and leakage-negative shape
on the API `/ready` `slo` summary, plus authenticated per-journey probes
and unauthenticated 401 probes against the synthetic TEST Org (no new
secret). Signal emission (`slo.journey_completed` log lines) and
`evaluateJourney` threshold evaluation are server-side only and not
HTTP-observable; the retained report records that gap verbatim and the
validator fails a report that drops it. See
`docs/testing/S076_SLO_EVIDENCE.md`.

The workflow also supports an opt-in `s077` scenario for retry and
dead-letter operator-controls certification. It is staging-only and
certification-only: redacted owner/admin inspect, seeded synthetic
invite/portal email legs (pending dispatch-now single-send and/or
terminal mark-reviewed never-resend over the real settled state),
password-reset invisibility, Athena replay when a dead letter exists,
supplier re-run/job-runs ledger, technician 403 and foreign-tenant
denial, and the operations page at four viewports, reusing the S056
technician and foreign-owner fixtures (no new secret). Operator
mutations must be enabled on staging for the run. Legs that cannot be
seeded or observed over HTTP (audit rows, flag-off 404, Athena replay
with no subscriber, supplier rerun with no configured target) are
recorded verbatim as gap records and the validator fails a report that
drops them. See `docs/testing/S077_OPERATOR_EVIDENCE.md`.

The workflow also supports an opt-in `s054` scenario for proposal and
customer acceptance certification. It is certification-only: it reuses the
shipped estimate-finalization, proposal send, customer-portal magic-link,
and portal accept/decline contracts plus the existing foreign proposal and
foreign estimate fixtures (no new fixture secret). Missing fixtures are
**NOT READY**, never a reason to substitute a founder account or weaken
tenant checks. A full S054 result must carry exact deployment-SHA
correlation and explicit passing proposal evidence before the validator can
report scenario PASS. See the S054 certification scenario section below.

The workflow also supports an opt-in `s058` scenario for invoice and
payment vertical certification. It is certification-only: it reuses the
shipped invoice readiness/creation, send, portal-view, recorded-payment,
derived-overdue, and void contracts plus the S056 technician fixture and
the foreign-owner fixture (no new fixture secret; the foreign invoice is a
run-created synthetic in the foreign tenant, positive-control verified and
voided after its denial probes). Missing fixtures are **NOT READY**, never
a reason to substitute a founder account or weaken tenant checks. A full
S058 result must carry exact deployment-SHA correlation and explicit
passing invoice/payment evidence before the validator can report scenario
PASS. See the S058 certification scenario section below.

The workflow also supports an opt-in `s055` scenario for contract
signature vertical certification. It is certification-only: it reuses the
shipped contract creation, portal/staff signing, void, and PDF contracts
plus the S056 technician fixture and the foreign-owner fixture (no new
fixture secret; the foreign contract is a run-created synthetic in the
foreign tenant, positive-control verified and voided after its denial
probes). There is no customer decline or contract expiry on main and
neither is claimed; ADR-007 bounds every legal claim. Missing fixtures
are **NOT READY**, never a reason to substitute a founder account or
weaken tenant checks. A full S055 result must carry exact deployment-SHA
correlation and explicit passing contract evidence before the validator
can report scenario PASS. See the S055 certification scenario section
below.

The workflow also supports an opt-in `s053` scenario. That scenario keeps the
canonical workflow intact but adds Scope → Athena → explicit human review →
Estimate Engine apply evidence before the normal fixed-price line-item path. It
asserts that draft generation and local acceptance do not create estimate lines,
that confidence/provenance are visible, that an explicitly accepted resolved
suggestion persists only after Apply, that authoritative pricing refreshes, and
that the applied line survives a builder reload. The run removes only the
S053-created synthetic line before continuing the canonical fixed-total checks.

It is deliberately narrow about what counts. None of the following is beta
evidence on its own: a Preview deployment existing, Vercel reporting READY, CI
being green, Playwright starting, a workflow file existing, screenshots being
uploaded, or a PR being merged. Evidence requires an approved non-production
environment, a sanitized test identity, real authentication, a real
tenant-scoped product workflow, meaningful assertions, four viewports, retained
artifacts, and security validation — all passing in one run.

## Architecture

### Progressive Items entry compatibility (2026-10-17 UTC)

After selecting Items, the canonical runner opens the Custom item disclosure before filling its existing synthetic lines. The shared `openEstimateCustomEntry` interaction is also exercised by the four-width isolated Items browser regression, retains an already-open panel, and supports older workbenches whose editor is directly visible. This only reconciles UI navigation; record writes, expected saved amounts, auth/data-plane guards and mutation opt-in remain unchanged. The isolated test is not a successful full authenticated Beta Evidence run.

### Proposal handoff locator parity (2026-10-16)

The current finalized Estimate workspace may show two legitimate proposal links: a header Create proposal navigation and the focused Review-stage Review proposal draft action. The canonical Beta Evidence run intentionally clicks the *exact* Review proposal draft link, not a union locator that matches both and fails strict Playwright resolution. This preserves the explicit finalize → draft review → Create boundary without introducing a new write or changing the page UI. Source-level regression tests protect uniqueness. Full authenticated run still requires an isolated non-production tenant and current deployed SHA; this source fix does not certify it.

### Focused Estimate → Proposal browser evidence parity (2026-10-16)

The canonical/s052/s053 runner now detects the existing responsive Estimate stage navigation and selects **Items → Price → Review** explicitly on focused-stage workspaces. Legacy desktop workbenches without a navigator remain supported above 1024px, but missing mobile stage navigation fails; current-stage verification reads the actual `aria-current="step"` button after navigation. The s053 Athena review returns to the builder before resuming the canonical line-item flow.

After adding synthetic lines via the product UI, the runner reads the authenticated Estimate Engine detail and checks the **persisted** labor/material line costs and direct subtotal. After finalization it verifies backend status `ready` and saved total before moving to the *separate* proposal draft. After explicit creation it reads the authenticated Proposal detail and requires the selected finalized Estimate ID and persisted fixed `finalPrice` to agree with that Estimate. It retains existing screen-text, screenshots, tax math, invoice-sell-price, tenant isolation, credential scan, and four-viewport assertions; these checks do not grant real supplier pricing or certify Costbook mapping/ABC observations.

These are **implemented evidence assertions, not a passed full evidence run**. The workflow still requires an approved non-production Preview/staging target, proven non-production data plane, synthetic authenticated owner, SHA correlation, distinct foreign tenant, and mode=full execution. The current connector session has not dispatched or executed it; do not interpret source checks, CI or production READY as browser certification.


The release-critical action inventory lives in
[`FRONTEND_BACKEND_CONNECTION_MATRIX.json`](FRONTEND_BACKEND_CONNECTION_MATRIX.json).
It maps audited frontend reads/mutations to their mounted backend route,
request/response contract source, permission and tenant boundary, refresh rule,
automated evidence, browser checkpoint, and current evidence state. Run
`npm run connection-matrix:check` to detect route, mount, source-symbol, or
required-contract drift. The matrix is an inventory and validator; `PARTIAL`,
`HISTORICALLY_CERTIFIED`, or a passing static check does not constitute current
head browser certification.

**Follow-up risks (tracked, not yet closed):**

- **The drift validator itself does not run in CI.** `npm run connection-matrix:check` is defined in `package.json` but is not invoked by any workflow under `.github/workflows/`; only its synthetic-fixture unit tests run automatically.
- **Coverage is one-directional and can silently decay.** The validator checks every declared matrix action against the codebase, but nothing checks the reverse, so a new frontend call site or backend route can exist without a matrix entry.
- **Two documented gaps have no enforced remediation tracking.** The `proposal-acceptance` and `athena-actions` gaps are recorded in the matrix without a linked sprint dependency enforcing closure.


```text
resolve RC target  ->  authenticate  ->  capture per viewport  ->  validate  ->  upload
   (fail closed)      (runtime state)     (1440/1024/768/390)     (artifacts)   (30 days)
```

| Stage | Script | Responsibility |
| --- | --- | --- |
| Resolve | `resolve-rc-target.mjs` | Decide the RC URL once, prove it is non-production, correlate the deployment SHA |
| Authenticate | `auth-setup.mjs` | Real login through the shipped form; validate the session; write storage state outside the repo |
| Capture | `capture-evidence.mjs` | Drive the canonical workflow at one viewport, asserting business meaning and capturing checkpoints |
| S052 roles | `s052-role-evidence.mjs` | For `s052` only, prove dedicated admin Customer→Project behavior at 1440/1024/768/390 and inactive-membership denial without persisting role storage state |
| S056 dispatch | `s056-dispatch-evidence.mjs` | For `s056` only, prove job creation/schedule/assignment/conflicts/reschedule/dispatch, technician Field visibility and permission boundaries, and foreign-job denial at 1440/768/390 without persisting technician storage state |
| S057 field | `s057-field-evidence.mjs` | For `s057` only, prove assigned-only Field visibility and readable job context at 390/768 (1440 extra), permitted/refused lifecycle actions, attributable field notes, retry-safe errors, audit events, assignment/cross-tenant scoping, and owner/technician role separation without persisting technician storage state |
| S058 invoice | `s058-invoice-evidence.mjs` | For `s058` only, prove invoice readiness refusals, cent-exact sell-price/tax transfer from the accepted proposal, issue state, portal same-truth at 1440/1024/768/390, partial/full payment reconciliation, derived overdue, voiding exclusions, technician permission failures, cross-tenant invoice denial, and terminal payment safety without persisting storage state |
| S055 contract | `s055-contract-evidence.mjs` | For `s055` only, prove contract creation refusals, cent-exact amount/scope/terms freeze, portal review at 1440/1024/768/390, customer signature with attribution, terminal-refusal and concurrent sign/void fail-closed, audit history, staff refresh, signed/voided PDF truth, technician permission failures, session-scope and cross-tenant contract denial, and no legal-overclaim copy without persisting storage state |
| S054 proposal | `s054-proposal-evidence.mjs` | For `s054` only, prove estimate finalization, cent-exact proposal value/scope transfer, send delivery state, customer portal review at 1440/1024/768/390, portal accept and decline on separate proposals, second-terminal-action refusal, customer/staff audit attribution, contractor-view refresh, and cross-tenant proposal denial without persisting portal storage state or creating any contract/invoice/payment |
| S061 Today | `s061-today-evidence.mjs` | For `s061` only, prove Today overview structure at 1440/1024/768/390, no duplicate KPI/panel regions, seeded Needs You/Today's Work/Coming up records, cent-exact invoice balance, refresh, truthful restricted diagnostics, and foreign-project denial without persisting storage state |
| S062 Universal Create | `s062-universal-create-evidence.mjs` | For `s062` only, prove Estimate-first Create menu and exact hrefs at 1440/1024/768/390, scope/customer/job continuity, intent queues, Schedule landing, Project-context hrefs, technician refusal, and foreign-project denial without persisting storage state |
| S063 CRM pipeline | `s063-crm-evidence.mjs` | For `s063` only, prove CRM follow-up ownership, pipeline lanes, whole-dollar sent-proposal amount, >5 Lead reachability on desktop/mobile, awarded Project link, refresh, and foreign-project denial at 1440/1024/768/390 without persisting storage state |
| S066 field workspace | `s066-field-workspace-evidence.mjs` | For `s066` only, prove Project Job row → `/field?job=<id>` continuity at 390/768, compact context and single next action at 1440/1024/768/390, refresh persistence, repeated-param normalization, and unassigned/foreign/archived negatives without persisting technician storage state |
| S067 schedule/visit | `s067-schedule-visit-evidence.mjs` | For `s067` only, prove canonical conflict/reschedule rules, Dispatch Day/Week visibility, linked Site Visit `jobId` forwarding and history label, project-only intake, and invalid/foreign/technician negatives without persisting storage state |
| S060 Today board | `s060-today-evidence.mjs` | For `s060` only, prove Today counts/labels/amounts/destinations agree with seeded Job/task/estimate/proposal/invoice sources at 1440/1024/768/390, mutation refresh without stale counts, truthful empty/filter states, technician field presentation, and foreign-job absence/denial without persisting storage state |
| S064 assembly picker | `s064-assembly-picker-evidence.mjs` | For `s064` only, prove installed-assembly search/preview/quantity/explicit add with provenance and reload persistence, setup-required starter guidance without a write, and foreign-estimate denial without persisting storage state |
| S065 project takeoff | `s065-takeoff-evidence.mjs` | For `s065` only, prove panel takeoff creation with server-recomputed quantities/formulas, revision immutability, draft-apply refusal, reviewed Estimate Engine apply with sourceKey provenance, reload persistence at 1440/1024/768/390, and technician/portal/foreign-project denial without persisting storage state |
| S076 SLO | `s076-slo-evidence.mjs` | For `s076` only (staging), prove the exact `/ready` `slo` registry/dependency/threshold contract, leakage-negative summary shape, authenticated per-journey probes, and unauthenticated 401 probes, recording signal emission / threshold evaluation as not HTTP-observable |
| Isolate | `tenant-isolation.mjs` | Prove the smoke identity cannot read another tenant's resources |
| Validate | `validate-artifacts.mjs` | Verify the artifact bundle, emit `metadata.json` and the Actions summary |
| Orchestrate | `run.mjs` | Local entrypoint (`npm run beta:evidence`) |

Pure decision logic lives in `app/scripts/beta-evidence/lib/` and is covered by
`scripts/__tests__/beta-evidence.test.mjs`, which runs in CI via `npm run pr:test`.

## RC environment

The target must be production-like, non-production, isolated from real customer
data, reachable by CI, and capable of real authentication.

URL resolution is deterministic and considers, in priority order:

1. the `rc_base_url` workflow input;
2. the `BETA_RC_BASE_URL` repository variable;
3. `BETA_RC_DEPLOYMENT_URL` resolved from deployment metadata.

If two sources disagree the run fails with `RC_URL_AMBIGUOUS` rather than
picking one. If none is set it fails with `RC_URL_UNRESOLVED`. The URL is never
guessed.

The resolved host must be an approved `tradeos-costbook-web-*.vercel.app`
Preview host. These are refused explicitly:

| Host | Refusal |
| --- | --- |
| `app.404tradeos.com`, `api.404tradeos.com` | `RC_URL_IS_PRODUCTION` |
| `tradeos-costbook-web.vercel.app` | `RC_URL_IS_PRODUCTION_ALIAS` |
| `tradeos-costbook-web-git-main-*.vercel.app` | `RC_URL_TRACKS_MAIN` — builds from the default branch and shares Production configuration |
| anything else | `RC_URL_NOT_APPROVED` |

**Environment identity.** The operator declares the environment they intend to
target; the actual environment is *derived from the deployment that was
resolved* (`deriveEnvironmentFromUrl`), not copied from that declaration, so the
assertion can genuinely fail. Declaring `staging` while passing a Preview URL is
rejected with `ENV_MISMATCH`. Only `preview` and `staging` are supported;
`production` is not.

The derivation is host-based, which is what the deployment exposes publicly. It
does not prove which *database* the deployment is wired to — see the data-plane
note below, which remains operator-attested.

**Data plane.** A mutating run additionally requires
`BETA_RC_SUPABASE_PROJECT_REF` — the Supabase project ref backing the RC
deployment. An absent ref fails with `DATA_PLANE_UNPROVEN`; a ref matching
production fails with `DATA_PLANE_IS_PRODUCTION`. This exists because Preview
and Production can share a Supabase project unless they are configured
separately, and a shared project would make fixture creation a production
mutation. Isolation must be proven, not assumed.

Be precise about what this proves. The ref is **operator-attested**: it is
supplied as a secret, not read back from the deployment, because the frontend
uses Supabase server-side only and therefore exposes no project identity to an
external caller. A Preview accidentally wired to the production database while
the secret still names the staging project would not be caught here. Closing
that gap needs a small public build-info endpoint on the deployment reporting
its environment, commit SHA, and data-plane ref, which
`resolve-rc-target.mjs` could then verify instead of trusting configuration;
that is recorded as follow-up rather than silently assumed away.

**SHA correlation.** The deployment under test is correlated with the commit it
should have been built from. Set `require_sha_correlation: true` to make an
uncorrelated deployment a hard failure — required for a merged-SHA evidence run.

### Authenticated smoke-organization assertion (P0, 2026-10-30)

The bootstrap test now uses the **request-authenticated** `GET /api/proxy/settings`
response rather than visible Settings text or an editable company-name control.
When `BETA_SMOKE_ORG_ID` is configured, the returned `orgId` must equal that
canonical UUID; the label is still required as an operator-supplied fixture
description. Without an expected UUID, the authenticated Settings response must
contain a valid organization UUID and its server-returned
`settings.companyName` must equal `BETA_SMOKE_ORG_LABEL` exactly.
A custom brand name cannot substitute for a missing canonical organization ID.
A missing response, wrong org ID, or mismatch fails closed **before** saving
browser storage state or collecting evidence. The workflow does not infer tenant
identity from the rendered page, bypass tenant checks, or disclose credentials.

The 2026-10-29 staging orchestrator run 40962013890 passed its database and
deployment identity gates but failed authentication bootstrap because the
previous Settings-page assertion could not establish the configured smoke
organization. This code repair removes that unreliable UI-based assertion; it
does **not** certify the smoke account's membership, staging authentication,
or browser evidence until a subsequent hosted run passes. Use the canonical
non-production organization ID to distinguish a branded tenant from a session
in a different organization.

## Smoke tenant

The staging orchestrator now explicitly selects the existing synthetic
`TEST Org — Delete Me` owner fixture (`use_test_org=true`), pinned to organization
`d86d0874-6ba3-4b06-94b6-bd0ae99fe532`. Its credentials remain in encrypted
`TEST_STAGING_EMAIL` / `TEST_STAGING_PASSWORD`, already used by the Playwright
evidence workflow. Only explicit secret references are used, with mutually
exclusive branches; a missing TEST credential never falls back to another account.
Preflight validates this fixture's exact staging environment, UUID and label,
then the unchanged authenticated API assertion must prove the actual session.
The 2026-11-12 run `43130359603` logged in but rejected the prior credentials'
organization mismatch before workflow capture; its failure is retained.

Manual runs default to the original fixture below unless this option is
explicitly selected. Do not substitute a returned organization ID, rotate keys,
reassign membership or weaken tenant denial to make a run pass. Only selected
synthetic fixture records may be created; foreign-resource denials remain required.

One canonical synthetic tenant, obviously non-real:

| Entity | Value |
| --- | --- |
| Organization | `TradeOS Beta Smoke` |
| Owner | Beta Smoke Owner |
| Customer | `Acme Test Customer <run-id>-<viewport>` |
| Project | `RC Evidence Remodel <run-id>-<viewport>` |

Records are created through the product's own UI — never seeded directly and
never cloned from production. Names are deterministic in structure and unique
per run and viewport, so parallel or repeated runs cannot collide and every
synthetic record traces back to the run that made it via
`<viewport>/workflow-records.json`.

After the synthetic Customer is created, the browser evidence flow enters
`/projects/new?customerId=<created-id>` and requires the Project form to carry
that exact tenant-scoped Customer id. This exercises the shipped
Customer → Project continuity contract directly; it does not depend on the
Customer also appearing in a generic selector or on list ordering.

After "Create project" the app redirects straight to the new project detail
page (`/projects/<uuid>`); the project list is never visited. The capture
script therefore waits for that UUID detail route — not the list URL — and
takes the project id from the URL, exactly as the customer step does.

Customer email addresses use the `example.invalid` reserved domain so no mail
can ever be delivered.

## Authentication

Storage state is generated at runtime, not stored:

1. open `/login` on the approved origin;
2. fill the real form and submit;
3. wait for an authenticated route;
4. assert the session is not bounced back to `/login`;
5. assert the session is scoped to the expected smoke organization;
6. write storage state to a path outside the repository, `chmod 600`.

Before filling, the script waits (up to 30 s) for the login film to open and
then dismiss: the CinematicIntro film holds the form's `.entry-content`
wrapper `inert` while it plays, and filling while inert never lands in React
state, so the submit is blocked by client-side validation. A pre-navigation
observer records the `inert` transition even when the film has already
dismissed by the time navigation reports network idle. The readiness wait
requires this recorded completion and a non-inert form; a bare "not inert"
check could pass before hydration. With prefers-reduced-motion the film never
opens and the wait proceeds when the form exists.

A successful redirect to `/finish-setup` is treated as a provisioning failure,
not an authentication success — it means the identity has no organization yet.

The script refuses to write storage state anywhere inside the working tree, and
the workflow writes it to `${{ runner.temp }}` and deletes it in an `always()`
step. Storage state is never uploaded as an artifact.

## Secrets

Names and ownership only. Never record values in documentation, logs, or
artifacts.

**Two namespaces.** The GitHub secret names are `BETA_RC_*`; the workflow maps
them to the `BETA_*` environment variables the scripts actually read. Set the
secret name in GitHub and the runtime name when running locally. The mapping is
listed below because getting it wrong silently leaves a value unset — which for
the foreign-resource ids surfaces as the tenant-isolation probe refusing to run.

| GitHub secret / variable | Runtime variable | Kind | Consumed by | Required |
| --- | --- | --- | --- | --- |
| `BETA_RC_SMOKE_EMAIL` | `BETA_SMOKE_EMAIL` | secret | `auth-setup.mjs` | full runs |
| `BETA_RC_SMOKE_PASSWORD` | `BETA_SMOKE_PASSWORD` | secret | `auth-setup.mjs` | full runs |
| `BETA_RC_S052_ADMIN_EMAIL` | `BETA_S052_ADMIN_EMAIL` | secret | `s052-role-evidence.mjs` | `s052` full runs |
| `BETA_RC_S052_ADMIN_PASSWORD` | `BETA_S052_ADMIN_PASSWORD` | secret | `s052-role-evidence.mjs` | `s052` full runs |
| `BETA_RC_S052_INACTIVE_EMAIL` | `BETA_S052_INACTIVE_EMAIL` | secret | `s052-role-evidence.mjs` | `s052` full runs |
| `BETA_RC_S052_INACTIVE_PASSWORD` | `BETA_S052_INACTIVE_PASSWORD` | secret | `s052-role-evidence.mjs` | `s052` full runs |
| `BETA_RC_S056_TECHNICIAN_EMAIL` | `BETA_S056_TECHNICIAN_EMAIL` | secret | `s056-dispatch-evidence.mjs`, `s057-field-evidence.mjs`, `s058-invoice-evidence.mjs`, `s055-contract-evidence.mjs`, `s066-field-workspace-evidence.mjs`, `s067-schedule-visit-evidence.mjs`, `s060-today-evidence.mjs`, `s062-universal-create-evidence.mjs`, `s065-takeoff-evidence.mjs` | `s055`/`s056`/`s057`/`s058`/`s060`/`s062`/`s065`/`s066`/`s067` full runs |
| `BETA_RC_S056_TECHNICIAN_PASSWORD` | `BETA_S056_TECHNICIAN_PASSWORD` | secret | `s056-dispatch-evidence.mjs`, `s057-field-evidence.mjs`, `s058-invoice-evidence.mjs`, `s055-contract-evidence.mjs`, `s066-field-workspace-evidence.mjs`, `s067-schedule-visit-evidence.mjs`, `s060-today-evidence.mjs`, `s062-universal-create-evidence.mjs`, `s065-takeoff-evidence.mjs` | `s055`/`s056`/`s057`/`s058`/`s060`/`s062`/`s065`/`s066`/`s067` full runs |
| `BETA_RC_FOREIGN_JOB_ID` | `BETA_FOREIGN_JOB_ID` | secret | `s056-dispatch-evidence.mjs`, `s057-field-evidence.mjs`, `tenant-isolation.mjs` | `s056`/`s057` full runs |
| `BETA_RC_SUPABASE_PROJECT_REF` | `BETA_RC_SUPABASE_PROJECT_REF` | secret | `resolve-rc-target.mjs` | full runs |
| `BETA_RC_FOREIGN_PROJECT_ID` | `BETA_FOREIGN_PROJECT_ID` | secret | `tenant-isolation.mjs`, `s061-today-evidence.mjs`, `s062-universal-create-evidence.mjs`, `s063-crm-evidence.mjs`, `s065-takeoff-evidence.mjs` | full runs (or `_CUSTOMER_ID`); required for `s052`/`s061`/`s062`/`s063`/`s065` |
| `BETA_RC_FOREIGN_CUSTOMER_ID` | `BETA_FOREIGN_CUSTOMER_ID` | secret | `tenant-isolation.mjs` | full runs (or `_PROJECT_ID`) |
| `BETA_RC_FOREIGN_ESTIMATE_ID` | `BETA_FOREIGN_ESTIMATE_ID` | secret | `tenant-isolation.mjs`, `s054-proposal-evidence.mjs` | required for `s053`/`s054`; API detail denial does not require `_PROJECT_ID`; browser route is optional |
| `BETA_RC_FOREIGN_PROPOSAL_ID` | `BETA_FOREIGN_PROPOSAL_ID` | secret | `tenant-isolation.mjs`, `s054-proposal-evidence.mjs` | required for `beta_pdf`/`s054` |
| `BETA_RC_FOREIGN_OWNER_EMAIL` | `BETA_FOREIGN_OWNER_EMAIL` | secret | `tenant-isolation.mjs`, `s054-proposal-evidence.mjs`, `s058-invoice-evidence.mjs`, `s055-contract-evidence.mjs`, `s061-today-evidence.mjs`, `s062-universal-create-evidence.mjs`, `s063-crm-evidence.mjs` | required for `beta_pdf`/`s054`/`s055`/`s056`/`s057`/`s058`/`s060`/`s061`/`s062`/`s063`/`s064`/`s065`/`s066`/`s067` (foreign fixture positive control) |
| `BETA_RC_FOREIGN_OWNER_PASSWORD` | `BETA_FOREIGN_OWNER_PASSWORD` | secret | `tenant-isolation.mjs`, `s054-proposal-evidence.mjs`, `s058-invoice-evidence.mjs`, `s055-contract-evidence.mjs`, `s061-today-evidence.mjs`, `s062-universal-create-evidence.mjs`, `s063-crm-evidence.mjs` | required for `beta_pdf`/`s054`/`s055`/`s056`/`s057`/`s058`/`s060`/`s061`/`s062`/`s063`/`s064`/`s065`/`s066`/`s067` (foreign fixture positive control) |
| `BETA_RC_FOREIGN_OWNER_ORG_ID` | `BETA_FOREIGN_OWNER_ORG_ID` | secret | `tenant-isolation.mjs`, `s054-proposal-evidence.mjs`, `s058-invoice-evidence.mjs`, `s055-contract-evidence.mjs`, `s061-today-evidence.mjs`, `s062-universal-create-evidence.mjs`, `s063-crm-evidence.mjs` | required for `beta_pdf`/`s054`/`s055`/`s056`/`s057`/`s058`/`s060`/`s061`/`s062`/`s063`/`s064`/`s065`/`s066`/`s067` (foreign fixture positive control) |
| `BETA_RC_BASE_URL` (repository variable) | `BETA_RC_BASE_URL_VARIABLE` | variable | `resolve-rc-target.mjs` | optional |
| `BETA_RC_DEPLOYMENT_URL` | `BETA_RC_DEPLOYMENT_URL` | variable | `resolve-rc-target.mjs` | optional |
| `BETA_RC_DEPLOYMENT_SHA` | `BETA_RC_DEPLOYMENT_SHA` | variable | `resolve-rc-target.mjs` | optional |

`BETA_RC_SUPABASE_PROJECT_REF` is deliberately the same on both sides; the smoke
and foreign-resource secrets drop the `RC_` prefix at runtime. The repository
variable `BETA_RC_BASE_URL` is the odd one out: it reaches the resolver as
`BETA_RC_BASE_URL_VARIABLE`, because the plain `BETA_RC_BASE_URL` name carries
the workflow *input* — they are two distinct resolution sources and must not
collide. The smoke-tenant label reaches the scripts as `BETA_SMOKE_ORG_LABEL`
and `BETA_SMOKE_TENANT_LABEL`, both fed from the workflow's `smoke_tenant_label`
input.

An estimate id on its own is not probeable, because the estimate route is nested
under a project. Supplying only `BETA_RC_FOREIGN_ESTIMATE_ID` fails the run
rather than producing a report with no probes in it.

The RC smoke identity must be a dedicated account belonging only to the
synthetic smoke organization. It must not be a founder's personal account and
must not be a developer superuser unless the product genuinely requires that
role for the beta operator workflow.

## Running locally

```bash
export BETA_RC_BASE_URL="https://tradeos-costbook-web-<preview>.vercel.app"
export BETA_EXPECTED_ENVIRONMENT=preview
export BETA_SMOKE_EMAIL="<rc smoke identity>"
export BETA_SMOKE_PASSWORD="<rc smoke password>"
export BETA_SMOKE_ORG_LABEL="TradeOS Beta Smoke"
export BETA_SMOKE_ORG_ID="<smoke organization UUID; required for s054/s055/s056/s057/s058/s060/s061/s062/s063/s064/s065/s066/s067/s076/s077>"
export BETA_RC_SUPABASE_PROJECT_REF="<non-production project ref>"
export BETA_RC_FOREIGN_PROJECT_ID="<a project id in another synthetic tenant>"

npm run beta:evidence -- --allow-mutations
```

Capturing evidence creates records in the RC tenant, so consent is explicit:
without `--allow-mutations` (or `BETA_ALLOW_MUTATIONS=true`) the run stops before
capture. `BETA_SMOKE_ORG_LABEL` is required — the tenant assertion cannot be
skipped, because a session in an unintended organization would otherwise be
persisted and used for capture. Each run starts from an empty evidence
directory.

Targeted options:

```bash
npm run beta:evidence -- --viewport=390
export BETA_EXPECTED_SHA="<exact deployed commit SHA>"
npm run beta:evidence -- --scenario=s052 --allow-mutations
npm run beta:evidence -- --scenario=s053 --allow-mutations
npm run beta:evidence -- --scenario=s054 --allow-mutations
npm run beta:evidence -- --scenario=s056 --allow-mutations
npm run beta:evidence -- --scenario=s057 --allow-mutations
npm run beta:evidence -- --scenario=s058 --allow-mutations
npm run beta:evidence -- --scenario=s055 --allow-mutations
npm run beta:evidence -- --headed
npm run beta:evidence -- --skip-isolation
npm run beta:evidence -- --help
```

A targeted run validates only the viewports it captured and reports **PARTIAL**,
never PASS — it is a debugging aid, not a release gate. Reports left over from a
previous run are detected by run id and marked `STALE` rather than counted.

Configuration is environment- and flag-driven. Changing the RC URL never
requires editing source.

## Running in GitHub

Actions → **Beta Evidence** → Run workflow.

- `mode: preflight` verifies configuration, guards, and credential availability
  and reports readiness. It never claims evidence PASS and is safe to run before
  an RC identity exists.
- `mode: full` captures the real evidence and creates records in the RC tenant.
- `scenario: canonical` runs the established release workflow unchanged.
- `scenario: s052` requires dedicated synthetic owner/admin/inactive fixtures, exact SHA correlation, and explicit Customer → ServiceAddress → Project persistence/denial proof. Until those scenario artifacts pass, validation fails closed.
- `scenario: s056` requires the dedicated synthetic technician and foreign-job fixtures, the `smoke_org_id` input (`BETA_SMOKE_ORG_ID`; label-only tenant configuration cannot certify dispatch), the dedicated foreign owner identity (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`) so the foreign job fixture existence is proven by positive control before its read/schedule/assign denial is accepted, exact SHA correlation, and explicit scheduling/dispatch proof. Until those scenario artifacts pass, validation fails closed.
- `scenario: s057` requires the same dedicated synthetic technician and foreign-job fixtures, `smoke_org_id`, and foreign owner positive control as `s056` (fixture secret names unchanged), exact SHA correlation, and explicit mobile field execution proof (assigned-only visibility, lifecycle success/refusal, notes, retry safety, audit events, role separation) at 390/768. Until those scenario artifacts pass, validation fails closed.
- `scenario: s054` requires the foreign proposal and foreign estimate fixtures, the `smoke_org_id` input (`BETA_SMOKE_ORG_ID`; label-only tenant configuration cannot certify proposal acceptance), the dedicated foreign owner identity (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`) so the foreign proposal and foreign estimate fixture existence is proven by positive control before their denial is accepted, exact SHA correlation, and explicit proposal/customer-acceptance proof. No foreign customer/project fixture is required for `s054`. The canonical capture stops at the proposal draft for this scenario (no contract/invoice downstream). Until those scenario artifacts pass, validation fails closed.
- `scenario: s058` requires the dedicated synthetic technician fixture (S056 secret names unchanged), the `smoke_org_id` input (`BETA_SMOKE_ORG_ID`; label-only tenant configuration cannot certify invoice/payment reconciliation), the dedicated foreign owner identity (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`) so the run-created foreign invoice existence is proven by positive control before its denial is accepted, exact SHA correlation, and explicit invoice/payment proof. No foreign invoice fixture secret exists or is required. Until those scenario artifacts pass, validation fails closed.
- `scenario: s055` requires the dedicated synthetic technician fixture (S056 secret names unchanged), the `smoke_org_id` input (`BETA_SMOKE_ORG_ID`; label-only tenant configuration cannot certify contract signature certification), the dedicated foreign owner identity (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`) so the run-created foreign contract existence is proven by positive control before its denial is accepted, exact SHA correlation, and explicit contract evidence. No foreign contract fixture secret exists or is required. Until those scenario artifacts pass, validation fails closed.
- `scenario: s053` adds the review-first Athena certification checks and three extra
  truth/viewport-validated checkpoints (`s053-setup-required`, `s053-athena-review`,
  and `s053-athena-applied`) at every captured viewport. It forces deployment SHA
  correlation and requires the foreign estimate fixture for draft/apply denial. After Apply it joins acknowledged saved IDs to the retained review request and authenticated Estimate detail response, requires matching visible verified rows, hard-reloads the builder, then verifies the same IDs, target links, descriptions and persisted quantities remain. Tenant isolation separately requires foreign Estimate detail GET to return 403/404. These are implemented assertions until a protected full run passes.

Runs are serialized (`concurrency: tradeos-beta-evidence`,
`cancel-in-progress: false`) so two evidence runs cannot corrupt each other.

## S052 certification scenario

The `s052` scenario certifies the already-shipped Customer / ServiceAddress / Project vertical. It does not create a new Customer model, permission policy, or merge policy.

The ordinary smoke identity is the **owner** path. At the required 1440, 1024, 768, and 390 viewports it must prove:

- Customer creation lands on the exact server-created Customer record;
- Customer edits persist through navigation/reload;
- a ServiceAddress created through the shipped Customer UI persists through reload;
- exact normalized duplicate advice points back to the existing Customer and does not silently merge or write another record;
- required Customer validation blocks an empty name before mutation;
- Project creation persists the selected `customerId`, jobsite `siteAddress`, and plain-language `simpleScope`;
- those Customer/Project values survive Project workspace reload.

The scenario also runs `s052-role-evidence.mjs` with **dedicated synthetic identities**:

- `BETA_RC_S052_ADMIN_EMAIL` / `BETA_RC_S052_ADMIN_PASSWORD` must resolve through `/api/proxy/settings` to the `owner` or `admin` role in the same smoke organization (owner-or-admin accepted per Billy's Dec 18, 2026 decision; member/inactive/foreign roles still refuse). That identity creates its own Customer and Customer-linked Project at 1440, 1024, 768, and 390 and must pass the same responsive truth gate.
- `BETA_RC_S052_INACTIVE_EMAIL` / `BETA_RC_S052_INACTIVE_PASSWORD` must identify a prepared account whose organization membership is inactive. The evidence is valid only when protected settings access is denied and the identity never reaches the authenticated dashboard.

The generic tenant-isolation probe remains authoritative for cross-tenant resources. S052 requires **both** `BETA_RC_FOREIGN_CUSTOMER_ID` and `BETA_RC_FOREIGN_PROJECT_ID`, each belonging to a separate synthetic tenant, and both API probes must return 403/404.

Missing role identities, foreign fixtures, exact SHA correlation, responsive screenshots, or any required assertion makes the scenario fail. Preflight reports missing fixtures as **NOT READY**. Do not substitute a founder/developer personal account or weaken the tenant/auth guards to make the run pass.

The role script writes only masked identity metadata and synthetic record IDs to `s052-role-report.json`. It never persists admin/inactive storage state and never records credentials. Missing role fixtures, stale role reports, missing foreign Customer/Project fixtures, missing screenshots, or any failed assertion keep S052 **NOT READY**.

## S056 certification scenario

The `s056` scenario certifies the already-shipped project-to-job scheduling
and dispatch vertical (plan:
`docs/architecture/S056_PROJECT_JOB_SCHEDULING_DISPATCH_CERTIFICATION_PLAN.md`).
It does not create a new scheduling model, job lifecycle, role, or permission.

The canonical capture runs unchanged; the scenario additionally runs
`s056-dispatch-evidence.mjs` after the tenant-isolation probe. The smoke
identity is the **owner/dispatcher** path and a dedicated synthetic
**technician** fixture (`BETA_RC_S056_TECHNICIAN_EMAIL` /
`BETA_RC_S056_TECHNICIAN_PASSWORD`) must already be an active assignable
technician member of the smoke organization — the script resolves it through
`/api/proxy/crew-groups/assignable-members` and refuses to substitute any
other identity. It must prove, in one run:

- Customer, ServiceAddress, and Project creation through the shipped API
  proxy contracts, then job creation from that project persisting the exact
  `serviceAddressId`;
- scheduling the job and assigning the technician in a conflict-free window
  inside the organization's today (tomorrow only if today is fully booked
  for that technician), probed through `GET /api/proxy/schedule/conflicts`;
- deterministic conflict preview: an overlapping window reports the scheduled
  job and the exactly-adjacent window reports no conflict;
- scheduling a second assigned job into the occupied window is refused with
  HTTP 409 and leaves that job unscheduled (no silent override);
- the technician accepts the first assignment, declines the second, cannot
  see the unassigned second job (API 403/404 and list absence), and a
  technician schedule mutation is refused with HTTP 403;
- rescheduling persists across a fresh authenticated read, dispatch moves
  the job to `dispatched`, and the job is visible in the Dispatch queue and
  in the assigned technician's Field view at 1440, 768, and 390
  (`s056-dispatch` / `s056-field` screenshots);
- the foreign job fixture (`BETA_RC_FOREIGN_JOB_ID`, a job in a separate
  synthetic tenant) is denied 403/404 for read, schedule, and assignment,
  both in the dispatch script and in the generic tenant-isolation probes
  (`foreign job`, `foreign job schedule`, `foreign job assignment`). A
  nonexistent job UUID returns the same 404, so the tenant-isolation probe
  first proves the fixture exists: the dedicated foreign owner identity
  (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`) must load the
  exact job in its verified distinct tenant (`foreign job positive
  control`) before and after the smoke denial, and the validator refuses
  PASS without that proof. The smoke organization ID (`smoke_org_id` /
  `BETA_SMOKE_ORG_ID`) is likewise required for `s056` — label-only tenant
  configuration cannot certify dispatch. The ordinary foreign
  Customer/Project fixture requirement still applies.

The dispatch script writes only masked identity metadata, synthetic record
IDs, the probed window, and boolean checks to `s056-dispatch-report.json`.
It never persists owner/technician storage state and never records
credentials. Missing technician/foreign-job/foreign-owner fixtures or smoke organization ID, a stale dispatch
report, missing screenshots, missing exact SHA correlation, or any failed
assertion keep S056 **NOT READY**; preflight reports missing fixtures as
NOT READY and a full run refuses to start without them.

## S057 certification scenario

The `s057` scenario certifies the already-shipped mobile field execution
vertical (plan:
`docs/architecture/S057_MOBILE_FIELD_EXECUTION_CERTIFICATION_PLAN.md`): the
assigned technician's day from dispatched work through travel, arrival,
notes, pause/resume, completion, and failure recovery. It does not create a
new lifecycle, offline mode, field persistence model, role, or permission.

The canonical capture runs unchanged; the scenario additionally runs
`s057-field-evidence.mjs` after the tenant-isolation probe, reusing the S056
fixtures unchanged — the dedicated synthetic **technician**
(`BETA_RC_S056_TECHNICIAN_EMAIL` / `BETA_RC_S056_TECHNICIAN_PASSWORD`, active
assignable technician member of the smoke organization), the foreign job
fixture (`BETA_RC_FOREIGN_JOB_ID`) with its foreign-owner positive control,
and the `smoke_org_id` input. No new fixture secret is introduced. It must
prove, in one run:

- the owner schedules, assigns, and dispatches a run-scoped job (with an
  unassigned sibling job in the same org), and the technician accepts the
  assignment;
- assignment scoping: the technician's job list contains the assigned job
  and not the unassigned sibling, the unassigned job read is denied
  403/404, the Field workspace does not render the unassigned job even via
  a direct `/field?job=` deep link, and field actions/notes on the
  unassigned job are denied;
- readable job context in the Field workspace at 390 and 768 (1440 extra):
  job title, customer, project, service address, work briefing, and the
  next permitted action (`s057-field-assigned` screenshots), plus the
  completed context with the field note at 390/768
  (`s057-field-completed`);
- permitted lifecycle actions succeed from eligible states, driven through
  the shipped Field UI at the acceptance widths (390: start travel, pause,
  complete, and the field note; 768: arrive, resume) with API reads
  verifying each persisted state — and are refused with HTTP 409 from
  ineligible states (arrive/pause/resume/complete from dispatched;
  complete from paused), leaving the job status unchanged; a reasonless
  pause in the Field UI renders a visible alert and does not move the job;
  retained Field screenshots are full-page so the briefing and notes below
  the fold are inside the image;
- retry-safe errors: a repeated `start-travel`, a stale-`expectedUpdatedAt`
  `arrive`, a reasonless `pause` (HTTP 400), and a repeated `complete` all
  fail closed without corrupting state or duplicating audit events;
- a field note posted by the technician persists through the notes endpoint
  and the job detail payload, attributed to the technician
  (`authorUserId`), and is visible to the owner;
- audit events: exactly one `job.travel_started`, `job.arrived`,
  `job.paused`, `job.resumed`, and `job.completed` activity event, each
  attributed to the technician with previous/new status metadata;
- cross-tenant denial: the foreign job is invisible and non-actionable for
  both the technician (read, start-travel, note) and the smoke owner
  (read), with the foreign-owner positive control proving the fixture
  exists in a distinct tenant before denial is accepted; the generic
  tenant-isolation probes additionally deny `foreign job field action` and
  `foreign job note`;
- owner/technician role separation: technician schedule, dispatch, cancel,
  reopen, and assignment mutations are refused with HTTP 403 even on the
  technician's own job, while the owner sees all org work including the
  unassigned job and the technician's note.

The field script writes only masked identity metadata, synthetic record IDs,
the probed window, and boolean checks to `s057-field-report.json`. It never
persists owner/technician storage state and never records credentials.
Missing technician/foreign-job/foreign-owner fixtures or smoke organization
ID, a stale field report, missing screenshots, missing exact SHA
correlation, or any failed assertion keep S057 **NOT READY**; preflight
reports missing fixtures as NOT READY and a full run refuses to start
without them. S057 is DONE only on a retained full non-production `s057`
run passing every check.

## S054 certification scenario

The `s054` scenario certifies the already-shipped estimate-finalization →
proposal → customer review/accept/decline → contractor-refresh vertical
(plan:
`docs/architecture/S054_PROPOSAL_CUSTOMER_ACCEPTANCE_CERTIFICATION_PLAN.md`).
It does not create a new proposal model, status, role, permission,
auth/RLS policy, or schema, and it creates no contract, invoice, or
payment.

The canonical capture stops at the proposal draft for this scenario; the
scenario additionally runs `s054-proposal-evidence.mjs` after the
tenant-isolation probe, reusing the TEST Org smoke owner, the foreign
proposal fixture (`BETA_RC_FOREIGN_PROPOSAL_ID`) with its foreign-owner
positive control, the foreign estimate fixture
(`BETA_RC_FOREIGN_ESTIMATE_ID`), and the `smoke_org_id` input. No new
fixture secret is introduced. It must prove, in one run:

- finalization gates: a proposal cannot be created from a draft estimate
  (HTTP 409) and the estimate cannot finalize before the Review readiness
  checklist is attested (HTTP 409, still draft); after attestation the
  canonical fixed-price estimate finalizes `ready` at exactly $7,105.07
  (subtotal, pre-tax, and tax asserted in cents);
- value/scope transfer: two proposals created from the finalized estimate
  with no explicit price store the estimate total cent-exact and the exact
  scope text, as drafts linked to the estimate and project;
- delivery state: staff send moves both proposals to `sent` with one
  staff-attributed `proposal.sent` delivery each (recipient, previous/new
  status, and the frozen verified snapshot whose total, final price, and
  per-line costs match the estimate in cents); a repeated send is refused
  HTTP 409 and records no second delivery;
- customer portal review: a magic link issued through the staff
  access-token path (`POST /api/proxy/customer-portal/access-tokens`) is
  redeemed through the confirm page into a portal session; the portal
  proposal API and the `/customer-portal/proposals/<id>` review surface
  show the same scope and $7,105.07 amount at 1440/1024/768/390
  (`s054-portal-review` screenshots);
- accept path: at 390px the customer confirms review, prints their name,
  draws a signature, and accepts (`s054-portal-accepted` at 390/768); the
  persisted proposal is `accepted` with signer name/email, signed/responded
  timestamps, and the recorded signature;
- decline path: on the separate second proposal the customer declines at
  768px with a reason (`s054-portal-declined` at 768/390, no acceptance
  offered afterwards); the persisted proposal is `declined` with the
  reason and responded timestamp;
- terminal actions fail closed: a second portal session that loaded the
  accept-path proposal before the decision submits a stale decline and is
  refused visibly with the accepted state intact and no declined delivery;
  staff accept/reject after either decision are refused HTTP 409 with the
  original responded timestamp unchanged;
- audit attribution: exactly one `proposal.accepted` and one
  `proposal.declined` delivery, each portal-channel with
  `actorType: customer_portal`, the customer id, and a portal session id
  and no staff actor, alongside the staff-attributed `proposal.sent`
  deliveries;
- contractor refresh: the staff proposal page shows the acceptance
  (status, signer, amount, next milestone; `s054-contractor-accepted` at
  1440/390) and the decline (`s054-contractor-declined` at 1440/390);
- cross-tenant denial: the foreign proposal is invisible and
  non-actionable for the smoke owner (read/send/decline), the foreign
  estimate cannot be read or turned into a proposal, and the portal
  customer session is denied the foreign proposal at the portal API and
  renders no amounts; the generic tenant-isolation probes additionally
  deny `foreign proposal`, `foreign proposal send`,
  `foreign proposal reject`, and `foreign proposal create`, with the
  foreign-owner positive control proving the proposal fixture exists in a
  distinct tenant before denial is accepted. The proposal script proves
  the estimate fixture the same way, adjacent to its own denial probes:
  the verified foreign-owner session reads the exact estimate before and
  after the smoke owner's denied read and again after the denied
  proposal-create, so a deleted or mistyped estimate UUID fails closed
  instead of passing as isolation proof (`foreignEstimateFixtureVerified`
  plus the `foreignEstimateFixture` proof in the report, both required by
  the validator). No foreign customer/project fixture is required; the
  validator demands only the documented proposal/estimate/owner set;
- bounded scope: no contract or invoice record appears on the synthetic
  project.

The proposal script writes only masked identity metadata, synthetic record
IDs, cent amounts, boolean checks, and the foreign-estimate fixture proof
(fixture/tenant UUIDs and the denial status) to `s054-proposal-report.json`. It
never persists owner/portal/foreign-owner storage state, never records credentials, the
one-time portal token, or the signature image, and takes no screenshot
while a token is in a URL. Missing foreign-proposal/foreign-estimate/
foreign-owner fixtures or smoke organization ID, a stale proposal report,
missing screenshots, missing exact SHA correlation, or any failed
assertion keep S054 **NOT READY**; preflight reports missing fixtures as
NOT READY and a full run refuses to start without them. S054 is DONE only
on a retained full non-production `s054` run passing every check.

## S058 certification scenario

The `s058` scenario certifies the already-shipped invoice readiness →
creation → issue → partial/full payment → derived overdue → voiding →
zero-balance reconciliation vertical (plan:
`docs/architecture/S058_INVOICE_PAYMENT_CERTIFICATION_PLAN.md`). It does
not create a new invoice model, status, role/permission, auth/RLS policy,
schema/migration, or payment-provider integration, and it performs no real
invoice, payment, or customer-money action — synthetics only.

The scenario additionally runs `s058-invoice-evidence.mjs` after the
tenant-isolation probe, reusing the TEST Org smoke owner, the S056
technician fixture (secret names unchanged; technician carries
`billing.read` without `billing.write`), the foreign-owner fixture, and
the `smoke_org_id` input. No new fixture secret is introduced: there is no
`BETA_RC_FOREIGN_INVOICE_ID`; the foreign invoice is a run-created
synthetic in the foreign tenant, proven by foreign-owner positive control
bracketing its denial probes and voided by its owner afterwards. The
generic tenant-isolation foreign customer/project gate still applies. It
must prove, in one run:

- readiness: an invoice cannot price from a draft estimate (HTTP 409) or
  an unaccepted proposal (HTTP 409), and a project-only invoice with no
  pricing source is refused (HTTP 400); the canonical fixed-price
  estimate finalizes `ready` and its proposal is accepted at exactly
  $7,105.07;
- creation fidelity: an invoice priced from the accepted proposal alone
  derives the linked estimate and transfers the sell total, pre-tax
  subtotal, tax percentage, and tax amount cent-exact at the API, with
  allocated lines reconciling to the subtotal; a payment against the
  draft invoice is refused HTTP 409 with no payment recorded;
- issue: staff send moves the invoice to `sent` with `sentAt` and one
  staff-attributed `invoice.sent` delivery; a repeated send is refused
  HTTP 409;
- customer presentation: the portal invoice API carries the same
  cent-exact amounts, the portal view marks the invoice `viewed`, and
  `/customer-portal/invoices/<id>` presents the same truth at
  1440/1024/768/390 (`s058-portal-invoice` screenshots; rendered text is
  asserted whole-dollar, cents stay API-asserted);
- partial payment: a recorded partial payment leaves the cent-safe
  remaining balance, the queue `partiallyPaid` predicate selects the
  invoice, the staff view derives Partially Paid
  (`s058-staff-partially-paid` at 1440/390), and voiding the
  partially-paid invoice is refused HTTP 409;
- permission failures: the technician can read the invoice
  (`billing.read`) but invoice create/send/payment/void are each
  forbidden HTTP 403;
- derived overdue and voiding: a second estimate-derived invoice with a
  past due date is `draft` (not overdue) until sent, then derives
  `overdue` at the API, in the queue `overdue` predicate, in the portal,
  and on the staff page (`s058-staff-overdue` at 1440/390); voiding it
  while unpaid succeeds, removes it from the overdue queue, and a
  repeated void is refused HTTP 409;
- zero-balance reconciliation: the final payment moves the main invoice
  to `paid` with `paidAt`, zero balance, both recorded payments summing
  cent-exact to the sell total, and exactly one `invoice.paid` delivery;
  voiding the paid invoice is refused HTTP 409; staff
  (`s058-staff-paid` at 1440/390) and portal (`s058-portal-paid` at
  768/390) present the same paid truth;
- audit attribution: `invoice.created`/`invoice.sent`/`invoice.paid`
  (and the overdue invoice's `invoice.voided`) are each recorded exactly
  once and attributed to the smoke owner;
- cross-tenant denial: the run-created foreign invoice is invisible and
  non-actionable for the smoke owner (read/send/void/mark-paid/payment)
  and denied to the portal customer, with the foreign-owner positive
  control proving it exists in a distinct tenant before denial is
  accepted (`foreignInvoiceFixtureVerified` plus the
  `foreignInvoiceFixture` proof in the report, both required by the
  validator);
- terminal payment safety fails closed: two concurrent final payments
  against the same remaining balance record exactly one payment (one
  HTTP 201, one HTTP 409, zero balance, no overpayment), a single
  payment exceeding the remaining balance is refused HTTP 409 with no
  payment recorded, and payments after `paid` or on a `voided` invoice
  are refused HTTP 409 with reconciliation unchanged.

The invoice script writes only masked identity metadata, synthetic record
IDs, cent amounts, boolean checks, and the foreign-invoice fixture proof
to `s058-invoice-report.json`. It never persists owner/technician/portal/
foreign-owner storage state, never records credentials or the one-time
portal token, and takes no screenshot while a token is in a URL. Missing
technician/foreign-owner fixtures or smoke organization ID, a stale
invoice report, missing screenshots, missing exact SHA correlation, or
any failed assertion keep S058 **NOT READY**; preflight reports missing
fixtures as NOT READY and a full run refuses to start without them. S058
is DONE only on a retained full non-production `s058` run passing every
check.

## S055 certification scenario

The `s055` scenario certifies the already-shipped accepted-proposal →
contract → customer signature → rendered signed-evidence vertical (plan:
`docs/architecture/S055_CONTRACT_SIGNATURE_CERTIFICATION_PLAN.md`). It
does not create a new contract model, status, role/permission, auth/RLS
policy, or schema/migration, and it performs no real contract or
customer action — synthetics only. Scope interpretation: there is no
customer decline route/status/UI and no contract expiry field on main,
so staff void is certified as the terminal-refusal path, signature
replay refusal and portal session-scope denial are proven on the
contract surface, and decline/expiry are not claimed (portal magic-link
replay/session expiry remain S059's certified baseline). ADR-007 bounds
every claim: in-app signature evidence only, client-reported IP/UA
asserted for presence/provenance, never attestability.

The scenario additionally runs `s055-contract-evidence.mjs` after the
tenant-isolation probe, reusing the TEST Org smoke owner, the S056
technician fixture (secret names unchanged; technician carries
`crm.read`/`billing.read` without `documents.manage`), the foreign-owner
fixture, and the `smoke_org_id` input. No new fixture secret is
introduced: there is no `BETA_RC_FOREIGN_CONTRACT_ID`; the foreign
contract is a run-created synthetic in the foreign tenant (full upstream
chain in that tenant), proven by foreign-owner positive control
bracketing its denial probes and voided by its owner afterwards. The
generic tenant-isolation foreign customer/project gate still applies,
and the bounded canonical capture stops at the proposal draft (no
downstream contract/invoice state). It must prove, in one run:

- creation refusals and freeze: a contract cannot be created from a
  sent-but-unaccepted proposal (HTTP 409) or a second time for the same
  proposal (HTTP 409, one contract retained); three contracts (sign,
  void, race paths) freeze amount/scope/terms cent-exact at the API
  ($7,105.07 canonical; contract pages render cents via
  `formatInvoiceCurrency`, unlike whole-dollar portal proposal totals);
- permission failures: technician contract create/sign/void are each
  forbidden HTTP 403, and a malformed contract id is refused HTTP 400;
- customer review and signature: the portal contract API carries the
  same amounts/scope/terms, `/customer-portal/contracts/<id>` presents
  the same truth at 1440/1024/768/390 (`s055-portal-review`
  screenshots), an other-customer portal session can neither read nor
  sign the contract, and the customer signs through the portal UI at
  390px (typed name + drawn pad; `s055-portal-signed` at 390/768);
- attribution: exactly one `contract.signed` event with
  `actorType: customer_portal`, customer and portal session ids, signer
  email from the customer record, and client-reported IP/UA present;
- terminal refusals fail closed: sign replay (portal + staff),
  void-after-sign, sign-after-void (portal + staff), and repeated void
  are each refused HTTP 409 with exactly one terminal event; concurrent
  portal sign vs staff void has exactly one winner (one HTTP 200, one
  HTTP 409, final status matches the winner);
- audit and refresh: `contract.created` → terminal history is complete
  and ordered with distinct staff/customer actors; staff views refresh
  to signed (`s055-staff-signed` at 1440/390, signature-audit card) and
  voided (`s055-staff-voided` at 1440/390, never "Awaiting customer
  signature"); the portal voided view (`s055-portal-voided` at 768/390)
  renders voided copy, never "Signed on Not recorded";
- rendered evidence: signed and voided contract PDFs from both staff
  (`/api/documents/contracts/<id>/pdf`) and portal routes carry the
  same project/scope/amount truth, the signed PDF names the signer, the
  voided PDF makes no signature claim, and no rendered staff/portal/PDF
  copy overclaims legal status beyond ADR-007;
- cross-tenant denial: the run-created foreign contract is invisible
  and non-actionable for the smoke owner (read/sign/void/PDF) and denied
  to the portal customer (read/sign/PDF), with the foreign-owner
  positive control proving it exists in a distinct tenant before denial
  is accepted (`foreignContractFixtureVerified` plus the
  `foreignContractFixture` proof in the report, both required by the
  validator);
- bounded scope: signing creates no downstream invoice on the synthetic
  project.

The contract script writes only masked identity metadata, synthetic
record IDs, cent amounts, boolean checks, PDF hashes, and the
foreign-contract fixture proof to `s055-contract-report.json`. It never
persists owner/technician/portal/foreign-owner storage state, never
records credentials, the one-time portal token, or the signature image,
and takes no screenshot while a token is in a URL. Missing
technician/foreign-owner fixtures or smoke organization ID, a stale
contract report, missing screenshots, missing exact SHA correlation, or
any failed assertion keep S055 **NOT READY**; preflight reports missing
fixtures as NOT READY and a full run refuses to start without them. S055
is DONE only on a retained full non-production `s055` run passing every
check.

## S053 certification scenario

The `s053` scenario is intended for S053 browser certification, not for
simulating the separate one-question clarification target that production does
not yet implement.

For every viewport it must prove:

- a real authenticated estimate exists in the synthetic tenant;
- an intentionally unmapped scope renders a blocked **Setup required** state,
  cannot enable Apply, and creates no estimate line;
- Athena then produces at least one resolved suggestion from one of the bounded
  certification scopes;
- confidence and governed provenance language are visible;
- generating and locally accepting a suggestion leaves authoritative estimate
  line count unchanged;
- only an explicit Apply creates the reviewed line through the existing
  Estimate Engine path;
- authoritative estimate pricing changes after the applied priced item;
- the added line survives a builder reload;
- the S053-created line is removed before the canonical fixed-price beta flow
  continues, so existing tax/markup assertions remain independent;
- tenant isolation includes a POST to the foreign estimate's Athena draft route
  and requires a 403/404 denial. The `s053` scenario therefore requires
  `BETA_RC_FOREIGN_ESTIMATE_ID` in addition to the ordinary foreign resource fixture.

If a deployment cannot produce a resolved priced suggestion, cannot prove the
setup-required state, lacks exact deployed-SHA correlation, or cannot deny both
foreign-estimate Athena draft and apply requests, the scenario fails. Those are
evidence failures to investigate; the runner must not silently substitute a
custom line or mark S053 certified.

## S061, S062, and S063 certification scenarios

The `s061`, `s062`, and `s063` scenarios certify already-shipped
verticals following the s064/s066/s067 pattern: canonical capture
unchanged, then the bounded module after the tenant-isolation probe,
existing fixtures only, exact SHA correlation forced. Dispatch order is
gated by certification prerequisites, not by build order: `s063` first
(S052/S054 DONE), then `s062` (S058 prerequisite DONE; DONE flip waits
its own retained evidence), then `s061` (S060 prerequisite DONE; DONE
flip waits its own retained structural evidence). The full assertion lists,
fixture rules, and dispatch commands live in the per-sprint contracts
(`docs/testing/S061_TODAY_PAGE_EVIDENCE.md`,
`docs/testing/S062_UNIVERSAL_CREATE_EVIDENCE.md`,
`docs/testing/S063_CRM_PIPELINE_EVIDENCE.md`); the validator fails closed
on a missing/stale report, any named check not passing, missing
screenshots at the required widths, missing isolation probes or the
foreign-project positive control, or missing SHA correlation. Text
assertions are case-insensitive (CSS-uppercased eyebrows surface
uppercased in innerText), amounts use each surface's own currency shape
(CRM whole-dollar vs Today cent-exact invoice balance), locators are
scoped and counted before clicking, and record ids come from URLs/API
responses. None of these sprints is DONE until a retained full
non-production run of its scenario passes every check at the exact
staging SHA and its certification prerequisites are DONE.

## S066, S067, S064, S065, and S060 certification scenarios

The `s066`, `s067`, `s064`, `s065`, and `s060` scenarios certify already-shipped verticals
whose certification prerequisites are DONE (S057, S056, S053, S053, and
S051/S052/S056/S058 respectively). Each runs the canonical capture unchanged, then its bounded
module after the tenant-isolation probe, reusing existing fixtures only and
forcing exact SHA correlation. The full assertion lists, fixture rules, and
dispatch commands live in the per-sprint contracts
(`docs/testing/S066_MOBILE_JOB_WORKSPACE_EVIDENCE.md`,
`docs/testing/S067_SCHEDULE_VISIT_CONTINUITY_EVIDENCE.md`,
`docs/testing/S064_ASSEMBLY_PICKER_EVIDENCE.md`,
`docs/testing/S065_PROJECT_TAKEOFF_EVIDENCE.md`, and
`docs/testing/S060_TODAY_COMMAND_BOARD_EVIDENCE.md`); the validator fails closed
on a missing/stale report, any named check not passing, missing screenshots
at the required widths, missing isolation probes or positive controls, or
missing SHA correlation. Text assertions are case-insensitive (CSS-uppercased
labels surface uppercased in innerText), amounts are asserted API-side
numerically or with the surface's own currency formatter, locators are scoped
and counted before clicking, and record ids come from URLs/API responses.
None of these sprints is DONE until a retained full non-production run of its
scenario passes every check at the exact staging SHA.

## S097 certification scenario

The `s097` scenario certifies the customer portal end-to-end on the
synthetic TEST Org (staging only, exact SHA correlation): staff
portal-link issuance (exact contract, 7-day expiry), browser redemption,
session scope, portal proposal accept/decline decisions, contract
signature, invoice view/payment handoff (viewed marking, balance truth,
PDF, rendered page at 1440/390), replay and revocation denial (before
and after redemption), technician and unauthenticated denial, and
cross-tenant denial against run-seeded foreign proposal/contract/invoice
records, reusing the S056 technician and foreign-owner fixtures (no new
secret). Legs no HTTP caller can observe in one run (S074 delivery
dispatch, access-token and session expiry passage) are recorded verbatim
as gap records in `s097-portal-report.json` and the validator fails a
report that drops them. See `docs/testing/S097_PORTAL_EVIDENCE.md`.
S097 is not DONE until a retained full staging run passes at the exact
staging SHA; merging the scenario is not evidence.

## S102 certification scenario

The `s102` scenario certifies deposit + payment-schedule terms on the
synthetic TEST Org (staging only, exact SHA correlation): negative
schedules (over-total, sum mismatch, percent >100/zero, fixed zero/negative)
refused with no partial write; percent deposit + fixed progress + remainder
balance authoring summing cent-exact to the proposal total; send freezing
the customer package so a post-send live edit never reaches the portal;
acceptance freezing the sent schedule into a billing plan; deposit-due and
past fixed-date due visibility in the plan and the portal deposit
(rounded whole dollars), with org due-queue presence asserted only
when the bounded queue is provably untruncated (a full 100-row queue
may omit this run's milestones without failing); milestone bill → partial payment → paid
transitions; accepted terms immutable (409); the contract snapshot carrying
the schedule exact; proposal/project/portal browser surfaces at 1440/390;
and technician write denial (403), foreign-tenant denial, portal
other-customer denial, and unauthenticated denial (401). It reuses the
S056 technician and foreign-owner fixtures plus the pinned TEST Org
(`smoke_org_id`); no new secrets. Legs main cannot support — splitting one
payment across milestones, a fixed-date cron sweep (due is read-time
derivation by design), the contract-PDF schedule section (probed live; the
gap retires itself if it lands), and a direct DB RLS probe (the
`app/tests/rls.integration.ts` S102 case covers forced RLS, but this
scenario does not run or SHA-correlate it, so no same-SHA proof is
claimed) — are recorded
verbatim as gap records in `s102-payment-terms-report.json`, never asserted
around; the validator fails closed on a missing/stale report, any named
check not passing, inexact gap records, missing screenshots, or missing SHA
correlation. S102 is not DONE until a retained full staging run passes at
the exact staging SHA (promotion order behind S094/S097 is a governance
call recorded separately).

## S098 certification scenario

The `s098` scenario certifies multi-role multi-viewport contractor
handoffs in one correlated run on the synthetic TEST Org (staging
only, exact SHA correlation): owner (1440/768), admin (1440/1024),
dispatcher/office (1440/768), technician (768/390), and customer
portal (1440/390) cells on one seeded synthetic project, each with a
business assertion, responsive screenshot, and retained
console/network failure lists (empty on pass), plus foreign-tenant
denial, unauthenticated 401, and a credential scan over the
serialized report. It reuses the smoke owner, S052 admin, S056
technician, and foreign-owner fixtures. No dispatcher fixture is
provisioned today, so without `BETA_RC_S098_DISPATCHER_EMAIL`/
`_PASSWORD` secrets the dispatcher cells are recorded verbatim as
the exact `dispatcher-fixture-not-provisioned` gap in
`s098-multi-role-report.json`, never substituted; provisioning the
fixture retires the gap. The validator fails closed on a
missing/stale report, any named check not passing, inexact gaps,
missing screenshots, or missing SHA correlation. See
`docs/testing/S098_MULTI_ROLE_EVIDENCE.md`.

## Viewports

| Name | Size |
| --- | --- |
| Desktop | 1440 × 1000 |
| Small Desktop | 1024 × 900 |
| Tablet | 768 × 1024 |
| Mobile | 390 × 844 |

Each viewport renders in its own browser context and its own workflow pass.
Desktop screenshots are never resized to stand in for a smaller viewport;
`validate-artifacts.mjs` reads each PNG's IHDR chunk and fails the run if an
image's intrinsic width does not match the viewport it claims.

The 390px and 768px runs carry the same responsive gate as every other
checkpoint: horizontal overflow beyond a 2px tolerance fails the run. A
functional backend behind an unusable mobile UI does not pass.

## Checkpoints

`beta-<viewport>-<sequence>-<checkpoint>.png`, for example
`beta-390-05-estimate-reloaded.png`.

| Sequence | Checkpoint | Required |
| --- | --- | --- |
| 01 | `authenticated-shell` | yes |
| 02 | `project-or-customer` | yes |
| 03 | `estimate-edit` | yes |
| 04 | `estimate-pricing` | yes |
| 05 | `estimate-reloaded` | yes |
| 06 | `estimate-finalized` | yes |
| 07 | `proposal` | yes |
| 08 | `downstream-state` | optional |

Every checkpoint is truth-checked before it counts: a login screen, a 404, a
server error, an empty body, or a page stuck on its loading state is rejected as
evidence rather than saved as a passing screenshot.

## Artifacts

```text
beta-evidence/
  metadata.json
  rc-target.json
  auth-setup-report.json
  tenant-isolation-report.json
  s052-role-report.json          # present for s052 scenario
  s056-dispatch-report.json      # present for s056 scenario
  s057-field-report.json         # present for s057 scenario
  s054-proposal-report.json      # present for s054 scenario
  s060-today-report.json          # present for s060 scenario
  s061-today-report.json          # present for s061 scenario
  s062-universal-create-report.json # present for s062 scenario
  s063-crm-report.json            # present for s063 scenario
  s064-assembly-picker-report.json # present for s064 scenario
  s065-takeoff-report.json # present for s065 scenario
  s066-field-workspace-report.json # present for s066 scenario
  s067-schedule-visit-report.json  # present for s067 scenario
  s076-slo-report.json             # present for s076 scenario
  s077-operator-report.json        # present for s077 scenario
  1440/ screenshots/ capture-report.json workflow-records.json
  1024/ ...
  768/  ...
  390/  ...
```

Retained for 30 days. Before upload, the bundle is scanned for cookie jars,
Supabase auth tokens, TradeOS session cookies, and bearer tokens; a match fails
the run rather than publishing the artifact.

On a login timeout, `auth-setup.mjs` additionally captures
`auth/login-failure.png`, `auth/login-failure.txt` (page URL + visible body
text), and `auth/login-failure-diagnostics.json` (URL, body text, the inline
`.server-error` text, console errors, and failed requests collected during the
login attempt), and records the summary as `loginFailureDiagnostics` in
`auth-setup-report.json`. The capture is best-effort and carries no credential
material: `innerText` excludes field values and password inputs render masked
in the screenshot.

`metadata.json` records repository, commit, branch, preview URL, environment,
deployment SHA correlation, workflow, smoke tenant, viewports, timestamps, and
per-check results. It contains no passwords, tokens, cookies, or storage state.

## Safety

- **Production destruction guard.** `app/db/seed/productionGuard.ts` refuses to
  run the destructive seed when `DATABASE_URL` points at a known production
  host or when `NODE_ENV`, `APP_ENVIRONMENT`, or `VERCEL_ENV` is `production`.
  An unset or unparseable `DATABASE_URL` is also refused, because the target
  cannot be identified. Hostname matching alone is not sufficient: Supabase
  pooler URLs (`aws-0-<region>.pooler.supabase.com`) carry the project ref in
  the *username*, so the guard extracts the ref from either position, and
  refuses any Supabase-managed host whose ref it cannot determine. There is no
  override flag; the supported fix is to stop pointing `DATABASE_URL` at
  production. Refusal messages never echo the connection string.
- **Non-production RC only.** Production hosts, the Production alias, and
  `-git-main-` previews are all refused.
- **Proven data plane.** Mutating runs require a non-production Supabase ref.
- **No committed session material.** `.gitignore` excludes `**/.auth/`,
  `*storage-state*.json`, `*storageState*.json`, `artifacts/`,
  `playwright-report/`, and `test-results/`.
- **Least privilege.** The workflow declares `permissions: contents: read`, uses
  no `pull_request_target`, and has no `continue-on-error` on any
  release-critical step.

## Not yet covered

The customer magic-link portal (`web/src/app/customer-portal/**`, ADR-010) landed
on `main` after this suite was written and is **not** exercised by it. The
canonical workflow here is the contractor-side path, which ends at the invoice;
it does not obtain a magic link, redeem it, or assert the portal's security
contract.

Validating that surface — replay, expiry, cross-tenant token use, customer
scope, and signature attribution — is genuine beta-evidence work and is tracked
as follow-up. Until it exists, a passing run of this suite says nothing about
customer-portal security, and must not be cited as if it did.

## Acceptance criteria

A run is PASS only when all of these hold in the same run:

- the RC URL resolved unambiguously to an approved non-production host;
- environment identity matched;
- the data plane was proven non-production;
- authentication passed and the session was scoped to the expected tenant;
- all four viewports passed;
- every required checkpoint was captured, non-empty, and at the correct width;
- every business assertion passed, including save/reload persistence, the
  shipped pricing/tax totals, proposal value transfer, and the invoice billing
  sell price rather than direct cost;
- the tenant-isolation probe denied every foreign resource;
- artifact validation passed and no credential material was detected.

Any FAIL means beta evidence is NOT READY. A PARTIAL result (a targeted
single-viewport run) is not evidence either. Absence of a run means UNVERIFIED —
documentation and configuration are never substitutes for a passing run.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `RC_URL_UNRESOLVED` | no URL from any source | pass `rc_base_url` or set `BETA_RC_BASE_URL` |
| `RC_URL_AMBIGUOUS` | sources disagree | make the input and the variable agree, or clear one |
| `RC_URL_TRACKS_MAIN` | targeting the `-git-main-` alias | use a branch Preview or a dedicated staging deployment |
| `DATA_PLANE_UNPROVEN` | `BETA_RC_SUPABASE_PROJECT_REF` unset | set it to the RC Supabase project ref |
| `DATA_PLANE_IS_PRODUCTION` | RC shares Production's database | give Preview its own Supabase project or branch |
| `ENV_MISMATCH` | expected/actual disagree | align both to `preview` or `staging` |
| `SHA_MISMATCH` | deployment predates the commit | wait for the deployment, then re-run |
| Login times out | wrong credentials or unreachable deployment | verify the smoke identity and that the Preview is READY |
| `has no organization` | identity authenticated but unprovisioned | complete smoke tenant onboarding |
| `not scoped to the expected smoke tenant` | identity belongs elsewhere | fix `smoke_tenant_label` or the identity's membership |
| `failed the 390px quality gate` | genuine mobile overflow | fix the responsive defect; do not widen the tolerance |
| `WRONG_WIDTH` | screenshot width ≠ viewport | do not resize screenshots; capture at the real viewport |
| `Evidence bundle contains session material` | credential material reached the bundle | remove it; never relax the scan (the artifact upload is skipped when this fails) |
| `ENV_UNDERIVABLE` | host is not a recognised TradeOS deployment | target an approved Preview or staging deployment |
| `No tenant-isolation probe could be constructed` | no probeable foreign resource id was supplied | provide a foreign Customer or Project, or run `s053` with `BETA_RC_FOREIGN_ESTIMATE_ID` |
| viewport shows `STALE` | a capture report is left over from an earlier run | clear the evidence directory and re-run |
| `Overall: PARTIAL` | a targeted `--viewport` run | run the full matrix for a release gate |


## Preview configuration attestation

The S027 identity check fetches the full Vercel project environment inventory
before selecting the frontend's effective `NEXT_PUBLIC_SUPABASE_URL`. Vercel's
`gitBranch` query filter can omit shared values, but a shared value cannot prove
what an immutable deployment used after a branch override is deleted. The local
contract therefore requires the selected deployment's exact branch override,
ignores Production and other branches, and rejects configuration newer than the
deployment until redeployment. No environment values or credentials are written
to identity evidence; only the selected Supabase project ref is kept.

The RC authentication lifecycle smoke scopes credential-error alerts to the login
form. A page-wide alert can be Next.js's route announcement after successful
navigation and must not be interpreted as a rejected login. Dashboard URL,
refresh persistence, logout, and protected-route denial still remain required.

### Canonical Customer → Project evidence selector recovery (2026-10-30)

Staging orchestrator run [41007794872](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/41007794872) proved an authenticated shell, current database ledger, matching Vercel deployments, and staging SHA, but then failed at the **1440px** capture on `input[type="hidden"][name="customerId"]` with a 30-second timeout. The source Project form supports a hidden `customerId` when a tenant-scoped Customer context is resolved and a `select[name="customerId"]` when it is not; the capture harness assumed only the first state.

The evidence capture now reads the exact Customer ID from either valid form control, **without selecting or altering the linked Customer**. A missing control, unexpected type, empty ID or mismatch fails immediately. It subsequently fetches `/api/proxy/projects/:id` and requires the persisted `customerId` to equal the server-created Customer, for every canonical viewport. The `s052` scenario retains its stricter requirement for the resolved hidden customer context, plus saved ServiceAddress checks and reload persistence. This is a test-harness fix, not a waiver of Customer/Project tenant isolation or proof of hosted browser success. The protected staging workflow must rerun at one exact SHA for actual 1440/1024/768/390 artifacts.

## Invited PDF beta scenario — 2026-11-06

`beta_pdf` reuses the canonical runner and S053 review-first AI checks, then manual estimating, pricing, finalization and Proposal snapshot checks. It requires exact SHA correlation and foreign Customer, Project, Estimate, Athena draft/apply, and Proposal PDF denial. It downloads the saved Proposal through the authenticated document route, retains synthetic `proposal.pdf` plus a run/Proposal/hash receipt at each width, verifies Proposal snapshot reload, and stops before Send/Accept/Contract/Invoice. Canonical/s052/s053/s056 keep their downstream behavior.

Configure new GitHub secret `BETA_RC_FOREIGN_PROPOSAL_ID` (runtime `BETA_FOREIGN_PROPOSAL_ID`) in addition to the existing foreign fixtures. Dispatch `scenario=beta_pdf` in the existing workflow; preflight checks configuration without claiming evidence. Local: `npm run beta:evidence -- --scenario=beta_pdf --allow-mutations`. Missing fixtures, uncorrelated SHA, stale report identities, wrong scenario, missing/changed PDF or failed denials prevent PASS. A partial width remains PARTIAL.

PDF signature/end marker, content type and hash prove transport/integrity only. Renderer tests and visual PDF total/branding inspection remain separate gates. Metadata explicitly records the limited evidence scope and grants no release approval. The S053 validator now requires the actual current capture assertion, “reviewed Athena saved-line IDs survive an authenticated hard reload”; the old assertion name could never pass current capture output. See [the cohort runbook](../operations/INVITED_BETA.md) for all remaining launch gates.

### Foreign Proposal fixture proof (PR #933 review repair)

`beta_pdf` also requires dedicated synthetic `BETA_RC_FOREIGN_OWNER_EMAIL`, `BETA_RC_FOREIGN_OWNER_PASSWORD`, and `BETA_RC_FOREIGN_OWNER_ORG_ID`, mapped to the corresponding `BETA_FOREIGN_OWNER_*` runtime variables. Preflight and full-run gates require their presence before capture. The isolation script signs in separately without persisting session state, checks authenticated Settings against the pinned organization and owner/admin role, and requires a different organization from the smoke session. It reads the exact Proposal through its owner's scoped API before and after the smoke PDF request. Missing/deleted fixtures, wrong tenant/role, expired login or readable foreign PDFs fail; a bare 404 is not proof. The validator requires the resulting fixture/tenant proof. Login failures are redacted and no foreign cookies are retained. These fixtures must be provisioned through existing approved nonproduction controls; no permissions or production configuration are changed.

PR #933 follow-up: fixture proof must belong to the same passing foreign-PDF probe; when route/status fields are present, they must match that proof’s Proposal ID and HTTP status. Legacy compact reports may omit those fields. Split proof/PASS entries and mismatched routes/statuses fail validation.

Managed local runs may opt into inherited HTTPS proxy routing with `NODE_USE_ENV_PROXY=1`; both browser navigation and context API requests use that proxy. Multiline Playwright call logs are excluded from retained error messages because they can contain session cookies. Signed URL queries and credential headers are redacted.

Network acceptance blocks all application and unknown external failures. Only the exact GET for Vercel's optional preview-feedback script is classified separately in `excludedPreviewRequests`; that failure is retained, never labelled as a successful request.


### S052 role continuity harness repair

The admin capture follows the same saved UUID Project redirect as the owner
capture, then independently checks the persisted Customer link, address and
scope through the authenticated API. Settings opens Costbook by default; the
capture selects General through the visible desktop/mobile navigation before
checking the exact Company name. Admin proof and artifact validation require
all four canonical widths, including 1024.

Inactive membership evidence waits for an explicit application denial rather
than Next.js's empty route-announcer alert. It accepts only the existing
not-provisioned or no-active-organization-membership messages, still requires
HTTP 401/403 from Settings, and rejects dashboard navigation. Synthetic
Supabase fixture subjects must equal the verified JWT subject exactly; a
fixture-only prefix is not an application identity mapping.
