import { classifyScope, isPunchListScope } from "../modules/project-intake/classifier";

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

describe("isPunchListScope (CodeRabbit #1371 thread 7)", () => {
  it("does not count a room name as a second work trade", () => {
    // "bathroom" names where the painting happens, not a second trade.
    expect(isPunchListScope("Touch up the bathroom paint.")).toBe(false);
    expect(isPunchListScope("Touch up the garage paint.")).toBe(false);
    expect(classifyScope("Touch up the bathroom paint.").projectType).not.toBe(
      "Punch List / Final Cleanup"
    );
  });

  it("still counts distinct work activities across trades", () => {
    expect(
      isPunchListScope(
        "Final Punch List & Cleanup\nBathtub deep cleaning. Cabinet painting: one 4-ft. cabinet."
      )
    ).toBe(true);
  });
});
