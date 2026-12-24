import type {
  ExtractionFallbackReason,
  MaterialIntakeExtraction,
  MaterialIntakeExtractor,
} from "./types";

/**
 * Sample inputs for prototype proof and the labelled fallback when live
 * extraction is off/unconfigured/over-cap/failing. These stand in for
 * provider extraction output (Gemini photo/note reading) so proof runs
 * with zero model spend and touches no real customer, estimate, or
 * invoice record.
 *
 * Honesty contract: fixture output is SAMPLE data, not the user's photo
 * or note. Every fixture extraction carries provenance "fixture", the
 * fallback reason, and a warning saying so; any UI showing it must label
 * it as sample data. It must never be presented as extracted from the
 * user's input.
 */

export const FIXTURE_WARNING =
  "sample fixture data — live extraction did not run; this is not from your photo or note";

/** Sample jobsite photo: driveway base + block wall, one unmatchable item. */
export const SAMPLE_PHOTO_EXTRACTION: MaterialIntakeExtraction = {
  source: "jobsite_photo",
  provenance: "fixture",
  warnings: [FIXTURE_WARNING],
  items: [
    {
      description: "#53 Crushed Limestone Base (1-1/2\" to Dust)",
      quantity: 12,
      unit: "TON",
      wastePct: 10,
      confidence: 0.9,
    },
    {
      description: "Architectural Asphalt Shingle, Standard Laminated",
      quantity: 18,
      unit: "SQ",
      wastePct: 12,
      confidence: 0.85,
    },
    {
      description: "Custom copper weathervane, hand-forged",
      quantity: 1,
      unit: "EA",
      wastePct: 0,
      confidence: 0.6,
    },
  ],
  unquantifiedNotes: ["Existing fence line visible; condition not assessed."],
};

/** Sample handwritten note transcription. */
export const SAMPLE_NOTE_EXTRACTION: MaterialIntakeExtraction = {
  source: "handwritten_note",
  provenance: "fixture",
  warnings: [FIXTURE_WARNING],
  items: [
    {
      description: "8\" Corner CMU Combination Unit (8x8x16)",
      quantity: 40,
      unit: "EA",
      wastePct: 5,
      confidence: 0.95,
    },
    {
      description: "#53 Crushed Limestone Base (1-1/2\" to Dust)",
      quantity: 6,
      unit: "TON",
      confidence: 0.8,
    },
  ],
  unquantifiedNotes: ["Note says 'check gate swing before ordering hardware'."],
};

export function fixtureExtraction(
  source: MaterialIntakeExtraction["source"],
  fallbackReason: ExtractionFallbackReason = "flag-off",
): MaterialIntakeExtraction {
  const base = source === "jobsite_photo" ? SAMPLE_PHOTO_EXTRACTION : SAMPLE_NOTE_EXTRACTION;
  // Deep-copy items so a caller mutating a draft cannot corrupt the fixture.
  return {
    ...base,
    items: base.items.map((item) => ({ ...item })),
    unquantifiedNotes: [...base.unquantifiedNotes],
    warnings: [...base.warnings],
    fallbackReason,
  };
}

export const fixtureExtractor: MaterialIntakeExtractor = {
  async extract({ source }) {
    return fixtureExtraction(source);
  },
};
