# S050 — Launch stabilization and next roadmap: readiness plan

Prepared 2026-12-25 (lane B, local/unpushed; Vercel serving paused until
2027-01-23, zero deploys).

Update 2026-12-30: both promotion gates are superseded by Billy's
merged=done rule and re-sequenced chain (S048/S049 DONE; chain
S097 → S070 → S050 → S101 → S095 → S096 → S098). The S050 deliverables
are executed in `docs/operations/S050_LAUNCH_DECISION_PACKET_2026-12-30.md`:
HOLD continuation recorded (no GO — launch decision remains Billy's
hard gate), sourced known-risk register, dependency-checked successor
backlog with S101 next. Fresh full evidence at a launch-candidate SHA
remains post-hoc certification owed before any GO. Source packet:
`~/workspace/s050-readiness-packet/packet.md` (2026-12-21), refreshed
against `origin/main` `2e0b3f224` (PR #1604). This plan writes the
readiness contract only. **S050 stays `PLANNED` and is not promotable**
until both gates below close; nothing here promotes it, records a launch
decision, or touches production.

## Promotion gates (both must close, in order)

1. **S048 DONE.** S048 is `IN_REVIEW`. Its step-6 evidence closed
   2026-12-23 (rc-smoke run 51486932772 PASS on staging `2099044a`;
   Beta Evidence `mode: full` satisfied by retained S053 run 50698075151
   + S057 run 50688110226, reasoning recorded in the execution record —
   the packet's scenario ambiguity is resolved). What remains is
   founder/release-operator owned and no lane can reconstruct it: the
   PENDING rows in
   `docs/operations/S048_BETA_ONBOARDING_EXECUTION_RECORD.md` —
   production SHA at onboarding, rollback-deployment confirmation,
   exact-release GO/CONDITIONAL GO (checklist step 10), and the Dec 1
   receipts (identity/provisioning confirmation, same-org-only access
   check, guided exercise, support-path acknowledgement; steps
   8/11–15), plus the confirming `rc-smoke` dispatch from `main` after
   the repair merges (execution record step 6). Each row is populated
   or formally reconciled in that
   record, then a governance PR marks S048 DONE. General dogfooding
   permission does not supply these receipts.
2. **READY slot free.** S094 is the sole `READY` sprint; the
   sprint-state validator enforces one READY. S050 promotion waits for
   S094 to leave READY (IN_REVIEW/DONE); a re-sequencing decision alone
   does not free the slot — the promotion PR must also change S094's
   status in the same change, or the validator rejects two READY
   sprints. Note S097/S102 are also
   dependency-eligible and higher-numbered; backlog order governs
   unless Billy re-sequences.

Operative posture (2026-12-18, unchanged): founder dogfooding only,
outside beta HOLD, Mike Lockler first in line for Gate B. S050's launch
decision cannot presume a GO that reverses that; reversing it is
Billy's explicit word. S091 (BLOCKED) owns cohort/rollout conversion;
S100 owns final beta release certification. S050 is stabilization +
roadmap, neither of those.

## Deliverables (the one-line acceptance, expanded)

### 1. Launch decision record

Dated GO / CONDITIONAL GO / HOLD naming: exact release SHA (production
`/health` commit + `/ready` green at decision time — requires serving
restored), launch scope/cohort (founder-only vs named outsiders, Gate B
status stated), conditions if conditional (owner + expiry each),
rollback target (founder-only dogfooding state per S048 confirmations;
invitations paused), support path (hello@404tradeos.com per S048), stop
criteria, and evidence runs relied on with SHA correlation. The decision
itself is Billy's hard gate; lanes prepare the packet and never record
a GO for him.

### 2. Known-risk register

One sourced row per risk — never invented: risk, source/evidence link,
severity (launch-blocking vs accepted), affected workflow, mitigation
or explicit acceptance, owner, re-check date. Candidate sources at
promotion time (re-verify, do not copy blindly): S048 feedback-capture
queue, execution-record rows, backlog BLOCKED/IN_REVIEW states,
certification evidence. Inventory on `2e0b3f224` (2026-12-25): 67 DONE,
S094 READY, IN_REVIEW S048/S061/S062/S063, BLOCKED S039/S044/S045/S075/
S078–S080/S082/S085/S088/S090/S091, PARTLY DONE S089, PLANNED S046/
S050/S070/S083/S084/S086/S087/S092/S093/S095–S103. Every open beta
finding is classified launch-critical (fix in S050), deferrable
(successor backlog with rationale), or accepted risk (register row).
"Stabilize" means reproduced defects fixed with regression tests and
re-evidence — not speculative hardening or successor scope.

### 3. Successor backlog approved

Ordered, dependency-checked successor list derived from live backlog
state at promotion, next READY candidate named. Ordering approval is
Billy's (or Forge's recommendation recorded under his Dec 7 rule, with
the launch decision itself remaining his).

## Evidence design

No `s050` Beta Evidence scenario exists and none is invented: S050 is a
decision/stabilization sprint. Runtime evidence is a fresh `canonical`
Beta Evidence `mode: full` run + rc-smoke against the approved
non-production staging target at the exact launch-candidate SHA
(`require_sha_correlation=true` set explicitly; `preflight` never
satisfies), plus production `/health` + `/ready` identity for the
decision SHA. Dispatch sequentially (shared TEST Org); confirm staging
SHA, `BETA_RC_DEPLOYMENT_SHA`, deployment-guard count, and the
nine-file staging delta before dispatch; rc-smoke `smoke_tenant_label`
must pair with the `BETA_RC_SMOKE_*` identity, not blindly the TEST Org
label. Dispatch inputs differ per workflow. Beta Evidence:
`rc_base_url` is the approved non-production staging deployment URL
for the exact launch-candidate SHA (from the deployment record, never
production), `expected_sha` is the launch-candidate SHA, and
`require_sha_correlation=true`. rc-smoke: `base_url` is that same
staging URL and `smoke_tenant_label` pairs with the
`BETA_RC_SMOKE_*` identity; rc-smoke has no SHA inputs, so verify its
target SHA from the staging deployment record for `base_url` before
dispatch and record it with the run. Any
launch-critical fix needs focused tests + exact-head CI, and
re-evidence at the new staging SHA if it touches a certified workflow.
Evidence-script traps apply (CSS-uppercased `innerText`,
whole-dollar portal vs cent-exact API, locator collisions).

## Sequencing when unblocked

1. S048 DONE governance PR (gate 1) → READY slot check (gate 2) →
   live overlap recheck (open PRs/branches/lanes).
2. Governance-only S050 promotion PR carrying the readiness contract
   recorded in `docs/SPRINT_BACKLOG.md` (this plan is its detail).
3. Execute triage → register → successor backlog → decision packet;
   stabilize only reproduced launch-critical defects, each
   re-evidenced.
4. Billy records the launch decision; DONE via governance PR citing
   decision record, register, approved successor backlog, and evidence
   run URLs at exact SHAs.
