---
status: ready
owner: platform
last_verified: 2026-12-22
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
---

# S065 — Project Planning and Quantity-Takeoff MVP Plan

## Outcome

Add the smallest production-worthy plan → measured quantities →
assemblies → estimate workflow: a contractor enters dimensions and
quantities against a project, the resulting quantities are calculated
reproducibly from those entered inputs, takeoff revisions are versioned,
and applying a takeoff to an estimate is an explicit reviewed action.
Contractor-entered measurements only — no plan-image/PDF parsing, AI
measurement, or external takeoff-service integration in this sprint.

## Readiness

Dependency S064 is DONE (retained run 50910693241, staging `977d6053`)
and release-certification prerequisite S053 is DONE (retained run
50698075151). S060 reached DONE in the same governance PR that promotes
S065 (retained run 51102904519 PASS 29/29, staging `10352069`); S065
was sequenced behind S060 under the one-READY invariant, not blocked on
a dependency. S076 (deps S060/S071, both DONE) is also
dependency-eligible but higher-numbered and remains PLANNED behind
S065. Promoted READY 2026-12-22; auto-start applies. Implementation is
not part of the promotion PR.

Live overlap rechecked 2026-12-22: open PRs are #1537/#1538 (CodeQL
autofix, do-not-merge holds) and #1552 (CodeRabbit post-merge
follow-up-risks doc for #1551, disjoint scope) — none owns project
planning/takeoff; no S065 branch or lane worktree exists. Autonomy
classification for the promotion: `NEW_WORK_REQUIRED`.

## Existing contracts to reuse

- Assembly measurement: `app/modules/assemblies-database/measurement.ts`
  and its contract tests — quantity calculation builds on this, not a
  parallel formula engine.
- S064 embedded assembly picker: installed/starter assembly search,
  setup-required mapping, cost preview, quantity, explicit reviewed add
  into estimate Items, provenance, line refresh.
- Estimate Engine owns estimate writes; takeoff application goes
  through the existing reviewed-add path with provenance, never an
  automatic or unreviewed write.

## Bounded scope

- Project-scoped takeoff with contractor-entered dimensions/quantities
  that remain reviewable and editable before application.
- Reproducible calculations: same entered inputs produce the same
  quantities; inputs and formula are inspectable from the record.
- Versioned revisions: editing a takeoff creates a new revision; prior
  revisions are retained, never silently overwritten.
- Explicit reviewed application into an estimate through the existing
  S064/Estimate Engine path, with provenance back to the takeoff
  revision.
- Tenant isolation and existing permissions preserved; no pricing-policy
  change.

## Out of scope / stop conditions

- Plan-image/PDF parsing, AI measurement, or external takeoff-service
  integration — founder decision required.
- Pricing-policy changes or unreviewed/automatic estimate writes.
- A parallel assembly, estimate, or measurement model.

## Evidence required before DONE

Retained authenticated evidence following the Phase 12 pattern:
responsive (390/768 minimum), permission/tenant-negative, and refresh
evidence for the takeoff → assemblies → estimate journey, plus focused
calculation/revision contract tests. S065 stays `IN_REVIEW` after its
implementation PR merges until that evidence is retained.
