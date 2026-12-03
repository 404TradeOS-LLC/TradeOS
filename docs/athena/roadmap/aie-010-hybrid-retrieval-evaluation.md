# AIE-010 — Hybrid retrieval evaluation (Dec 2026)

**Prepared:** 2026-12-03 ~00:10–01:00 EST (Forge subagent, recovery run — the first
lane died in a daemon restart; its surviving probe script was re-run and superseded
by the real-seam run below)
**Base:** origin/main `8aa68bca` (AIE-033, #1262). **Branch:**
`docs/aie-010-hybrid-retrieval-evaluation`. **Scope:** measurement + design only.
No retrieval/production code changed, no migration, no live embedding/model calls,
no Gemini spend.
**Question asked:** does a *measured* semantic gap exist that the lexical
retrieval cannot close — the condition the queue doc sets for evaluating pgvector?

## Verdict

**No. No measured semantic gap exists that keyword matching cannot close.**
Of 42 scored contractor-slang probes run through the real lexical seam, 20 fail —
but every one of the 20 is closable by deterministic means already in the repo's
own plans: the synonym table `semantic-search.md` already specifies (never
implemented), plural/morphology handling, ranking/tie-break fixes, or corpus
coverage for concepts the snapshot does not contain at all. **pgvector is NOT
justified on current evidence. Do not build it on the back of this evaluation.**

## 1. Lexical baseline, re-measured (not copied from the README)

`npm run athena:eval` re-run in `app/` on main `8aa68bca`, Dec 3 ~00:15 EST
(exit 0, 20/20 tests pass):

| Metric | Measured | Floor |
|---|---|---|
| Retrieval micro-F1 | **1.0000** (precision 1.0000, recall 1.0000; n=14, 95% CI [0.7847, 1.0000]; TP 14, FP 0, FN 0, unjudged 97) | 1.0000 |
| Estimate accuracy | **0.8750** (7/8; 95% CI [0.5291, 0.9776]) — AM-003 FAILs (trade=Roofing) | 0.8750 |
| Aggregate | **0.9375** (derived range [0.6569, 0.9888]) | 0.9375 |

Result: PASS. Note: draft PR #1265 (AM-003 lane, Dec 3 ~00:14 EST, head
`ad939d48`) claims accuracy 1.0 (8/8) via a classifier near-tie break + ranking
plural fix. That claim is on a separate branch and was **not** verified by this
lane; the baseline recorded here is main. The same lane's plural fix may close
three of the probes below once merged — see §5.

The eval's 11 retrieval cases test exact terms (`wall`, `window`, `wallpaper`)
against a 4-record fixture corpus and the reference fallback. They do not test
contractor slang at all. That is the gap this evaluation closes: slang is where
a vector model would supposedly earn its keep, so slang is what was measured.

## 2. Method — the real seam, judged-sets discipline

- **Seam:** `searchKnowledge({ query, limit })` from
  `app/modules/knowledge-runtime/repository.ts` — the exact function Athena's
  context provider uses — over the vendored snapshot
  (`packages/knowledge-engine/exports/json/costbook.json`: **1,795 items /
  289 assemblies**), items + assemblies, no trade filter.
- **Scoring:** `searchKnowledgeRecords` as written: query tokens ≥ 3 chars,
  stopwords filtered (AIE-009, #1245), 14 points per matched keyword, +30
  name-phrase / +12 category-phrase / +10 trade-keyword / +6 description-word,
  confidence > 0, sorted by confidence then name. Scored with the eval's own
  `scoreRetrieval` / `microAverageRetrieval` (`app/modules/athena-eval/scorer.ts`):
  TP = retrieved ∩ mustFind, FP = retrieved ∩ mustNotFind, FN = mustFind −
  retrieved; retrieved ids in neither set are unjudged (reported, never scored).
- **Lens:** limit 5 (the eval's strictest lens; the user-facing default is 10).
  mustFind-in-top-10 is reported alongside, so a ranking miss is distinguished
  from a total miss.
- **Probes:** 42 scored + 3 unscored observation probes (`trim`, `finish`,
  `panel` — genuinely ambiguous, no single right answer) + 2 corpus-gap probes
  (`spackle` — no target exists in the snapshot at all; see §4) + 1 synonym-gap
  observation probe (`gyp board` — the concept exists as Drywall Hang / gypsum
  sheathing; the seam cannot connect the terms; see §4).
  Every mustFind/mustNotFind id was verified live against the snapshot before
  scoring; no id or target was invented. The six synonym pairs come from
  `semantic-search.md`'s own table; the rest are contractor slang, plurals,
  abbreviations, and morphology variants added by this lane, plus exact-term
  controls (`soffit`, `flashing`, `tear off`, `rebar`, `footing`).
- **Correction to the first lane's proxy:** the surviving script
  (`aie010-target-check.cjs`, worktree root, scratch, uncommitted) approximated
  the keyword set as name + category + notes and missed the trade-keyword /
  `TRADE_ALIASES` path entirely. It therefore wrongly called `hardie`
  CANNOT-MATCH (in reality every Siding record matches it — see §5) and picked
  wrong needles for three probes (`canopy pruning`, `roofing felt`, and the
  substring `ice`, which matched "service"). Its `greenboard` and `shingles`
  CAN-MATCH calls verified true — both terms live in the target records' notes.
  The real-seam run below supersedes the proxy everywhere they differ.

## 3. Results — 42 scored probes

Micro: **precision 0.9200, recall 0.5476, F1 0.6866** (TP 23, FP 2, FN 19).
**PASS 22 / FAIL 20.** Lenient view (top 5 contains at least one record of the
right trade/concept): **33/42** — see §5 for why the strict/lenient gap matters.

| # | Query | Verdict | Top 1 (confidence) | mustFind in top 5 | mustFind in top 10 |
|---|---|---|---|---|---|
| 1 | greenboard | PASS | 1/2" Moisture Resistant Drywall Hang (20) | yes | yes |
| 2 | mudding | FAIL | — (no results) | no | no |
| 3 | type x | PASS | 5/8" Firecode Type X Drywall Hang (50) | yes | yes |
| 4 | rebar grid | PASS | 6" Concrete Slab On Grade – Reinforced (34) | yes (#3 in top 5) | yes |
| 5 | sheetrock | FAIL | — (no results) | no | no |
| 6 | canopy clear | FAIL | Cedar Bevel Siding – 1x6 Clear A (20) | no | yes |
| 7 | mud | FAIL | — (no results) | no | no |
| 8 | rock | FAIL | Decorative River Rock – 3" Bed (50) | no | no |
| 9 | gyp | FAIL | — (no results) | no | no |
| 10 | tape and float | FAIL | 12x12 Room Drywall Standard Package (20) | no | no |
| 11 | stick built | FAIL | As-Built Drawing Preparation (20) | no | no |
| 12 | footer | FAIL | — (no results) | no | no |
| 13 | footing | PASS | Continuous Concrete Footing – 12x12 (50) | yes | yes |
| 14 | footings | FAIL | — (no results) | no | no |
| 15 | shingles | PASS | Hip And Ridge Cap Shingles Install (50) | yes | yes |
| 16 | studs | FAIL | Solid Wood Blocking Between Studs (44) | no | no |
| 17 | joists | FAIL | Strongback Install For Floor Joists (50) | no | no |
| 18 | joist hanger | PASS | Deck Ledger Joist Hanger Install (74) | yes | yes |
| 19 | felt | PASS | 15 Lb Felt Underlayment Install (50) | yes | yes |
| 20 | tar paper | PASS | 15 Lb Felt Underlayment Install (20) | yes | yes |
| 21 | drip edge | PASS | Drip Edge Install – Aluminum (64) | yes | yes |
| 22 | ice and water shield | PASS | Ice And Water Shield – Eaves (72) | yes | yes |
| 23 | thinset | PASS | Thinset Mortar Supply – 50 Lb Bag (50) | yes | yes |
| 24 | grout | FAIL | Non-Shrink Grout – Column Base Plate (50) | yes, but FP 1 | yes |
| 25 | caulk | PASS | Rim Joist Air Sealing – Caulk And Foam (50) | yes | yes |
| 26 | 2x4 | PASS | Fiberglass Batt Insulation R-11 – 2x4 Wall (50) | yes (#2) | yes |
| 27 | plywood | PASS | 1/2" Plywood Wall Sheathing Install (50) | yes | yes |
| 28 | osb | PASS | 3/4" OSB Subfloor Install (44) | yes | yes |
| 29 | sill plate | FAIL | Anchor Bolt Set – 1/2" x 10" (34) | no | no |
| 30 | header | FAIL | Concrete Curb – Header Curb 4" LF (50) | no | yes |
| 31 | furring | PASS | Z-Furring Channel Install (50) | yes (#2) | yes |
| 32 | underlayment | FAIL | Cork Underlayment – 1/4" SF (50) | no | yes |
| 33 | backer board | PASS | Tile Countertop Backer Board Install (64) | yes (#2) | yes |
| 34 | demo | FAIL | Countertop Removal – Stone / Granite (20) | no | no |
| 35 | rebar | PASS | #3 Rebar Install – Grade 60 (50) | yes | yes |
| 36 | skim coat | PASS | Level 5 Skim Coat Over Existing Drywall (58) | yes | yes |
| 37 | float | PASS | Concrete Screed And Float Finish (50) | yes | yes |
| 38 | screed | PASS | Concrete Screed And Float Finish (50) | yes | yes |
| 39 | soffit | FAIL | Aluminum Soffit – Triple 4 Vented LF (60) | no | yes |
| 40 | flashing | FAIL | Chimney Flashing – Full Set (60) | no | yes |
| 41 | tear off | PASS | Flat Roof Tear-Off – Built-Up Roofing (64) | yes (#3) | yes |
| 42 | hardie | FAIL | 1-Coat Stucco System – Acrylic (24) | no | no |

Observation probes (unscored): `trim` → top 5 all Trim trade (Transom Window
Trim, Archway Casing Wrap, Coffered Ceiling Box Trim…); `finish` → top 5 all
legitimate finishes (stucco, basement finish package, trowel finish…);
`panel` → top 5 all legitimate panels (main panel, fence panel, glass railing…).
Ambiguous single words return coherent same-category results; no failure observed.

Probe targets (mustFind ids, all verified live in the snapshot):
greenboard `058b1b8f…`, mudding / tape-and-float `1259f2f3…` (Tape And Finish –
Level 1), type x `0c399949…`, rebar grid / rebar `78f996d5…` (#4 Rebar),
sheetrock / gyp `6c1c5aff…` (1/2" Regular Drywall Hang), canopy clear
`1f74b223…` (Tree Trimming – Basic Canopy Thinning), mud `3bcb2a6e…`
(Lightweight Joint Compound), rock `6c1c5aff…`, stick built / 2x4 / studs
`c080e931…` (2x4 Wood Stud Framing), footer / footing / footings `9a49edc9…`
(Continuous Concrete Footing), shingles / tear off `75ce5f16…` (Shingle Tear-Off),
joists `d4e6c184…` (2x10 Floor Joist), joist hanger `c7444f35…`, felt / tar paper
`6714b3d2…` (15 Lb Felt Underlayment), drip edge `b0025c89…`, ice and water
shield `eda7620a…`, thinset `c84adfc2…`, grout `00efbc16…` (Tile Grout –
Unsanded), caulk `516124f0…`, plywood `0bfb3294…`, osb `60a8b3ea…`, sill plate
`d514e33c…` (Sill Sealer — weak target, see §4), header `88f9aaff…` (Steel Stud
Double Header), furring `380915aa…`, underlayment `24918298…` (Self-Leveling
Underlayment), backer board `2955db7d…`, demo `0b44b97f…` (Stud Wall Demolition),
skim coat `6d28c7cb…`, float / screed `ef16ebca…`, soffit `e0eb8d5e…` (Soffit
Vent Install), flashing `54f86124…` (Step Flashing Install), hardie `5d7596e6…`
(Fiber Cement Lap Siding). mustNotFind ids: mudding `3bcb2a6e…` (joint-compound
material vs mudding work), mud `1259f2f3…` (mirror), rock `2c42118a…`
(Decorative River Rock), studs `b8feee9c…` (steel stud install), grout
`0f7f73fc…` (CMU Fill And Grout), caulk `b7315dcb…` (fire-retardant caulking).

## 4. Failure classification — what the 20 failures actually are

Every failure was classified against the live top-5 output, not assumed. The
classes matter because only one of them — a conceptual link no finite alias
table can capture — would justify vectors. None of the 20 is in that class.

### (a) Synonym / slang — 7 scored probes (+ `gyp board`, unscored), all closable by the doc's own synonym table

`mudding`, `sheetrock`, `mud`, `gyp`, `stick built`, `footer`, `demo` — plus
`gyp board` (unscored observation probe; the concept exists as Drywall Hang /
gypsum sheathing, so it is a synonym gap, not a corpus gap — see §4d). In each
case the slang term shares no token with the target, so the lexical seam
returns nothing (or, for `demo`, demolition records that match the token in
their notes while the specific target does not rank). But the connection in
every case is a *convention*, not a concept: it is exactly one alias entry.
`semantic-search.md` §1 already specifies six synonym pairs (greenboard,
mudding, type x, rebar grid, sheetrock, canopy clear) — but only two of the
seven failed queries (`mudding`, `sheetrock`) are among them; the other five
(`mud`, `gyp`, `stick built`, `footer`, `demo`) need new entries specified
here, not just the existing table. A governed alias map (`mudding → tape and
finish`, `sheetrock → drywall`, `mud → joint compound`, `gyp → gypsum`,
`stick built → wood stud framing`, `footer → footing`, `demo → demolition`,
`gyp board → drywall`) closes all seven scored probes (plus `gyp board`)
deterministically, with exact provenance preserved: the
retrieved row still carries its source id, and the alias that fired is
auditable in the rationale. Note the steelman and why it fails as a hypothesis
(no vector retrieval was run, so this is reasoning, not a measured
comparison): a general embedding model might know `sheetrock ≈ drywall`, but
it would plausibly be as lost as the lexical seam on `mudding ≈ tape and
finish` (a trade convention, not a general-language fact), and it would rank
stone senses for `rock`. On this reasoning the alias table is the more
accurate approach for this set — a judgment to be tested by measurement, not
a measured result.

### (b) Plural / morphology — 3 probes, deterministic

`footings`, `studs`, `joists`. The query token is plural; the record keywords
are singular (`footing`, `stud`, `joist`), so the target scores zero while
records whose *notes* happen to contain the plural rank instead. Singular
normalization (or plural-aware matching) in `tokenize` closes all three.
Interaction: draft PR #1265 (AM-003 lane) includes a "ranking plural fix";
re-run this probe set after it merges before doing any morphology work, so the
two lanes do not duplicate each other.

### (c) Ranking / tie-break — 7 probes, deterministic

`canopy clear`, `tape and float` (in part), `header`, `underlayment`,
`soffit`, `flashing`, `grout` (strict mustNotFind). In every case the target
matches lexically — it is in the top 10 for five of the seven — but loses the
top 5 to single-token matches or to an alphabetical tie-break among equally
scored records. Examples: `soffit` and `flashing` match dozens of records at
confidence 60; the winner is alphabetical, not most relevant. `canopy clear`
loses because five records matching only `clear` score 20 while the target,
matching only `canopy`, scores 14. `grout` is the strictest call in the set:
the target tile grout *is* retrieved (#3); the case fails only because CMU
Fill And Grout — which is also grout — appears at #4. These are scoring-rule
fixes (all-content-words weighting, tie-break by specificity, trade-context
preference), not retrieval-model fixes. Under the lenient view (any
right-trade record in the top 5), six of these seven pass — the user already
gets usable results; only the specific mustFind is buried.

### (d) Corpus gaps — 2 concepts, no retrieval method can fix

`spackle` (0 items in the snapshot), `sill plate` (no sill-plate item — the
phrase appears only in another item's notes; the probe's mustFind was the weak
substitute Sill Sealer, which itself did not rank). A vector search over the
same corpus returns nothing for these too — the records do not exist. The fix
is corpus coverage (add the items, or record the deliberate omission), tracked
under AIE-015 knowledge lifecycle, not AIE-010. (`gyp board` was listed here
in the first draft; it is not a corpus gap — the concept exists as Drywall
Hang / gypsum sheathing — and is reclassified as a synonym gap in §4a.)

### (e) Ambiguity needing context — 1 probe

`rock`: the top 5 are all literal rock (river rock, rock hammer, rock filter
dam). The drywall sense is real slang, but the bare word is genuinely
ambiguous — even a vector model ranks stone senses for `rock`. What resolves
it is context (trade filter, surrounding scope), not a different retrieval
model. Same for the observation probes: ambiguous words return coherent
same-category results today.

### (f) Scoring-design defect — 1 probe

`hardie`: `TRADE_ALIASES.Siding` contains `hardie`, so *every* Siding record
carries it as a keyword and scores 24 (14 + 10 trade bonus); the top 5 are an
alphabetical slice of the whole trade and fiber-cement siding is not in the
top 10. The alias mechanism as built cannot discriminate a brand from its
trade. A deterministic fix (brand terms boost only records whose name/notes
contain the brand, or an alias that maps `hardie → fiber cement` as a keyword
rather than a trade-wide match) closes it. Vectors would plausibly do well
here — `hardie` is semantically close to fiber cement specifically — but the
deterministic fix is smaller, exact, and auditable, so it goes first.

**Tally:** 8 synonym (7 scored + `gyp board`, unscored) + 3 morphology +
7 ranking + 2 corpus (1 scored, `sill plate`, + `spackle`, unscored) +
1 ambiguity + 1 scoring-design = 22 assignments over 20 scored failures +
2 unscored probes. No probe is double-counted: `tape and float` is listed
only under ranking, `sill plate` only under corpus — the earlier draft's
double-count explanation was wrong. The point that survives any recount is
that no failure was identified as requiring a vector model.

## 5. Why the strict numbers understate the seam (and why the verdict stands anyway)

Strict (limit 5, single mustFind): 22/42 PASS, F1 0.6866, recall 0.5476.
Lenient (any right-trade record in the top 5): 33/42. The 11 lenient passes
are the ranking/tie-break class (§4c) plus `demo`, `sill plate`, and `hardie` —
cases where the user gets usable results even though the specific mustFind is
buried. The 9 strict-and-lenient failures are: `mudding`, `sheetrock`,
`canopy clear`, `mud`, `rock`, `gyp`, `stick built`, `footer`, `footings` —
six synonym-table entries, one plural, one ranking miss, one ambiguity. The
verdict does not depend on which lens you prefer: under either lens, the
residual failures are deterministic fixes.

## 6. What would change the verdict (triggers for revisiting AIE-010)

Do not re-open pgvector on a hunch. Revisit only if a measured probe shows a
failure no deterministic rule closes. Concrete triggers:

1. **A paraphrase probe fails after the deterministic fixes land.** The
   vector plan doc's own example — `sheets for wall partition` should surface
   drywall — is a paraphrase, not a synonym: no alias table of reasonable size
   captures every paraphrase. If a paraphrase probe class (10+ queries,
   judged the same way) still fails after §7 lands, that is the first genuine
   evidence for vectors.
2. **The corpus becomes unstructured documents** (AIE-011 document
   intelligence). Keyword search over prose, tables, and diagrams is a
   different problem from keyword search over 1,795 named items; vectors
   become relevant there.
3. **The deterministic fixes are measured and a residual class remains.**
   Re-run this exact probe set after §7; any failure that survives is, by
   construction, the pgvector candidate set.

## 7. Recommended next steps (deterministic, in order)

1. **Implement the `semantic-search.md` synonym table as a governed alias
   map** in the Knowledge Runtime (AIE-009 follow-up; the natural owner of
   this work) — but the map must cover all eight §4a entries, not just the
   existing table: the existing table specifies only two of the seven failed
   queries (`mudding`, `sheetrock`); the other five (`mud`, `gyp`,
   `stick built`, `footer`, `demo`) plus `gyp board → drywall` are new
   entries specified in §4a. Alias firings must be visible in the search
   rationale so the Truth Protocol can audit them. Closes §4a (7 scored
   probes + `gyp board`, unscored).
2. **Plural / morphology normalization** in `tokenize` — after re-running
   this probe set against #1265's merged head, so the AM-003 lane's plural
   fix is not duplicated. Closes §4b (3 probes).
3. **Ranking review:** all-content-words weighting (so `canopy clear` does
   not lose to `clear`-only records), a specificity tie-break (so `soffit` /
   `flashing` / `header` / `underlayment` surface the most specific match
   instead of the alphabetical one), and the `hardie` brand-alias fix (§4f).
   Closes §4c + §4f (8 probes).
4. **Corpus coverage** for `spackle`, `sill plate` — add the
   items or record the deliberate omission (AIE-015). Closes §4d.
   (`gyp board` is not a corpus gap — see §4a — and is covered by step 1.)
5. **Promote this probe set to permanent eval cases** (RT-012+ in
   `app/modules/athena-eval/fixtures.ts`, with the count assertions in
   `app/tests/athena-eval.test.ts` bumped) *after* steps 1–4 land, so the
   fixes are pinned by regression tests rather than by this report. Do not
   add them before the fixes — they would fail the floors on arrival.
6. **Paraphrase probe class** (§6 trigger 1) as the next measurement after
   steps 1–4, before any vector work is proposed.

## 8. pgvector — explicitly not designed

Per the lane's instructions, the pgvector evaluation design is produced only
if a gap is found. No gap requiring vectors was found, so no design is
produced here. For the record, the existing plan doc
(`packages/knowledge-engine/knowledge/knowledge/retrieval/vector-search-plan.md`)
is stale in two respects a future design must correct: it specifies OpenAI
`text-embedding-3-small` / `ada-002` at 1536 dimensions, but Athena's provider
is Gemini (gemini-3.5-flash-lite) — any future design must pick a Gemini
embedding model and price it inside the $1/day spend cap; and its RRF hybrid
assumes a Postgres `cost_items` / `assemblies` table, while the measured
corpus here is the vendored snapshot (1,795 items / 289 assemblies) — the
258,491-item ABC import is out of scope for any embedding work. The Truth
Protocol constraint also stands for any future design: retrieved rows must
still carry source ids, and similarity ranking must not replace the auditable
selection rule without a recorded founder decision.

## 9. Limitations

- Limit-5 lens: the user-facing default is 10; mustFind-in-top-10 is reported
  for every probe so ranking misses are visible, but a limit-10 scoring run
  would read better (strict PASS would rise; the classification would not
  change).
- Single mustFind per probe: several queries (`header`, `underlayment`,
  `soffit`, `flashing`, `grout`) have multiple equally right answers; the
  strict failures for those are tie-break artifacts, disclosed in §4c.
- `sill plate`'s mustFind was a weak substitute (no sill-plate item exists);
  its failure is classified as a corpus gap, not a retrieval failure.
- Snapshot frozen at deploy: results are for main `8aa68bca`'s vendored
  snapshot; a snapshot change requires re-verification of the target ids,
  per the fixtures file's own rule.
- No live model calls were made in this lane (no Gemini spend, no embedding
  calls); all measurements are deterministic re-runs of existing code.
- Scratch probes (not committed): `aie010-target-check.cjs` (first lane's
  proxy; superseded where it differs from §3) and the real-seam probe, both
  in the worktree root. The report's probe table + ids are the durable,
  reproducible evidence: every query can be re-run through
  `searchKnowledge` on main.
