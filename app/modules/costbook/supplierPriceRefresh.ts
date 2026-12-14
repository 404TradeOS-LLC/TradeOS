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
 *
 * Jones & Sons is the only bulk-refreshable source today (Shopify
 * product JSON with exact titles/prices and branch variants where
 * separated). The fetch URL is constructed here from a validated
 * product handle — never taken from row data — so this cannot be
 * turned into an SSRF primitive.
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
  MENARDS: {
    code: "store_scoped_pricing_required",
    message:
      "Menards product pages state a price but no store, so Terre Haute provenance cannot be established; refresh needs a store-set live session (Terre Haute South) or a branch quote.",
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
