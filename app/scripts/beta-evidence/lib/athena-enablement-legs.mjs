// Athena enablement staging-proof legs (Lane 6, Dec 26 2026).
//
// One dispatch manifest for restore day: Q1 knowledge citation,
// Q2 extraction, Q3 web research, Q4 actuals, formula. Each leg
// names its exact preconditions (flags, identity, Billy's presence),
// how it is proven (automated script / integration suite / signed-in
// operator leg), and its pass bar. Nothing here enables anything:
// every flag defaults OFF, production flips stay Billy's word after
// staging proof at the exact SHA, and operator legs are attested,
// never auto-passed. Serving paused until Jan 23, 2027 — dry-run
// only until then.

export const D2_LABEL = "unverified — reference data, confirm before quoting";

export const ENABLEMENT_LEGS = [
  {
    id: "Q1-knowledge-citation",
    queue: "Q1",
    title: "Signed-in References/Athena same-citation proof (9,222 passages, published prod Dec 24)",
    mode: "operator",
    preconditions: [
      "Serving restored; /health + /ready green at the promoted SHA",
      "Signed in as Billy (hello@ owner) — his session, he watches",
      "788-doc recollection packet step 4b run first if past 2027-01-02 (stale labels expected, not a failure)",
    ],
    steps: [
      "Ask Athena a corpus question with a known citation (Indiana IAC + OSHA eCFR)",
      "Open References for the same topic; confirm the same citation/document",
      "Confirm stale-labelled docs (post Jan 2) carry the D2 label verbatim: 'unverified — reference data, confirm before quoting'",
    ],
    passBar: "Same citation in Athena answer and References; D2 label verbatim where stale; no fabricated freshness",
    billy: "Billy present for the signed-in leg; approves any recollection publish batch",
  },
  {
    id: "Q2-extraction",
    queue: "Q2",
    title: "Material-intake live extraction (#1599 + wrong-photo fix c8e33e0c9 in enable stack)",
    mode: "operator",
    preconditions: [
      "Staging flags ATHENA_PHOTO_INTAKE_ENABLED + ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED=true (staging only)",
      "Synthetic TEST-org project + synthetic photo; Billy watching (signed-in proof)",
      "Provider key present on staging (fixture fallback does not count as live proof)",
    ],
    steps: [
      "Upload photo A, extract, confirm draft is bound to photo A",
      "Upload photo B (different materials), confirm draft/error binds to B, never A (wrong-photo regression)",
      "Oversize photo refuses with no downscale; draft stays unconfirmed until contractor confirms",
    ],
    passBar: "Draft always bound to the submitted photo/note; refusal paths honest; nothing priced into an estimate unconfirmed",
    billy: "Watching the staging proof; production flip = BOTH flags together, his word",
  },
  {
    id: "Q3-web-research",
    queue: "Q3",
    title: "Web research S-A/S-B merged dark + S-C/S-D/trigger in enable stack",
    mode: "suite+operator",
    preconditions: [
      "Migration 20261225120000 applied on staging; ATHENA_WEB_RESEARCH_ENABLED=true (staging only)",
      "Per-org allowWebResearch opt-in default OFF — proof org opts in explicitly, control org does not",
      "S-D eval floor 1.0 green at the exact SHA (athena-web-research-eval.test.ts)",
    ],
    steps: [
      "Run RLS/concurrency integration: athena-web-research-findings.rls.integration.ts against staging DB",
      "Corpus-hit question in opted-in org: zero research calls",
      "Corpus-miss question: automatic research, D2-labelled finding, budget reservation atomic under concurrent asks",
      "Non-opted org, same miss: no research, honest not-web-verified warning",
    ],
    passBar: "RLS isolation + atomic budget hold; hit = zero calls; opt-in gate absolute; findings carry D2 label",
    billy: "Billy: production env flip then per-org opt-in are separate words; no org opted in by default",
  },
  {
    id: "Q4-actuals",
    queue: "Q4",
    title: "Actuals learning (#1605 + UI dark, notice copy 2026-12-23.1 approved Dec 25)",
    mode: "suite+operator",
    preconditions: [
      "ATHENA_ACTUALS_LEARNING_ENABLED=true on staging only; notice UI in the same release",
      "Two synthetic orgs (A closes jobs with actuals, B is the isolation control)",
    ],
    steps: [
      "Run athena-actuals-learning.rls.integration.ts + service suite at the exact SHA",
      "Org A: closeout capture, suggestion surfaces ask-first, forget-my-pricing-history empties it",
      "Org B: zero visibility of A's actuals/suggestions at every step",
      "Notice + opt-out visible before any capture counts (default ON only once flipped, per approved design)",
    ],
    passBar: "Two-tenant isolation absolute; forget works; notice/opt-out precede reliance",
    billy: "Copy already approved; production flip his word, notice live in same release",
  },
  {
    id: "FORMULA-registry",
    queue: "formula",
    title: "Formula registry: 31 approved, planner routing landed Dec 26 (dark)",
    mode: "script",
    preconditions: [
      "ATHENA_FORMULA_REGISTRY_ENABLED=true on STAGING only (+ router-planner + action-engine flags as staging runs them)",
      "Synthetic TEST-org user; Billy watching",
      "Defaults: global flag, ask-first hard gate, chat summary only, money formulas same banner/D2 treatment",
    ],
    steps: [
      "node scripts/beta-evidence/formula-evidence.mjs (live env per its header; dry-run validates fixtures offline)",
      "Computed legs: visible inputs + value + unit + banner + D2 on every leg",
      "Ask-first / guard / sizing legs: no computed value, banner + D2 present",
    ],
    passBar: "All legs pass; sizing refused deterministically; no result customer-facing without review",
    billy: "Watching; production flag flip his word after staging pass",
  },
];

export function validateLegs(legs = ENABLEMENT_LEGS) {
  const errors = [];
  const ids = new Set();
  for (const leg of legs) {
    if (ids.has(leg.id)) errors.push(`duplicate leg id ${leg.id}`);
    ids.add(leg.id);
    for (const field of ["queue", "title", "mode", "passBar", "billy"]) {
      if (!leg[field]) errors.push(`${leg.id}: missing ${field}`);
    }
    if (!leg.preconditions?.length) errors.push(`${leg.id}: no preconditions`);
    if (!leg.steps?.length) errors.push(`${leg.id}: no steps`);
  }
  for (const queue of ["Q1", "Q2", "Q3", "Q4", "formula"]) {
    if (!legs.some((l) => l.queue === queue)) errors.push(`queue ${queue} has no leg`);
  }
  return errors;
}
