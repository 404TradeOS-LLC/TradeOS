# #518 estimate TARGET frames vs code — reconciliation (2026-12-26)

Local, unpushed. Serving paused; no deploy, no Figma change, TARGET not
canonized, no #518 boxes flipped. Main verified `2e0b3f224`.

Frames read live (Figma `xImUa9CYUjx3Cb3zTrkfnY`, metadata only):
mapping section `689:10919` — `[TARGET] Estimate / Items / Required
Mapping` 1440 `689:10715`, 1024 `689:10766`, 768 `689:10817`, 390
`689:10868`; `[TARGET] Cost Item mapping + Pre-install preview` desktop
`792:11011`, mobile `792:11055`. Page 14 (`4:10`) full inventory still
exceeds the connector 4 MB cap, so the remaining custom-item/full-review
TARGET frames (20 total per Dec 26 canonization count) could not be
enumerated by ID; those rows below reconcile against the canonical
stage frames (`378:440-443`) + builder code and stay labelled unverified
by frame ID.

Approved decisions applied: installed-assembly-only insertion, explicit
estimator Add, snapshot at insertion, Athena advisory dark/ask-first
(Dec 25); NAHB phase 6000 out of scope v1 (Dec 24); 107/107 installable.

## Gap table

| TARGET expectation | Code on main | Verdict |
|---|---|---|
| Mapping gate blocks install until every required slot mapped to compatible org Cost Item; identity/unit/access/pricing/persistence rules; Keep draft unchanged | `StarterAssemblySetup` + `MappingResolveChecklist`: complete/duplicate/incompatible/evidence/preview gates, compatible-only picker, Keep draft unchanged. Pricing rule was enforced (`previewReady`) but not shown in checklist | **Built (this slice):** pricing row added, mirroring enforced preview gate |
| Pre-install preview: mapped unit cost + output-quantity job cost before install | Present (`Pre-install cost preview`, unit + job cost, retry) | Matching |
| Near-match / do-not-substitute warning (e.g. 104-5/8 vs 92-5/8 stud) | Picker filters to compatible only; incompatible reasons shown if mapped. No near-match explanation for filtered-out items | Decision packet D1 |
| Custom item: description/qty/unit/unit cost/section/cost type/taxable, missing price ≠ zero | Present; labor default-rate path; no line-total preview, no snapshot note | **Built:** extended-total preview + missing-price/snapshot note |
| Custom unit as controlled vocabulary | Free-text unit input | Decision packet D2 |
| Full review: lines, totals, margin, exclusions + price-source attestations gate finalize; nothing sent by finalizing | Present. Price-readiness/provenance only on Price stage, absent at Review/finalize moment | **Built:** read-only `PriceReadinessSignals` + `PricingProvenanceDisclosure` reused in Review; finalize gate unchanged |
| Review 3rd pre-proposal check (canonical 378:443) / 6-item mobile checklist | 2 persisted attestations + non-blocking footing review | Decision packet D3 (new persisted attestation = scope) |
| Assembly insertion snapshot recipe/version/mapping on line | Price snapshot only on main; recipe/version/mapping snapshot already built unpushed in `prep/518-freshness-snapshot` (`3154f36e9`) | Already built elsewhere; do not duplicate |
| Athena assembly suggestion advisory/ask-first | Built dark unpushed in `feat/518-takeoff-assembly-athena-advisory` (`4cae968d3`) | Already built elsewhere |
| Source/provenance policy + source-update gate | Built dark unpushed `docs/518-source-provenance-policy` (`af9691ffc`) | Already built elsewhere |

## Decision packet (recommendation first; nothing built)

- **D1 Near-match explanations in mapping picker.** Recommend: show
  filtered near-matches greyed with the incompatibility reason (unit/cost
  type) — teaches do-not-substitute without allowing selection. Needs
  picker search contract change; not no-regret.
- **D2 Custom-item unit vocabulary.** Recommend: datalist of canonical
  units, free text still allowed (contractor reality), normalize on save
  server-side later. Blocking free text would be a product call.
- **D3 Third review attestation** (e.g. scope/quantities reviewed).
  Recommend: add only if Billy wants finalize to require it — it is a
  new persisted gate (migration + server finalize check), not display.
- **D4 TARGET canonization.** Recommend: keep TARGET until browser
  evidence (owner + read-only, 1440/390) passes on staging; canonizing
  now would overclaim.

## Remaining Billy / browser-evidence items

1. D1–D4 calls (recommendations above).
2. Authenticated browser evidence owed: mapping gate, custom item, full
   review at 1440/390, owner/admin + read-only, synthetic estimate —
   after serving returns (Jan 23, 2027) or local signed-in synthetic.
3. Frame-ID census for custom-item/full-review TARGET frames once page
   14 can be read or IDs supplied.

## Update — same night, Forge recommendations proceeded (recorded)

- **D1 built dark**: picker already showed incompatible items disabled
  with reasons; now compatible options sort first (stable) and
  near-matches read "Do not substitute — <reason>"
  (`orderMappingPickerOptions` / `nearMatchDetail`, unit-tested).
  Selection rules unchanged.
- **D2 built dark**: custom-item unit field offers a datalist of
  canonical units (`CUSTOM_UNIT_SUGGESTIONS`); free text still allowed.
  Server-side normalization remains later work.
- **D3 not built**: third attestation is a new persisted finalize gate;
  recommendation stands — only if Billy wants finalize to require it.
- **D4 kept**: TARGET stays TARGET until 1440/390 browser evidence.
