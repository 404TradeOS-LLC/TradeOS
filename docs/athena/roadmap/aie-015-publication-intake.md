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

The packet is reviewer input for [AIE-011](aie-011-document-intelligence-design.md).
The PDF hash records what was fetched. AIE-011's importer uses a separate
document hash derived from the approved passage manifest. After rights and
content review, the operator assigns stable document/revision/passage IDs,
records the approval reference and decision, computes the importer hashes,
and validates the approved manifest. The manufacturer packet remains in the
source inventory as a link while its passage permission is unresolved.
Publishing and retrieval depend on [PR #1280](https://github.com/404TradeOS-LLC/TradeOS/pull/1280)
and its approved import path.
