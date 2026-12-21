import {
  assessScopeFollowUpQuestions,
  computeQuantityMath,
  recalculateQuantityMathForSwap,
} from "../modules/ai-estimate-assist/askFirst";
import { extractQuantities } from "../modules/ai-estimate-assist/structuredEstimator";

function questionsFor(scope: string) {
  return assessScopeFollowUpQuestions(scope, extractQuantities(scope));
}

describe("Athena ask-first scope questions", () => {
  it("asks targeted questions for an underspecified bathroom tile scope", () => {
    const questions = questionsFor("Remodel the bathroom and tile the shower walls.");
    expect(questions.map((q) => q.questionKey)).toEqual([
      "bathroom-dimensions.v1",
      "bathroom-tile-height.v1",
    ]);
    expect(questions[0].question).toMatch(/dimensions/i);
    expect(questions[1].question).toMatch(/how high/i);
    expect(questions.every((q) => q.reason.length > 0)).toBe(true);
  });

  it("does not interrogate a specified scope", () => {
    expect(questionsFor("Tile the 8x10 bathroom shower walls 7 ft high.")).toEqual([]);
    expect(questionsFor("Build a 12x16 pressure-treated deck with stairs and guard rails.")).toEqual([]);
    expect(questionsFor("Replace 28 squares of architectural shingles on a 6/12 pitch roof.")).toEqual([]);
  });

  it("asks only quantity-driving questions for roof and concrete gaps", () => {
    expect(questionsFor("Replace the shingles on the roof.").map((q) => q.questionKey)).toEqual([
      "roof-area.v1",
      "roof-pitch.v1",
    ]);
    expect(questionsFor("Pour a concrete patio.").map((q) => q.questionKey)).toEqual([
      "concrete-area.v1",
      "concrete-thickness.v1",
    ]);
    expect(questionsFor("Pour a 12x20 concrete patio 4 in thick.")).toEqual([]);
  });

  it("attributes measurements to their own work item in multi-item scopes", () => {
    // Flooring area must not suppress the deck question (Codex P2).
    expect(questionsFor("Install 500 SF hardwood flooring. Build a deck.").map((q) => q.questionKey))
      .toEqual(["deck-dimensions.v1"]);
    expect(questionsFor("Build a 12x16 deck. Replace the roof shingles.").map((q) => q.questionKey))
      .toEqual(["roof-area.v1", "roof-pitch.v1"]);
  });

  it("does not accept tile size or room dimensions as coverage height", () => {
    // 12-inch tile size is not a coverage height (Codex P2).
    expect(questionsFor("Tile the 8x10 bathroom shower walls with 12 inch tiles.").map((q) => q.questionKey))
      .toEqual(["bathroom-tile-height.v1"]);
    expect(questionsFor("Tile the 8x10 bathroom shower walls to 7 feet.")).toEqual([]);
    expect(questionsFor("Tile the 8x10 bathroom shower walls 84 inches tall.")).toEqual([]);
  });

  it("caps questions and stays silent on non-quantity scopes", () => {
    expect(questionsFor("Remodel the bathroom, tile the shower, replace the roof shingles, pour a concrete patio.").length)
      .toBeLessThanOrEqual(3);
    expect(questionsFor("Customer prefers morning appointments.")).toEqual([]);
  });
});

describe("visible waste math", () => {
  it("shows base, waste, rounding, and total step by step", () => {
    const math = computeQuantityMath(18, "SQ", { wastePercent: 12 });
    expect(math.baseQuantity).toBe(18);
    expect(math.wasteQuantity).toBe(2.16);
    expect(math.subtotalBeforeRounding).toBe(20.16);
    expect(math.totalQuantity).toBe(21);
    expect(math.steps).toEqual([
      "Base quantity: 18 SQ",
      "Waste/overage 12%: +2.16 SQ → 20.16 SQ",
      "Round up to whole 1 SQ: 21 SQ total",
    ]);
  });

  it("defaults to 10% waste and no waste for labor lines", () => {
    expect(computeQuantityMath(600, "SF").totalQuantity).toBe(660);
    const labor = computeQuantityMath(7.2, "HR");
    expect(labor.wastePercent).toBe(0);
    expect(labor.totalQuantity).toBe(7.5);
  });

  it("recalculates when the item is swapped to a different unit", () => {
    const before = computeQuantityMath(18, "SQ", { wastePercent: 12 });
    const after = recalculateQuantityMathForSwap(before, { unit: "HR" });
    expect(after.baseQuantity).toBe(18);
    expect(after.unit).toBe("HR");
    expect(after.wastePercent).toBe(0);
    expect(after.totalQuantity).toBe(18);
    expect(after.steps).not.toEqual(before.steps);
  });

  it("is pure: computing math mutates nothing and sends nothing", () => {
    const math = computeQuantityMath(40, "EA", { wastePercent: 5 });
    expect(math.totalQuantity).toBe(42);
    expect(Object.keys(math).sort()).toEqual([
      "baseQuantity",
      "roundingIncrement",
      "steps",
      "subtotalBeforeRounding",
      "totalQuantity",
      "unit",
      "wastePercent",
      "wasteQuantity",
    ]);
  });
});
