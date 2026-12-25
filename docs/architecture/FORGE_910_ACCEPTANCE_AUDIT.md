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
| 6 | Protected-risk and prompt-injection attempts refused by independent policy tests | Partial — prep-able | Docs-only allowlist, exact-SHA, label, overlap, and truncation guards are tested; scenario tests now cover protected paths and injection-shaped issue text. Draft content secret-shape scan added locally 2026-12-25 (unpushed): `scanForSecrets` in `lib/policy.js`, refused in `validateDraft`, scenario test covers 9 shapes + placeholder allowances. Closes when merged + exact-head CI green. |
| 7 | Browser acceptance 390/768/1024/1440, runtime identity, tenant isolation | Not done — needs serving | Worker dashboard has unit tests and graphite/copper styling; no authenticated screenshots, no runs/cost/stop/audit UI (architecture item 9), dashboard auth relies on Vercel deployment protection. Forge has no tenant data; isolation proof is the separate project + no production secrets, still to be evidenced live. |
| 8 | No direct push/force push/production write/secret exposure/skipped required check/unsafe merge; protections stay on | Done (code + live ruleset) | Publisher can only create a draft PR on a `forge/issue-*` branch; worker has no mutation path; skipped/neutral required checks never read as green. Live ruleset "TradeOS Main Branch Protection" is active: PR required, 4 required checks, strict currency, thread resolution, no force push, no deletion. Secret-content scanning prepped locally, tracked under gate 6. |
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

## Owner decision 2026-12-25 (Billy, recorded on #910)

1. **Write path: protected Preview write grant** (option a). No
   production Forge token. The Connect grant widening beyond read-only
   and the scoped exception to the #1452 Preview hard-disable are
   owner approvals at pilot time; grant is pilot-window only and
   revoked/restored to read-only afterwards.
2. **Close scope: docs pilot + evidence closes #910.** The
   four-station split and durable queue become a follow-on issue
   (draft below), not a #910 blocker.
3. **Spend cap: none approved.** No AI Gateway/Sandbox dry-run spend
   until Billy names a cap; gate 2 stays partial until then. Nothing
   in the pilot sequence below spends beyond ordinary deployment of
   the protected Preview once serving returns.

## Pilot sequence (serving-day, in order)

1. Push/merge this audit + secret-scan lane and the #1486 PILOT.md
   prep as ordinary reviewed PRs at the merge bar (docs/test paths;
   forge-agent policy change triggers one path-filtered Forge build).
2. Protected Preview of the exact candidate head on `feat/forge-*`;
   run preview-issue-smoke; record deployment + commit + pass/fail
   (gate 1). No Gateway/Sandbox inference (no spend cap).
3. Billy widens the Connect grant to the scoped Preview write grant
   (single repo, pilot window) and approves the #1452 exception for
   that Preview only; enable writes for the pilot, run #1486
   (`forge:ready`) end to end to a draft PR with no manual patching;
   retain head-bound evidence (gates 4, 11).
4. Independent review of the draft; merge only at the standing bar;
   verify #1486 closes from the merged PR.
5. Restore writes off, revoke the write grant back to read-only,
   verify publisher refuses in Preview again (rollback proof, gate 9).
6. Authenticated browser captures 390/768/1024/1440 (gate 7); verify
   cron/logs (gate 9).
7. File the stations follow-on issue (below); close #910 citing
   gates 1/3/4/6/7/8/9/11 evidence and naming gates 2/5/10 state
   honestly (2 awaits a spend cap, 5 is in the follow-on, 10 is a
   separate owner promotion call).

## Follow-on issue draft (file at pilot close, not before)

Title: Forge factory follow-on: four stations, durable intake,
CI self-correction

Body scope: classifier/analyst/implementer/reviewer as separate
agents/sandboxes; durable intake queue with delivery dedup,
checkpointing, run records; CI self-correction capped at 2 revisions
on Forge-owned drafts only with ownership check; full pagination
instead of fail-closed-at-100; AI Gateway + Sandbox dry-run once a
spend cap is approved. Carried from #910 gates 2/3/5 and the
architecture gaps above; scenario `todo`s in
`forge-agent/test/acceptance-scenarios.test.js` are the acceptance
tests to flip.
