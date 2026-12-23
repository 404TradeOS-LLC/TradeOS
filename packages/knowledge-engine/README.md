---
status: current
owner: platform
last_verified: 2026-09-10
source_of_truth: true
related_code:
  - app/modules/knowledge-runtime/README.md
  - app/modules/knowledge-runtime/loader.ts
  - app/modules/knowledge-runtime/repository.ts
  - app/modules/costbook/provenance.ts
  - app/modules/costbook/candidateCostItem.ts
  - app/modules/trainingless-estimate-demo/knowledgeLoader.ts
  - packages/knowledge-engine/schemas/cost-item.schema.json
  - scripts/costbook-provenance-audit.mjs
  - docs/bible/VOLUME_3_ENGINEERING.md
  - docs/bible/VOLUME_7_KNOWLEDGE_RUNTIME.md
  - docs/ARCHITECTURE.md
  - docs/DOC_OWNERSHIP.yml
  - docs/reports/COSTBOOK_KNOWLEDGE_ENGINE_AUDIT_2026-09-08.md
  - docs/reports/COSTBOOK_ITEM_PROVENANCE_METADATA_2026-09-09.md
  - docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md
  - packages/knowledge-engine/PATHS.md
  - packages/knowledge-engine/path-manifest.json
  - packages/knowledge-engine/pipelines/package_root.py
  - packages/knowledge-engine/scripts/assembly_pipeline_common.py
  - packages/knowledge-engine/scripts/tests/test_assembly_pipeline_common.py
---

# TradeOS Knowledge Engine — Package Root

This is the canonical entry point for `packages/knowledge-engine/**`. It exists because a
2026-07-16 read-only audit found this package (9,986 files at the time of the audit) had no
root README, no entry in `docs/DOC_OWNERSHIP.yml`, and several internal documents that describe
paths, tooling, or an AI-authority model that no longer match reality or current TradeOS
doctrine. Phase A (documentation and governance only) added this file, corrected internal
path documentation, and added ownership rules. Phase B (path-canonicalization and
reference-hardening) added [`PATHS.md`](PATHS.md) as the detailed canonical path contract, a
machine-readable [`path-manifest.json`](path-manifest.json), a marker-validated Python path
resolver at `pipelines/package_root.py`, and fixed the specific relative-path defect that was
producing divergent `costbook.json`/`sync_final.sql` copies under `pipelines/exports/**` —
see §8 and [`PATHS.md`](PATHS.md) for exactly what changed. A later bounded 2026-08-14 technical-
debt repair corrected the assembly-specific pipeline's shallow knowledge-root bug and added
focused regression coverage. The founder-approved 2026-08-24 cleanup removed the confirmed nested
duplicate tree after fresh hash, reference, and loader/path-resolution evidence; the canonical
top-level package tree was not moved or regenerated.

If any other document under `packages/knowledge-engine/**` disagrees with this file about what is
canonical, current, or safe to delete, **this file wins** until it is explicitly updated.

## 1. What this package actually is

`packages/knowledge-engine/` is a construction-costing knowledge corpus: cost items, assemblies,
trade taxonomy, validation rules, and a Python generation/review pipeline that produces the JSON
the live TradeOS API reads. It is unrelated to `docs/bible/VOLUME_7_KNOWLEDGE_RUNTIME.md`, which
governs TradeOS's own doctrine/execution documentation graph — the two share the phrase
"knowledge runtime" but describe different systems. See
[`app/modules/knowledge-runtime/README.md`](../../app/modules/knowledge-runtime/README.md) for
the actual production consumer of the data described below.

## 2. Canonical shallow package tree

The package root contains exactly these top-level directories. There is **no** `package.json`,
`manifest.*`, or registry file at the package root today.

```
packages/knowledge-engine/
├── agent-skills/     # agents/ = first-party catalog (doc-only); skills/ = vendored, see §4
├── docs/             # package-level architecture/roadmap/ops docs — mixed current + aspirational
├── exports/          # generated production data feed — see §3
├── knowledge/        # knowledge/knowledge/** — the real domain data, see the path note below
├── legacy-archive/   # archive/ = genuine superseded prototypes; scratch/ = tooling debris, see §5
├── pipelines/        # Python generation/export pipeline (source) + generated pipeline output
├── prompts/          # LLM agent instruction cards for the generation pipeline
├── review/           # human-review staging queue (pending/rejected batches)
├── runtime/          # generation-pipeline orchestrator state (queue/progress JSON) — see §6
├── schemas/          # canonical JSON Schema contracts
└── scripts/          # CLI orchestration for the batch generation/review pipeline
```

**Path note — read this before "fixing" a missing file:** the real, on-disk, loader-consumed
knowledge directory is `knowledge/knowledge/`, not `knowledge/`. For example, the actual trade
taxonomy file is at `knowledge/knowledge/trade-taxonomy/taxonomy.md`, not
`knowledge/trade-taxonomy/taxonomy.md`. This is intentional in the live tree and matches
`app/modules/knowledge-runtime/loader.ts`. Several internal docs (`docs/knowledge-engine-architecture.md`,
`docs/migration-plan.md`, `runtime/README.md`) previously showed the shallow, one-level path —
those references have been corrected in this pass to point at the real `knowledge/knowledge/`
path. **Do not "flatten" `knowledge/knowledge/` to match the old shallow examples** — that would
break the live loader. If you are unsure whether a given doubled path is real or a typo, check it
against `app/modules/knowledge-runtime/loader.ts` and `app/modules/knowledge-runtime/README.md`
before changing anything.

## 3. Runtime-critical assets (do not move without runtime-reference proof)

`app/modules/knowledge-runtime/loader.ts` reads these files by content — changing or moving them
without updating the loader will degrade or break the live `/api/v1/knowledge/*` API (used by the
dashboard and AI Estimate Assist):

- `exports/json/costbook.json` — **required**; the loader throws if this is missing.
- `knowledge/knowledge/assembly-index.json` — optional, degrades gracefully if missing.
- `knowledge/knowledge/trade-progress.json` — optional, degrades gracefully if missing.
- `knowledge/knowledge/trade-taxonomy/taxonomy.md` — optional, degrades gracefully if missing.

These are read for filenames/counts only (content is not parsed), so they are lower-risk to
reorganize, but should still not be moved casually:

- `knowledge/knowledge/assemblies/*.json`
- `knowledge/knowledge/cost-items/*.json`
- `schemas/*.json`

A separate, standalone consumer — `app/modules/trainingless-estimate-demo/knowledgeLoader.ts`
(used by `npm run demo:trainingless-estimate` in `app/`) — also reads `exports/json/costbook.json`
and `knowledge/knowledge/assembly-index.json` directly, via its own relative-path resolution.

No CI workflow, build config, or module alias references this package — all of the above is
resolved purely at runtime via `fs`, gated by a dual-marker repo-root check in `loader.ts`
(`packages/knowledge-engine/exports/json/costbook.json` **and** `app/package.json` must both
exist under the same candidate root).

## 4. Vendored / community content

Dependency maintenance (PR #1556): the Loki generated todo frontend lockfile now
resolves Vite 8.4.5 (from 8.3.4, PR #782) within its existing `^8.2.0` manifest
range, together with the corresponding Rolldown/OXC dependencies. This is standalone vendored sample
tooling, not a TradeOS application runtime or a change to corpus provenance or
redistribution rights. Validate this sample with `npm ci` and `npm run build`
inside `agent-skills/skills/loki-mode/examples/todo-app-generated/frontend/`;
the TradeOS API verification lane does not build the sample.

`agent-skills/skills/` (roughly 1,400 of this package's directories) is **not TradeOS-authored
knowledge content**. It is the output of running `npx antigravity-awesome-skills` — a third-party
AI-agent skills marketplace installer — evidenced directly by the committed npm logs at
`legacy-archive/scratch/.npm_cache/_logs/*.log` and by
`agent-skills/skills/.antigravity-install-manifest.json`. Only a small number of directories in
this tree (e.g. `validating-costbook-items`, `building-assemblies`, `checking-pricing-sanity`)
read as genuinely TradeOS-authored; the rest are generic, domain-unrelated community skills
(legal, security, marketing, other frameworks, etc.) that happened to get swept into this
package's single origin commit. License coverage for this vendored content is incomplete — most
of the ~1,400 directories carry no per-directory `LICENSE` file. **Do not treat anything under
`agent-skills/skills/` as TradeOS domain knowledge, and do not delete or redistribute any of it
without a license/provenance review.**

`agent-skills/agents/README.md` is a first-party catalog of 19 "worker agent" roles, but only a
handful currently have a corresponding prompt file in `prompts/agents/`. Treat the unlisted roles
as aspirational, not implemented.

Dependency maintenance verified on 2026-08-05: the canonical Loki sample frontend lockfile at
`agent-skills/skills/loki-mode/examples/todo-app-generated/frontend/` updates PostCSS from 8.5.6
to 8.5.25, Vite from 7.3.2 to 8.2.0, and `@vitejs/plugin-react` from 4.7.0 to 6.0.5. Its
`picomatch` override now permits the Vite 8-compatible 4.0.5 line. A clean Node 24 install,
production build, and package audit pass with zero vulnerabilities; this maintenance does not
make the sample runtime-critical or TradeOS-authored.

The canonical Loki sample backend lockfile at
`agent-skills/skills/loki-mode/examples/todo-app-generated/backend/` was also refreshed on
2026-08-05. It raises the `express-rate-limit` floor from 8.3.1 to 8.6.2 and resolves Express
4.22.2, `ip-address` 10.4.0, and their patched transitive dependencies. The target registry
packages are signed and provenance-attested. A clean Node 24 install, TypeScript build, package
signature audit, live rate-limit smoke test, and package audit pass with zero vulnerabilities;
the former `knowledge-engine/knowledge-engine/` duplicate was removed in the founder-approved
2026-08-24 cleanup; the canonical example remains under this package's top-level tree.

Dependency maintenance on 2026-09-07 updates the canonical Loki sample backend lockfile's `qs`
resolution from 6.15.3 to 6.16.0. This remains isolated vendored sample maintenance and does not
make the sample runtime-critical or TradeOS-authored.

Dependency maintenance on 2026-10-06 updates the canonical Loki sample backend lockfile's
`proxy-addr` resolution from 2.0.7 to 2.0.8 and the canonical Loki sample frontend lockfile's
`source-map-js` resolution from 1.2.1 to 1.2.2. These are isolated vendored-sample security
updates; they do not make either sample runtime-critical or TradeOS-authored, and they do not
change the live TradeOS Knowledge Runtime or Costbook data.

## 5. Generated outputs and offline tooling

`exports/`, `pipelines/exports/`, and `runtime/*.json` are pipeline-generated, not hand-authored.
`pipelines/`, `scripts/`, and their Python entry points may still be run manually outside this
repository's CI (no CI workflow references them, but that does not prove they are unused) —
**no offline tooling under this package should be removed in this phase.** Since Phase B,
`pipelines/master_pipeline.py`, `pipelines/export/sync_manager.py`, and
`pipelines/export/publish_to_supabase.py` resolve their read/write paths through
`pipelines/package_root.py` instead of bare `cwd`-relative strings — see [`PATHS.md`](PATHS.md)
for exactly what that changed and what it deliberately did not. Since the bounded 2026-08-14
debt repair, `scripts/assembly_pipeline_common.py` also resolves its assembly corpus from the
canonical `knowledge/knowledge/` root, so the audit/start/next/validate/approve/reject assembly
pipeline can see the existing committed assemblies again.

## 6. Removed nested duplicate tree

`packages/knowledge-engine/knowledge-engine/**` was a confirmed self-nested duplicate of this
entire package. On 2026-08-24, after founder approval, the cleanup branch completed the required
proof pass before removing it:

- 4,746 tracked duplicate files were compared against the canonical package-relative file set;
- no duplicate-only files existed;
- all 12 content differences were stale copies of canonical docs, pipeline hardening, or newer
  vendored dependency metadata, with no unique runtime or build behavior in the duplicate;
- a fresh repository-wide reference search found no executable consumer of the nested path;
- the Python path-resolution tests passed 13/13 and the Knowledge Runtime loader suite passed 5/5
  against source identical to `origin/main`.

The canonical top-level `packages/knowledge-engine/**` tree remains the sole source of truth. The
loader's marker validation and the Python package-root resolver continue to reject non-canonical
path candidates; no compatibility fallback or runtime behavior change was introduced.

## 7. Historical or superseded guidance

The following documents describe designs that are **not** the current implementation and must not
be used as implementation guidance. Each now carries its own historical notice; this is the
canonical summary:

- `runtime/README.md` — describes "10 real-time execution engines" that do not exist as
  subdirectories here. The equivalent, currently-shipped concepts live in
  `app/modules/knowledge-runtime/{loader,repository,matcher}.ts`.
- `review/runtime/README.md` — describes a reviewer workflow that can "lock, sign, and generate
  PDF" for an estimate autonomously. The actual shipped `app/modules/knowledge-runtime/README.md`
  is explicit that the runtime is file-based, read-only, does not write to Prisma/Supabase, and
  does not call external AI APIs. This conflicts with
  [`docs/bible/VOLUME_3_ENGINEERING.md`](../../docs/bible/VOLUME_3_ENGINEERING.md)'s prohibition
  on autonomous AI database writes and generated text treated as authority, and with
  [`docs/bible/VOLUME_7_KNOWLEDGE_RUNTIME.md`](../../docs/bible/VOLUME_7_KNOWLEDGE_RUNTIME.md)'s
  contradiction-protocol requirement to surface exactly this kind of conflict rather than let it
  sit unreconciled.
- `docs/migration-plan.md` — the original Swift-app-to-knowledge-package migration plan. Useful
  as history; its path examples (shallow `knowledge/`, root-level `archive/`) do not match the
  current tree (doubled `knowledge/knowledge/`, `legacy-archive/archive/`).

## 8. Known risks (read before touching anything under this package)

- **Former exact nested duplicate tree**: removed on 2026-08-24 after founder approval and a
  fresh full hash/reference/loader proof pass. The canonical top-level tree remains authoritative.
- **Divergent `costbook.json` / `sync_final.sql` copies — path defect fixed in Phase B, historical
  files left untouched**: `exports/json/costbook.json` (canonical, 1,802 items / 289 assemblies)
  still differs from `pipelines/exports/json/costbook.json` (1,795 items / 39 assemblies, a stale
  earlier pipeline run) and a third copy at `pipelines/knowledge/cost-items/costbook.json`
  (byte-identical to the `pipelines/exports/` copy). **Root cause, corrected from Phase A's initial
  attribution**: the actual writer of the divergent `costbook.json` copies is
  `pipelines/master_pipeline.py` (lines that used to read `open("knowledge/cost-items/costbook.json", "w")`
  / `open("exports/json/costbook.json", "w")`), not `sync_manager.py` alone —
  `sync_manager.py` only ever wrote the SQL side (`sync_final.sql`). Both, plus
  `publish_to_supabase.py`, used bare `cwd`-relative path strings, so the working directory at
  invocation time determined which tree got the output. **Phase B fixed the path construction**
  in all three files (see [`PATHS.md`](PATHS.md) for the exact mechanism) so future runs always
  target the canonical `exports/**` regardless of `cwd` — but the existing stale files under
  `pipelines/exports/**` and `pipelines/knowledge/cost-items/costbook.json` were deliberately left
  untouched, since deleting or migrating them is a separate, evidence-gated decision (see below),
  not a path-construction fix.
- **Near-duplicate export trees**: `pipelines/exports/**` (~836K) is confirmed stale pipeline
  output with zero external references (Phase B re-verified this with a fresh repo-wide search);
  not archived yet pending the same proof standard as §6.
- **Assembly existing-record discovery — repaired 2026-08-14**:
  `scripts/assembly_pipeline_common.py` previously pointed `KNOWLEDGE_DIR` at the shallow
  `knowledge/` path, which does not contain the live `assemblies/` corpus. That caused
  `audit-assemblies.py` and its 5 dependent scripts (`start-assembly-run.py`,
  `next-assembly-batch.py`, `validate-assembly-batch.py`, `approve-assembly-batch.py`,
  `reject-assembly-batch.py`) to report zero existing assemblies. The helper now resolves
  `knowledge/knowledge/`, and `scripts/tests/test_assembly_pipeline_common.py` pins both the path
  and real roofing-corpus discovery. This repair does **not** alter assembly data or Costbook
  runtime/application behavior; it restores the offline assembly tooling to the documented
  canonical corpus.
- **Still-unresolved approval-path disagreement**: `approve-assembly-batch.py` and
  `validate_batch.py` disagree with each other on where `Data/working/costbook_pending.json`
  lives, and neither location currently exists. This remains a separate behavior-characterized
  repair; it was intentionally not folded into the assembly-root fix.
- **Unresolved offline-tooling consumers**: Phase B searched exhaustively for IDE task configs,
  Makefiles/justfiles, npm scripts, and CI workflows that might invoke
  `packages/knowledge-engine/{pipelines,scripts}/**` — found none. Every documented invocation
  example (`docs/how-to-run-automation.md`, `batch-runner-guide.md`, `assembly-runner-guide.md`,
  `migration-plan.md`, `manager-handoff.md`, `review-checklist.md`, `knowledge-dashboard.md`)
  assumes the shell's `cwd` is the package root and none reference a doubled or otherwise
  fixed-by-Phase-B path directly — Phase B's fix is safe for every *documented* invocation
  pattern. Several of those docs also contain dead `file:///Users/showb/TradeOS%20Costbook%20Editor/...`
  links pointing at a different, older project directory name, which is evidence the docs (and
  likely the `runtime/assembly-audit-roofing.json` artifact above) predate this package's
  squash-merge into the current monorepo — not evidence of current external use, but not proof of
  its absence either. Whether any human operator still runs these scripts manually, outside this
  repository's CI, **could not be confirmed or ruled out**. Treat as in-use until proven otherwise.
  If you are that operator: `approve-batch.py` and `pipelines/master_pipeline.py` must be run with
  `cwd` = `packages/knowledge-engine/` — running them from elsewhere silently wrote to the wrong
  tree before Phase B, and after Phase B, `master_pipeline.py`'s output location is now
  deterministic (always canonical) regardless of `cwd`, so if you were relying on the old
  wrong-`cwd` behavior to land output under `pipelines/`, that will stop happening.
- **Uncertain provenance in parts of the skill corpus**: most of `agent-skills/skills/` carries an
  explicit `source: community` marker, but a smaller remainder does not, while still reading as
  generic/non-TradeOS content on inspection. Full per-directory classification is not complete.
- **Deletion is prohibited until a later, evidence-backed migration phase** with founder approval.
  This document exists to make future cleanup safer, not to authorize it.

## 8a. Provenance status (added 2026-09-08)

Following the 2026-09-08 audit's finding that 1,770 of this package's 1,795 canonical cost items
carry no source/timestamp/confidence trail, `knowledge/knowledge/trade-progress.json` now carries a
`provenanceStatus` field per trade: `"documented"`, `"unverified-legacy"`, or `"placeholder"`. All 24
legacy "Stable" trades are `"unverified-legacy"` (no per-item source file, timestamp, or review-batch
record exists for any of them — confirmed exhaustively for the canonical export's field set, and the
`roofing_cost_items_batch_1.json` fixture was confirmed to be an unrelated single-item sample, not a
Roofing source). Tree Service is `"placeholder"`, matching its own per-item files' self-declared
`pricingStatus: "PLACEHOLDER"`. No trade is `"documented"` yet.

`app/modules/knowledge-runtime/repository.ts` resolves this per-trade status onto every cost item,
assembly, and search result at runtime (defaulting to `"unverified-legacy"` for any trade the field
is missing/unrecognized on, or that cannot be inferred at all — never silently to `"documented"`),
and `matcher.ts` surfaces an explicit review warning whenever a match includes non-`"documented"`
pricing. The shared vocabulary lives in `app/modules/costbook/provenance.ts` — Costbook owns it
because the relational Costbook, not this package, is the target authoritative pricing source (see
`docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md`). This is metadata only: no cost item,
assembly, or export value in this package changed.

## 8b. Item-level provenance/source metadata contract (added 2026-09-09)

`schemas/cost-item.schema.json` now defines nine **optional**, backward-compatible
per-item fields: `provenanceStatus`, `sourceName`, `sourceUrl`, `sourceIdentifier`,
`sourceDate`, `retrievedAt`, `confidence`, `reviewedBy`, `reviewedAt` — the same
vocabulary the relational Costbook's research-candidate contract already uses
(`app/modules/costbook/candidateCostItem.ts`). As of Dec 3, 2026, exactly
seven of this package's 1,802 canonical cost items in
`exports/json/costbook.json` carry these fields — the founder-rate
punch-list lines (fix-list item 17), whose rates Billy Showalter stated
himself; the other 1,795 still carry none. Adding them here only *permits* a future ingestion pipeline or manual
review pass to record real, cited provenance per item without breaking the
existing schema (`additionalProperties: false` previously made this impossible)
or requiring every item to be rewritten. `app/modules/knowledge-runtime/repository.ts`
prefers an item's own well-formed `provenanceStatus` over its trade-level
default when present. A new deterministic, read-only validator —
`node scripts/costbook-provenance-audit.mjs` (repo root; `npm run
costbook:audit-provenance`) — reports missing/invalid provenance, source,
confidence, and timestamp fields plus structural checks (duplicate IDs,
non-numeric costs, dangling assembly references) as counts with examples. It
never edits data and never fails the run on a missing-metadata warning, only
on genuine structural defects. See
`docs/reports/COSTBOOK_ITEM_PROVENANCE_METADATA_2026-09-09.md` for the full
before/after coverage report and recommended next enrichment slice.

## 8c. Assembly-level provenance/source metadata contract (added 2026-09-10)

`schemas/assembly.schema.json` now defines the same nine optional fields as
`cost-item.schema.json`, closing the schema-symmetry gap the 2026-09-09 report
called out as deferred. None of this package's 289 canonical assemblies carry
any of these fields yet — this is a contract addition only, mirroring item-level
provenance exactly (`resolveAssemblyProvenance()` in
`app/modules/knowledge-runtime/repository.ts`). `npm run
costbook:audit-provenance` now also reports the assembly-level counterparts of
every item-level warning (missing provenanceStatus/source
citation/confidence/retrievedAt), never failing the run on them.

Separately, the two batch-generation entry points that actually write into
`knowledge/cost-items/costbook.json` and `exports/json/costbook.json` —
`scripts/approve-batch.py` (the real merge gate) and the older parallel
`scripts/validate_batch.py` — now reject any newly submitted `cost-items`
batch missing or misusing `provenanceStatus`/`sourceName`/`sourceDate`/
`retrievedAt`/`confidence`, and `scripts/next-batch.py`'s generated
worker-agent prompt states the requirement up front. This only gates new
submissions; it never touches items already merged.

## 9. Where to look next

- [`PATHS.md`](PATHS.md) for the detailed canonical path contract and exactly what Phase B and the
  bounded 2026-08-14 assembly-path repair changed vs. deliberately left alone.
- [`path-manifest.json`](path-manifest.json) for the machine-readable version of the same
  contract (canonical roots, runtime-critical assets, deprecated roots, unresolved risks).
- Full audit findings, phased migration plan (Phase A/B/C/D), and the top-25 prioritized action
  list live in the session record that produced this file (2026-07-16 multi-agent audit).
- For anything runtime-facing, start at
  [`app/modules/knowledge-runtime/README.md`](../../app/modules/knowledge-runtime/README.md), not
  the READMEs inside this package.

## 10. A note on branch coordination

While researching this phase, a separate, local-only, unmerged git branch
(`worktree-memoized-brewing-acorn`, last touched 2026-07-14, not pushed to any remote) was found
containing commits described as relocating "tree-service authored content out of app/modules" and
fixing "path references after authored-content relocation" — i.e., independent work touching the
same duplicate/canonical-path confusion this document addresses. That branch was not merged into
`main`, does not share history with this Phase B branch, and was left completely untouched by
this phase. Flagging it here so a founder reviewing this PR can decide whether that branch's work
should be coordinated with, superseded by, or discarded relative to this one — it was not
investigated further since it falls outside this phase's scope.

## Dependency-only security maintenance (2026-10-28)

The Dependabot package-security update in PR #807 updates the `loki-mode/examples/todo-app-generated/backend` example's npm lockfile and manifest: `body-parser` to 1.20.9, plus `ip-address` and `qs` patch updates. This is an isolated dependency-maintenance change to the generated example, not a change to the canonical TradeOS runtime or knowledge-engine retrieval contract. It still follows the existing dependency review and required CI checks before merge.

The Dependabot update in PR #818 advances `qs` from 6.16.0 to 6.17.1 in the generated todo-app backend lockfile. It is example-only dependency maintenance; it does not alter the canonical TradeOS runtime or retrieval contract.

The Dependabot update in PR #1454 advances `semver` from 7.7.3 to 7.8.6 in the generated todo-app backend lockfile. It is example-only dependency maintenance; it does not alter the canonical TradeOS runtime or retrieval contract.
