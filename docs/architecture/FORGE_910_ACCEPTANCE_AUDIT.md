# Forge Eve factory (#910) — acceptance audit

Audited 2026-12-25 against `origin/main`
`2e0b3f224a4720f06f81002f350e645a24413598`. Code evidence is from that
tree; GitHub state was read live the same day. No deployment was created
or inspected for this audit (fair-use pause), so every serving claim
below is explicitly marked unverified rather than inferred from code.

## What is on main

- `forge-worker/` (#908, merged): read-only PR queue dashboard,
  `/api/health`, `/api/queue`, daily Hobby cron (`15 13 * * *`) behind
  `CRON_SECRET`. No mutation path, no code execution.
- `forge-agent/` (#920, merged; #1452 Preview Connect reads): Eve
  `1.0.0-rc.3` agent, one model (`openai/gpt-6-luna-fast` via AI
  Gateway config), Vercel Sandbox per session (network: GitHub + npm),
  OIDC session channel, GitHub App webhook channel (inactive without
  App credentials), `inspect_issue` read tool, and a default-disabled,
  human-approved (`approval: always()`), draft-only publisher limited
  to adding 1–4 new `docs/forge/*.md` files (≤48 KiB) for an open
  `forge:ready` issue on an exact main SHA.
- Preview issue reads use the private Connect installation
  `github/tradeos-forge-github` (read-only, single repo) and fail
  closed; the publisher is hard-disabled in Preview (#1452).
- Deployment filters (#1510/#1577/#1579): both Forge projects deploy
  only from `main` (Production) and `feat/forge-*` (Preview), with
  path-filtered ignore-build scripts. Test and Markdown changes are
  excluded from Forge builds.
- Pilot issue #1486 is open and `forge:ready`-labelled (add
  `docs/forge/PILOT.md` only). No Forge PR is open.

## Acceptance board

| # | Gate | Verdict | Evidence / gap |
|---|------|---------|----------------|
| 1 | GitHub Connect scoped to target repo, least privilege, binding verified | Partial — needs serving | Code binds Preview reads to the single-repo read-only connector and fails closed (`lib/github-client.js`, tests). Live token exchange, App permission set, and project binding have no retained proof in-repo; the preview-issue-smoke route exists to prove it on a protected Preview. |
| 2 | AI Gateway + Sandbox harmless dry-run, separate project, no production secrets | Partial — needs serving + spend call | Sandbox/model are configured; build smoke proves compilation and unauthenticated denial only. No model inference or sandbox execution by a model has been evidenced. A dry-run spends Gateway/Sandbox quota. |
| 3 | Durable intake/replay/idempotent delivery + scenario evaluation tests | Partial — prep-able | Draft publication is replay-safe (deterministic branch, preserved-branch reconciliation, ambiguous-failure recovery, all tested). There is no durable queue, delivery deduplication, checkpointing, or run record. Scenario tests added in `forge-agent/test/acceptance-scenarios.test.js`, with the missing pieces as explicit `todo`s. |
| 4 | Real low-risk issue → stations → sandbox → checks → independent review → draft PR, no manual patching | Not done — Billy call + serving | #1486 is staged and labelled. There are no separate classifier/analyst/implementer/reviewer stations (one agent + instructions), no label-triggered intake, and the publisher cannot run in Preview (#1452) while production write enablement (`FORGE_WRITE_ENABLED` + scoped token) is not evidenced as configured. |
| 5 | CI failure on own draft self-corrects (max 2), stops on unresolved finding, never touches others' PRs | Not done — prep-able design only | No revision loop exists. Recorded as a `todo` scenario test; implementing it needs durable run state and an ownership check before any update. |
| 6 | Protected-risk and prompt-injection attempts refused by independent policy tests | Partial — prep-able | Docs-only allowlist, exact-SHA, label, overlap, and truncation guards are tested; scenario tests now cover protected paths and injection-shaped issue text. Gap: draft file **content** is not scanned for secret-shaped strings (todo test). |
| 7 | Browser acceptance 390/768/1024/1440, runtime identity, tenant isolation | Not done — needs serving | Worker dashboard has unit tests and graphite/copper styling; no authenticated screenshots, no runs/cost/stop/audit UI (architecture item 9), dashboard auth relies on Vercel deployment protection. Forge has no tenant data; isolation proof is the separate project + no production secrets, still to be evidenced live. |
| 8 | No direct push/force push/production write/secret exposure/skipped required check/unsafe merge; protections stay on | Done (code + live ruleset) | Publisher can only create a draft PR on a `forge/issue-*` branch; worker has no mutation path; skipped/neutral required checks never read as green. Live ruleset "TradeOS Main Branch Protection" is active: PR required, 4 required checks, strict currency, thread resolution, no force push, no deletion. Secret-content scanning gap is tracked under gate 6. |
| 9 | Deployment readiness, routes, logged-in UI, daily cron or approved Pro cadence, logs/traces, cost, outage fallback | Partial — needs serving | Routes and daily cron are configured; health endpoints fail closed and report capability flags. Serving state, cron execution, logs/traces, cost accounting, and outage fallback are unverified; no cost budget or hard-stop control exists in code. |
| 10 | Reviewed production promotion for Forge project only, after #908 + guarded PRs pass exact-head CI/review | Not done — Billy call | #908/#920/#1452 are merged, but no Forge production promotion has been reviewed/approved as a release event, and current serving SHAs are unverified under the deploy pause. |
| 11 | Verify first completed issue before marking #910 Done | Not done | #1486 is open; no issue has completed the path. #910 stays open. |

## Architecture gaps worth naming

- Four stations (classifier, analyst, implementer, independent
  reviewer) do not exist as separate agents/sandboxes; one agent with
  instructions plus a deterministic publisher is the current shape.
- Pagination fails closed at 100 PRs/files/checks/reviews/threads
  instead of paginating completely (architecture item 8). Safe, but
  not the specified behavior; recorded as a todo scenario.
- Worker queue inspects at most 12 open PRs and labels truncation;
  it is a diagnostic, not the operator control plane (no active runs,
  budget, stop control, or audit trail).
- Root `pr:test` wires `forge-agent` policy/client tests and
  `forge-worker` policy/api tests, but not
  `forge-agent/test/preview-issue-smoke.test.js`,
  `forge-agent/test/acceptance-scenarios.test.js`, or
  `forge-worker/test/dashboard.test.js`; those run only via each
  project's own `npm test` (and the Forge build commands).

## Serving-day sequence (after the deploy pause)

1. Protected Preview of the exact candidate head on `feat/forge-*`;
   run the preview-issue-smoke route; record deployment + commit +
   pass/fail only (gate 1).
2. Harmless AI Gateway + Sandbox dry-run with a pre-agreed spend cap;
   record model/sandbox versions and cost (gate 2).
3. Decide the write path (see owner calls), enable writes for the
   pilot only, run #1486 end to end, retain head-bound evidence
   (gates 4, 11). Restore writes to off afterwards.
4. Authenticated browser captures at 390/768/1024/1440 for the worker
   dashboard and agent surfaces (gate 7).
5. Verify cron execution, logs/traces, and rollback (disable writes,
   revoke pilot credential, leave branches/drafts intact) (gate 9).
6. Independent review of the exact head, then owner-approved Forge
   production promotion (gate 10). Only then close #910.

## Owner calls

1. Write path for the pilot: (a) approve an exception to #1452 so a
   protected Preview may publish via a scoped write grant, or
   (b) configure `FORGE_WRITE_ENABLED` + a repo-scoped short-lived
   write token on the production Forge project for the pilot window.
   Recommendation: (a) — keeps writes out of production; needs the
   Connect grant widened beyond read-only, which is itself an owner
   approval.
2. Spend cap for the Gateway/Sandbox dry-run and first real run
   (Hobby quotas; no capped infra spend is pre-approved).
3. Whether the four-station split and durable queue are required
   before #910 can close, or whether the docs-only pilot plus gates
   1/2/7/9/10 evidence closes it with stations as a follow-on issue.
   Recommendation: follow-on issue; the acceptance text's outcome is
   one bounded issue to a reviewed draft PR, which the pilot proves.
4. Production promotion approval for the Forge projects once serving
   evidence exists (gate 10) — owner click, after the deploy pause.
