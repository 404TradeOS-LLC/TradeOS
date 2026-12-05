---
status: implemented
owner: platform
last_verified: 2026-12-05
source_of_truth: false
---

# AIE-006 — Source Authority Registry (design + implementation)

Cross-source governed registry: the reviewed record of which outside
sources Athena may treat as reviewed, generalized beyond the #1225
code/permit slice to every source family Athena quotes.

- Base verified against: main `42ed1268` (2026-12-05)
- Authorized by: Billy, 2026-12-05 ~12:00 EST ("Build 006 next")
- Implements: the AIE-006 open follow-up in
  `docs/athena/roadmap/aiq-intelligence.md` ("Cross-source governed
  registry (beyond the reviewed Costbook registry) remains open
  follow-up")
- Queue record: `docs/athena/roadmap/aiq-intelligence.md` (AIE-006 row)
- Depends on: AIE-003 (evidence contracts, design
  `docs/athena/roadmap/aie-003-evidence-contracts-design.md` §3–§4),
  AIE-004 (Truth Protocol), AIE-005 (claim-level verification,
  date/fact scanning)
- Unlocks: AIE-015 (knowledge lifecycle — the registry is the review
  record ingestion promotes into), AIE-017 (source health — the
  registry is the source list the dashboard reports on), a `verified`
  catalog claim at service level
- PR: draft (see the AIE-006 row in `aiq-intelligence.md` for the
  branch/PR)

## 1. Problem (verified against main `42ed1268`)

Three facts, all verified in code, not assumed:

1. **Every DB catalog price Athena quotes caps at `unverified`.**
   `app/modules/proposals/sendClaims.ts` builds catalog-line claims
   with `provenanceStatus: "unverified-legacy"` by construction: the
   only `provenanceStatus` column in the schema is on the
   research-candidate queue (`CostbookResearchCandidate`), not on
   CostItem / Material / LaborRate. The module header states it
   plainly: "a `verified` catalog claim is unachievable at service
   level until the AIE-006 governed registry lands."
2. **D1 staleness can never fire for DB rows.** `deriveClaimState`
   (`app/modules/athena-kernel/claims.ts`) evaluates provenance
   before staleness (§4.1 of the AIE-003 design): an undocumented
   claim stays `unverified` even when its evidence is old, because
   `stale` means "was verifiable, aged past policy". With no
   `documented` price anywhere, no DB row can ever be `stale`.
3. **No section builds `fact` claims.** `buildClaimsFromSection`
   covers costbook + knowledgeEngine amounts and dispatch/mobile
   scheduled-start dates only. Gate 2 already scans `fact` claims
   source-agnostically (AIE-005 follow-up, exact-match-first on the
   phrase + subject name), but with no admitted `fact` claim the kind
   is unscanned — the design names the AIE-006 registry as the first
   source.

The narrow slice that exists is #1225 (merged, `930efe11`): the
code-reference tool (`app/modules/athena-tools/costbook/
codeReferences.tool.ts`, read-only, `costbook.read`) answers
code/permit questions from reviewed Costbook references — the DB
`codes_source` table seeded by migration
`20261109220000_add_codes_authority_jurisdiction_source`
(status `reviewed`, reviewed_at 2026-11-08) and the pilot registry
(`app/modules/costbook/codes/registry.ts`). That slice proves the
reviewed-registry idea for one family. This design generalizes it.

## 2. Verified current state (main `42ed1268`)

| Source family | What exists | Review pass? |
| --- | --- | --- |
| Code/permit references | 6 DB-seeded sources (`codes_source`, status `reviewed`, reviewed_at 2026-11-08, reviewed_by NULL); pilot registry with the same 6, REVIEW_DATE 2026-11-08 | Yes — 2026-11-08, reviewer **not recorded** |
| ABC catalog | Sandbox API + Phase 2 proof run (258,491 items, disposable DB); durable import blocked on credentials (#1305/#1307 merged, no durable copy anywhere); 47802 supplier observations, observed 2026-09-13/14 | No |
| BLS PPI | Series definitions with source URLs (`blsPpi.ts`, download.bls.gov) | No |
| BLS OEWS | May 2025 Terre Haute wages (`blsOewsTerreHaute.ts`); module states they enter "as source-backed research candidates for review context only" | No — explicitly not for production pricing |
| INDOT unit prices | CY2025 benchmarks parsed 2026-10-06 (`indotUnitPrice2025.ts`); module states "a later reviewed contract must model installed/unit-price benchmark evidence explicitly before promotion" | No |
| Jones & Sons | Seed-evidence records only; no live fetch ever succeeded | No — not seeded (provenance not established) |

No other family carries a review pass. The registry therefore seeds
**three reviewed entries** (the code/permit authorities) and **four
pending entries** (ABC catalog, BLS PPI, BLS OEWS, INDOT unit
prices). Pending is the honest state for the rest: the data is dated
and source-backed, but no human has approved quoting it.

## 3. Design

### 3.1 The registry

One entry per reviewed source family
(`app/modules/athena-kernel/sourceRegistry.ts`,
`SOURCE_AUTHORITY_REGISTRY`):

```ts
interface SourceAuthorityEntry {
  id: string;                       // e.g. "code-permit-vigo-uzo"
  family: "code-permit" | "abc-catalog" | "bls-ppi" | "bls-oews" | "indot-unit-prices";
  title: string;
  authority: string;                // public authority name
  authorityUrl: string;             // official URL
  status: "pending" | "reviewed" | "superseded" | "retired";
  provenanceStatus: CostDataProvenanceStatus; // "documented" iff reviewed
  reviewer?: string;                // human reviewer of the latest approved pass
  reviewedAt?: string;              // YYYY-MM-DD, latest approved pass
  asOfDate?: string;                // YYYY-MM-DD, date of the underlying data
  revalidateAfterDays: number;      // days after reviewedAt before revalidation
  priceKind?: "material" | "labor"; // which D1 window a price family uses
  reviews: RegistryReviewPass[];    // audit trail, oldest first
  scope: {
    suppliers?: string[];           // catalog families
    citations?: string[];           // code/permit: citations governed
    seriesIds?: string[];           // BLS PPI: series governed
    note: string;                   // plain-language coverage — and what it does not cover
  };
}
```

Design rules:

- **Reviewed entries are the `verified`-capable family.** Anything
  without an entry — or with only a `pending` entry — caps at
  `unverified` by design. The resolver returns null; the caller
  keeps its existing behavior.
- **Review states** are `pending → reviewed → superseded /
  retired`, mirroring the existing `codes_source.status` machine
  (`research` / `reviewed` / `superseded`), which already gates the
  code-reference tool to `reviewed` rows only.
- **Who can mark a source reviewed:** a human reviewer, recorded by
  name on the entry's review pass, landed by reviewed PR. There is
  no runtime "mark reviewed" path, no model call, no new permission,
  no new secret. The audit trail is `reviews[]` plus git history.
- **The one exception is the seeded 2026-11-08 pass.** It predates
  the registry and recorded no reviewer (`reviewed_by` is NULL in
  the migration seed), so the pass records reviewer `"unrecorded"`
  with a note citing the migration — never an invented name. New
  passes MUST name their reviewer; `"unrecorded"` is allowed only
  for pre-registry passes adopted with the adoption PR cited (pinned
  by test, not just by convention).
- **No new PII surface.** Entries name public authorities and (for
  new passes) the reviewer as recorded in the review — the same
  names already in git history. Record ids, org ids, and permission
  names are never rendered to the model: a registry claim's evidence
  carries the entry id (`registry:<entry-id>`) and the public
  citation + URL only.
- **Validation is fail-closed.**
  `assertValidSourceAuthorityRegistry` throws on duplicate ids,
  unknown families/statuses, a `reviewed` entry without reviewer /
  reviewedAt / an approved pass, a non-reviewed entry claiming
  `documented` provenance or carrying passes, and a non-positive
  revalidation window. Every resolver validates before it looks
  anything up, so a corrupt registry resolves nothing.

### 3.2 Freshness — D1 windows and the revalidation clock

Two clocks, one mechanism:

- **Price families use the D1 windows** (founder decision
  2026-12-02): 90 days for supplier-influenced materials, 12 months
  (365 days) for labor rates. The entry's `revalidateAfterDays`
  carries its family's window (`priceKind` selects it).
- **Code/permit facts use 365 days** (annual revalidation). This is
  a **lane design decision, not a founder decision**: D1 covers
  prices only, and a code source needs some revalidation clock. 365
  days matches the labor window rather than inventing a third number.
  Billy may correct it — record the new number here and in
  `sourceRegistry.ts` with the reason, the same rule the D1/D2
  decisions carry.

Both clocks are enforced through the existing derivation, not a new
one: a registry-backed claim's evidence carries `expiresAt` =
`reviewedAt + revalidateAfterDays`, and `deriveClaimState` rule 4
already marks any claim `stale` past its evidence `expiresAt` — for
`fact` claims as well as prices. A reviewed entry older than its
window is therefore `stale`, never silently `verified`. D1 amount
staleness (rule 4, price age vs threshold) applies on top, from the
price's own `asOfDate`.

The freshness datum for a catalog price is the **row's date when it
has one, else the entry's data date** (`Material.lastPriceUpdate` →
`entry.asOfDate`). A price family with no date anywhere resolves to
nothing — a dateless price can never verify. The registry attestation
carries the **same** `asOfDate` as the org-record source on purpose:
the D1 age check takes the freshest datum across evidence, so a
recent review date must never mask an old price.

### 3.3 Where the registry plugs in

**Fact claims — the first `fact` claims in the system**
(`buildRegistryFactClaims`, `claims.ts`). One claim per reviewed
entry governing a resolved code/permit reference:

- kind `fact`, field `sourceAuthority`
- value `"<citation> — <official URL>"` — the exact form the
  code-reference tool renders, so Gate 2 exact-matches it when a
  draft repeats the citation
- evidence: one `reviewed-registry` source (`registry:<entry-id>`,
  `documented`, `asOfDate` = the entry's data date when the source
  carries one, `expiresAt` = revalidate-by, `orgId: null`)
- state from the shared derivation: `documented` + in-window →
  `verified`; past revalidate-by → `stale`

The claim is about the **source**, not about parcel applicability:
it never supplies a price or a status the source did not state. A
permit requirement for a parcel is not in the value at all — the
reference's own `applicability` stays `unverified` and its
`nextAction` still applies. This keeps the Gate 2 date/named-fact
scanning contract intact (claims are subject-bound; the phrase +
subject name must match).

Live wiring (`service.ts`): on the tool-result path, after a
code-reference tool call succeeds, the kernel builds fact claims
from the tool result's `data` envelope
(`buildRegistryFactClaimsFromToolData` — defensive: malformed data
yields no claims, never throws) and appends them, C013-validated,
to the result's claim set. Claims cover **exactly the references
the tool rendered** (local-county first, at most three —
`selectRenderedCodeReferences`, shared with the tool so the two
cannot drift). They do NOT join `contextUsed` — no code-references
provider section exists to attach them to — and Gate 2 does not run
on this path: the tool text is deterministic tool output, not a
model draft. The claims are the audit surface AIE-005 enforcement
builds on.

**Catalog claims — a `verified` catalog claim becomes achievable**
(`sendClaims.ts` + `buildSendLineClaim`). `resolveCatalogLine`
resolves a direct catalog line to the reviewed entry covering its
material's supplier (`resolveCatalogRegistryEvidence`, supplier-name
match normalized across spellings: "ABC Supply" / "ABCSupply" /
"ABC_SUPPLY" are one supplier). When resolved, the claim is built
with `provenanceStatus: "documented"`, the resolved freshness datum,
and a second evidence source — the registry attestation
(`reviewed-registry`, `registry:<entry-id>`, same `asOfDate`,
`expiresAt` = revalidate-by) — which is the audit trail for the
`verified` state and the mechanism by which a lapsed entry makes
the claim `stale`. When unresolvable, the claim is unchanged:
`unverified-legacy`, `unverified`. Assembly lines never resolve
(their leaves may carry different suppliers) and stay
`unverified-legacy` — a documented limitation, not a silent pass.

**What is deliberately NOT wired.** The chat path
(`buildClaims` over costbook sections) does not resolve catalog
rows: the Costbook provider omits `materials.supplierName`
(`omittedFields`), so a section row carries no supplier to resolve
on. Wiring that needs the provider to carry supplier linkage — a
follow-up (see §7), not smuggled into this PR. D1 staleness firing
for DB rows is proven at the send path, which is the DB-row path.

### 3.4 Persistence shape — why a vendored module, not a DB table

The registry is a **vendored, version-controlled module, not a DB
table**. Justification:

- Registry entries change only by reviewed PR — the same governance
  that already carries the reviewed code references
  (`codes/registry.ts`, "SEED SOURCE ONLY") and the vendored
  Knowledge Engine corpus. The review pass IS the PR review plus
  the recorded pass on the entry.
- A DB table would add a migration + RLS + a review UI to be useful,
  for data that changes a few times a year by human review. No new
  table, migration, RLS surface, secret, external service, or
  production write is introduced by this PR.
- If a family ever needs runtime review (a UI that marks sources
  reviewed), the entry shape here IS the table shape: promote this
  module to a seed, not a redesign. No ADR-009 record is required
  for this PR — no migration, auth, RLS, secret, production, or
  workflow-permission change is included.

## 4. Seed entries (what is reviewed, what is not)

| Entry | Status | Basis |
| --- | --- | --- |
| `code-permit-vigo-uzo` (Vigo County Area Planning; UZO §16, §5) | reviewed 2026-11-08 | DB seed + pilot registry; source 1996-10-21 |
| `code-permit-indiana-dhs` (Indiana DHS; 675 IAC 13-2.6, 17-1.8) | reviewed 2026-11-08 | DB seed + pilot registry; latest source 2014-12-01 |
| `code-permit-indot` (INDOT permits; 2 references) | reviewed 2026-11-08 | DB seed + pilot registry; no source date (entry has none) |
| `abc-catalog` | pending | No review pass; Phase 2 proof run was disposable; 47802 observations past the 90-day D1 window |
| `bls-ppi` (6 series) | pending | Source URLs only; index values are not prices |
| `bls-oews` (Terre Haute MSA) | pending | Module states research-candidates-only |
| `indot-unit-prices` (CY2025) | pending | Module requires a later reviewed contract before promotion |

No seeded catalog row verifies today: every catalog family is
pending. The mechanism is live; the attestation is not. That is the
correct fail-closed outcome — the first `verified` catalog claim
arrives when a named reviewer approves a dated snapshot and lands it
by PR, not before.

## 5. Decisions

- **D1/D2 (decided by Billy 2026-12-02):** applied verbatim — 90
  days materials, 12 months labor; `unverified` shown labelled,
  never in a customer-facing estimate draft without review. The
  registry uses the D1 windows as its price-family revalidation
  windows.
- **Code/permit revalidation window = 365 days (lane design
  decision, §3.2).** Founder-confirmable; not presented as Billy's
  word.
- **Persistence = vendored module (§3.4).** Lane design decision,
  justified above.
- **Fact-claim scope = source authority only (§3.3).** The claim
  attests the citation + official URL, never parcel applicability.
- **Pre-registry reviewer = `"unrecorded"` (§3.1).** Honest
  transcription of a NULL `reviewed_by`, not an invented name.

## 6. Validation

Fail-first: `app/tests/athena-source-registry.test.ts` (32 tests)
was written before the module existed. Coverage: seed validity and
the reviewed/pending split; the `"unrecorded"` reviewer rule;
validation rejections (duplicate id, reviewed without reviewer /
reviewedAt / approved pass, pending with passes, unknown family,
non-positive window); code/permit lookup by citation + authority
(including the DB-seeded citations); freshness boundaries (fresh on
the revalidate-by day, stale the day after); catalog resolution
(unknown supplier → null, pending family → null, row date wins,
entry date fallback, no date → null, supplier-spelling
normalization, lapsed entry still resolves so derivation marks it
stale); fact claims (`verified` with the exact tool-rendered value,
no claim for ungoverned/pending references, `stale` past
revalidate-by, deterministic ids, C013-valid); tool-data parsing
(local-first max-3, malformed data → no claims, never throws);
send-line attestation (`verified`, lapsed → `stale`, D1-old price →
`stale`, no date → `unverified`).

Plus: `app/tests/sendClaims.test.ts` (+3: verified via an injected
reviewed entry, pending seed → `unverified`, lapsed entry → `stale`
at the send path) and `app/tests/athena-kernel.service.test.ts` (+1:
the tool path attaches a `verified` registry fact claim).
Existing suites re-run green: evidence contracts, Truth Protocol,
code-reference contracts, full backend suite, `athena:contracts`,
`athena:smoke`, `athena:eval` (23/23), `athena:perf`, lint, build,
`docs:check`. Exact counts are in the PR body.

## 7. Limitations and follow-ups

1. **No seeded catalog row verifies.** The first `verified`
   catalog claim needs a named reviewer to approve a dated ABC (or
   other) snapshot by PR. That is a founder/review decision, not a
   code change.
2. **Chat-path catalog rows do not resolve.** The Costbook provider
   omits `materials.supplierName`; until it carries supplier
   linkage, chat claims from org rows cap at `unverified` (their
   existing behavior). Follow-up: provider carries supplier name;
   `buildClaims` resolves it the same way the send path does.
3. **Assembly lines never resolve.** Per-leaf registry resolution
   is the follow-up; until then assemblies stay `unverified-legacy`.
4. **Tool-path fact claims ride `claims`, not `contextUsed`, and
   Gate 2 does not check tool text.** The claims are the audit
   surface; enforcing them against tool summaries is AIE-005
   follow-up work.
5. **Code/permit 365-day window is a lane decision (§3.2).**
   Billy may correct it.
6. **INDOT code-permit entry has no `asOfDate`.** Its fact claims
   attest the source listing, not a dated datum — correct for `fact`
   (not a dated kind), and documented on the entry.
7. **Rebase obligation:** open draft #1280 (AIE-011) touches
   `claims.ts` / `resultValidation.ts` / `truthprotocol.ts`. If it
   lands first, rebase this branch onto the new main before merge.
   #1316 and #1313 touch `athena-kernel/service.ts` — same
   obligation.

## 8. Acceptance criteria

- [ ] Registry module validates its seed and rejects corrupt entries
  (tests).
- [ ] First `fact` claims exist, built only from reviewed entries,
  C013-valid, with the exact tool-rendered value form (tests +
  kernel service test).
- [ ] A catalog line whose supplier resolves to a reviewed entry can
  reach `verified` at the send path, and goes `stale` under D1 /
  past revalidate-by (tests).
- [ ] No seeded row changes state: pending families resolve to
  nothing; existing suites green (counts in the PR body).
- [ ] No migration, no RLS change, no secret, no production data,
  no new external service.
- [ ] Docs updated: this design, Athena README registry section,
  contracts README C013 note, SESSION_HANDOFF handoff section,
  aiq-intelligence.md AIE-006 row.
- [ ] Staging evidence owed after merge + promotion (queue owns it):
  a staging chat code/permit answer carries the `fact` claim with
  state `verified`; a staging send of a registry-reviewed catalog
  estimate (once a family is reviewed) verifies; the AIE-005
  staging-evidence items remain owed separately.
