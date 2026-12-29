# Needs You field issues — dark slice packet (2026-12-26)

Local, unpushed, gate OFF, zero deploys. 14 TARGET frames promoted
Dec 26 are the design input; this slice does not canonize them and
browser evidence (1440/390, owner + read-only, synthetic) is still owed
after serving returns.

## Built dark
- `web/src/lib/needs-you-field-issues.ts` — deterministic derivation
  from already-loaded Today attention items (field sources only:
  jobs-overdue, conflicts, schedule, tasks). Order-stable, deduped,
  titles/context copied verbatim. No model call, no generated text,
  no fake AI.
- §12/D2 constraint honored: stale-price and supplier issue types are
  CONCEPT and stay CONCEPT — absent from the model. Unverified/stale
  source items carry the D2 label verbatim:
  "unverified — reference data, confirm before quoting".
- Send gates: actions are links to the owning record only
  (`sendGate: "link-only"`). Nothing on this surface sends; customer
  sends stay behind existing proposal/invoice gates.
- Gate: `NEEDS_YOU_FIELD_ISSUES_ENABLED=true` and
  `VERCEL_ENV !== "production"` (Team & Time precedent). Gate off =
  zero behavior change on /dashboard/needs-you.

## Forge recommendations (recorded; Billy call pending)
1. Enable only after staging browser evidence at 1440/390 against the
   promoted TARGET frames; keep TARGET until then. (Recommend: yes.)
2. Keep stale/supplier issue types CONCEPT until §12 label-only gate
   ships on portal surfaces. (Recommend: yes — §12 as decided Dec 6.)
3. No Athena summarization of this list in v1; deterministic only.
   (Recommend: yes.)

## Billy clicks
None now. Later: approve staging enablement + frame canonization
after browser evidence.
