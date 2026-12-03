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
});
