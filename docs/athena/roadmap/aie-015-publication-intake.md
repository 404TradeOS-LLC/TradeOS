---
status: current
owner: platform
last_verified: 2026-12-09
source_of_truth: false
---

# AIE-015 publication intake pilot

The operator command prepares review candidates for two official English-US
publications. It fetches one pinned PDF per invocation, refuses redirects,
enforces a 15-second deadline and a 5 MiB cap, checks the PDF signature, and
compares SHA-256 against the version whose metadata was checked. It emits a
JSON packet marked `pending` and discards the PDF bytes. The command performs
no repository or database writes.

| Key | Publication and disposition |
| --- | --- |
| `osha-3146` | OSHA 3146-05R 2015, *Fall Protection in Construction*. The front matter authorizes public-domain reproduction and requests attribution. The packet includes one original text summary for passage review. It identifies agency guidance and points to the underlying rule, with state-plan applicability left to review. [Official PDF](https://www.osha.gov/sites/default/files/publications/OSHA3146.pdf) |
| `redgard-tds-104` | Custom Building Products RedGard TDS-104, published February 14, 2025. The packet carries the product, revision date and official URL as a link-only candidate while passage reuse rights are unresolved. [Official PDF](https://www.custombuildingproducts.com/wp-content/uploads/TDS-104-021425.pdf) |

## Prepare and review

From `app/`, after the normal dependency install:

```shell
npx ts-node scripts/prepare-athena-publications.ts osha-3146
npx ts-node scripts/prepare-athena-publications.ts redgard-tds-104
```

On Node 24 environments that require an outbound proxy, set
`NODE_USE_ENV_PROXY=1` to use the existing proxy configuration.
Save the JSON in the review workspace if needed. A failed response or changed
hash emits an error and no packet. To onboard or update a source, review the
official PDF, source locator, applicability, usage rights, and digest before
changing the checked-in list in `app/scripts/athena-publications/sources.ts`.
Review both the source and any proposed text against the current publication.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5b5c56318e3a8a8d4011fb70bd0638885d1dc6c7f313235dbfe8905d2571fd1a -->

The packet is reviewer input for [AIE-011](aie-011-document-intelligence-design.md).
The PDF hash records what was fetched. AIE-011's importer uses a separate
document hash derived from the approved passage manifest. After rights and
content review, the operator assigns stable document/revision/passage IDs,
records the approval reference and decision, computes the importer hashes,
and validates the approved manifest. The manufacturer packet remains in the
source inventory as a link while its passage permission is unresolved.
Publishing and retrieval depend on [PR #1280](https://github.com/404TradeOS-LLC/TradeOS/pull/1280)
and its approved import path.

## Follow-up risks from PR #1355

| Risk | When to act and how to verify |
| --- | --- |
| **Pending packet used as an approved import.** The PDF digest verifies the acquired bytes; it does not verify the summary, approval, or approved manifest. | Before publishing OSHA 3146 through AIE-011, review the summary against the printed page, confirm the current rule and any applicable state-plan standard, and preserve source credit and the agency-guidance label. Record the reviewed PDF digest with the approval decision and compute importer hashes from the approved manifest. In nonproduction, confirm a raw pending packet is refused and an approved fixture returns the same revision and locator in Athena and catalog search. Use the [AIE-011 rollout checks](aie-011-document-intelligence-design.md#7-rollout) for the downstream migration and tenant isolation evidence. |
| **RedGard text enters the shared index without permission.** The packet has zero passages, but the conversion to an approved manifest is a separate step. | Keep RedGard in the source inventory as a link until a reviewer records permission to store and index its text. At the first AIE-011 handoff, verify the link remains available without creating a searchable passage or passage citation. |
| **The intake catalog drifts from reviewed source records.** It pins URLs and digests for acquisition, while the [AIE-006 registry](aie-006-source-authority-registry-design.md) governs what Athena can treat as reviewed. | At handoff, reconcile each candidate with its governed source record where applicable: publisher, URL, edition, authority, and disposition. Resolve discrepancies in review. A successful fetch must not grant reviewed status or feed the runtime directly. |
| **Publisher moves and revisions can halt intake or leave a saved packet stale.** A redirect or changed digest stops the CLI, but a previously saved packet can still exist. | Before using a saved packet for approval, rerun acquisition. If it fails after a publisher change, hold the packet and review the new canonical URL or edition, digest, locator, and rights before updating the pin and regenerating the packet. After a pin update, verify the affected key against the official PDF; the unit fixtures replace the real digests. |
| **Network behavior is only partly covered by unit tests.** The redirect assertion inspects a Fetch option, and no test stalls a response body. | Before adding sources or automating intake, test the real Fetch implementation against a local HTTP fixture. Verify a redirect target is never contacted and a PDF body that stalls after headers aborts within the configured deadline. Check that both failures exit nonzero and emit no packet. |


<!-- /coderabbit-ai-generated:v1 -->