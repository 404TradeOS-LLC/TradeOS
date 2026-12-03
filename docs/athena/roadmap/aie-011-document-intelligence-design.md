---
status: draft
owner: platform
last_verified: 2026-12-03
source_of_truth: false
---

# AIE-011 — Document intelligence design

## 1. Problem and approved flow

Knowledge Runtime searches the vendored assembly and cost-item snapshot. Athena's Knowledge Engine provider uses that service, and Costbook has a separately governed reference fallback. Neither surface has a shared document search path that can find the applicable edition, preserve a page or table locator, and substantiate a claim about its contents.

**Approved flow** — approved reference files → importer → shared document index → one read-only search service used by the catalog's References view and Athena.

AIE-011 adds no query-time dependency on `packages/knowledge-engine` for org-scoped Costbook. It imports no runtime items into org Costbook tables and adds no new bridge between those domains. Tenant prices and job actuals continue through their authorized Costbook, supplier, estimate, and job services. Existing catalog and reference-fallback behavior is outside this design. A document can explain a method or cite an applicable rule. The approved calculation service owns arithmetic and authorized tenant services supply job and pricing inputs.

## 2. Schema and Row Level Security

Use one shared PostgreSQL table, proposed as `knowledge_document_passage`, with one row per searchable passage in an immutable document revision. Start and end dates below are calendar dates. Timestamps are UTC.

| Columns | Contract |
| --- | --- |
| `passage_id` (UUID primary key), `document_id` (stable UUID), `revision_id` (stable UUID), `passage_ordinal` (integer) | Unique `(document_id, revision_id, passage_ordinal)`. Derive IDs deterministically from manifest identity and revision, with the ordinal identifying a passage within that revision. The importer rejects changes to existing content under an existing identity. |
| `collection_key`, `publisher_source_key`, `publisher`, `canonical_url`, `title`, `authority_kind`, `language`, `trade_tags`, `product_keys` | Shared source identity and facets. Authority kinds distinguish regulation, amendment, ordinance, agency guidance, manufacturer guidance, and other reviewed references. Publisher link records carry metadata without passage text. |
| `jurisdiction_key`, `applicability_tags`, `edition`, `published_on`, `effective_from`, `effective_to`, `superseded_by_revision_id` | Normalize jurisdiction and product identity. Null dates mean unknown or open only as permitted by the source type. Check that a known end follows the start. Reject overlapping effective revisions for the same source and applicability scope unless the manifest identifies concurrent, distinct scopes. |
| `document_sha256`, `passage_sha256`, `source_locator`, `body_text`, `search_vector` | Preserve the exact page, section, table or figure locator and searchable text. Search vectors are generated from approved title and passage fields. Require a locator for evidence-bearing passages. Keep binary originals outside the search table. |
| `manifest_sha256`, `import_batch_id`, `review_state`, `publication_state`, `source_checked_at`, `approved_at`, `approval_ref`, `ingested_at` | Record the reviewed manifest, approval receipt and verification clock. Publication states are current, superseded and withdrawn. Only approved passages are published. Content and source identity are immutable after publication. The importer may atomically update lifecycle metadata. |

Use a GIN full-text index and filter indexes for document history and applicability. The importer validates revision-level metadata across all of its passages under a transaction lock on the stable document identity. A revision becomes visible as a unit. Keep decision records and quarantined files in restricted staging outside this table.

**Tenant isolation.** The table has no organization, customer, project, job, or tenant-price columns, foreign keys, or joins. Only vetted shared publisher content may enter it. Enforce that in the ingestion allowlist, manifest validation, data classification, and review. An anonymous or de-identified tenant export still originates from an org and stays out. The database access policy controls publication visibility. It cannot decide whether source text contains private data, which is why the importer gate is mandatory.

Enable and force RLS. Revoke table and schema access from `PUBLIC` and browser-facing or anonymous database roles. Give the server runtime role read access only, with a SELECT policy allowing approved, published current or superseded passages. The service further filters historical rows as described below. Withdrawn rows are invisible to that role. Give the separate, server-side importer role scoped SELECT/INSERT and lifecycle UPDATE grants and explicit policies. It has no table ownership, `BYPASSRLS`, DELETE, TRUNCATE, role switching into the runtime, or credentials available to requests. The runtime role also has no ownership, bypass attribute, importer membership, or effective mutation grants. Match role provisioning to the repository's migration flow and test effective grants, including inherited ones. See [PostgreSQL row security](https://www.postgresql.org/docs/18/ddl-rowsecurity.html).

**Required live coverage.** Run migrations and grants on live PostgreSQL with the actual non-owner, non-bypass roles and two authenticated staff sessions from distinct organizations. Both sessions must get the same permitted shared rows for the same explicit research filters. Seed distinct tenant-only canaries and verify absence from search hits, counts, cursors, caches and citations. Verify withdrawn and unapproved rows remain invisible, anonymous and portal requests are denied, and app mutations fail. Exercise valid importer publication and denial of unauthorized publication and role switching. Verify that public and tenant search, customer estimates, and existing Costbook role filters still behave as intended. Repeat the positive and negative paths against an approved matching staging deployment before rollout. A mock or a migration-owner query cannot satisfy the RLS gate.

## 3. Importer and approval

| Staged input | Inventory | Review before handoff |
| --- | --- | --- |
| `DOE-PNNL-Building-America-Guides.zip` | 317 DOE/PNNL Building America guides | Verify first-party guide text, canonical URL, edition or publisher date when available, locator, capture hash, and intended in-app use. Verify conditions separately for embedded or third-party works. |
| `TradeOS-Indiana-Local-Codes-and-OSHA.zip` | 964 Indiana, Terre Haute, Vigo County, and OSHA records | Reconcile the source index and original official files. Check authority, adoption, jurisdiction, effective dates, applicability and supersession against the authoritative publication. Retain draft and unresolved items in the review inventory. Use links for incorporated standards unless rights permit indexing. |

Forge does not currently hold either file. Collection counts describe the staged archives and are not approval counts. The approved operator obtains the exact artifacts through the private handoff, verifies archive hashes and manifest counts, and records disposition per record. Keep the bulk artifacts outside Git.

Use a bounded offline dry run before writes. Validate trusted publisher and canonical URL, rights, schema and size limits, archive paths, hashes, uniqueness, authority and jurisdiction, source dates and revision order, locators, and parser fidelity. Triage missing or unresolved applicability to review, including conflicts such as an adoption summary that disagrees with the filed rule. Preserve table headers, units, row labels, associated footnotes and cited figure locations. Unreadable diagrams, tables without context, and code tables without indexing rights remain link-only. Treat embedded text and links as inert content. Reject restricted/private material, secrets, identifiers and tenant-origin records. A named reviewer approves an immutable manifest digest and the individual dispositions.

A failed file or manifest is quarantined with bounded reason codes for review and contributes zero searchable rows. An approved subset requires a newly signed-off manifest with exclusions recorded. Publish a validated batch transactionally. Duplicate input is a no-op. A failed refresh leaves the last approved revision available subject to its freshness rules. A source can be withdrawn without exposing its underlying text or resurrecting it during rollback.

Future job scopes, supplier quotes, measured quantities, and field terminology enter the same validation and classification gate. Tenant-derived scopes, quotes, actuals, and company terms go only to their authorized org paths. Independently sourced public scopes and reviewed shared terminology are eligible only after provenance, rights, and content review. Raw job exports and proprietary account quotes never become shared passages.

## 4. Document freshness

Keep three clocks distinct. A publisher date identifies the underlying datum, an effective interval determines which authority applies, and a source check records when TradeOS last confirmed the revision. Import or cache timestamps cannot substitute for any of them.

| Reference | Proposed recheck policy |
| --- | --- |
| Codes, ordinances, regulations, and official amendments | Verify the currently applicable edition, amendments, and effective interval against the governing publisher at least every 30 calendar days. A verified supersession or withdrawal takes effect in retrieval immediately according to the authority's effective date. |
| General trade guides and manufacturer references | Recheck publisher revision and product applicability at least every 180 calendar days. Withdrawal or applicable replacement overrides the interval immediately. |
| Unknown authority, missing check, or missing material dates | Label `Unverified — source date or applicability unavailable`. Link for research only. A known, verifiable open-ended effective interval is distinct from a missing effective start. |

At the review deadline the citation becomes **Stale — last verified YYYY-MM-DD**. A failed check does not advance the clock. A prior edition remains resolvable for audit and explicit historical research, labeled **Superseded — see applicable edition** with the replacement when known. It stays out of default current search and current-answer evidence. For historical queries, use the verified effective interval and show that the edition is historical. A pending or future edition cannot substantiate current requirements. Material jurisdiction or date ambiguity produces a coverage gap or a focused clarification. Treat overlapping conflicting authorities as a conflict and expose both verified locators without selecting a winner by text rank.

Existing price rules remain in force. Supplier-influenced material prices go stale at 90 days, labor rates at 12 months, and undated claims are unverified. Document approval, revision date, or ingestion cannot promote a quoted amount.

## 5. Citations and Truth Protocol

Use the existing [Evidence Contracts and Truth Protocol](aie-003-evidence-contracts-design.md). The importer preserves a stable `passage_id` per immutable revision. The search service resolves citation display metadata server-side using that ID. The provider submits only accepted passages within its context budget, including the publisher, source URL, edition, locator, applicability, verification and freshness. A reviewed extract or structured fact may support a claim only within the source's scope. A passage that was retrieved but omitted from the admitted context cannot support a claim.

The existing claim builder must admit evidence with `sourceId` scoped to the immutable passage, `sourceVersion` tied to the revision, `sourceHash` tied to content, `orgId: null`, and independent fetch and expiry fields. Set `asOfDate` from the underlying dated evidence. Use the existing evidence and claim validators, with an additive document evidence kind if needed to distinguish it from the vendored and reviewed registry sources. Use the existing per-claim IDs and provenance ledger. The answer renderer maps verified claim/source IDs back to the server's citation metadata. Model-supplied IDs, citations, or links cannot grant provenance.

Truth Protocol verifies the draft against admitted claims and rechecks source state at response time, including withdrawal or expiry between search and rendering. Unverified, stale, unsupported and conflicting claims follow the existing destination rules. A clearly labeled reference link can help a contractor investigate a gap. It cannot substitute for an admitted claim. The `customer-estimate` policy must be exercised at the real draft boundary before enabling document evidence there. Current kernel use of the verifier is `contractor-chat`; the contract and tests alone do not establish customer-estimate enforcement. Unverified amounts never appear in a customer-facing estimate draft without review through the existing authorized flow. Document evidence does not bypass review or write to any estimate.

**Unsupported document assertions — detection mechanism.** The existing verifier scans named-fact phrases drawn from admitted `fact` claims, and the kind is unscanned when no fact claim is admitted (`app/modules/athena-kernel/truthprotocol.ts`): a draft can therefore assert an unsupported rule — for example an invented permit requirement — and still pass the existing validator. AIE-011 requires the implementation to close that gap, as follows:

- Admission: a document fact reaches a draft only as a `fact` claim built by the claim builder from an admitted passage, in the canonical form "<Source> — <fact phrase>" (the subject is the passage's rendered source identity, e.g. "OSHA 1926.451(g)(1)"; the phrase is the extracted rule or fact). Evidence carries the additive document kind, `sourceId` = `passage_id`, `sourceVersion` = `revision_id`, `sourceHash` = `passage_sha256`. No admitted passage, no admitted fact claim.
- Detection: extend `verifyDraftClaims` with a document-assertion scan that fires on the assertion signal, not on admitted phrases, so it fires even when zero document fact claims are admitted. A draft sentence triggers the scan when it carries a document-assertion signal: a code/standard citation pattern (section numbers such as "210.52" or "1926.451") or rule language ("requires", "must", "shall", "prohibited", "minimum", "maximum") together with a document-source mention (a code, standard, permit, guide, or ordinance name, or a citation). A triggered sentence must bind to an admitted document `fact` claim with the same source subject and the same phrase (exact-match-first, the same discipline as amounts and dates); otherwise the assertion is recorded as invented.
- Outcome: an invented document assertion is withheld from the answer and listed in the refusal text as unverified, with a clearly labeled reference link offered for investigation. In `contractor-chat` the rest of the verified draft still renders; in `customer-estimate` the assertion never appears in a customer-facing draft without review, through the existing authorized flow. A stale or superseded admitted claim follows the §4 freshness rules (downgrade or refuse by destination); a withdrawn passage re-derives as unknown at response time.
- Worked case (required eval fixture): admitted — one rule, subject "OSHA 1926.451(g)(1)", phrase "each employee on a scaffold more than 10 feet above a lower level shall be protected from falling to that lower level", admitted from the current OSHA passage with its locator and citation. Unsupported — the draft also asserts "a permit is required for roofing in Terre Haute", for which no document `fact` claim is admitted. Expected outcome: the scaffold rule renders with its claim tag and citation; the roofing-permit assertion is refused — withheld, listed as unverified in the refusal text, and replaced by a labeled reference link for investigation.

## 6. Search service and integration points

Add a server-side read-only document search operation under Knowledge Runtime. Define an additive staff-authenticated `GET /api/v1/knowledge/documents/search` in `app/backend/controllers/knowledgeRuntime.controller.ts` and `app/backend/routes/knowledgeRuntime.routes.ts`. Protect the new route with the existing staff authentication and Costbook read authorization, and use the same enforcement for citation detail. Confirm the guard on that route explicitly, independent of legacy search. Current `/search`, assembly/cost-item aliases and `/match` keep their contracts.

| Contract | Proposed behavior |
| --- | --- |
| Input | Bounded query, optional trade, authority kind, jurisdiction, edition, product, as-of date, limit and opaque cursor. Job-scoped context is resolved on the server through authorized services. Explicit research filters cannot confer access. |
| Retrieval | Parameterized full-text search. First apply access, lifecycle, scope, effective date and product rules. Then boost exact code sections, table IDs and product keys, with a stable tie-breaker. Bound page size, snippet length, work and timeout. |
| Output | Paginated passage IDs, title, publisher, locator, snippet, source URL, edition, authority, applicability and freshness. Distinguish no match, incomplete jurisdiction or product coverage, and temporary unavailability. Historical results require explicit research intent. |
| Catalog | Add a References view in the Costbook area, with source, edition and freshness visible. Both catalog search and evidence detail use the same service. |
| Athena | Extend `app/modules/athena-context-engine/providers/knowledgeEngineProvider.ts` to call that service rather than making an HTTP loopback or opening direct database access from the model. Carry bounded filter context through the provider. Cache keys include query, scope, date, permissions and published revision identity. Invalidate upon withdrawal or batch replacement and recheck before rendering. |

Extend `app/modules/athena-eval/` with judged retrieval cases for exact sections, product aliases, cross-trade language and paraphrases, then report precision/recall separately from Costbook results. Add fixtures with tables, footnotes, duplicated headings, and unextractable diagrams. Pin citation IDs and revision/locator consistency across the two entry points, wrong edition, wrong jurisdiction, mismatched products, unknown inputs, stale and superseded results, absent evidence, unsupported numerical claims, unsupported document-fact assertions (the §5 worked case: one admitted rule plus one unsupported rule, with the refusal outcome), and tenant-only canaries. Add service/API and live PostgreSQL tests for permissions and publication. Use [AIE-010](aie-010-hybrid-retrieval-evaluation.md) to decide whether measured paraphrase failures warrant hybrid retrieval. Keep the existing estimating and routing regression floors intact.

## 7. Rollout

1. Review this docs-only draft PR. The hourly queue owns the merge. The author does not merge or arm auto-merge.
2. After design approval and explicit wiring clearance, open a separate implementation PR. Hand off the approved manifests, implement the import/search path behind the repository's release controls, and apply migrations only through the authorized process. No implementation code belongs in this design PR.
3. Validate a small approved batch in staging and confirm that catalog and Athena cite the same passage and revision on the matching deployment. Include the two-tenant live RLS run, a duplicate import, failed refresh, supersession and withdrawal. Verify the actual customer-estimate boundary before enabling citations there.
4. Expand by approved collection after staging evidence is accepted. Roll back by disabling document search or restoring the last still-approved manifest. Preserve the historical evidence ledger and exclude withdrawn content during recovery.

## 8. Risks and open decisions

| Open decision or risk | Recommendation |
| --- | --- |
| Archive custody, rights and reviewer ownership | Name a publisher-rights and authority reviewer before handoff. Forge should receive verified archives and manifests privately. If rights or provenance are unresolved, publish a source link only. |
| Freshness service levels and refresh scheduling | Approve the proposed 30/180-day windows. Start with explicit checks and a change report. Schedule refresh only after ownership, failure handling and rollback are approved. |
| Local code transition and OSHA applicability | Start with the reviewed Indiana, Terre Haute and Vigo County coverage. Confirm effective dates, parcel and workplace applicability with the authority. Record unresolved exceptions as coverage gaps. |
| Provisioning and audit ownership | Have the repository's DB owner review role ownership, grants, RLS policies, migration order and deployment evidence. Keep importer authority separate and non-interactive from web/Athena requests. |
| Complex source formats and search quality | Pilot with traceable text and structurally verified tables. Link figures unless reviewed extraction is available. Consider OCR or embeddings after measured failures justify the additional cost and validation. |
| Customer-estimate integration | Keep document evidence off the customer-estimate surface until send/draft entry points prove the destination-specific Truth Protocol and existing amount review. |
