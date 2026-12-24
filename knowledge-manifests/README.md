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

## doe/ — DOE Building America guides

Approved 2026-12-21 (Billy, reviewer of record). 316 dated guides,
8,080 passages, 4 manifests; `doe-manifest-04.json.gz` (16 docs / 459
passages) is the acceptance batch and publishes first. Canonical URLs
on basc.pnnl.gov; attribution: Courtesy of the U.S. Department of
Energy. Guides recheck by 2027-06-01 (180-day window from
sourceCheckedAt 2026-12-03); stale citations are labelled, not hidden.
