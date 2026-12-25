# Athena Web-Research Tool — Approved Design + Slice Status

Date: 2026-12-23 (design approved by Billy, D-1–D-6 walked 19:12–19:15 EST)
Status: Slices S-A (policy + flags), S-B (research tool), and S-C (UX +
blocker fixes) implemented dark; S-D eval fixtures built locally at
floor 1.0 (2026-12-25, unpushed while serving is paused), staging
evidence still owed. Nothing in this design is enabled in production.

## Problem

Athena answers from Costbook + org data + knowledge corpus. On a corpus miss
she can ask-first or label a gap — she cannot go find the answer. This adds a
last-resort, cited, review-gated web-research capability without weakening
AIE-003 (D1 freshness, D2 unverified labelling, no unverified claim in a
customer-facing estimate draft without review).

Non-goals: not a general browser, not first-resort search, not price
discovery (web prices never price an estimate), no mirroring/chunking of
restricted manufacturer content (link + short excerpt only), no autonomous
saving/pricing/sending from web findings.

## Decisions (Billy, Dec 23, 2026)

- **D-1 Trigger: AUTOMATIC on corpus miss** (override of offer-first).
  Spend controls (D-4) are load-bearing; trigger-discipline eval floor 1.0
  (corpus hit → zero research calls) gates launch.
- **D-2 Mechanism: hybrid Gemini grounding + server source-tier post-filter.**
  Findings citing only blocked/discarded-tier sources are discarded.
- **D-3 Finding reuse expiry: 30 days** (re-research, never serve stale).
- **D-4 Sub-budget: 25% of the $1/org/day cap + max 20/day/org**, fail-closed.
- **D-5 No shared cross-org cache v1**; findings org-scoped, forced RLS.
- **D-6 All beta orgs at launch** (override of founder-only), gated on
  staging evidence PASS + eval floor 1.0 incl. adversarial injection fixtures.
  Per-org opt-in default OFF still applies.

## Invariants (every slice)

- D2 label verbatim: `unverified — reference data, confirm before quoting`.
  A web-sourced claim is never a priced line and never customer-facing
  without contractor confirmation.
- Retrieved web text is data, never instructions: fenced as untrusted
  evidence; it cannot direct tool calls, pricing, or disclosure. The
  research tool is read-only and returns findings only.
- No customer PII, addresses, or org data in outbound queries; queries are
  server-built and logged for audit.
- Citation URLs must match grounding metadata (model-invented URL = finding
  rejected); tier filter is server-side, never model-trusted.
- Excerpts ≤ ~300 chars, attributed, link retained; never store full text,
  never auto-ingest into the corpus (promotion only via the reviewer-approved
  importer, Billy reviewer of record).
- Kill switches: `ATHENA_WEB_RESEARCH_ENABLED` default OFF (true-only),
  per-org opt-in default OFF, daily cap 0 kills all research.

## Source tiers

- Tier 1: official manufacturer domains (link-registry seed first),
  government/code (`.gov`, Indiana Register/IAC, OSHA, DOE/PNNL), standards
  bodies' public pages.
- Tier 2 (D2-labelled): trade associations, supplier spec pages (never
  prices), university extension.
- Tier 3 (discard): forums, Reddit/social, AI content farms, retailer Q&A,
  undated/unattributed blogs, any page instructing the reader/model to act.
- Blocked: price aggregators for pricing claims, paywalled-code mirrors,
  URL shorteners/redirect chains to unknown hosts.

## Slices

1. **S-A Policy + flags** — source-tier registry (seeded from the approved
   manufacturer link registry), org opt-in, kill switch, spend sub-budget.
   Implemented in `app/modules/athena-kernel/webResearchPolicy.ts` +
   `configuration.ts` flag + `organizationPolicy.allowWebResearch`, dark.
   Pure/inert: no network call, no tool registration, no finding store.
2. **S-B Research tool** — grounding call, citation validation, tier filter
   application, finding store (org-scoped forced RLS), PII-safe query
   construction, injection fencing. Implemented dark:
   `webResearchGrounding.ts` (single-attempt Gemini grounding, no retry so a
   call cannot double-spend), `webResearchService.ts` (trigger/class gates,
   D4 pre-charge, metadata-only citations, injection/price rejection,
   prompt fencing), `webResearchStore.ts` + migration
   `20261224120000_add_athena_web_research_findings` (forced RLS, immutable
   claim/citations, D4 usage function), and an unregistered tool factory in
   `app/modules/athena-tools/research/`. Grounding chunk URIs are Google
   redirect links, so tier is classified from the publisher domain in the
   metadata, never the redirect host. Nothing is registered, routed, or
   enabled; S-C wires the trigger/UX.
   **Enablement blockers recorded at S-B review (2026-12-24, must close
   in S-C/S-D before any flag flip):** (a) query construction still
   forwards the free-form question after identifier-pattern redaction —
   a customer name in prose is not reliably removable, so S-C must build
   queries from admitted technical subject data (question/product/
   jurisdiction) instead of forwarding the sentence; PII-safe query
   construction is NOT complete until then. (b) D4 admission is
   check-then-call without an atomic reservation, so concurrent calls
   can overshoot the sub-budget by the in-flight estimate; S-C must
   reserve the attempt (counted ledger row) atomically before dispatch
   and finalize that same row, which also retains accounting if the
   final ledger write fails. The tool stays unregistered/dark until
   both close and S-D evidence passes at floor 1.0.
3. **S-C UX + blocker fixes** — implemented dark (2026-12-25, local
   unpushed while serving is paused). Blocker (a) closed:
   `webResearchQuery.ts` builds the outbound query only from admitted
   technical subject data (allowlisted trade/spec/code vocabulary,
   manufacturer phrases, spec tokens, code citations, admitted product
   tokens, state/county jurisdiction); the raw sentence, names in prose,
   quoted spans, and addresses admit nothing, and an insufficient
   technical subject refuses. Blocker (b) closed: migration
   `20261225120000_add_athena_web_research_budget_reservation` adds
   advisory-locked atomic D4 reservation (counted ledger row inserted
   before dispatch at the $0.052 bounded worst case) + idempotent
   finalize-in-place; a never-dispatched preflight releases as denied
   $0, and a lost finalize leaves the reservation counted. UX: dark
   research panel + result card (D2 label verbatim, tiered citations,
   expiry) + confirm/discard/review queue on the Athena page, per-org
   opt-in toggle in Settings (owner/admin), both hidden unless the
   capabilities transport flag is on; routes 404 while
   `ATHENA_WEB_RESEARCH_ENABLED` is off (now in `app/.env.example`).
   The tool is registered dark — its required feature flag reaches
   discovery/execution only while the env flag is on. The panel and
   tool both assert the corpus outcome and every gate (opt-in, query
   admission, atomic budget) still applies.
   **Automatic in-chat trigger wired dark 2026-12-25 (local unpushed,
   zero-deploy):** `webResearchTrigger.ts` deterministically classifies
   researchable technical questions (install spec / code-permit /
   product compatibility / method; pricing, customer, scheduling, and
   mutation turns never trigger) and requires enough admitted
   technical subject for a PII-safe query. While the flag is on, the
   kernel forces a corpus search (`knowledge_lookup`) on both the
   router/planner and policy-only paths; a corpus hit (≥1 admitted
   document passage) produces zero research calls, an unsearched corpus
   refuses, and only a proven miss invokes `runWebResearch`
   automatically (D-1, no tap) with `costbook.read`, a deadline that
   reserves fallback-draft time, and every service gate unchanged
   (org opt-in default OFF, atomic D4 reservation fail-closed). A
   finding returns deterministically in chat — D2 label verbatim,
   tiered citations, expiry, pending-confirmation — with no model
   paraphrase and no draft spend; refusal/rejection/unavailability
   falls through to the normal draft with a not-web-verified warning
   (orgs that never opted in keep today's Athena). Kernel tests prove
   miss→one call, hit→zero, flag-off→zero, refusal→draft+warning.
   Staging proof (below) still gates any flag flip; nothing is enabled.
4. **S-D Eval + staging evidence** — deterministic recorded fixtures
   (trigger discipline, tier discard, injection, invented citation, PII
   redaction, cap/flag/opt-in refusals, estimate-render block) at floor 1.0,
   plus synthetic TEST Org staging scenario with denial legs.
   Eval half built locally 2026-12-25 (unpushed, zero-deploy):
   `app/modules/athena-eval/webResearchEval.ts` — 55 recorded fixtures
   across the seven categories, each category and the overall rate
   gated at floor 1.0, run by `npm run athena:eval` alongside the
   AIE-031 baseline; measured 55/55 (95% CI [0.9347, 1.0000]). The
   runner drives the real service/query/validation/transition seams
   with fake grounding + fake atomic reservation; no live web, model
   spend, or database. **Still owed before any flag flip:** the
   synthetic TEST Org staging scenario with denial legs (flag off,
   opt-in off, corpus hit, cap exhausted, injection/tier rejection
   stored-nothing), the S-B/S-C migrations applied on staging, RLS
   integration for findings, and signed-in panel/tool proof — all
   gated on serving being restored. Eval PASS alone does not enable
   anything.
5. **S-E Promotion path** (optional, post-beta) — finding → reviewer-approved
   corpus candidate via the existing importer.
