import { refreshSupplierPrice } from "../modules/costbook/supplierPriceRefresh";
import type { SupplierPriceObservation } from "../modules/costbook/supplierPrices47802";

const now = new Date("2026-12-11T12:00:00.000Z");

const jonesRow: SupplierPriceObservation = {
  supplier: "JonesAndSons",
  supplierCode: "JONES_AND_SONS",
  productKey: "JONES-BLOCK-8-3HOLE",
  productName: '8" 3 Hole Block',
  canonicalKey: "MASONRY-CMU-8IN",
  materialName: "8-inch Concrete Block",
  brand: "Jones & Sons",
  sku: "",
  price: 2.25,
  unit: "EA",
  observedAt: "2026-09-14",
  sourceUrl: "https://jonesandsons.com/products/8-3-hole-block",
};

const menardsRow: SupplierPriceObservation = {
  supplier: "Menards",
  supplierCode: "MENARDS",
  productKey: "MENARDS-1021130",
  productName: "2x4x14 SPF Framing Lumber",
  canonicalKey: "LUMBER-SPF-2X4-14FT",
  materialName: "2x4x14 SPF Framing Lumber",
  brand: "PotlatchDeltic / AC2",
  sku: "1021130",
  price: 0.68,
  unit: "LF",
  observedAt: "2026-09-13",
  sourceUrl:
    "https://www.menards.com/main/building-materials/lumber-boards/dimensional-lumber/2-x-4-construction-framing-lumber/1021130/p-1444422385992-c-13125.htm",
};

function fetchReturningHtml(html: string, ok = true, status = 200): typeof fetch {
  return jest.fn(async () => ({
    ok,
    status,
    text: async () => html,
  })) as unknown as typeof fetch;
}

function fetchReturning(payload: unknown, ok = true, status = 200): typeof fetch {
  return jest.fn(async () => ({
    ok,
    status,
    text: async () => JSON.stringify(payload),
  })) as unknown as typeof fetch;
}

describe("F3 supplier price refresh fetcher", () => {
  it("verifies a uniform-price Jones & Sons product with a fresh date", async () => {
    const outcome = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({
        title: '8" 3 Hole Block',
        variants: [{ title: "Default Title", price: 198, available: true }],
      }),
    });
    expect(outcome).toMatchObject({
      status: "verified",
      price: 1.98,
      unit: "EA",
      observedAt: "2026-12-11",
      provenance: "uniform_price",
      sourceUrl: "https://jonesandsons.com/products/8-3-hole-block",
    });
  });

  it("prefers the explicit Terre Haute variant over other branch prices", async () => {
    const outcome = await refreshSupplierPrice(
      { ...jonesRow, productName: "#53 Crushed Limestone", unit: "TON" },
      {
        now,
        fetchFn: fetchReturning({
          title: "#53 Crushed Limestone",
          variants: [
            { title: "Washington", price: 2395, available: true },
            { title: "Terre Haute", price: 2695, available: true },
          ],
        }),
      }
    );
    expect(outcome).toMatchObject({
      status: "verified",
      price: 26.95,
      provenance: "terre_haute_variant",
      variantTitle: "Terre Haute",
    });
  });

  it("refuses a branch-spread price with no Terre Haute variant", async () => {
    const outcome = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({
        title: '8" 3 Hole Block',
        variants: [
          { title: "Washington", price: 180, available: true },
          { title: "Vincennes", price: 210, available: true },
        ],
      }),
    });
    expect(outcome).toMatchObject({ status: "unverifiable", code: "branch_variant_required" });
  });

  it("refuses unresolvable identifiers and title mismatches", async () => {
    // A non-product, non-collection URL never resolves and never fetches.
    const fetchFn = jest.fn() as unknown as typeof fetch;
    const contact = await refreshSupplierPrice(
      { ...jonesRow, sourceUrl: "https://jonesandsons.com/pages/contact" },
      { now, fetchFn }
    );
    expect(contact).toMatchObject({ status: "unverifiable", code: "identifier_not_product_page" });
    expect(fetchFn).not.toHaveBeenCalled();

    // A collection catalog with no exact-title product does not resolve.
    const collection = await refreshSupplierPrice(
      { ...jonesRow, sourceUrl: "https://jonesandsons.com/collections/aggregates" },
      {
        now,
        fetchFn: fetchReturning({
          products: [{ title: "#53 Crushed Limestone", handle: "53-crushed-limestone" }],
        }),
      }
    );
    expect(collection).toMatchObject({ status: "unverifiable", code: "identifier_not_product_page" });

    const mismatch = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({
        title: '8" Half Corner Block',
        variants: [{ title: "Default Title", price: 155, available: true }],
      }),
    });
    expect(mismatch).toMatchObject({ status: "unverifiable", code: "title_mismatch" });
  });

  it("resolves a collection-page row by unique exact title, then verifies the product", async () => {
    const urls: string[] = [];
    const fetchFn = jest.fn(async (url: string) => {
      urls.push(url);
      const payload = url.includes("/products.json")
        ? {
            products: [
              { title: '8" Half Corner Block', handle: "8-half-corner-block" },
              { title: '8" 3 Hole Block', handle: "8-3-hole-block" },
            ],
          }
        : {
            title: '8" 3 Hole Block',
            variants: [
              { title: "Washington", price: 230, available: true },
              { title: "Terre Haute", price: 256, available: true },
            ],
          };
      return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
    }) as unknown as typeof fetch;
    const outcome = await refreshSupplierPrice(
      { ...jonesRow, sourceUrl: "https://jonesandsons.com/collections/concrete-block" },
      { now, fetchFn }
    );
    expect(outcome).toMatchObject({
      status: "verified",
      price: 2.56,
      provenance: "terre_haute_variant",
      sourceUrl: "https://jonesandsons.com/products/8-3-hole-block",
    });
    expect(urls).toEqual([
      "https://jonesandsons.com/collections/concrete-block/products.json?limit=250&page=1",
      "https://jonesandsons.com/products/8-3-hole-block.js",
    ]);
  });

  it("refuses an ambiguous collection title instead of picking a product", async () => {
    const outcome = await refreshSupplierPrice(
      { ...jonesRow, sourceUrl: "https://jonesandsons.com/collections/concrete-block" },
      {
        now,
        fetchFn: fetchReturning({
          products: [
            { title: '8" 3 Hole Block', handle: "8-3-hole-block" },
            { title: '8" 3 Hole Block', handle: "8-3-hole-block-lw" },
          ],
        }),
      }
    );
    expect(outcome).toMatchObject({ status: "unverifiable", code: "title_mismatch" });
  });

  it("preserves ambiguity when a duplicate catalog entry has an invalid handle", async () => {
    // A duplicate exact-title entry with handle: null must not be
    // silently discarded: that would leave one match and verify a
    // price the catalog never uniquely identified.
    const fetchFn = fetchReturning({
      products: [
        { title: '8" 3 Hole Block', handle: "8-3-hole-block" },
        { title: '8" 3 Hole Block', handle: null },
      ],
    });
    const outcome = await refreshSupplierPrice(
      { ...jonesRow, sourceUrl: "https://jonesandsons.com/collections/concrete-block" },
      { now, fetchFn }
    );
    expect(outcome).toMatchObject({ status: "unverifiable", code: "invalid_response" });
    // Exactly one request (the catalog): if the invalid duplicate were
    // discarded, the surviving entry would trigger a product fetch.
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("accepts the collection-scoped product URL form as a direct handle", async () => {
    const outcome = await refreshSupplierPrice(
      {
        ...jonesRow,
        sourceUrl: "https://jonesandsons.com/collections/concrete-block/products/8-3-hole-block",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: '8" 3 Hole Block',
          variants: [{ title: "Default Title", price: 256, available: true }],
        }),
      }
    );
    expect(outcome).toMatchObject({
      status: "verified",
      price: 2.56,
      sourceUrl: "https://jonesandsons.com/products/8-3-hole-block",
    });
  });

  it("shares one collection catalog fetch across rows via the run cache", async () => {
    let catalogFetches = 0;
    const productUrls: string[] = [];
    const fetchFn = jest.fn(async (url: string) => {
      const isCatalog = url.includes("/products.json");
      if (isCatalog) {
        catalogFetches += 1;
      } else {
        productUrls.push(url);
      }
      const payload = isCatalog
        ? { products: [{ title: '8" 3 Hole Block', handle: "8-3-hole-block" }] }
        : {
            title: '8" 3 Hole Block',
            variants: [{ title: "Default Title", price: 256, available: true }],
          };
      return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
    }) as unknown as typeof fetch;
    const jonesCollectionCache = new Map();
    const row = { ...jonesRow, sourceUrl: "https://jonesandsons.com/collections/concrete-block" };
    const first = await refreshSupplierPrice(row, { now, fetchFn, jonesCollectionCache });
    const second = await refreshSupplierPrice(
      { ...row, productKey: "JONES-BLOCK-8-3HOLE-2" },
      { now, fetchFn, jonesCollectionCache }
    );
    // Both rows verify from the shared catalog, each still fetching
    // its own product; only the catalog fetch is shared.
    expect(first).toMatchObject({ status: "verified", price: 2.56 });
    expect(second).toMatchObject({ status: "verified", price: 2.56 });
    expect(catalogFetches).toBe(1);
    expect(productUrls).toEqual([
      "https://jonesandsons.com/products/8-3-hole-block.js",
      "https://jonesandsons.com/products/8-3-hole-block.js",
    ]);
  });

  it("does not fetch a catalog for a normalized-unit collection row", async () => {
    const fetchFn = jest.fn() as unknown as typeof fetch;
    const outcome = await refreshSupplierPrice(
      {
        ...jonesRow,
        unit: "LF",
        sourceUrl: "https://jonesandsons.com/collections/concrete-accessories",
      },
      { now, fetchFn }
    );
    expect(outcome).toMatchObject({ status: "unverifiable", code: "unit_conversion_unproven" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("retries a throttled Jones & Sons fetch instead of failing the row", async () => {
    let calls = 0;
    const fetchFn = jest.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: false, status: 429, text: async () => "Too Many Requests" };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            title: '8" 3 Hole Block',
            variants: [{ title: "Default Title", price: 256, available: true }],
          }),
      };
    }) as unknown as typeof fetch;
    const outcome = await refreshSupplierPrice(jonesRow, { now, fetchFn });
    expect(outcome).toMatchObject({ status: "verified", price: 2.56 });
    expect(calls).toBe(2);
  });

  it("retries a catalog body-stream failure instead of caching fetch_failed", async () => {
    // HTTP 200, then the body read throws (connection dropped
    // mid-stream): the retry boundary must cover body consumption,
    // or the run cache preserves the failure for every row in the
    // collection. JSON/schema failures stay non-retryable.
    let catalogCalls = 0;
    const fetchFn = jest.fn(async (url: string) => {
      if (url.includes("/products.json")) {
        catalogCalls += 1;
        if (catalogCalls === 1) {
          return {
            ok: true,
            status: 200,
            text: async () => {
              throw new Error("body stream aborted");
            },
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ products: [{ title: '8" 3 Hole Block', handle: "8-3-hole-block" }] }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            title: '8" 3 Hole Block',
            variants: [{ title: "Default Title", price: 256, available: true }],
          }),
      };
    }) as unknown as typeof fetch;
    const outcome = await refreshSupplierPrice(
      { ...jonesRow, sourceUrl: "https://jonesandsons.com/collections/concrete-block" },
      { now, fetchFn }
    );
    expect(outcome).toMatchObject({ status: "verified", price: 2.56 });
    expect(catalogCalls).toBe(2);

    // A malformed JSON body is not a network failure: no retry.
    let badJsonCalls = 0;
    const badJsonFetch = jest.fn(async () => {
      badJsonCalls += 1;
      return { ok: true, status: 200, text: async () => "not json" };
    }) as unknown as typeof fetch;
    const badJson = await refreshSupplierPrice(
      { ...jonesRow, sourceUrl: "https://jonesandsons.com/collections/concrete-block" },
      { now, fetchFn: badJsonFetch }
    );
    expect(badJson).toMatchObject({ status: "unverifiable", code: "fetch_failed" });
    expect(badJsonCalls).toBe(1);
  });

  it("refuses scoop-priced TON rows but verifies a 2,000-lb scoop and per-ton rows", async () => {
    // Slate chips (~1,850 lbs) and trap rock (~1,960 lbs) are sold by
    // the full scoop; their scoop price must not verify as per-TON
    // (2026-12-24 holdback). Refusal happens before any fetch.
    const fetchFn = jest.fn() as unknown as typeof fetch;
    for (const productName of [
      "Slate Chips - Full Scoop (Approx 1,850 lbs)",
      "Trap Rock - Full Scoop (Approx 1,960 lbs)",
    ]) {
      const outcome = await refreshSupplierPrice(
        {
          ...jonesRow,
          productName,
          unit: "TON",
          sourceUrl: "https://jonesandsons.com/collections/aggregates",
        },
        { now, fetchFn }
      );
      expect(outcome).toMatchObject({ status: "unverifiable", code: "unit_conversion_unproven" });
    }
    expect(fetchFn).not.toHaveBeenCalled();

    // A scoop stated at exactly 2,000 lbs is one ton: price verifies.
    const lGravel = await refreshSupplierPrice(
      {
        ...jonesRow,
        productName: "L-Gravel - Full Scoop (Approx 2,000 lbs)",
        unit: "TON",
        sourceUrl: "https://jonesandsons.com/products/l-gravel-full-scoop-approx-2-000-lbs",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: "L-Gravel - Full Scoop (Approx 2,000 lbs)",
          variants: [{ title: "Default Title", price: 2900, available: true }],
        }),
      }
    );
    expect(lGravel).toMatchObject({ status: "verified", price: 29, unit: "TON" });

    // The row name may omit "scoop" while the selected Terre Haute
    // variant is sold by the scoop: the guard applies to the variant
    // title too, so its scoop price must not verify as per-TON.
    const variantScoop = await refreshSupplierPrice(
      {
        ...jonesRow,
        productName: "Slate Chips",
        unit: "TON",
        sourceUrl: "https://jonesandsons.com/products/slate-chips",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: "Slate Chips",
          variants: [
            { title: "Washington / Full Scoop (1,850 lbs)", price: 4000, available: true },
            { title: "Terre Haute / Full Scoop (1,850 lbs)", price: 4200, available: true },
          ],
        }),
      }
    );
    expect(variantScoop).toMatchObject({
      status: "unverifiable",
      code: "unit_conversion_unproven",
    });

    // A selected variant scoop stated at exactly 2,000 lbs is one
    // ton, so it still verifies.
    const variantTonScoop = await refreshSupplierPrice(
      {
        ...jonesRow,
        productName: "L-Gravel",
        unit: "TON",
        sourceUrl: "https://jonesandsons.com/products/l-gravel",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: "L-Gravel",
          variants: [{ title: "Terre Haute / Scoop (2,000 lbs)", price: 2900, available: true }],
        }),
      }
    );
    expect(variantTonScoop).toMatchObject({ status: "verified", price: 29, unit: "TON" });
  });

  it("does not match a feet title against the inches version of the same numbers", async () => {
    // 10′ x 100′ sheeting vs a 10″ x 100″ product: stripping ′/″ as
    // punctuation would make these titles identical and verify the
    // wrong-dimension product. ROLL is a purchase unit, so the row
    // reaches the title check instead of the unit-conversion refusal.
    const outcome = await refreshSupplierPrice(
      {
        ...jonesRow,
        productKey: "JONES-VAPOR-BARRIER-POLY-4MIL-10X100",
        productName: "10′ x 100′ Clear Plastic Sheeting 4 Mil",
        unit: "ROLL",
        sourceUrl: "https://jonesandsons.com/products/10-x-100-clear-plastic-sheeting-4-mil",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: "10″ x 100″ Clear Plastic Sheeting 4 Mil",
          variants: [{ title: "Default Title", price: 3000, available: true }],
        }),
      }
    );
    expect(outcome).toMatchObject({ status: "unverifiable", code: "title_mismatch" });
  });

  it("still matches equivalent quote styles for the same dimension", async () => {
    const feet = await refreshSupplierPrice(
      {
        ...jonesRow,
        productKey: "JONES-VAPOR-BARRIER-POLY-4MIL-10X100",
        productName: "10' x 100' Clear Plastic Sheeting 4 Mil",
        unit: "ROLL",
        sourceUrl: "https://jonesandsons.com/products/10-x-100-clear-plastic-sheeting-4-mil",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: "10′ x 100′ Clear Plastic Sheeting 4 Mil",
          variants: [{ title: "Default Title", price: 3000, available: true }],
        }),
      }
    );
    expect(feet).toMatchObject({ status: "verified", price: 30, unit: "ROLL" });

    const inches = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({
        title: "8″ 3 Hole Block",
        variants: [{ title: "Default Title", price: 198, available: true }],
      }),
    });
    expect(inches).toMatchObject({ status: "verified", price: 1.98, unit: "EA" });
  });

  it("returns structured blocked errors for store/account sources without fetching", async () => {
    const fetchFn = jest.fn() as unknown as typeof fetch;
    const cases = [
      ["LOWES", "store_scoped_pricing_required"],
      ["HOME_DEPOT", "store_scoped_pricing_required"],
      ["NIEHAUS", "source_blocks_automated_fetch"],
      ["ABC_SUPPLY", "account_pricing_required"],
    ] as const;
    for (const [supplierCode, code] of cases) {
      const outcome = await refreshSupplierPrice(
        { ...jonesRow, supplierCode, productKey: `${supplierCode}-1` },
        { now, fetchFn }
      );
      expect(outcome).toMatchObject({ status: "blocked", code });
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("refuses normalized-unit rows instead of labelling a package price per LF/SF", async () => {
    // Rewall: baseline $0.42/LF for a 10-ft piece; the Shopify variant
    // price is the whole piece ($4.20). Returning it as $4.20/LF would
    // overstate the price 10x, and no package quantity is recorded.
    const rewall = await refreshSupplierPrice(
      {
        ...jonesRow,
        productKey: "JONES-REINFORCING-REWALL-8IN",
        productName: 'Rewall For 8" Block',
        materialName: 'Rewall Ladder-Type Masonry Joint Reinforcement for 8" Block (10\')',
        price: 0.42,
        unit: "LF",
        sourceUrl: "https://jonesandsons.com/products/rewall-for-8-block",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: 'Rewall For 8" Block',
          variants: [{ title: "Default Title", price: 420, available: true }],
        }),
      }
    );
    expect(rewall).toMatchObject({ status: "unverifiable", code: "unit_conversion_unproven" });

    // Plastic sheeting: baseline $0.03/SF for a whole 10' x 100' roll.
    const sheeting = await refreshSupplierPrice(
      {
        ...jonesRow,
        productKey: "JONES-VAPOR-BARRIER-POLY-4MIL-10X100",
        productName: "10′ x 100′ Clear Plastic Sheeting 4 Mil",
        materialName: "Clear Polyethylene Sheeting 4 Mil (10' x 100', 1000 SF)",
        price: 0.03,
        unit: "SF",
        sourceUrl: "https://jonesandsons.com/products/10-x-100-clear-plastic-sheeting-4-mil",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: "10′ x 100′ Clear Plastic Sheeting 4 Mil",
          variants: [{ title: "Default Title", price: 3000, available: true }],
        }),
      }
    );
    expect(sheeting).toMatchObject({ status: "unverifiable", code: "unit_conversion_unproven" });

    // Clear liquid release: baseline $24.75/GAL normalized from a
    // 5-gallon bucket; the variant price is the whole bucket
    // ($123.76). Returning it as $123.76/GAL overstates 5x — this
    // exact row verified wrongly in the 2026-12-14 scheduled run
    // (issue #1425) and was not applied.
    const release = await refreshSupplierPrice(
      {
        ...jonesRow,
        productKey: "JONES-RELEASE-AGENT-CLEAR-LIQUID-5GAL",
        productName: "Clear Liquid Release",
        materialName: "Clear Liquid Release Agent (5 Gallon)",
        price: 24.75,
        unit: "GAL",
        sourceUrl: "https://jonesandsons.com/products/clear-liquid-release",
      },
      {
        now,
        fetchFn: fetchReturning({
          title: "Clear Liquid Release",
          variants: [{ title: "5 Gallon Bucket / Terre Haute", price: 12376, available: true }],
        }),
      }
    );
    expect(release).toMatchObject({ status: "unverifiable", code: "unit_conversion_unproven" });
  });

  it("still verifies purchase-unit rows where the variant price is the row-unit price", async () => {
    const outcome = await refreshSupplierPrice(
      { ...jonesRow, unit: "BAG", productName: "80 lb Concrete Mix", sourceUrl: "https://jonesandsons.com/products/80-lb-concrete-mix" },
      {
        now,
        fetchFn: fetchReturning({
          title: "80 lb Concrete Mix",
          variants: [{ title: "Default Title", price: 695, available: true }],
        }),
      }
    );
    expect(outcome).toMatchObject({ status: "verified", price: 6.95, unit: "BAG" });
  });

  it("returns invalid_response for a null product or null variant instead of throwing", async () => {
    const nullProduct = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning(null),
    });
    expect(nullProduct).toMatchObject({ status: "unverifiable", code: "invalid_response" });

    const nullVariant = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({ title: '8" 3 Hole Block', variants: [null] }),
    });
    expect(nullVariant).toMatchObject({ status: "unverifiable", code: "invalid_response" });
  });

  it("reports fetch failures honestly instead of fabricating a quote", async () => {
    const outcome = await refreshSupplierPrice(jonesRow, {
      now,
      fetchFn: fetchReturning({}, false, 503),
    });
    expect(outcome).toMatchObject({ status: "unverifiable", code: "fetch_failed" });
  });

  it("identity-verifies a resolved Menards row without refreshing price or date", async () => {
    const outcome = await refreshSupplierPrice(menardsRow, {
      now,
      fetchFn: fetchReturningHtml(
        "<html><head><title>2 x 4 x 14' Construction/Framing Lumber at Menards&reg;</title></head>" +
          "<body>Model Number: 1021130 Menards &reg; SKU: 1021130 $10.59 each</body></html>"
      ),
    });
    expect(outcome).toMatchObject({
      status: "identifier_verified",
      sku: "1021130",
      pageTitle: "2 x 4 x 14' Construction/Framing Lumber",
      provenance: "store_not_established",
    });
    // No price provenance: the outcome must not carry a price or a
    // fresh observation date a later step could apply as a refresh.
    expect(outcome).not.toHaveProperty("price");
    expect(outcome).not.toHaveProperty("observedAt");
  });

  it("identity-verifies a model-style Menards segment identifier", async () => {
    const outcome = await refreshSupplierPrice(
      {
        ...menardsRow,
        productKey: "MENARDS-5621010",
        productName: "Pittsburgh Ultra Interior Flat Wall Paint (1 gal)",
        sku: "41-110-01",
        unit: "GAL",
        sourceUrl:
          "https://www.menards.com/main/paint/interior-paint-stain/wall-trim-paint/ultra-interior-latex-white-pastel-tint-base-paint-primer/41-110-01/p-1444450058874-c-8025.htm",
      },
      {
        now,
        fetchFn: fetchReturningHtml(
          '<meta property="og:title" content="Pittsburgh Paints &amp; Stains Ultra Flat White/Pastel Base Tintable Interior Paint &amp; Primer - 1 gallon at Menards">'
        ),
      }
    );
    expect(outcome).toMatchObject({ status: "identifier_verified", sku: "41-110-01" });
  });

  it("refuses unresolved Menards identifiers without fetching", async () => {
    const fetchFn = jest.fn() as unknown as typeof fetch;
    const category = await refreshSupplierPrice(
      { ...menardsRow, sourceUrl: "https://www.menards.com/main/paint/c-7928.htm" },
      { now, fetchFn }
    );
    expect(category).toMatchObject({ status: "unverifiable", code: "identifier_not_product_page" });

    // Anchor-shared page: a real product page, but for a different row.
    const anchor = await refreshSupplierPrice(
      {
        ...menardsRow,
        sourceUrl:
          "https://www.menards.com/main/building-materials/lumber-boards/dimensional-lumber/2-x-4-construction-framing-lumber/1021101/p-1444451086852-c-13125.htm",
      },
      { now, fetchFn }
    );
    expect(anchor).toMatchObject({ status: "unverifiable", code: "identifier_not_product_page" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("refuses a Menards page that drifted to a sibling size or SKU", async () => {
    const wrongSize = await refreshSupplierPrice(menardsRow, {
      now,
      fetchFn: fetchReturningHtml("<title>2 x 4 x 8' Construction/Framing Lumber</title>"),
    });
    expect(wrongSize).toMatchObject({ status: "unverifiable", code: "title_mismatch" });

    const wrongSku = await refreshSupplierPrice(menardsRow, {
      now,
      fetchFn: fetchReturningHtml(
        "<title>2 x 4 x 14' Construction/Framing Lumber</title> Menards SKU: 1021143"
      ),
    });
    expect(wrongSku).toMatchObject({ status: "unverifiable", code: "title_mismatch" });
  });

  it("refuses a Menards page whose finish differs from the baseline row", async () => {
    const outcome = await refreshSupplierPrice(
      {
        ...menardsRow,
        productKey: "MENARDS-5621010",
        productName: "Pittsburgh Ultra Interior Flat Wall Paint (1 gal)",
        sku: "41-110-01",
        unit: "GAL",
        sourceUrl:
          "https://www.menards.com/main/paint/interior-paint-stain/wall-trim-paint/ultra-interior-latex-white-pastel-tint-base-paint-primer/41-110-01/p-1444450058874-c-8025.htm",
      },
      {
        now,
        fetchFn: fetchReturningHtml(
          '<meta property="og:title" content="Pittsburgh Ultra Interior Satin Paint - 1 gallon at Menards">'
        ),
      }
    );
    expect(outcome).toMatchObject({ status: "unverifiable", code: "title_mismatch" });
  });

  it("does not truncate a double-quoted og:title at apostrophes", async () => {
    const outcome = await refreshSupplierPrice(
      {
        ...menardsRow,
        productName: "1/2 x 4 x 8 Lightweight Drywall",
        sku: "1310020",
        sourceUrl:
          "https://www.menards.com/main/building-materials/drywall/drywall-panels/1310020/p-1444422385992-c-13125.htm",
      },
      {
        now,
        fetchFn: fetchReturningHtml(
          '<meta property="og:title" content="1/2 x 4\' x 8\' Lightweight Drywall at Menards">'
        ),
      }
    );
    expect(outcome).toMatchObject({ status: "identifier_verified" });
  });

  it("classifies the Menards bot-wall interstitial as fetch_failed, not title drift", async () => {
    const outcome = await refreshSupplierPrice(menardsRow, {
      now,
      fetchFn: fetchReturningHtml("<title>Pardon Our Interruption</title>"),
    });
    expect(outcome).toMatchObject({ status: "unverifiable", code: "fetch_failed" });
  });

  it("reports Menards fetch failures honestly instead of fabricating identity", async () => {
    const outcome = await refreshSupplierPrice(menardsRow, {
      now,
      fetchFn: fetchReturningHtml("", false, 503),
    });
    expect(outcome).toMatchObject({ status: "unverifiable", code: "fetch_failed" });
  });
});
