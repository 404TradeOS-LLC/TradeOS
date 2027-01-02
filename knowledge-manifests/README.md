# Knowledge manifests (reviewer-approved, committed)

Gzipped AIE-011 document manifests, committed so the exact reviewed
bytes are what `knowledge-import.yml` publishes. Each batch directory
carries a `digests.json` recording the importer digest, document
count, and passage count per manifest; dispatch pins the digest via
`expected_digest`.

Publishing is governed: staging first with acceptance checks
(counts/digest, duplicate no-op, runtime DML denied, withdrawn
invisible, two-tenant visibility, tenant tables untouched), then
production with the same digests after staging PASS. Production
publishes wait on the owner's environment approval click. There is no
document-search feature flag in the code — publishing to an
environment is what enables search there.

## Batch registry — what batch-all publishes (explicit allowlist)

`batch-registry.json` in this directory is the complete, ordered
allowlist for `knowledge-import.yml` `mode=batch-all` — the one job
that publishes under Billy's single production-environment approval.
It currently registers `doe/`, `indiana/`, `archive/`, and
`manufacturer/` (38 manifests, DOE acceptance manifest first), with
no exclusions. There is no auto-discovery.

A future batch joins the batched approval only by deliberate
registration, in the same PR that commits its reviewer-approved
`.json.gz` manifests and `digests.json` pins:
add `{ "dir": "<name>", "description": "<what it is + approval>" }`
to `batches` in publish order. Registering a directory before its
manifests are committed fails the listing, by design.

Held material that must stay out of batch-all is listed in `excluded`
with a reason instead. A manifest directory on disk that is neither
registered nor excluded **fails** `scripts/knowledge-import-batch-list.mjs`
(and therefore fail-stops batch-all before anything publishes), so a
new batch can never be silently skipped by the batched approval or
silently published by it. The listing also fail-stops on duplicate
or traversing directory names, missing/empty/malformed `digests.json`,
unpinned or missing manifests, duplicate pins, and pin counts that
disagree with the committed bytes.

Preview the exact plan offline, any time, with nothing collected or
published:

```bash
node scripts/knowledge-import-batch-list.mjs --dry-run
```

Registration is not approval to publish: staging acceptance with the
same digests still runs first, and production still waits on Billy's
one environment-approval click for the whole batch.

## doe/ — DOE Building America guides

Approved 2026-12-21 (Billy, reviewer of record). 316 dated guides,
8,080 passages, 4 manifests; `doe-manifest-04.json.gz` (16 docs / 459
passages) is the acceptance batch and publishes first. Canonical URLs
on basc.pnnl.gov; attribution: Courtesy of the U.S. Department of
Energy. Guides recheck by 2027-06-01 (180-day window from
sourceCheckedAt 2026-12-03); stale citations are labelled, not hidden.

## indiana/ — Indiana codes + OSHA eCFR

Approved 2026-12-21 (Billy, reviewer of record). 799 dated documents,
885 passages, 9 manifests (5 Indiana IAC + 4 OSHA eCFR). Held batches
(undated/local) are excluded and stay held. Electrical transition
labelling applies; recheck by 2027-06-01.

## archive/ — approved archive records (230)

Approved 2026-12-23 (Billy, reviewer of record, all recommendations):
trades-language 129 (2 manifests; 25 scenarios held), business-roles
66 (1 manifest; editorial held), field-methods 35 (14 manifests;
safety pair held). Collection-date snapshot labelling; recheck by
2027-06-01. Calculations batch held — no approved manifest.

## manufacturer/ — link-only registry (27 verified)

Approved 2026-12-23 (Billy, reviewer of record). Metadata/link
passages only for the 27 link-only-verified records across LP
SmartSide, James Hardie, Owens Corning, ROCKWOOL (8 manifests split by
publisher origin); 8 held-undated + 1 held-gap stay held. No guide
text reproduced — written manufacturer permission required for text
ingestion. Recheck by 2027-03-23.

## indiana-governing/ — governing-edition link-only metadata (excluded, staging-only)

Added 2027-01-01 (data audit lane K). 3 documents / 5 passages,
metadata + official links only, no code text reproduced: 675 IAC
17-1.8 (2009 Indiana Electrical Code, governing until 2027-05-17
per IDHS), 675 IAC 17-1.9 (2026 edition, incoming/transition), and
675 IAC 16-1.4 as amended by LSA #26-128 (effective 2026-11-27).
Listed in registry `excluded` — staging acceptance only; production
publish waits on Billy's batched approval. Source checked
2027-01-01 against IDHS rules index and Indiana Register.

## osha-ecfr-recheck-2027-01-01/ — eCFR 1926+1904 recollection (excluded, staging-only)

Added 2027-01-01 (Athena recollection lane A; Billy approved the
recollection scope that day). 361 documents / 433 passages in
4 manifests (100/100/100/61, one publisher origin,
`https://www.ecfr.gov`): the same OSHA scope as the `osha-ecfr-*`
manifests in `indiana/` (328 Part 1926 + 33 Part 1904; 350
regulation + 11 agency-guidance; 17 reserved nodes excluded),
re-collected 2027-01-01 EST from the official eCFR versioner API.
Title 29 `latest_issue_date` was 2026-12-29 and `up_to_date_as_of`
2026-12-30, and no 2026-12-31 / 2027-01-01 snapshot exists, so the
recollection pins the 2026-12-30 snapshot (`publishedOn`, edition,
and canonical `/on/2026-12-30/` URLs) with
`sourceCheckedAt 2027-01-01` on every document — the actual
re-check date, advanced for no other document. Part 1904 and
Part 1926 XML are byte-identical to the 2026-12-01 snapshot behind
the current corpus, and re-extraction reproduced all 361 document
hashes and 433 passage hashes identical (0 changed), so these are
re-check revisions (new revision/passage ids, same document ids,
text, locators, and hashes), not text amendments. Listed in
registry `excluded` — staging acceptance only; production publish
waits on Billy's reviewer-of-record approval of the exact digests
in `digests.json`, then his production-environment click. Nothing
in this directory is published anywhere yet, and the Indiana IAC
documents are not covered by this re-check. Once published over
the prior corpus, historical search collapses the identical-text
revisions to one copy per passage/scope (`documentSearch.ts`), and
the freshness report's headline counts/clocks run over the
latest-checked revision per document/scope among registered
(approval-eligible) batches, with collapsed earlier revisions
reported separately. While this batch stays excluded, the report
shows it as pending approval instead — it never replaces the
headline clock before approval (per-batch counts stay raw;
committed is not published).
## indiana-recollect/ — Indiana recollection lane B (excluded, staging-only)

Added 2027-01-02 (recollection lane B). 6 manifests, 383 documents /
397 passages, all publisher origin `https://iar.iga.in.gov`, each
≤100 documents: `indiana-recollect-plumbing-01` (2 docs) recollected
675 IAC 16-1.4-3 / 16-1.4-7 from the official Indiana Register final
rule LSA Document #26-128, effective 2026-11-27, source checked on
the 2027-01-02 build day (official text extracted 2027-01-01;
Section 605.2.1 "0.25 percent of [sic, or] less" preserved verbatim;
Indiana amendments only, IPC 2006 model text not collected;
applicability tags retain the original scope so the importer
supersedes the pre-amendment revisions), plus
`indiana-recollect-verify-01..05` (381 docs) verify-only re-check
manifests whose `sourceCheckedAt` 2027-01-01 rests on an
edition-level IDHS rules-index re-verification that day — labelled
verify-only basis in `approvalRef`/provenance, explicitly NOT
per-document text recollection (passage text/hashes byte-identical
to the 2026-12-03 collection). Verify-only documents keep their
original revision/passage ids: publishing over the existing corpus
re-verifies the stored revision in place (the importer advances
`sourceCheckedAt` only when content is byte-identical), it does not
insert a new revision. The 55 documents under 675 IAC 17-1.9 are
not verify-only — the 2027-01-01 re-verification did not cover
17-1.9, so their check dates are not advanced. Electrical
transition-verify unchanged: 675 IAC 17-1.8 governs until
2027-05-17, 17-1.9 never labelled Current before that date, corpus
not re-dated. Listed in registry `excluded` — batch-all cannot
publish it and it must not join the registered `indiana` batch.
Billy act-2 approved merge + staging import 2027-01-02; production
publish is NOT approved and waits on a separate production
approval (act 3). Nothing marked fresh beyond the actual
re-checks above.
## national-registry/ — national-code link-only registry (excluded, staging-only)

Added 2027-01-02 (Athena recollection lane C). 6 documents /
6 passages in 2 manifests split by publisher origin: ICC
(`national-codes-icc.json.gz`, 5 docs — 2018 IRC, 2012 IBC, 2006 IPC,
2012 IMC, 2018 IECC residential) and NFPA
(`national-codes-nfpa.json.gz`, 1 doc — NFPA 70). Metadata + official
links only, mapped to the Indiana-adopted edition and the 675 IAC
amendments already in corpus; no model-code text reproduced (Billy,
2026-12-26: "Just link to it"). Electrical entry carries the
transition-verify labelling (2009 code governs until 2027-05-17).
Every passage carries the D2 label. Listed in registry `excluded` —
staging acceptance only; production publish waits on Billy's batched
digest approval. Links re-checked 2027-01-02 (NFPA HTTP 200 direct;
ICC bot-blocks automated fetch, titles confirmed at exact official
URLs in the search index, crawled Dec 2026).

## labor-rates/ — BLS labor-rate reference (excluded, staging-only)

Added 2027-01-02 (Athena recollection lane C). 6 documents /
47 passages in 3 manifests split by publisher origin: BLS
(`bls-oews-may2025.json.gz`, 4 docs / 45 passages — 42 wage records:
15 US + 15 Indiana + 12 Terre Haute metro trades/group, plus 3
explainer passages on method, burden-vs-markup, and the
governing-rate rule), DOL (`dol-prevailing-wage.json.gz`, 1/1,
prevailing-wage locality rule, no determination rates recorded), and
RSMeans (`rsmeans-link-only.json.gz`, 1/1, copyrighted cost data,
link/license only, no ingestion). Every wage figure carries the D2
label verbatim (`unverified — reference data, confirm before
quoting`): D1 labor currency is 12 months and the May 2025 OEWS
reference period is past that window. Reference only — never
overrides the contractor's own rate, never in a customer draft
without review. All cells cell-checked 2027-01-02 against the
official BLS public API (bls.gov XLSX is bot-blocked from the build
environment): 105 cells queried, 75 matched Dec 26 prep exactly,
5 prep values corrected to official (incl. Terre Haute plumbers mean
$49.42 → $38.85), 16 prep-blank cells filled from official (adding
3 Terre Haute trade records; 44 prep passages → 47), 9 cells
unpublished in both and omitted. ECEC burden dollars, Davis-Bacon
rates, and RSMeans pricing were secondary-sourced in prep and are
held out of passage text pending official cell-check. Listed in
registry `excluded` — staging acceptance only; production publish
waits on Billy's batched digest approval.

## Freshness / sync — honest state (Dec 25, 2026)

Measured offline from these committed manifests
(`node scripts/knowledge-freshness-report.mjs`, dark dispatch-only
workflow `knowledge-freshness.yml`, no schedule): **38 manifests,
1,372 documents, 9,222 passages** — DOE 316/8,080, Indiana+OSHA
799/885, archive 230/230, manufacturer link registry 27/27. Pins in
each `digests.json` match measured counts. This is corpus-as-committed;
per-environment publishing state is proven only by knowledge-import
acceptance runs, and live counts come from the Settings Knowledge
Engine panel. Held material (25 scenarios, editorial, 2 safety-critical
Field Methods, manufacturer full text, calculations) is not in these
manifests and not counted.

**Recheck clock warning:** the runtime window for regulation/amendment/
ordinance is 30 days from `sourceCheckedAt` (documentSearch.ts §4), so
the 788 Indiana/OSHA code documents checked 2026-12-03 go
stale-labelled **2027-01-02** — earlier than the 2027-06-01 dates
noted per batch above, which reflect the 180-day guidance window.
Stale means labelled "Stale — last verified …", not hidden or wrong;
but a reviewer re-check manifest is owed before Jan 2 to keep code
citations fresh. The freshness report cannot advance the clock; only
a reviewer-approved re-check published via `knowledge-import.yml` can.
