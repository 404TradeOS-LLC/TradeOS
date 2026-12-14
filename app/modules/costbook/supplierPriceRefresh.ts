import type { SupplierPriceObservation } from "./supplierPrices47802";

/**
 * F3 refresh-path fetcher for the Terre Haute 47802 retail baseline
 * (docs/operations/f3-supplier-price-refresh-runbook.md).
 *
 * One row in, one honest outcome out:
 * - `verified` — an exact product/variant match with Terre Haute
 *   provenance (explicit Terre Haute variant, or a uniform price with
 *   no branch spread). Only this outcome may carry a fresh observedAt.
 * - `blocked` — the source cannot be refreshed from accessible pages
 *   (store-scoped pricing, account pricing, automated-fetch block).
 *   No network call is made and no quote is fabricated.
 * - `unverifiable` — the source was reachable but this row could not be
 *   proven (collection-page identifier, title mismatch, branch spread,
 *   unavailable variant, normalized unit with no proven package
 *   conversion, fetch/parse failure). The row keeps its old
 *   observation date and ages out honestly; it joins the corrected-
 *   identifier worklist in the runbook.
 * - `identifier_verified` — Menards only: the row carries a resolved
 *   product-page identifier (see below) and the live page still proves
 *   that identity, but the page states no store, so Terre Haute price
 *   provenance is NOT established. This outcome deliberately carries
 *   no price and no fresh observedAt; the price refresh still needs a
 *   Terre Haute South store-set session or a branch quote.
 *
 * Jones & Sons is the only bulk-price-refreshable source today (Shopify
 * product JSON with exact titles/prices and branch variants where
 * separated). Menards rows with a resolved identifier are identity-
 * checked against the live product page instead of returning the old
 * blanket `blocked` outcome; unresolved Menards rows (category-page
 * URLs, or a product page whose identifier segment is not the row's
 * sku) return `unverifiable`/`identifier_not_product_page` with no
 * network call. Fetch URLs are constructed or strictly pattern-
 * validated here — never taken unchecked from row data — so this
 * cannot be turned into an SSRF primitive.
 */

export type RefreshBlockedCode =
  | "store_scoped_pricing_required"
  | "account_pricing_required"
  | "source_blocks_automated_fetch";

export type RefreshUnverifiableCode =
  | "identifier_not_product_page"
  | "title_mismatch"
  | "branch_variant_required"
  | "variant_unavailable"
  | "unit_conversion_unproven"
  | "fetch_failed"
  | "invalid_response";

export type SupplierPriceRefreshOutcome =
  | {
      status: "verified";
      supplierCode: string;
      productKey: string;
      /** Purchase price in the row's existing unit. */
      price: number;
      unit: string;
      /** Fresh observation date (YYYY-MM-DD); only verified rows get one. */
      observedAt: string;
      sourceUrl: string;
      provenance: "terre_haute_variant" | "uniform_price";
      variantTitle: string;
    }
  | {
      status: "blocked";
      supplierCode: string;
      productKey: string;
      code: RefreshBlockedCode;
      message: string;
    }
  | {
      status: "unverifiable";
      supplierCode: string;
      productKey: string;
      code: RefreshUnverifiableCode;
      message: string;
    }
  | {
      status: "identifier_verified";
      supplierCode: string;
      productKey: string;
      /** Resolved Menards identifier (numeric SKU or model-style segment). */
      sku: string;
      sourceUrl: string;
      pageTitle: string;
      /** Page states no store; price provenance is not established. */
      provenance: "store_not_established";
      message: string;
    };

const BLOCKED_SUPPLIERS: Record<string, { code: RefreshBlockedCode; message: string }> = {
  LOWES: {
    code: "store_scoped_pricing_required",
    message:
      "Lowe's pricing is store-scoped (Terre Haute #0215); claimed workbook SKUs are synthetic (Top-100 audit 2026-12-11: 27 verified exact identifiers, 51 ambiguous, 22 not found) and pages state no local price without a store session. Refresh needs a store-set live session or a branch quote.",
  },
  HOME_DEPOT: {
    code: "store_scoped_pricing_required",
    message:
      "Home Depot pricing is store-scoped; claimed workbook SKUs are largely synthetic (Top-100 audit 2026-12-11: 37 verified exact identifiers, 60 ambiguous, 3 not found), generic lumber/panels carry regional duplicate Internet #s, and pages state no local price without a store session. Refresh needs a store-set live session or a branch quote.",
  },
  NIEHAUS: {
    code: "source_blocks_automated_fetch",
    message:
      "Niehaus returns 403 to automated fetch; refresh needs live-browser access or a current Terre Haute quote/price list.",
  },
  ABC_SUPPLY: {
    code: "account_pricing_required",
    message:
      "ABC Supply pricing is account/branch/ship-to restricted (Terre Haute branch #579); sandbox prices must never substitute. Refresh needs branch account pricing or production API approval (#719).",
  },
};

export interface SupplierPriceRefreshDeps {
  fetchFn?: typeof fetch;
  now?: Date;
}

const JONES_PRODUCT_HANDLE = /^https:\/\/jonesandsons\.com\/products\/([a-z0-9][a-z0-9-]*)\/?(?:[?#].*)?$/;
const MAX_RESPONSE_BYTES = 2_000_000;

/**
 * Units where one Shopify variant is one purchase unit, so the variant
 * price already IS the price in the row's unit (one block, one bag, one
 * ton of aggregate, ...). Baseline rows in any other unit (LF, SF, ...)
 * store a normalized price the workbook derived by dividing a package
 * price by a package quantity — e.g. Rewall is a 10-ft piece priced per
 * LF, plastic sheeting is a whole roll priced per SF. The row carries
 * no package-quantity field, so that conversion cannot be proven here;
 * returning the package price labelled with the normalized unit would
 * overstate it by the package quantity. Per the runbook, such rows are
 * unverifiable until a proven conversion is recorded — never guessed
 * from the material name. GAL/GALLON are deliberately absent: every
 * Jones & Sons GAL baseline row is normalized per gallon from a
 * 5-gallon bucket (e.g. clear liquid release $24.75/GAL), so the
 * variant price is the bucket price — the 2026-12-14 scheduled run
 * (issue #1425) labelled $123.76 as per-GAL before this guard.
 */
const PURCHASE_UNITS = new Set([
  "EA",
  "EACH",
  "BAG",
  "BOX",
  "CAN",
  "LOAD",
  "PAIL",
  "PALLET",
  "ROLL",
  "SET",
  "TON",
]);

function isPurchaseUnit(unit: string): boolean {
  return PURCHASE_UNITS.has(unit.trim().toUpperCase().replace(/^\$\//, ""));
}

interface JonesVariant {
  title: string;
  /** Shopify variant price, in cents. */
  price: number;
  available: boolean;
}

function normalizeTitle(value: string): string {
  // Canonicalize dimension markers before punctuation stripping, or
  // feet and inches collapse to the same title (10′ x 100′ sheeting
  // would "match" a 10″ x 100″ product and verify the wrong size).
  // Quote styles within one unit stay equivalent (′ = ', ″ = "), and
  // both equal the spelled-out ft/in token. Only digit-adjacent markers
  // count, so possessive apostrophes are left to punctuation stripping.
  return value
    .toLowerCase()
    .replace(/(\d)\s*[′'’]/g, "$1 ft ")
    .replace(/(\d)\s*[″"”]/g, "$1 in ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export async function refreshSupplierPrice(
  row: SupplierPriceObservation,
  deps: SupplierPriceRefreshDeps = {}
): Promise<SupplierPriceRefreshOutcome> {
  const blocked = BLOCKED_SUPPLIERS[row.supplierCode];
  if (blocked) {
    return {
      status: "blocked",
      supplierCode: row.supplierCode,
      productKey: row.productKey,
      code: blocked.code,
      message: blocked.message,
    };
  }
  if (row.supplierCode === "MENARDS") {
    return refreshMenards(row, deps);
  }
  if (row.supplierCode !== "JONES_AND_SONS") {
    return {
      status: "unverifiable",
      supplierCode: row.supplierCode,
      productKey: row.productKey,
      code: "fetch_failed",
      message: `No refresh fetcher is wired for supplier ${row.supplierCode}.`,
    };
  }
  return refreshJonesAndSons(row, deps);
}

/**
 * Resolved Menards identifier format, as rebuilt in PR #1387 and the
 * 2026-12-14 follow-up: a product-page URL whose identifier segment
 * (the path segment immediately before `/p-<id>-c-<id>.htm`) equals the
 * row's sku. The sku is either the numeric Menards SKU (1021101) or,
 * where the page exposes no numeric SKU, the model-style segment
 * verbatim (41-1210-01, mdfbsshoe4179530, 243162). Category-page URLs
 * (`/main/paint/c-7928.htm`) and anchor-shared product pages whose
 * segment belongs to a different row are NOT resolved identifiers.
 *
 * The pattern pins scheme, host, and path charset (lowercase slug
 * segments, digits, hyphens; no query, fragment, or userinfo), so the
 * validated URL can be fetched without becoming an SSRF primitive.
 */
const MENARDS_PRODUCT_URL =
  /^https:\/\/www\.menards\.com\/main\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)+([a-z0-9]+(?:-[a-z0-9]+)*)\/p-\d+-c-\d+\.htm$/;

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&reg;/gi, "®")
    .replace(/&trade;/gi, "™")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .trim()
    .replace(/\s+/g, " ");
}

function extractMenardsPageTitle(html: string): string | undefined {
  // Match the attribute's opening quote so apostrophes inside a
  // double-quoted title (1/2 x 4' x 8') do not truncate it.
  const ogTitle =
    /<meta[^>]+property=["']og:title["'][^>]+content=(["'])(.+?)\1/i.exec(html)?.[2] ??
    /<meta[^>]+content=(["'])(.+?)\1[^>]+property=["']og:title["']/i.exec(html)?.[2];
  const raw = ogTitle ?? /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1];
  if (!raw) return undefined;
  const title = decodeHtmlEntities(raw).replace(/\s+at Menards®?$/i, "");
  return title.length > 0 ? title : undefined;
}

/**
 * Numeric dimension/size tokens of a product name or page title, with
 * fractions canonicalized to decimals (1/2 -> 0.5, 92-5/8 -> 92, 0.625).
 * Corpus names are workbook shorthand ("2x4x14 SPF Framing Lumber",
 * "Pittsburgh Ultra Interior Flat Wall Paint (1 gal)") while page
 * titles carry grade/base words the corpus omits, so exact-title
 * equality would reject proven rows. The identifier segment is the
 * primary identity proof; this token check is the dimension guard —
 * every number the corpus asserts must appear on the live page, so a
 * page that drifted to a sibling size (2x4x8 for a 2x4x10 row) fails.
 */
function numericTokens(value: string): Set<string> {
  const canonical = value.replace(/(\d+)\s*\/\s*(\d+)/g, (_match, num: string, den: string) =>
    String(Number(num) / Number(den))
  );
  return new Set(canonical.match(/\d+(?:\.\d+)?/g) ?? []);
}

async function refreshMenards(
  row: SupplierPriceObservation,
  deps: SupplierPriceRefreshDeps
): Promise<SupplierPriceRefreshOutcome> {
  const unverifiable = (
    code: RefreshUnverifiableCode,
    message: string
  ): SupplierPriceRefreshOutcome => ({
    status: "unverifiable",
    supplierCode: row.supplierCode,
    productKey: row.productKey,
    code,
    message,
  });

  const sourceUrl = row.sourceUrl.trim();
  const segment = MENARDS_PRODUCT_URL.exec(sourceUrl)?.[1];
  if (!segment || segment.toLowerCase() !== row.sku.trim().toLowerCase()) {
    return unverifiable(
      "identifier_not_product_page",
      `Source URL is not a resolved Menards product page for sku "${row.sku}" (${row.sourceUrl}); ` +
        "corrected product identifier required before refresh. Menards page prices state no store, " +
        "so even a resolved row still needs a Terre Haute South store-set session or a branch quote " +
        "for price provenance."
    );
  }

  const fetchFn = deps.fetchFn ?? fetch;
  let html: string;
  try {
    const response = await fetchFn(sourceUrl, {
      headers: { accept: "text/html" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      return unverifiable("fetch_failed", `Menards product fetch returned HTTP ${response.status}.`);
    }
    html = await response.text();
    if (html.length > MAX_RESPONSE_BYTES) {
      return unverifiable("invalid_response", "Menards product response exceeds the size limit.");
    }
  } catch (error) {
    return unverifiable(
      "fetch_failed",
      `Menards product fetch failed: ${error instanceof Error ? error.message : "unknown error"}.`
    );
  }

  const pageTitle = extractMenardsPageTitle(html);
  if (!pageTitle) {
    return unverifiable("invalid_response", "Menards product response has no page title.");
  }
  // Menards answers some automated fetches with a bot-wall interstitial
  // (observed live 2026-12-14: HTTP 200, title "Pardon Our
  // Interruption"). That is a fetch block, not evidence the identifier
  // drifted, so classify it fetch_failed rather than title_mismatch.
  // No user-agent spoofing or other evasion is attempted.
  if (/pardon our interruption|are you a robot|access denied|verify you are human/i.test(pageTitle)) {
    return unverifiable(
      "fetch_failed",
      `Menards returned a bot-wall interstitial ("${pageTitle}") instead of the product page; ` +
        "identifier identity could not be checked from this network."
    );
  }

  // When the page exposes a numeric Menards SKU and the row's sku is
  // numeric, they must agree; a disagreement means the identifier now
  // points at a different product. Model-style segment skus are exempt:
  // their pages may carry a numeric SKU the corpus never claimed.
  const pageSku = /Menards\s*(?:®|&reg;)?\s*SKU:\s*(\d{7})/i.exec(html)?.[1];
  if (pageSku && /^\d{7}$/.test(row.sku.trim()) && pageSku !== row.sku.trim()) {
    return unverifiable(
      "title_mismatch",
      `Menards page SKU ${pageSku} does not match baseline sku "${row.sku}" for "${row.productName}"; human identifier review required.`
    );
  }

  const pageNumbers = numericTokens(pageTitle);
  const missing = [...numericTokens(row.productName)].filter((token) => !pageNumbers.has(token));
  if (missing.length > 0) {
    return unverifiable(
      "title_mismatch",
      `Fetched title "${pageTitle}" does not carry dimension/size token(s) ${missing.join(", ")} ` +
        `from baseline product "${row.productName}"; human identifier review required.`
    );
  }

  // Finish/type discriminator guard: numeric tokens alone cannot tell
  // sibling variants apart (flat vs satin paint, interior vs exterior).
  // When the corpus name asserts a discriminator keyword, the page
  // title must assert the same one.
  const DISCRIMINATORS = [
    "flat", "matte", "eggshell", "satin", "semi-gloss", "gloss",
    "interior", "exterior", "primer", "stain",
  ];
  const wordIn = (text: string, word: string) =>
    new RegExp(`\\b${word.replace("-", "[- ]")}s?\\b`, "i").test(text);
  const mismatched = DISCRIMINATORS.filter(
    (word) => wordIn(row.productName, word) && !wordIn(pageTitle, word)
  );
  if (mismatched.length > 0) {
    return unverifiable(
      "title_mismatch",
      `Fetched title "${pageTitle}" does not carry finish/type keyword(s) ${mismatched.join(", ")} ` +
        `from baseline product "${row.productName}"; human identifier review required.`
    );
  }

  return {
    status: "identifier_verified",
    supplierCode: row.supplierCode,
    productKey: row.productKey,
    sku: row.sku,
    sourceUrl,
    pageTitle,
    provenance: "store_not_established",
    message:
      "Menards identifier verified against the live product page; the page states no store, so " +
      "Terre Haute price provenance is not established and no price or observedAt was refreshed. " +
      "Price refresh still needs a Terre Haute South store-set session or a branch quote.",
  };
}

async function refreshJonesAndSons(
  row: SupplierPriceObservation,
  deps: SupplierPriceRefreshDeps
): Promise<SupplierPriceRefreshOutcome> {
  const unverifiable = (
    code: RefreshUnverifiableCode,
    message: string
  ): SupplierPriceRefreshOutcome => ({
    status: "unverifiable",
    supplierCode: row.supplierCode,
    productKey: row.productKey,
    code,
    message,
  });

  const handle = JONES_PRODUCT_HANDLE.exec(row.sourceUrl.trim())?.[1];
  if (!handle) {
    return unverifiable(
      "identifier_not_product_page",
      `Source URL is not a Jones & Sons product page (${row.sourceUrl}); corrected product identifier required before refresh.`
    );
  }

  if (!isPurchaseUnit(row.unit)) {
    return unverifiable(
      "unit_conversion_unproven",
      `Baseline price is normalized per ${row.unit}, but the Shopify variant price is for a whole package/piece and no proven package quantity is recorded for this row; refusing to label a package price as per-${row.unit}. Record the workbook package conversion before refresh.`
    );
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const productUrl = `https://jonesandsons.com/products/${handle}`;
  let payload: unknown;
  try {
    const response = await fetchFn(`${productUrl}.js`, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      return unverifiable("fetch_failed", `Jones & Sons product fetch returned HTTP ${response.status}.`);
    }
    const body = await response.text();
    if (body.length > MAX_RESPONSE_BYTES) {
      return unverifiable("invalid_response", "Jones & Sons product response exceeds the size limit.");
    }
    payload = JSON.parse(body);
  } catch (error) {
    return unverifiable(
      "fetch_failed",
      `Jones & Sons product fetch failed: ${error instanceof Error ? error.message : "unknown error"}.`
    );
  }

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return unverifiable("invalid_response", "Jones & Sons product response is not a product object.");
  }
  const product = payload as { title?: unknown; variants?: unknown };
  if (typeof product.title !== "string" || !Array.isArray(product.variants)) {
    return unverifiable("invalid_response", "Jones & Sons product response has no title/variants.");
  }
  if (normalizeTitle(product.title) !== normalizeTitle(row.productName)) {
    return unverifiable(
      "title_mismatch",
      `Fetched title "${product.title}" does not exactly match baseline product "${row.productName}"; human identifier review required.`
    );
  }

  const variants: JonesVariant[] = [];
  for (const raw of product.variants) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return unverifiable("invalid_response", "Jones & Sons variant is not an object.");
    }
    const variant = raw as { title?: unknown; price?: unknown; available?: unknown };
    if (
      typeof variant.title !== "string" ||
      typeof variant.price !== "number" ||
      !Number.isFinite(variant.price) ||
      variant.price <= 0
    ) {
      return unverifiable("invalid_response", "Jones & Sons variant is missing a title or positive price.");
    }
    variants.push({
      title: variant.title,
      price: variant.price,
      available: variant.available !== false,
    });
  }
  if (variants.length === 0) {
    return unverifiable("invalid_response", "Jones & Sons product has no priced variants.");
  }

  const terreHaute = variants.find((variant) => /terre\s*haute/i.test(variant.title));
  const uniform = variants.every((variant) => variant.price === variants[0].price);
  const selected = terreHaute ?? (uniform ? variants[0] : undefined);
  if (!selected) {
    return unverifiable(
      "branch_variant_required",
      "Variant prices differ by branch and no Terre Haute variant is listed; a Terre Haute branch quote is required."
    );
  }
  if (!selected.available) {
    return unverifiable(
      "variant_unavailable",
      `Selected variant "${selected.title}" is unavailable; its listed price is not a current offer.`
    );
  }

  const now = deps.now ?? new Date();
  return {
    status: "verified",
    supplierCode: row.supplierCode,
    productKey: row.productKey,
    price: Math.round(selected.price) / 100,
    unit: row.unit,
    observedAt: now.toISOString().slice(0, 10),
    sourceUrl: productUrl,
    provenance: terreHaute ? "terre_haute_variant" : "uniform_price",
    variantTitle: selected.title,
  };
}
