import {
  SAMPLE_NOTE_EXTRACTION,
  SAMPLE_PHOTO_EXTRACTION,
  fixtureExtractor,
} from "../modules/athena-material-intake/fixtures";
import {
  STALE_LABEL,
  UNMATCHED_LABEL,
  UNVERIFIED_LABEL,
  buildDraftMaterialList,
} from "../modules/athena-material-intake/service";

// Prototype proof date: fresh Jones & Sons rows were observed 2026-12-11/14
// (current under the 90-day rule); September rows are stale by then.
const NOW = new Date("2026-12-21T00:00:00Z");

describe("Athena material intake prototype", () => {
  test("sample photo drafts quantities with waste, priced only from Costbook", async () => {
    const extraction = await fixtureExtractor.extract({ source: "jobsite_photo", payload: "sample" });
    const draft = buildDraftMaterialList(extraction, { now: NOW });

    expect(draft.requiresReview).toBe(true);
    expect(draft.customerFacing).toBe(false);
    expect(draft.lines).toHaveLength(3);

    const [limestone, shingles, weathervane] = draft.lines;

    // Fresh Jones & Sons observation: current, traced, no stale label.
    expect(limestone.priceState).toBe("current");
    expect(limestone.quantityWithWaste).toBe(14); // ceil(12 * 1.10)
    expect(limestone.unitPrice).toBe(26.95);
    expect(limestone.costbookTrace?.supplier).toBe("JonesAndSons");
    expect(limestone.costbookTrace?.observedAt).toBe("2026-12-11");
    expect(limestone.labels).not.toContain(STALE_LABEL);

    // September observation: priced from Costbook but labelled stale/unverified.
    expect(shingles.priceState).toBe("stale");
    expect(shingles.quantityWithWaste).toBe(21); // ceil(18 * 1.12)
    expect(shingles.unitPrice).not.toBeNull();
    expect(shingles.costbookTrace?.observedAt).toBe("2026-09-14");
    expect(shingles.labels).toContain(STALE_LABEL);
    expect(shingles.labels).toContain(UNVERIFIED_LABEL);

    // No Costbook match: unpriced, never an invented price.
    expect(weathervane.priceState).toBe("unmatched");
    expect(weathervane.unitPrice).toBeNull();
    expect(weathervane.lineTotal).toBeNull();
    expect(weathervane.costbookTrace).toBeNull();
    expect(weathervane.labels).toContain(UNMATCHED_LABEL);

    expect(draft.unpricedLineCount).toBe(1);
    expect(draft.staleLineCount).toBe(1);
    // Subtotal covers priced lines only.
    expect(draft.pricedSubtotal).toBe(
      Math.round(((limestone.lineTotal ?? 0) + (shingles.lineTotal ?? 0)) * 100) / 100,
    );
    expect(draft.unquantifiedNotes).toHaveLength(1);
  });

  test("sample handwritten note drafts a separate review-only list", () => {
    const draft = buildDraftMaterialList(SAMPLE_NOTE_EXTRACTION, { now: NOW });
    expect(draft.source).toBe("handwritten_note");
    expect(draft.requiresReview).toBe(true);
    expect(draft.customerFacing).toBe(false);
    expect(draft.lines).toHaveLength(2);
    expect(draft.lines[0].quantityWithWaste).toBe(42); // ceil(40 * 1.05)
    expect(draft.lines[1].wastePct).toBe(10); // default waste applied
    expect(draft.lines[1].quantityWithWaste).toBe(7); // ceil(6 * 1.10)
    for (const line of draft.lines) {
      if (line.unitPrice !== null) expect(line.costbookTrace).not.toBeNull();
    }
  });

  test("every priced line traces to Costbook; stale boundary is 90 days", () => {
    const draft = buildDraftMaterialList(SAMPLE_PHOTO_EXTRACTION, { now: NOW });
    for (const line of draft.lines) {
      if (line.priceState === "unmatched") {
        expect(line.unitPrice).toBeNull();
      } else {
        expect(line.costbookTrace?.productKey).toBeTruthy();
        expect(line.priceState).toBe(
          (line.costbookTrace?.ageDays ?? 0) > 90 ? "stale" : "current",
        );
      }
    }
  });
});
