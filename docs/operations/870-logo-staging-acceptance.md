---
status: current
owner: platform
last_verified: 2026-12-10
source_of_truth: false
related_docs:
  - docs/modules/brand-studio.md
  - docs/modules/settings-and-operations.md
related_code:
  - app/modules/documents/pdf-logo-reference.ts
  - app/modules/documents/pdf-logo-storage.ts
  - app/modules/documents/pdf-logo.ts
  - app/scripts/backfill-pdf-logo-references.ts
---

# #870 — Logo storage-reference staging acceptance

Acceptance for the #870 logo-wiring PR (branch `feat/870-logo-storage-reference`).
Do not run until staging is healthy: `/ready` green on the promoted build that
includes this PR, and the staging database password propagation is complete.
Run one signed-in proof at a time while the founder watches (approval prompts
expire in ~3 minutes).

## Fixture

- Logo file: `app/tests/fixtures/pdf-logo-fixture.png` (480x160, 1179 bytes,
  copper/charcoal/ivory geometric logo; passes the repo's `isDecodablePngImage`
  pre-validation). Upload it through the Brand Studio console file picker —
  do not paste a URL — so the upload path writes the `SettingsAssetUpload`
  slot. Use a synthetic staging org (e.g. the TEST org), never production data.
- Documents at realistic lengths: an estimate/proposal with ~15 line items,
  an invoice with ~40 line items + tax + a partial payment, and a contract
  with full scope + terms (multi-page each).

## Checks

1. Upload the fixture logo in Brand Studio for org A. Download the invoice,
   proposal, and contract PDFs: the fixture logo renders in each header and
   no company-name overlap appears.
2. Paste an external URL (`https://cdn.example.com/logo.png`) into the
   Primary logo URL field and save. Re-download the PDFs: no image renders,
   the company name prints instead (stale-slot check — the old upload must
   NOT keep rendering).
3. Paste the org's own Supabase storage URL for the uploaded object and save.
   Re-download the PDFs: the logo renders again (derived-reference check).
4. Clear the logo and save. Re-download the PDFs: company-name fallback only.
5. Sign in as the foreign org admin and request org A's invoice, proposal,
   and contract PDFs: expect access denial (404, no PDF body) on each —
   the scoped lookup rejects another org's documents before rendering, so
   there is no fallback PDF to inspect here. Cross-tenant logo leakage is
   covered separately: the foreign org's own documents must show only its
   own branding (or the company-name fallback), never org A's logo.
6. Set `showPoweredByTradeOS` off in Brand Studio document settings and
   re-download an invoice: no "Powered by TradeOS" footer; company name
   still present.
7. Backfill dry run (operator, from an application shell configured for
   staging — not a database SQL shell — with the working directory
   `app/`, since the script lives at `app/scripts/` and `ts-node` is
   declared in `app/package.json`):
   `npx ts-node scripts/backfill-pdf-logo-references.ts --org-id <uuid> --user-id <uuid>`
   — confirm the summary counts match the org's logo state before any
   `--apply` run.

## Pass criteria

All seven checks pass with the fixture logo visually confirmed at realistic
lengths (header position, no clipping, no overlap on any page). Record the
staging deployment SHA, the org IDs used, and the downloaded PDF filenames
in the #870 issue before closing it.
