import { scoreNameMatch } from "../modules/ai-estimate-assist/nameMatching";

// AIE-009 remainder, slice 2: scoreNameMatch returned 84 whenever one
// normalized name contained the other as a raw substring, so "wall" matched
// "wallpaper", "door" matched "indoor", and "window" matched "windows" —
// all above the 75-point acceptance bar (MIN_TARGET_MATCH_SCORE in
// structuredEstimator.ts). Whole-word / whole-phrase containment still
// scores 84; partial-word containment must score on token overlap only.
describe("scoreNameMatch", () => {
  test("partial-word matches no longer score 84", () => {
    expect(scoreNameMatch("wall", "wallpaper")).toBe(0);
    expect(scoreNameMatch("door", "indoor")).toBe(0);
    expect(scoreNameMatch("window", "windows")).toBe(0);
  });

  test("an exact name still scores 100", () => {
    expect(scoreNameMatch("wallpaper removal", "Wallpaper Removal")).toBe(100);
  });

  test("a whole phrase contained in the target still scores 84", () => {
    expect(scoreNameMatch("kitchen finish", "Full Kitchen Finish Package - 200 SF")).toBe(84);
  });

  test("a whole word contained in the target still scores 84", () => {
    expect(scoreNameMatch("wallpaper", "Wallpaper Removal")).toBe(84);
    expect(scoreNameMatch("deck", "Rebuild the deck")).toBe(84);
  });

  test("partial token overlap still scores on overlap", () => {
    expect(scoreNameMatch("kitchen bath", "Kitchen Remodel")).toBe(50);
  });
});
