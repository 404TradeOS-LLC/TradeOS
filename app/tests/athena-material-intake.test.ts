import {
  SAMPLE_NOTE_EXTRACTION,
  SAMPLE_PHOTO_EXTRACTION,
  fixtureExtractor,
} from "../modules/athena-material-intake/fixtures";
import {
  SPEC_CONFLICT_LABEL,
  STALE_LABEL,
  UNMATCHED_LABEL,
  UNVERIFIED_LABEL,
  buildDraftMaterialList,
  normalizeUnit,
} from "../modules/athena-material-intake/service";
import type { MaterialIntakeExtraction } from "../modules/athena-material-intake/types";

// Prototype proof date: fresh Jones & Sons rows were observed 2026-12-24
// (current under the 90-day rule); September rows are stale by then.
const NOW = new Date("2026-12-28T00:00:00Z");

describe("Athena material intake prototype", () => {
  test("sample photo drafts quantities with waste, priced only from Costbook", async () => {
    const extraction = await fixtureExtractor.extract({ source: "jobsite_photo" });
    const draft = buildDraftMaterialList(extraction, { now: NOW });

    expect(draft.requiresReview).toBe(true);
    expect(draft.customerFacing).toBe(false);
    expect(draft.provenance).toBe("fixture");
    expect(draft.fallbackReason).toBe("flag-off");
    expect(draft.warnings.join(" ")).toContain("sample fixture data");
    expect(draft.lines).toHaveLength(3);

    const [limestone, shingles, weathervane] = draft.lines;

    // Fresh Jones & Sons observation: current, traced, no stale label.
    expect(limestone.priceState).toBe("current");
    expect(limestone.quantityWithWaste).toBe(14); // ceil(12 * 1.10)
    expect(limestone.unitPrice).toBe(26.95);
    expect(limestone.costbookTrace?.supplier).toBe("JonesAndSons");
    expect(limestone.costbookTrace?.observedAt).toBe("2026-12-24");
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

  test("conflicting specifications stay unpriced instead of matching a wrong variant", () => {
    const extraction: MaterialIntakeExtraction = {
      source: "handwritten_note",
      items: [
        // Stocked baseline is #53; #57 must not inherit its $26.95/TON price.
        {
          description: '#57 Crushed Limestone (1 1/2" to Dust)',
          quantity: 12,
          unit: "TON",
          confidence: 0.9,
        },
        // Stocked SPF lengths are 8/10/12/16 ft; 9 ft must not price as 8 ft.
        {
          description: "2 in. x 4 in. x 9 ft. #2 Premium Grade SPF Dimensional Lumber",
          quantity: 20,
          unit: "EA",
          confidence: 0.9,
        },
        // Positive control: the stocked 8 ft variant still prices — in
        // the Costbook unit (LF). The same board extracted as EA stays an
        // unpriced unit-mismatch gap; $0.50/LF must never price a board.
        {
          description: "2 in. x 4 in. x 8 ft. #2 Premium Grade SPF Dimensional Lumber",
          quantity: 160,
          unit: "LF",
          confidence: 0.9,
        },
      ],
      unquantifiedNotes: [],
      provenance: "fixture",
      warnings: [],
    };
    const draft = buildDraftMaterialList(extraction, { now: NOW });
    const [limestone57, spf9, spf8] = draft.lines;

    for (const line of [limestone57, spf9]) {
      expect(line.priceState).toBe("unmatched");
      expect(line.unitPrice).toBeNull();
      expect(line.lineTotal).toBeNull();
      expect(line.costbookTrace).toBeNull();
      expect(line.labels).toContain(UNMATCHED_LABEL);
      expect(line.labels).toContain(SPEC_CONFLICT_LABEL);
    }
    expect(spf8.priceState).not.toBe("unmatched");
    expect(spf8.unitPrice).toBe(0.5);
    expect(spf8.labels).not.toContain(SPEC_CONFLICT_LABEL);
    expect(draft.unpricedLineCount).toBe(2);
  });

  test("exact-integer waste boundary does not round up a phantom unit", () => {
    // 100 * 1.10 === 110.00000000000001; ceil must still give 110, so the
    // lightweight half-corner block totals 110 * $1.97 = $216.70, not $218.67.
    const extraction: MaterialIntakeExtraction = {
      source: "jobsite_photo",
      items: [
        {
          description: '8" Half Corner CMU Block Lightweight (8x8x8)',
          quantity: 100,
          unit: "EA",
          confidence: 0.95,
        },
      ],
      unquantifiedNotes: [],
      provenance: "fixture",
      warnings: [],
    };
    const draft = buildDraftMaterialList(extraction, { now: NOW });
    const [line] = draft.lines;
    expect(line.wastePct).toBe(10);
    expect(line.quantityWithWaste).toBe(110);
    expect(line.unitPrice).toBe(1.97);
    expect(line.lineTotal).toBe(216.7);
    expect(draft.pricedSubtotal).toBe(216.7);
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

  test("unit normalization renames synonyms but never converts SF to SQ", () => {
    expect(normalizeUnit("$/SQ")).toBe("SQ");
    expect(normalizeUnit("each")).toBe("EA");
    expect(normalizeUnit("Tons")).toBe("TON");
    expect(normalizeUnit("SF")).toBe("SF");
    expect(normalizeUnit("SF")).not.toBe(normalizeUnit("SQ"));
  });
});
