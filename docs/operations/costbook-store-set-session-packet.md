# Costbook Store-Set Session Packet — Lowe's / Home Depot / Menards / Niehaus

Status: ready to run. Prepared 2026-12-23 for the F3 refresh lane
(issue #1425). Companion to
`docs/operations/f3-supplier-price-refresh-runbook.md`, which governs
the freshness and labelling rules; this packet is the exact session
script for the suppliers the automated fetcher cannot refresh.

## Why a live session is required

As of 2026-12-23 the 47802 baseline is 3,188 rows: 223 fresh (all
Jones & Sons, observed 2026-12-11/14, lapsing 2027-03-11/14) and
2,965 stale-labelled. The stale rows resolve only as a labelled
fallback ("Stale price — unverified reference data, confirm before
quoting") and must not enter a customer-facing estimate draft without
review (AIE-003 D2). No automated path can refresh the five blocked
suppliers with Terre Haute provenance:

| Supplier | Stale rows | Blocker (structured outcome) |
| --- | ---: | --- |
| Menards | 792 | `store_scoped_pricing_required` in effect: 41/792 identifiers verified exact, but pages state no store; automated fetch also bot-walls (`fetch_failed` ×40 in the 2026-12-21 run) |
| Lowe's | 701 | `store_scoped_pricing_required`: 27/701 identifiers verified exact; prices exist only inside a Terre Haute #0215 store session |
| Home Depot | 683 | `store_scoped_pricing_required`: 37/683 identifiers verified exact; generic lumber/panels carry regional duplicate Internet #s only a Terre Haute store session disambiguates |
| ABC Supply | 584 | `account_pricing_required`: branch #579 account pricing or production API (#719, parked by Billy 2026-12-23 — do not substitute sandbox prices) |
| Niehaus | 81 | `source_blocks_automated_fetch`: 403 to automated fetch; 69/81 rows carry category-page URLs |

This packet covers the four session-refreshable suppliers (2,257
rows). ABC Supply stays on the branch-quote / #719 path.

## Session rules (non-negotiable)

1. **Store first, price second.** Set the Terre Haute store before
   reading any price, and capture the store name/number as shown on
   the page for every row. A price read before the store is set, or
   from a page that does not state the store, is not provenance and
   must not be applied.
2. **Exact match only.** Product, variant, dimension, and package
   size must all match the baseline row. A sibling size, a different
   package count, or a "similar item" rail result is a miss, recorded
   as ambiguous/not-found — never applied.
3. **Record, don't apply, during the session.** Capture per row:
   productKey, exact page title, SKU/Internet #/model as shown,
   store-scoped price, unit/package as shown, store name/number,
   product URL, date, and a screenshot or page capture where the
   tooling allows. Application happens afterwards in a reviewed PR
   (runbook refresh procedure step 2), with normalized-unit rows
   recomputed only through a proven package conversion.
4. **No account, no purchase.** Public store-scoped pricing only. If
   a price requires sign-in, a pro account, or a quote flow, record
   the row as blocked with that reason and move on. Do not create
   accounts or enter personal/payment information.
5. **Bot walls end the supplier's session.** If a site presents a
   CAPTCHA/bot-wall that does not clear with normal interaction,
   stop that supplier, record where it stopped, and fall back to a
   branch quote/price list. No evasion tooling.
6. **Never stamp a date on an unverified row.** Rows not proven in
   the session keep their September 2026 dates and stay
   stale-labelled.

## Order of work (highest yield first)

Run one supplier per session block; branded goods first because they
resolve to unique pages, generic lumber/panels last because they
carry the regional-duplicate risk.

### 1. Menards — Terre Haute South (792 rows, 41 identifiers ready)

- Set store to Terre Haute South; confirm the header shows it before
  opening product pages.
- First slice: the 41 identifier-verified rows (sku/sourceUrl already
  corrected in the corpus). Open each product page, confirm title
  and SKU still match, record the store-scoped price. This slice
  also proves the 4 prices observed 2026-12-11 without provenance
  (drywall $14.98, 2×4×8 $4.15, concrete mix $4.85, drywall screws
  $15.98 — re-read them; do not apply the December numbers).
- Second slice: exact-title site search for the remaining rows,
  workbook Top-100 first. The 751 unverified rows' workbook URLs are
  not a usable starting point (29 distinct URLs for 792 rows).
- Watch for: Plus 3 / All-Purpose joint compound package ambiguity
  (pail vs carton — corpus states no package; record both, apply
  neither without review), 4x8x16 block variants, ScotchBlue width.

### 2. Lowe's — Terre Haute #0215 (701 rows, 27 identifiers ready)

- Set store #0215 (Terre Haute) via "Find My Store" / store picker;
  confirm pages stop showing "Find My Store for pricing" and show
  #0215-scoped prices.
- First slice: the 27 identifier-verified rows from the 2026-12-11
  Top-100 audit.
- Second slice: branded goods (Owens Corning 27 rows, Southwire,
  Grip-Rite, Georgia-Pacific, Simpson Strong-Tie, USG/ToughRock),
  then the 51 ambiguous Top-100 rows, then unsearched rows by
  category. Claimed workbook SKUs are synthetic — search by exact
  title/brand/dimension, never by claimed SKU.
- Watch for: category roll-ups hiding length variants; the variant
  selected on the page must be the baseline row's variant.

### 3. Home Depot — Terre Haute (683 rows, 37 identifiers ready)

- Set the Terre Haute store; confirm store-scoped pricing and
  pickup store on product pages.
- First slice: the 37 identifier-verified rows (34 corrected, 3
  already exact).
- Second slice: branded goods (Charlotte Pipe, Grip-Rite, Apollo
  PEX, Simpson Strong-Tie, Quikrete, Southwire, USG Sheetrock).
- Last: generic lumber/panels — regional duplicate Internet #s share
  one store SKU; only the Terre Haute store session proves which
  species/grade/color the local store stocks. Record the stocked
  variant explicitly; if the local variant differs from the baseline
  row, record a miss, do not substitute.

### 4. Niehaus — Terre Haute (81 rows, no identifiers ready)

- Automated fetch gets 403; a normal live-browser session is the
  test. If pages load, replace the 69 category-page URLs with exact
  product URLs while recording prices.
- If the live session also blocks, stop and request a current dated
  price list/quote from the Terre Haute branch instead — that
  document, dated, is acceptable provenance for the rows it covers.

## Priority cross-check: January quoting exposure

All LP SmartSide (18 rows), James Hardie, Owens Corning, and
Rockwool lines lapsed 2026-12-12/13. Before quoting siding or
insulation in January, the session must cover, at minimum, the
Lowe's LP SmartSide rows (2), Home Depot James Hardie rows (9),
Lowe's/Home Depot Owens Corning rows (27/21), and Lowe's Rockwool
rows (2); the ABC Supply and Menards shares of those brands stay
stale-labelled until their own paths clear. HardiePlank and OC
EcoTouch R-13 assemblies inherit this staleness.

## After the session

1. Hand the capture table to the applying lane. Verified rows are
   applied in a reviewed draft PR: new price, fresh `observedAt`
   (session date), exact product `sourceUrl`, corrected sku where
   proven, corpus header and provenance test updated in the same PR.
2. Ambiguous/not-found/blocked rows stay untouched and
   stale-labelled; their counts go in the PR body and on issue
   #1425.
3. Re-run the F3 scheduled workflow (`workflow_dispatch`) after the
   applying PR merges and record the new fresh/stale counts on
   #1425. The alert issue closes only when a re-run shows no alert —
   that will not happen until ABC Supply also clears, so expect
   #1425 to stay open with a shrinking alert list.
4. Next Jones & Sons checkpoint remains 2027-02-25 (14 days before
   the 2026-12-11 batch lapses 2027-03-11); the weekly Monday
   dry-run continues in the meantime.
