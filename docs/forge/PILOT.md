# Forge Docs-Only Draft-PR Lane — Pilot

This document describes the TradeOS Forge docs-only lane: a narrow,
low-risk path that turns a founder-approved GitHub issue into a draft
pull request adding documentation, and nothing else. It exists to prove
the issue-to-draft-PR path end to end before any wider automation is
trusted with it.

## Intake

- Work enters the lane only through a GitHub issue carrying the
  `forge:ready` label ("Founder-approved low-risk issue ready for
  TradeOS Forge autonomous draft-PR pilot").
- The label is the approval to start. Issues without it are not picked
  up by this lane, no matter how small they look.
- The issue states the goal, scope, and acceptance criteria. If the
  issue asks for anything outside this lane's rules, the lane stops and
  reports instead of improvising.

## Path rule

- The lane may only add Markdown files matching `docs/forge/*.md`.
- No code, config, workflow, migration, auth, payment, or secret
  changes. No edits to existing files or docs — add-only.
- No secrets, tokens, or customer data in any file the lane writes.

## Size limits

- 1–4 files per pull request.
- 48 KiB combined maximum across all files in the pull request.
- Anything larger is out of scope for the pilot and goes back to a
  human-scoped task.

## Base and branch

- Work is based on an exact `main` SHA, recorded when the lane starts,
  so the change is reviewable against a known base.
- The branch is named `forge/issue-<n>-<sha12>`, where `<n>` is the
  issue number and `<sha12>` is the first 12 characters of the base
  `main` SHA.

## Draft-only pull request

- The pull request is opened as a **draft** and references its issue
  (`Closes #<n>`).
- Hosted exact-head checks must pass, and the PR receives independent
  review before any merge.
- The lane never merges its own work.

## Human approval before publish

- A human reviews the draft, undrafts it when satisfied, and approves
  before anything is published or merged.
- Draft status is the gate: nothing from this lane reaches `main`
  without that explicit human step.
