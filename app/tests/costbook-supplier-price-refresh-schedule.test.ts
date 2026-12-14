import {
  buildScheduledRefreshReport,
  computeSupplierLapseCalendar,
  renderScheduledRefreshMarkdown,
  summarizeRefreshOutcomes,
  FRESHNESS_WINDOW_DAYS,
  LAPSE_LEAD_DAYS,
} from "../modules/costbook/supplierPriceRefreshSchedule";
import type { SupplierPriceObservation } from "../modules/costbook/supplierPrices47802";
import type { SupplierPriceRefreshOutcome } from "../modules/costbook/supplierPriceRefresh";

function row(supplierCode: string, observedAt: string, productKey = `${supplierCode}-1`): SupplierPriceObservation {
  return {
    supplier: supplierCode,
    supplierCode,
    productKey,
    productName: "Widget",
    canonicalKey: "WIDGET",
    materialName: "Widget",
    brand: "",
    sku: "",
    price: 1,
    unit: "EA",
    observedAt,
    sourceUrl: "https://example.invalid/widget",
  };
}

describe("F3 scheduled refresh lapse calendar", () => {
  it("encodes the runbook cadence constants", () => {
    expect(FRESHNESS_WINDOW_DAYS).toBe(90);
    expect(LAPSE_LEAD_DAYS).toBe(14);
  });

  it("marks a supplier fresh when every row is outside the lead window", () => {
    const [entry] = computeSupplierLapseCalendar(
      [row("JONES_AND_SONS", "2026-12-11")],
      new Date("2026-12-14T12:00:00.000Z"),
    );
    expect(entry).toMatchObject({
      supplierCode: "JONES_AND_SONS",
      rowCount: 1,
      earliestLapseAt: "2027-03-11",
      refreshDueAt: "2027-02-25",
      lapsedRows: 0,
      rowsLapsingWithinLead: 0,
      status: "fresh",
    });
  });

  it("flags rows lapsing inside the 14-day lead window as due_within_lead", () => {
    // Observed 2026-09-20 -> lapses 2026-12-19; on 2026-12-14 that is
    // 5 days out, inside the lead window, refresh was due 2026-12-05.
    const [entry] = computeSupplierLapseCalendar(
      [row("LOWES", "2026-09-20")],
      new Date("2026-12-14T12:00:00.000Z"),
    );
    expect(entry).toMatchObject({
      earliestLapseAt: "2026-12-19",
      refreshDueAt: "2026-12-05",
      daysUntilEarliestLapse: 5,
      lapsedRows: 0,
      rowsLapsingWithinLead: 1,
      status: "due_within_lead",
    });
  });

  it("counts lapsed rows per supplier and sorts suppliers by code", () => {
    const calendar = computeSupplierLapseCalendar(
      [
        row("MENARDS", "2026-09-13", "MENARDS-1"),
        row("MENARDS", "2026-12-01", "MENARDS-2"),
        row("ABC_SUPPLY", "2026-09-14", "ABC-1"),
      ],
      new Date("2026-12-14T12:00:00.000Z"),
    );
    expect(calendar.map((entry) => entry.supplierCode)).toEqual(["ABC_SUPPLY", "MENARDS"]);
    expect(calendar[0]).toMatchObject({ status: "lapsed", lapsedRows: 1, earliestLapseAt: "2026-12-13" });
    expect(calendar[1]).toMatchObject({
      status: "lapsed",
      lapsedRows: 1,
      rowCount: 2,
      earliestObservedAt: "2026-09-13",
      latestObservedAt: "2026-12-01",
    });
  });

  it("treats the lapse date itself as still inside the window, not lapsed", () => {
    const [entry] = computeSupplierLapseCalendar(
      [row("NIEHAUS", "2026-09-15")],
      new Date("2026-12-14T12:00:00.000Z"),
    );
    expect(entry.earliestLapseAt).toBe("2026-12-14");
    expect(entry.lapsedRows).toBe(0);
    expect(entry.status).toBe("due_within_lead");
  });

  it("rejects malformed observedAt instead of guessing a lapse date", () => {
    expect(() =>
      computeSupplierLapseCalendar([row("LOWES", "09/13/2026")], new Date("2026-12-14T00:00:00.000Z")),
    ).toThrow(/Invalid observedAt/);
    expect(() =>
      computeSupplierLapseCalendar([row("LOWES", "2026-02-30")], new Date("2026-12-14T00:00:00.000Z")),
    ).toThrow(/Invalid observedAt/);
  });
});

describe("F3 scheduled refresh report", () => {
  const outcomes: SupplierPriceRefreshOutcome[] = [
    {
      status: "verified",
      supplierCode: "JONES_AND_SONS",
      productKey: "JONES-1",
      price: 1.98,
      unit: "EA",
      observedAt: "2026-12-14",
      sourceUrl: "https://jonesandsons.com/products/widget",
      provenance: "uniform_price",
      variantTitle: "Default Title",
    },
    {
      status: "blocked",
      supplierCode: "LOWES",
      productKey: "LOWES-1",
      code: "store_scoped_pricing_required",
      message: "store-scoped",
    },
    {
      status: "blocked",
      supplierCode: "LOWES",
      productKey: "LOWES-2",
      code: "store_scoped_pricing_required",
      message: "store-scoped",
    },
    {
      status: "identifier_verified",
      supplierCode: "MENARDS",
      productKey: "MENARDS-1",
      sku: "1021130",
      sourceUrl: "https://www.menards.com/main/x/1021130/p-1-c-2.htm",
      pageTitle: "2 x 4 x 14' Construction/Framing Lumber",
      provenance: "store_not_established",
      message: "identity only",
    },
    {
      status: "unverifiable",
      supplierCode: "JONES_AND_SONS",
      productKey: "JONES-2",
      code: "identifier_not_product_page",
      message: "collection page",
    },
  ];

  it("summarizes outcomes with structured codes", () => {
    expect(summarizeRefreshOutcomes(outcomes)).toEqual({
      attempted: 5,
      verified: 1,
      identifierVerified: 1,
      blocked: 2,
      unverifiable: 1,
      codes: { store_scoped_pricing_required: 2, identifier_not_product_page: 1 },
    });
  });

  it("requires an alert only when a supplier is lapsed or inside the lead window", () => {
    const now = new Date("2026-12-14T12:00:00.000Z");
    const fresh = buildScheduledRefreshReport({
      now,
      calendar: computeSupplierLapseCalendar([row("JONES_AND_SONS", "2026-12-11")], now),
      outcomesBySupplier: new Map([["JONES_AND_SONS", outcomes]]),
    });
    expect(fresh.alertRequired).toBe(false);
    expect(fresh.alertReasons).toEqual([]);

    const lapsed = buildScheduledRefreshReport({
      now,
      calendar: computeSupplierLapseCalendar([row("LOWES", "2026-09-13")], now),
      outcomesBySupplier: new Map(),
    });
    expect(lapsed.alertRequired).toBe(true);
    expect(lapsed.alertReasons[0]).toContain("LOWES: 1/1 rows lapsed");
    expect(lapsed.suppliers[0].outcomes.attempted).toBe(0);
  });

  it("renders a markdown report naming the dry-run boundary and codes", () => {
    const now = new Date("2026-12-14T12:00:00.000Z");
    const report = buildScheduledRefreshReport({
      now,
      calendar: computeSupplierLapseCalendar(
        [row("JONES_AND_SONS", "2026-12-11"), row("LOWES", "2026-09-13")],
        now,
      ),
      outcomesBySupplier: new Map([
        ["JONES_AND_SONS", outcomes.filter((o) => o.supplierCode === "JONES_AND_SONS")],
        ["LOWES", outcomes.filter((o) => o.supplierCode === "LOWES")],
      ]),
    });
    const markdown = renderScheduledRefreshMarkdown(report);
    expect(markdown).toContain("never writes the corpus");
    expect(markdown).toContain("Alert: refresh action required");
    expect(markdown).toContain("store_scoped_pricing_required ×2");
    expect(markdown).toContain("| LOWES | 1 | 2026-09-13 | 2026-12-12 |");
  });
});
