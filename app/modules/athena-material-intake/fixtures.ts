import type { MaterialIntakeExtraction, MaterialIntakeExtractor } from "./types";

/**
 * Sample inputs for prototype proof. These stand in for provider extraction
 * output (Gemini photo/note reading) so proof runs with zero model spend
 * and touches no real customer, estimate, or invoice record.
 */

/** Sample jobsite photo: driveway base + block wall, one unmatchable item. */
export const SAMPLE_PHOTO_EXTRACTION: MaterialIntakeExtraction = {
  source: "jobsite_photo",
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

export const fixtureExtractor: MaterialIntakeExtractor = {
  async extract({ source }) {
    return source === "jobsite_photo" ? SAMPLE_PHOTO_EXTRACTION : SAMPLE_NOTE_EXTRACTION;
  },
};
