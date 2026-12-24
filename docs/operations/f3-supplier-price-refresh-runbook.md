# F3 Supplier Price Refresh Runbook — Terre Haute 47802 Baseline

Status: current. Owner decision 2026-12-11: accept the 47802 baseline
lapse, label stale, fix the refresh path so it never depends on manual
workbook passes again.

## What this covers

The checked-in retail-tier baseline
`app/modules/costbook/supplierPrices47802.ts` (3,188 observations, 6
suppliers) and its refresh into fresh observations. The baseline was
built from one-time supplier workbook pulls (PR #682, observed
2026-09-13/14). Workbook identifiers rotted within one freshness
window; this runbook is the durable replacement procedure.

## Freshness and labelling rules (non-negotiable)

- **90-day window** for supplier-influenced material prices (AIE-003
  D1, founder decision 2026-12-02). Labor rates: 12 months.
- **Stale is labelled, never silent** (AIE-003 D2; §12 Q2 2026-12-06:
  stale prices flow through labelled after review). An aged-out retail
  observation resolves only as a stale-labelled fallback
  (`freshness: "reject"`, `confidence: "STALE"`, warning
  "Stale price — unverified reference data, confirm before quoting")
  when no fresher evidence exists — see
  `app/modules/costbook/priceResolver.ts` (`STALE_RETAIL_PRICE_LABEL`)
  and the gap-path stale query in
  `CostbookPricingService.resolveCanonicalPrice`.
- **Never stamp a fresh `observedAt` on an unverified price.** A row
  that cannot be re-verified keeps its old date and ages out honestly.
- **Never substitute sandbox/account-foreign prices** (ABC sandbox
  prices are not Terre Haute branch prices).
- A stale-labelled price must not enter a customer-facing estimate
  draft without review (D2).

## Lapse calendar mechanics

- Each row lapses 90 days after its `observedAt`. Compute the next
  lapse date per supplier before every refresh cycle; start the
  refresh **at least 14 days before** the earliest lapse in the batch
  (store-scoped sources need a live session or a quote round-trip).
- Refresh cadence: **every 60 days** for the full baseline, so no
  batch is ever inside its final 30 days unrefreshed. Jones & Sons
  (fetcher-wired) can run monthly at near-zero cost.
- Current state at adoption (2026-12-11): 224 Jones & Sons rows
  refreshed 2026-12-11 (PR #1382); 2,257 rows observed 2026-09-13
  lapse 2026-12-12 (Menards 792, Lowe's 701, Home Depot 683, Niehaus
  81); 707 rows observed 2026-09-14 lapse 2026-12-13 (ABC Supply 584,
  Jones & Sons 123). Lapsed rows remain resolvable stale-labelled.

## Scheduled sync (wired)

`.github/workflows/f3-supplier-price-refresh.yml` runs the refresh
check **weekly (Mondays 12:17 UTC)** plus on `workflow_dispatch`
(optional `jones_limit` cap). Weekly subsumes the 60-day full-baseline
and monthly Jones & Sons cadences and bounds lapse-detection lag to
7 days, so the 14-day lead alert always fires with time to spare.

Each run is a **dry-run report** (`npm run
costbook:refresh-47802:scheduled`, logic in
`app/modules/costbook/supplierPriceRefreshSchedule.ts`):

- computes the per-supplier lapse calendar (earliest lapse =
  earliest `observedAt` + 90 days; refresh due 14 days before that);
- fetches every Jones & Sons row through the wired fetcher
  (direct and collection-scoped product URLs by handle; bare
  collection-page rows resolved by unique exact title against the
  collection's public Shopify catalog, then verified through the
  same product-JSON path — zero/multiple exact matches fail closed),
  identity-checks Menards rows that carry a resolved product-page
  identifier against the live page (`identifier_verified` — identity
  only, no price provenance, no fresh date; unresolved Menards rows
  return `unverifiable`/`identifier_not_product_page` with no network
  call), and collects the structured `blocked` outcomes for Lowe's,
  Home Depot, Niehaus, and ABC Supply (no network call, no quote
  fabricated);
- uploads the JSON + Markdown report as the
  `f3-supplier-price-refresh-report` artifact (90-day retention) —
  the JSON carries the verified Jones & Sons rows as the evidence
  trail for the applying PR;
- when any supplier has rows lapsed or lapsing inside the 14-day
  lead window, opens or updates **one** deduped alert issue
  (`[f3-refresh] Supplier price refresh action required …`).

The scheduled run **never writes the corpus, never commits, and never
stamps a fresh `observedAt`**. Cadence ownership is therefore the
workflow plus whoever picks up the alert issue: apply verified rows
in a reviewed PR (procedure below), and run the per-supplier
fallbacks for blocked suppliers. Closing the alert issue is a human
call once the applying PR merges and a re-run shows no alert.

## Refresh procedure

1. Run the fetcher report (review-first; it never writes the corpus):

   ```bash
   cd app
   npm run costbook:refresh-47802 -- --supplier JONES_AND_SONS --limit 347
   ```

   Outcomes per row: `verified` (exact product/variant match with
   Terre Haute provenance — explicit Terre Haute variant or uniform
   price with no branch spread), `identifier_verified` (Menards only:
   resolved identifier proven against the live product page, but the
   page states no store, so no price provenance and no fresh date —
   never apply a price from this outcome), `blocked` (source cannot
   be refreshed from accessible pages; structured code + reason, no
   quote fabricated), `unverifiable` (reachable source, unproven row —
   identifier/title/variant problem; joins the worklist below).
2. Apply **only `verified` rows** to `supplierPrices47802.ts` in a PR:
   new price, fresh `observedAt`, exact product `sourceUrl`. Update
   the corpus header counts/dates and the provenance test in the same
   PR. Blocked/unverifiable rows are untouched.
3. For blocked suppliers, use the per-supplier fallback below
   (store-set live session or branch quote/price list), applying the
   same exact-match + provenance bar before any row is updated.
4. Validation: focused Jest for `costbook-supplier-prices-47802`,
   `costbook-supplier-prices-47802-seed`,
   `costbook-supplier-price-refresh`, `costbook-price-resolver`,
   `costbook-pricing`; then return to the repo root (`cd ..` — step 1
   leaves the shell in `app/`) and run `npm run docs:check`, which
   exists only in the root `package.json`.

## Per-supplier source, provenance, and fallback

| Supplier | Rows | Refresh source | Provenance requirement | Fallback when blocked |
| --- | ---: | --- | --- | --- |
| Jones & Sons | 347 | Wired fetcher: Shopify product JSON (`supplierPriceRefresh.ts`); collection-page rows resolved by unique exact title in the collection catalog (`products.json`) | Exact title match; Terre Haute variant, or uniform price with no branch spread | Branch quote for aggregates with no Terre Haute variant (11 rows at adoption) |
| Lowe's | 701 | Store-set live session, Terre Haute #0215 | Store-scoped price on exact product/variant/package page | Branch quote / price list |
| Home Depot | 683 | Store-set live session, Terre Haute store | Store-scoped price on exact product/variant/package page | Branch quote / price list |
| Menards | 792 | Wired identity check for resolved identifiers (`identifier_verified`, no price); store-set live session, Terre Haute South, for prices | Page price alone is **not** provenance — store must be established | Branch quote / price list |
| Niehaus | 81 | Live-browser session (automated fetch gets 403) | Terre Haute price on exact product page | Current quote / price list |
| ABC Supply | 584 | Branch #579 account pricing, or production API after approval (#719) | Account/branch/ship-to price; sandbox never substitutes | Branch quote |

Normalized prices: when a source price is a package price, recompute
the normalized unit price through the workbook package conversion
(purchase unit + package quantity) and record both. If the conversion
cannot be proven for a row, the row is unverifiable — do not guess a
package quantity.

## Identifier-rot audit (2026-12-11)

Corpus identifier census (all 3,188 rows) plus the F3 refresh lane's
live sampling the same day:

| Supplier | Rows | Distinct source URLs | Empty SKU | Live sample result |
| --- | ---: | ---: | ---: | --- |
| Menards | 792 | **29** | 0 | 77 exact-looking URLs point at a different product's page (39 lumber rows → the 2×4×8 page); most remaining URLs are category pages whose SKUs return no product page. 4 exact-SKU prices observed, held back for missing store provenance. |
| Lowe's | 701 | 701 | 0 | Top-100 re-resolution 2026-12-11: **27 verified exact** (all corrected; zero claimed SKUs already exact), 51 ambiguous, 22 not found, 601 unsearched. Claimed SKUs are synthetic dimension-encoded values. Pages open freely (no bot wall) but extracted content is title + pricing disclaimer; category pages say "Find My Store for pricing". |
| Home Depot | 683 | 683 | 0 | Top-100 re-resolution 2026-12-11: **37 verified exact** (34 corrected, 3 claimed SKUs already exact), 60 ambiguous, 3 not found, 583 unsearched. Claimed SKUs are largely synthetic sequential blocks; the drywall block is a real sequential family assigned to the wrong products. Generic lumber/panels carry regional duplicate Internet #s sharing one store SKU. |
| ABC Supply | 584 | 141 | 398 | Public pages state no prices; 0/100 Top-100 verified. Category-page URLs, not product identifiers. |
| Jones & Sons | 347 | 63 | 347 | Only bulk-refreshable source: 224/347 refreshed 2026-12-11. 299 rows carry collection-page URLs, 45 product-page URLs, 3 other. Remaining 123: 71 beyond collection first pages/not listed, 20 bagged-materials titles with no exposed price, 11 with no Terre Haute variant, rest placeholder/404/package mismatch. |
| Niehaus | 81 | 18 | 0 | Exact pages return 403 to automated fetch; 0/81. 69 rows carry category-page URLs. |

### Corrected-identifier worklist (priority order)

1. **Menards (792 rows, 29 URLs):** identifier rebuild started
   2026-12-11. Method: exact-title/brand/model site search for the
   workbook Top-100 plus popular-link traversal from the corpus's
   exact-URL anchor pages (lumber, drywall, concrete, screws, fence
   picket); a row counted verified only when the fetched product
   page's own title matched product/variant/package. Result:
   **29/792 verified exact** (25 rows' sku/sourceUrl corrected,
   4 already exact), 33 Top-100 rows ambiguous, 56 Top-100 rows not
   found, 674 rows not yet searched. Claimed workbook SKUs proved
   unreliable in both directions: the dimensional-lumber family is
   largely real (only URLs were collapsed onto the 2×4×8 page),
   while plumbing/electrical claimed SKUs (664xxxx/683xxxx/363xxxx)
   pattern-match synthetic values and Menards small-item pages are
   essentially unindexed. Notable corrections: 7/16 OSB claimed SKU
   1242809 is actually the 1/2 OSB (strong candidate 1242728, exact
   page never exposed — left ambiguous, not applied); several
   lumber/drywall/concrete/screw SKUs were off by a sibling variant.
   Four verified rows carry model-style URL-segment identifiers
   (base shoe, FrogTape, two Pittsburgh Ultra paints) whose numeric
   Menards SKU was not exposed. Follow-up 2026-12-14: popular-link
   traversal of the lumber (14-ft family), fence picket, concrete
   block, Pittsburgh Ultra paint, and FrogTape anchor families
   verified **12 more rows** (2x10x14 claimed 1022038 → 1022045 and
   2x12x14 claimed 1022160 → 1022171 corrected; cedar picket and the
   other 14-ft lumber claimed SKUs exact; 12x8x16 block claimed
   1891640 → 1794364; four paint rows and FrogTape 1.41-in. carry
   model-style segment identifiers), for **41/792 verified exact,
   751 unverified**. Ambiguous and not applied: Plus 3 4.5-gal
   (pail and carton pages both exist, corpus states no package),
   All-Purpose 3.5-gal pail (only carton page surfaced), 4x8x16
   block variants (only the Regular block page surfaced), ScotchBlue
   (canonical 1.88-in., only 1.41-in. page surfaced). Exact-title
   searches for the remaining framing-lumber lengths, AC2 treated
   lumber, Type X drywall, HardieBacker, Easy Sand, 80-lb concrete
   mix, OSB, shingles, and insulation returned no exact product page
   (related-product rails only, rejected as verification). The
   refresh fetcher now accepts the resolved identifier format
   (product-page URL whose identifier segment equals the row sku):
   resolved rows are identity-checked live and return
   `identifier_verified` with no price/date, unresolved rows return
   `unverifiable`/`identifier_not_product_page` without a network
   call, replacing the old blanket Menards `blocked` outcome. Live
   dry-run caveat 2026-12-14: direct automated fetch from the lane
   network received Menards' bot-wall interstitial ("Pardon Our
   Interruption", HTTP 200), classified `fetch_failed` — identity
   verification is unit-proven and the corpus pages were proven via
   the crawl fetcher, but a direct-fetch `identifier_verified`
   result has not yet been observed from an automated network; no
   evasion is attempted. One #1387 row (SHEETROCK joint compound,
   sku 1312645, URL segment is model 380501) does not match the
   resolved format and returns `identifier_not_product_page` until
   its segment/sku form is reconciled. Remaining 751 rows need a Terre
   Haute South store-set session (site search + store provenance in
   one pass); the workbook URL column is not a usable starting
   point. The 4 prices observed 2026-12-11 (drywall $14.98, 2×4×8
   $4.15, concrete mix $4.85, drywall screws $15.98) become usable
   once store provenance is established — page text alone still
   does not establish it, so no Menards price/date was refreshed.
2. **Lowe's (701) + Home Depot (683):** identifier rebuild started
   2026-12-11, same method as Menards (exact-title/brand/dimension
   site search over the workbook Top-100; verified only when the
   fetched page's own title matched product/variant/package).
   Lowe's: **27/701 verified exact** (all 27 corrected — no claimed
   SKU was already exact), 51 Top-100 ambiguous, 22 Top-100 not
   found, 601 unsearched. Home Depot: **37/683 verified exact**
   (34 corrected, 3 claimed SKUs already exact with slug URLs
   restored), 60 Top-100 ambiguous, 3 Top-100 not found, 583
   unsearched. No price or `observedAt` changed at either supplier:
   pricing is store-scoped and no Terre Haute store-set session was
   used, so no local provenance exists. Fetcher assessment: neither
   supplier bot-walls page fetches, but neither can be wired like
   Jones & Sons — Lowe's pages expose title + disclaimer only, with
   store-scoped pricing behind a store session and only a subset of
   length/variant pages indexed (category roll-ups hide variants);
   Home Depot generic lumber/panels have regional duplicate
   Internet #s (same store SKU, species/grade/color vary by region)
   that only a Terre Haute store-set session can disambiguate, and
   prices are absent without store localization. Branded goods
   (USG, James Hardie, Grip-Rite, AdvanTech) resolve to unique pages
   and are the safest first slice of a store-set session. Remaining
   rows at both suppliers need that session (Terre Haute #0215 /
   Terre Haute Home Depot) or a branch quote; workbook SKUs are
   synthetic and cannot be regenerated by formula.
3. **Jones & Sons (124 stale at 2026-12-23):** collection-page URLs
   no longer need manual correction — the fetcher resolves them by
   unique exact title against the collection catalog and verifies
   the resolved product (2026-12-23 lane; 275 collection-page rows,
   32 collection-scoped product URLs, 37 direct product URLs, 3
   contact-page rows that still need a corrected identifier or a
   branch quote). Rows that stay unverifiable after resolution
   (not listed/renamed, ambiguous duplicate titles, normalized
   LF/SF/GAL units with no proven package conversion, branch spread
   with no Terre Haute variant) keep their old dates; branch quote
   for the no-Terre-Haute-variant aggregates. Duplicate baseline
   titles (e.g. two `8" Double Bullnose Block` rows at different
   September prices) must be held back at apply time for human
   review even when the catalog resolves them — exact title alone
   cannot prove which canonical row the product is.
4. **Niehaus (81):** replace 69 category URLs with product URLs via
   live browser, or supersede with a dated price list.
5. **ABC Supply (584, 398 empty SKU):** identifiers only become
   refreshable with branch account pricing or production API access
   (#719); until then these rows refresh by branch quote only.

## Known limitations / follow-ups

- The tenant supplier-feed fetcher
  (`app/modules/supplier-integration/feed.ts`) still routes only the
  ABC sandbox supplier and operator-configured endpoints. The 47802
  refresh fetcher is wired into scheduled sync as a dry-run report +
  lapse alert (above); feeding verified rows into the tenant
  supplier feed (material mapping + review queue) remains a scoped
  follow-up, not done here.
- Store-scoped sources (Lowe's/Home Depot/Menards) need either a
  store-set live-browser lane or supplier quotes; no automated path
  with provenance exists today, and none should be faked. The exact
  session script is
  `docs/operations/costbook-store-set-session-packet.md`.
- Carter and Grainger have zero baseline rows; adding them is new
  corpus work, not refresh.
