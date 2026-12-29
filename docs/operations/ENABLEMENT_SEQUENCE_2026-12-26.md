# Enablement sequence — dark features (Dec 26, 2026)

Billy said "enable" Dec 26 02:15 EST. Serving is paused (Vercel Fluid
Active CPU fair-use pause, ends Jan 23, 2027), so NOTHING here enables
production. This branch (`prep/enable-local-dec26`, unpushed, zero
deploys) stacks every dark lane on origin/main `2e0b3f224`, enables the
flags in LOCAL env files only (gitignored `app/.env`, `web/.env.local`),
and sequences the exact flips for when serving returns.

Code defaults stay OFF on purpose: flipping a default to true would
enable production on merge+deploy with no env flip, skipping staging
proof and Billy's production click. Enablement = env flip per
environment, in this order, after staging proof at the exact SHA.

## Stack (21 lane commits + this enablement commit)
Leads qualification + CRM messaging `f8b01db2b` · Q2 wrong-photo fix
`07162b096` · portal Request changes `a60a8712d` · Q3 S-C/S-D/trigger
`603049fae c9fc60abe 7e6ae6506 c7f4e3517` · Q4 UI `4b3da239a 16635d909
0e31547f1` · formula `7bcad7f72 b6c305a8d 5555ef5ba 2092d5709` ·
transport `5ec7af1ed 1a6d96ed8` · TOTP custody `ce8142b8e cf8ef16ed` ·
S101 tour `22284fe90 d9bc46872`. S103 already merged (#1596), sandbox
fence only. Integration conflicts resolved: migration manifest union
(count 121, sorted), athenaToolFeatureFlags grants web-research AND
formula flags, registry registers both dark tools, layout renders
GuidedTour + AthenaActualsNotice, Athena page keeps tour scope + Q3 panel.

## Per feature: flag / local / gated
| Feature | Flag(s) | Local | Before production |
|---|---|---|---|
| CRM messaging | PROJECT_MESSAGING_ENABLED (app+web) | ON | notification channel + Billy customer-send word; migration 20261226020000 |
| Portal Request changes | PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED (app+web) | ON | staging portal proof; migration 20261226010000_add_portal_proposal_request_changes |
| Q2 extraction | ATHENA_PHOTO_INTAKE_ENABLED + ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED | ON (fixture fallback without provider key) | signed-in staging proof, Billy watching; flip both together |
| Q3 web research | ATHENA_WEB_RESEARCH_ENABLED + per-org allowWebResearch (default OFF) | ON (org opt-in still required) | S-D eval floor 1.0 + staging evidence; migration 20261225120000 |
| Q4 actuals | ATHENA_ACTUALS_LEARNING_ENABLED (org default ON once flipped) | ON | notice UI in same release (in stack), two-tenant isolation proof, Billy copy already approved Dec 25 |
| Formula | ATHENA_FORMULA_REGISTRY_ENABLED | ON | planner routing landed Dec 26 (exact id/title asks, sizing refused); staging proof harness; ask-first/banner/D2 always |
| Transport | ATHENA_VOICE_ENABLED, ATHENA_PHOTO_INTAKE_ENABLED, ATHENA_CONVERSATIONS_ENABLED | ON | staging signed-in proof per channel |
| TOTP | TOTP_ENROLLMENT_ENABLED / TOTP_ENFORCEMENT_ENABLED | enrollment ON, enforcement OFF locally | Billy enrolls first, custody keys placed, THEN enforcement — never enforcement-first (lockout) |
| S101 tour | none (per-user state, fail-open) | ON by construction | migration 20261221120000; staging render check |
| S103 payments | PORTAL_PAYMENTS_SANDBOX + sk_test_ key | fence ON, no key = fail-closed | live money = Billy hard gate, separate word; never flip sandbox fence in production |

## Serving-restore sequence
1. Push branch, PR bar (green exact head, zero unresolved threads).
2. Merge dark. Production migration approval = Billy's GitHub click,
   same day as code deploy (Dec 14 lesson). New migrations: tour,
   web-research budget reservation, lead qualification, project
   messages, portal request changes (Q3/Q4/S103/TOTP/conversations
   migrations already on main — verify applied state, do not assume).
3. Staging: promote, verify /health SHA, flip staging flags, run
   proofs — Athena queue is one dispatch:
   `node app/scripts/beta-evidence/athena-enablement-evidence.mjs`
   (Q1 citation → Q2 extraction → formula → Q4 actuals → Q3 research;
   legs, preconditions, pass bars, Billy's part per item; dry-run
   manifest, operator legs attested never auto-passed). Messaging/portal
   synthetic-only; TOTP enrollment with Billy).
4. Production flips in order Q2 -> formula -> transport -> portal
   Request changes -> Q4 (notice live) -> Q3 (env, then per-org
   opt-in) -> messaging (only with notification + Billy word) ->
   TOTP enforcement (only after Billy enrolled) -> S103 live (separate
   money word, not in this sequence).
5. Rollback per feature = flag false; no data rollback. S101 tour
   rollback = revert (no flag).

Hard gates honored: no production enablement, no live money, no
customer sends, no production env vars touched, zero deploys, unpushed.
