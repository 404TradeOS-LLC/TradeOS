import { classifyScope } from "../modules/project-intake/classifier";

describe("classifyScope", () => {
  it("keeps a multiword keyword intact when splitting clauses (Codex P2, #1265)", () => {
    // "tape and mud" is a Drywall keyword. Splitting on every "and" broke it
    // into fragments that cannot match, so the lead work read as Electrical
    // and overrode the whole-scope Drywall classification.
    expect(classifyScope("Tape and mud the walls and install outlets.").trade).toBe("Drywall");
  });

  it("still applies the AM-003 near-tie break by lead work", () => {
    expect(classifyScope("Install new windows and repair roof flashing.").trade).toBe("Windows");
  });

  it("classifies a single-clause drywall scope", () => {
    expect(classifyScope("Tape and mud the walls.").trade).toBe("Drywall");
  });

  it("classifies a multi-trade punch list as a punch list, not the keyword winner (Dec 9 walkthrough P1)", () => {
    // The Crowell scope crowned "Bathroom Remodel" on staging and
    // "Painting" on current main — same scope, different wrong trade.
    const scope = [
      "Final Punch List & Cleanup",
      "Bathtub deep cleaning. Cabinet painting: one 4-ft. cabinet.",
      "Window cleaning: wash 11 windows. Garage door wall switch install.",
    ].join("\n");
    const result = classifyScope(scope);
    expect(result.trade).toBeNull();
    expect(result.projectType).toBe("Punch List / Final Cleanup");
  });

  it("keeps a single-trade touch-up scope single-trade", () => {
    expect(classifyScope("Touch up the living room paint.").trade).toBe("Painting");
  });
});
