---
status: current
owner: platform
last_verified: 2026-08-16
source_of_truth: false
related_code:
  - app/modules/brand-studio
  - app/backend/routes/brandStudio.routes.ts
  - app/modules/documents
  - web/src/app/(app)/brand-studio/page.tsx
  - web/src/components/brand-studio/brand-studio-console.tsx
---

# Brand Studio

## Lane F simplification — single editor, consumed inputs only (2026-12-27, draft)

Brand Studio is the single BrandProfile editor; Settings links here instead
of re-editing name/address/logo/colors. Write-only inputs (years in
business, service areas, certifications, review/financing/social links and
their toggles, light-logo/cover/external logo URLs, document theme and
proposal/invoice/contract styles, cover/header/footer modes, email
signature, manual Asset Registry form, completion/derived-logo stats) are
removed from the UI only: whole-object profile/document-settings PUTs keep
round-tripping stored values untouched, so the Copperline document
settings in draft PR #1641 reintroduce wired document controls without
data loss. Existing registry assets still list and can be removed; new
images go through the Logos upload slots. Non-admins get read-only
rendering, save is sticky and dirty-aware with an unsaved-changes guard,
and profile/document-settings saves run sequentially with per-part status.

## Private SettingsAssetUpload to PDFKit logo bridge — pending acceptance

The backend PDF reader uses only organization-scoped current `SettingsAssetUpload(orgId, logoUrl)` metadata, the private `project-files` bucket, and a server-only Supabase credential. Arbitrary BrandAsset URLs and untrusted request-body image bytes are excluded. It checks bucket, generated name and organization prefix, expected MIME, size, actual signature/dimensions, no redirects and bounded read. The existing text company name remains on any failure. Audit Step 5: PDF-logo fetch/verify failures log reason/status only server-side (never secret, path, or tenant details); fallback unchanged. This is a protected runtime dependency requiring reviewed environment configuration and tenant PDF validation before production acceptance.

## Trusted logo bytes in PDF renderers — bridge implemented; staging acceptance pending

PDFKit supports bounded PNG/JPEG image byte input only, not direct URL fetching. This proposed primitive does not read Brand Studio storage by itself or loosen organization scoping. The authoritative active upload remains the private `SettingsAssetUpload` record and only an authenticated storage owner may provide bytes to the renderer. PR #873 implements the private organization-scoped Storage loader; it still requires a protected staging-only backend key and uploaded same-tenant test logo. Without either, PDFs retain text-only branding.

Write-side reconciliation (issue #870, founder decision Dec 10, 2026 — store a storage reference, never fetch a user-supplied URL at PDF render time): Brand Studio's logo-set path and the Settings logo save now keep the `SettingsAssetUpload(orgId, "logoUrl")` slot in step with the saved logo URL, inside the same database transaction as the profile/org upsert (`app/modules/documents/pdf-logo-reference.ts` — `planPdfLogoReference` / `applyPdfLogoReferencePlan`). A pasted URL that names the org's own object in the private `project-files` bucket is verified against Storage metadata (PNG/JPEG only, 24 B–1 MB) and the slot is upserted with the derived bucket/path/content-type/size; the org-owned proxy URL `/api/brand-assets/<orgId>/logoUrl` leaves the slot untouched (the upload path already wrote it); any other value — external URL, another org's object, an unverified object, or a cleared logo — deletes the slot, so a stale upload can never outlive the logo Brand Studio shows. The PDF loader itself is unchanged, and the renderers resolve the org logo only through the loader: output tests pin that a Brand Studio `logoUrl` (including the TradeOS master-logo fallback) never becomes a PDF image — no `/Subtype /Image` in the rendered bytes — with the company name as fallback.

Backfill for logos already recorded only as a profile/asset URL: `app/scripts/backfill-pdf-logo-references.ts` (dry-run by default; `--apply` to write; per-org `--org-id` + `--user-id`, owner/admin only, idempotent). It derives the reference only for verified owned-storage URLs; external-URL logos stay unrendered until re-uploaded, per the founder decision. It also clears a stale slot when the current logo is external or unverifiable, and re-reads the candidate immediately before any write so a concurrent Settings save is not undone by the run. Staging acceptance (seeded fixture + visual inspection of estimate/proposal, invoice, and contract PDFs at realistic lengths) is still owed after merge and promotion. Issue #870 remains open for that staging and visual validation.

PNG pixel-stream pre-validation (`isDecodablePngImage`, `app/modules/documents/pdf-logo.ts`): header/magic-byte validation is not enough for PNGs. PDFKit (png-js) inflates IDAT asynchronously and throws inflate/filter errors inside the zlib callback — outside any try/catch around `doc.image` and outside the document's error listener — so a header-valid PNG with corrupt pixel data would hang or crash the PDF generation instead of falling back to text. The pre-validation parses the PNG chunks, verifies every chunk CRC, inflates IDAT synchronously with the output bounded to the expected scanline size, and checks every scanline filter byte is 0..4; anything else is rejected and the renderer falls back to text. The proposal signature path uses it (DES-10-F7 signature display). The organization-logo path (`drawValidatedPdfLogo`) now applies the same pre-validation to PNG logo bytes before `doc.image`, so a corrupt-pixel logo fails closed to text branding instead of hanging or crashing the render — the follow-up from PR #1094, closed in the org-logo pre-validation fix (issue #870 area).

## Purpose

Own organization-scoped branding data and shared document-frame presentation settings used across proposals, contracts, and invoices.

## Source code locations

- `app/modules/brand-studio/*`
- `app/modules/documents/*`
- `app/backend/routes/brandStudio.routes.ts`
- `web/src/app/(app)/brand-studio/page.tsx`

## Core models

- `BrandProfile`
- `BrandAsset`
- `BrandDocumentSettings`

## Routes

- `/api/v1/brand-studio/*`

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

## Frontend surfaces

- `/brand-studio`

## Document-frame defaults

The shared document frame defines safe fallback CSS custom properties for its palette and typography so the stylesheet renders deterministically even before organization branding is injected. `renderDocumentFrameHtml()` still injects the organization's configured colors and font families at runtime and those values override the fallbacks. The fallback font stacks include a generic `sans-serif` family and do not change persisted Brand Studio settings or document data.

## Platform defaults — TradeOS master logo package

An organization that has not set its own brand renders the TradeOS master logo package as its default. The package is committed verbatim at `docs/brand/tradeos-master-logo-package/` and served from `web/public/brand/` (byte-identical copies, hash-enforced by `web/src/app/brand-source.test.ts`). Both Brand Studio preview builders (`web/src/lib/brand-studio.ts` and `app/modules/brand-studio/service.ts`, `TRADEOS_BRAND_DEFAULTS`) resolve an unset logo/icon/watermark/cover to the package files and unset colors to copper `#C98460` / charcoal `#222426` / warm ivory `#F7F5F1`. The defaults are display fallbacks only: nothing is persisted into the organization's profile, explicit profile values and uploaded assets always win, clearing an upload returns the slot to the platform default, and the setup checklist and completion score still measure the organization's own branding. The favicon derives from the organization's own logo before falling back to the package mark; mono/print variants derive only from organization-owned art (the package ships its own one-color masters). Fresh-organization documents therefore render with the TradeOS lockup and palette until the organization brands itself.

The warranty frame (`renderWarrantyFrameHtml`, S069) renders its effective date only from an explicitly supplied warranty `startsAt`: when no start was recorded the frame shows "Not recorded" for both the "Effective" field and the "Coverage in force" metric. It never substitutes the warranty record's creation date — that would publish a coverage date staff did not supply. The same rule holds for the recorded expiry: the frame renders an "Expires" field from the warranty `endsAt` exactly as stored, and shows "Not recorded" when no end was recorded — never an invented date.

## Document rendering integration

S016 consumes the canonical `BrandProfile` and `BrandDocumentSettings` through
the existing server-derived organization context for proposal, invoice, and
contract PDF generation. The shared resolver applies canonical company
identity, safe validated colors, contact details, and configured trust-signal
visibility; missing optional branding falls back deterministically, including
compatibility contact values from the organization shell or legacy settings
snapshot. Company-name precedence in `getDocumentBrand`
(`app/modules/documents/branding.ts`) is: explicitly configured
`BrandProfile.companyDisplayName` (read from the raw row — the profile DTO
backfills an unconfigured display name with the organization record name, so
it cannot tell the two apart), then a legacy stored organization-settings
company name, then a caller-supplied document company name (the proposal
row's `companyName`, or an invoice's linked proposal), then the organization
record name, then "Your Company Name". A caller therefore cannot replace
persisted organization branding, but a document's own configured name does
outrank the bare organization record name: before this fix the record name
("404 TradeOS LLC" on the beta org, which had no BrandProfile row) shadowed
the name the user set on the proposal form ("Demo Contractor Co."), so both
the proposal and invoice PDFs printed the wrong company (beta fix-list
item #3). No schema, asset lifecycle, storage, authorization, or
public-branding behavior changes.

The precedence lives in exactly one place — `resolveCompanyNameFromRows`
(`app/modules/documents/branding.ts`), which `getDocumentBrand` calls on the
rows it already fetched. `resolveOrganizationCompanyName` is the name-only
entry point over the same precedence (three small queries: `BrandProfile`,
organization settings, organization — no Brand Studio profile/preview,
logos, or colors); the proposal form default uses it (beta fix-list item
#11), so the company the form shows and the company the PDFs print cannot
drift apart.

## Copperline cover document-type label — Dec 30, 2026 (D7)

Cover pages now carry a small accent document-type label above the job name ("PROPOSAL", "SELECTIONS SIGN-OFF", "PROJECT SCHEDULE", "CHANGE ORDER"), in the print-header subtitle voice and the Settings header/line color (readability-guarded). The label is renderer-supplied per document type, not a Brand Studio setting; cover on/off, picture, logo, and accent behavior are unchanged. Same lane: D5 estimator-block keep-together in the remaining-documents renderers and D9 contract stage-line removal (see `docs/modules/proposals.md` / `docs/modules/contracts.md`).

## Copperline PDF system — F9 (2026-12-04, branch `feat/f9-pdf-fidelity`)

The three customer PDFs (invoice, contract, proposal) now render in the Copperline document system instead of Helvetica. Space Grotesk (display) + Inter (body) are embedded as subset Latin TTFs in `app/modules/documents/fonts/` (SIL OFL licenses alongside; ~121 KB total) and registered per document by `registerCopperlineFonts` (`app/modules/documents/pdf-copperline.ts`), which fails closed to Helvetica when the files are missing or registration throws (local `dist/` runs, where the fonts are absent). The shared module also owns the Line Item Table, 5-row Financial Summary, metadata grid, section headings, stage line, header repeat, and `PAGE 01 / 03` stamping (`bufferPages: true`). Page-number stamping no longer opens a trailing page: PDFKit 0.20 line-wraps `text()` against the bottom margin, so stamping at height − 28 used to add a footer-only second page whose stamp still read `PAGE 01 / 01`; `stampPageNumbers` now relaxes the bottom margin for the stamp only (branch `fix/invoice-pdf-fidelity`, F9 §11.3). The "Powered by TradeOS" footer now defaults ON (F9 §11.2): an org that never saved Brand Studio document settings gets the footer, and only a stored `false` — an explicit opt-out — hides it. No migration: a settings row only exists after an explicit save, so "no row" means "never chose"; a partial settings save keeps the stored value instead of coercing an omitted flag to `false`. Pinned by `app/tests/pdf-copperline.test.ts` and `app/tests/brand-studio.service.test.ts`.

## Implementation notes

S015 owns the compatibility boundary between this canonical Brand Studio
source and the legacy Settings surface. The implementation contract is
documented in [S015_BRAND_PROFILE_SETTINGS_ADAPTER_PLAN.md](../architecture/S015_BRAND_PROFILE_SETTINGS_ADAPTER_PLAN.md):
canonical BrandProfile/BrandDocumentSettings values win, legacy Settings values
are adopted lazily and non-destructively, and existing organization scoping,
permissions, fallbacks, and route shapes remain intact.

- Fixed a production defect (found via static audit after a matching bug crashed `PATCH /api/v1/settings` in production, see [settings-and-operations.md](settings-and-operations.md)): `updateProfile`, `createAsset`, and `updateDocumentSettings` called `prisma.$transaction(...)` directly on the request-scoped `prisma` proxy, which throws inside any real authenticated request because `databaseSession` middleware already runs the request inside a `Prisma.TransactionClient` that has no `$transaction` method. All three now use the existing `runInDatabaseTransaction()` helper, matching the convention already used elsewhere (`jobs`, `athena-events`, `athena-memory`, `costbook`). No route contract, permission, or schema change.

- Document download filenames are sanitized for the `Content-Disposition` header: `sanitizeDownloadFilename` (`app/modules/documents/format.ts`) replaces every character outside printable ASCII with `-`, applied by the invoice, contract, proposal, proposal-generator, and customer-portal PDF controllers before `setHeader`. This fixes a production 500: a project name containing an em-dash (for example "Condo Two — Renovation & Punch List") made Node reject the header value (`ERR_INVALID_CHAR`) after the PDF had rendered successfully. Rendering, branding, routes, permissions, and schema are unchanged; only the header filename is ASCII-folded.

## Tests

- `app/tests/brand-studio.service.test.ts`
- `app/tests/brand-studio.migration.test.ts`
- `app/tests/document-frame.test.ts`
- `app/tests/documents.branding.test.ts`
- `app/tests/documents.pdf-company-name.test.ts`
- `app/tests/pdf-copperline.test.ts` — F9: bundled font files + OFL licenses, font registration and Helvetica fallback, Line Item Table and Financial Summary rendering

## Known limitations

- Brand Studio is current for organization branding, but broader website or public-marketing theming is not the scope here

## Deferred work

- deeper asset workflows if public-facing brand surfaces expand

## Last verified date

2026-08-24 (S016 document-rendering integration branch)

## S022 rendering boundary

S022 continues to resolve document branding from the canonical Brand Studio profile and document settings. Rendering sanitizes colors, font families, and asset URLs as before; the first slice adds deterministic document formatting and introduces no remote asset fetching, arbitrary fonts, or second branding source.

## Empty brand colors save as unset — 2026-12-11 (D-870-1)

A fresh organization whose brand colors were never chosen sends empty strings for `primaryColor`/`secondaryColor`/`accentColor` on every Brand Studio save; `normalizeOptionalColor` treated `""` as malformed and rejected the whole save (400), so logo uploads and other unrelated changes could not persist and the upload path never named the cause. Empty/whitespace colors now persist as `null` (unset, display defaults apply), matching every other optional profile field. A non-empty malformed color still rejects, with a field-naming message ("Primary color must be a valid hex color (for example #112233), or left blank.") that the save, upload, and removal paths all surface; the color fields also flag invalid values inline. Invoice/contract PDF titles guard near-white accents to ink (`readableAccentTitleColor`, D-870-2) so an ivory accent cannot render an invisible title.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): `DELETE /brand-studio/assets/:assetId` UUID-gates `:assetId` at the router; a malformed value returns `400 Validation failed` instead of a generic `500`. Well-formed IDs are unchanged.

PDF rendering loads pdfkit lazily at render time (`app/modules/documents/pdfkit-loader.ts`, cached dynamic import; #1440 follow-up). No route, contract, lifecycle, or presentation change: a broken pdfkit/fontkit upgrade would fail only PDF endpoints instead of API cold start. pdfkit remains pinned at 0.20.2 and Dependabot ignores pdfkit `>0.20.2`.

## Document frame.css deployed-path resolution — 2026-12-21

`getFrameCss()` (`app/modules/documents/frame.ts`) resolves `frame.css` module-relative (`resolveFrameCssPath()`) instead of cwd-relative. In the Vercel deployment `@vercel/node` keys `includeFiles` relative to the repo root, so the stylesheet lands at `/var/task/app/modules/documents/frame.css`; the old cwd-relative lookup (`/var/task/modules/documents/frame.css`) ENOENT-500'd staff and portal closeout-document renders (s069 evidence run 50917554772, E2/F2). Module-relative resolution is correct in both the repo and deployed layouts, and a genuinely missing file still fails loudly — no silent fallback styling.

## Repeated-header text-style preservation — 2026-12-28

`repeatHeaderOnNewPages` (`app/modules/documents/pdf-copperline.ts`) now saves/restores the PDF graphics state around the repeated brand header and explicitly reapplies PDFKit's JS font, size, and fill-color state (which save/restore does not cover), so content interrupted by a page break (e.g. a multiline payment-terms note) continues in its original style instead of inheriting the header's. The cursor below the header is preserved explicitly.
## Copperline print-fix — white header, whole-dollar totals, D2 on paper (2026-12-26, branch `copperline-printfix-dec26`, local/unpushed)

The proposal, contract, and progress/final invoice PDFs no longer draw the full-width near-black header band repeated on every page. All three share `drawCopperlinePrintHeader` (`app/modules/documents/pdf-copperline.ts`): white page, ink company name, accent subtitle (guarded for readability on white), muted contact, 2 pt copper (`#C98460`) rule; section headings carry the same copper rule. Brand `primary` is no longer a PDF fill. HTML document frames get the same paper variant under `@media print` (`print-color-adjust: economy`, white header, copper rule instead of the screen gradient bar). Logo handling is unchanged #870: storage-reference bytes only via `drawValidatedPdfLogo`, never a fetched URL, SVG rejected, company-name fallback.

Money presentation follows Billy's Dec 21 rule on paper as in the portal: proposal headline/summary/allowance amounts and the contract agreed amount render rounded whole dollars (`formatDocumentWholeDollars`); proposal line-item detail stays cent-exact (totals round, lines are not silently rounded); invoice surfaces stay cent-exact everywhere. Unverified/stale claim tags from the frozen send snapshot now print with the verbatim D2 label ("unverified — reference data, confirm before quoting") on proposal lines, allowances, and the price note under the investment panel; the project-proposal path renders the snapshot's lines/allowances (not live post-send edits) like the estimate path already did. Contract/invoice renderers accept an optional claim label and print the same verbatim D2 wording only when a caller supplies one — no label is invented where no claim state exists. Pinned by `app/tests/pdf-copperline-printfix.test.ts` (content-stream no-large-dark-fill, copper rules, whole-dollar/cent-exact, D2, logo). Local and unpushed at writing; merge order is print-fix first, then the field-document lane, so field renderers rebase onto the shared print header.
<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1643 | feat(documents): dark Copperline field renderers — scope, work order, site visit, handover |
| #1645 | feat(documents): dark Copperline money renderers — payment receipt, account statement |
| #1669 | feat(documents): dark Copperline credit note renderer, synthetic only |

Draft #1669 extends the Copperline money-document renderers with
`renderCreditNotePdf` (`app/modules/documents/pdf-copperline-money.ts`),
a dark, synthetic-only credit note presentation following Billy's
Dec 27, 2026 decisions in `docs/copperline-credit-note-spec-dec26.md`
(invoice-linked; positive "Credit" with ledger-supplied balances; tax
mirrors the original invoice; fixed reasons plus note;
credit-on-account only; CN numbering with void-and-reissue). Brand
Studio remains the single branding/document-settings source for the
renderer. No model, migration, route, send path, or ledger effect is
wired — those stay separately gated, so no customer-facing credit note
can be issued from this draft.

Draft note (2026-12-27, Copperline pixel-pass defects, stacked on #1669, status:do-not-merge): proposal/contract PDFs omit placeholder terms/payment-schedule sections when unsupplied, proposal subtotal foots to displayed lines, D2 label prints once, invoice PDFs drop raw UUID with Progress/Final titles. Merged dark; not enabled.

Note (2026-12-30, D10 estimator hybrid, merged via integration batch): document brand resolution now carries the Settings estimator default (`estimatorDefault`) as the lowest hybrid layer for proposal/contract/invoice PDFs; empty settings render no Estimator block. Merged dark; not enabled.

Note (2026-12-30, Purchase Order renderer, merged dark): `renderPurchaseOrderPdf` (`app/modules/documents/pdf-copperline-purchase-order.ts`) completes the Copperline document family with the vendor-facing Purchase Order (Figma Portal TARGET frames 397:157-159 + 400:1285-1286) as a pure renderer only — no PO model, route, send path, persistence, or flag; Brand Studio branding (accent, logo bytes per #870) applies as with the other Copperline documents. Cent-exact money throughout (order commitment, not proposal), cover default OFF with opt-in {projectId, fileId} picture, D2 label, remove-entirely lines, gated terms placeholder. Pinned by `app/tests/pdf-copperline-purchase-order.test.ts` (synthetic only). Not wired, sent, or enabled; wiring is a separate gated step.

Note (2026-12-31, D10 override persistence): the Settings estimator default remains the lowest hybrid layer; a per-proposal override (inherit / suppress / named, edited in the proposal review form) now outranks it for proposals and freezes at send. See `docs/modules/proposals.md`.

## Prisma 7 migration — held draft, no behavior change (2026-12-30)

Draft PR #1773 (`status:do-not-merge`, not merged, deployed, or enabled)
prepares Prisma 6.19.3 → 7.10.1: the generated client moves to
`app/generated/prisma`, the datasource URL moves to
`app/prisma.config.ts`, and every client is built through
`app/db/createPrismaClient.ts` with a `max: 1` pg-adapter pool (Prisma 7
ignores `connection_limit`). For the subject of this document there is no
API, schema-model, migration, RLS-policy, permission, workflow, or
behavior change — only the client import/construction path. Merge stays
gated on CI, Render-staging proof, and Billy's batch decision; production
runtime proof is impossible until Vercel serving returns (Jan 23, 2027).
Until it merges, `main` remains on Prisma 6.19.3 and this document's
shipped-behavior claims are unchanged.
