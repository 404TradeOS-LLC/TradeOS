import { buildProjectIntake } from "../modules/project-intake/service";

describe("buildProjectIntake", () => {
  // ── 1. Deck ──────────────────────────────────────────────────────────────
  describe("Build a 16x20 treated deck with stairs.", () => {
    const result = buildProjectIntake("Build a 16x20 treated deck with stairs.");

    it("classifies trade as Deck", () => expect(result.trade).toBe("Deck"));
    it("sets projectType", () => expect(result.projectType).toBe("Outdoor Structure"));
    it("sets category", () => expect(result.category).toBe("Exterior Improvements"));
    it("does not flag dimensions as missing", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("dimensions");
    });
    it("does not flag decking material as missing (treated called out)", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("decking material");
    });
    it("does not flag stairs as missing", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("stairs");
    });
    it("flags guard rails as still missing", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("guard rails");
    });
    it("includes a scopeOfWork that reflects the input", () => {
      expect(result.proposalDraft.scopeOfWork).toContain("16x20");
    });
    it("has no pricing fields anywhere in the proposal draft", () => {
      expect(result.proposalDraft).not.toHaveProperty("priceBand");
      expect(result.proposalDraft).not.toHaveProperty("priceLow");
      expect(result.proposalDraft).not.toHaveProperty("priceHigh");
    });
  });

  // ── 2. Roofing ───────────────────────────────────────────────────────────
  describe("Replace a 32 square architectural shingle roof.", () => {
    const result = buildProjectIntake("Replace a 32 square architectural shingle roof.");

    it("classifies trade as Roofing", () => expect(result.trade).toBe("Roofing"));
    it("sets projectType", () => expect(result.projectType).toBe("Roof Replacement / Repair"));
    it("does not flag squares as missing", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("squares");
    });
    it("does not flag tear-off as missing ('replace' recognized)", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("tear-off");
    });
    it("flags pitch as still missing", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("pitch");
    });
  });

  // ── 3. Bathroom Remodel ──────────────────────────────────────────────────
  describe("Complete master bathroom remodel.", () => {
    const result = buildProjectIntake("Complete master bathroom remodel.");

    it("classifies trade as Bathroom Remodel", () => expect(result.trade).toBe("Bathroom Remodel"));
    it("does not flag remodel scope level as missing ('complete')", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("remodel scope level");
    });
    it("flags square footage as missing (no dimensions given)", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("square footage");
    });
    it("has a lower confidence score than a scope with more detail", () => {
      const withDetail = buildProjectIntake("Complete master bathroom remodel, 8x10 space, new tile and vanity, permit included.");
      expect(result.confidenceScore.score).toBeLessThan(withDetail.confidenceScore.score);
    });
  });

  // ── 4. Fence ─────────────────────────────────────────────────────────────
  describe("Install 240 feet of privacy fence.", () => {
    const result = buildProjectIntake("Install 240 feet of privacy fence.");

    it("classifies trade as Fence", () => expect(result.trade).toBe("Fence"));
    it("does not flag linear footage as missing", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("linear footage");
    });
    it("does not flag material as missing ('privacy fence')", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("material");
    });
    it("flags gates as still missing", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("gates");
    });
  });

  // ── 5. Concrete ──────────────────────────────────────────────────────────
  describe("Pour a 20x30 concrete patio.", () => {
    const result = buildProjectIntake("Pour a 20x30 concrete patio.");

    it("classifies trade as Concrete", () => expect(result.trade).toBe("Concrete"));
    it("does not flag dimensions/area as missing", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("dimensions/area");
    });
    it("flags finish type as still missing", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("finish type");
    });
  });

  // ── 6. Tree Service ──────────────────────────────────────────────────────
  describe("Remove three maple trees and grind stumps.", () => {
    const result = buildProjectIntake("Remove three maple trees and grind stumps.");

    it("classifies trade as Tree Service", () => expect(result.trade).toBe("Tree Service"));
    it("does not flag tree count as missing ('three')", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("tree count");
    });
    it("does not flag stump grinding scope as missing", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("stump grinding scope");
    });
    it("does not flag tree species as missing ('maple')", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("tree species");
    });
    it("includes a 30/40/30 payment schedule", () => {
      const schedule = result.proposalDraft.paymentSchedule;
      expect(schedule[0].amountPercent).toBe(30);
      expect(schedule[1].amountPercent).toBe(40);
      expect(schedule[2].amountPercent).toBe(30);
    });
  });

  // ── 7. Siding ────────────────────────────────────────────────────────────
  describe("Install LP SmartSide siding.", () => {
    const result = buildProjectIntake("Install LP SmartSide siding.");

    it("classifies trade as Siding", () => expect(result.trade).toBe("Siding"));
    it("does not flag material as missing ('LP SmartSide')", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("material");
    });
    it("flags square footage as still missing", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("square footage");
    });
  });

  // ── 8. Pole Barn ─────────────────────────────────────────────────────────
  describe("Build a 30x40 pole barn.", () => {
    const result = buildProjectIntake("Build a 30x40 pole barn.");

    it("classifies trade as Pole Barn", () => expect(result.trade).toBe("Pole Barn"));
    it("does not flag dimensions as missing", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("dimensions");
    });
    it("flags intended use as still missing", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("intended use");
    });
  });

  // ── 9. Windows ───────────────────────────────────────────────────────────
  describe("Replace 15 vinyl windows.", () => {
    const result = buildProjectIntake("Replace 15 vinyl windows.");

    it("classifies trade as Windows", () => expect(result.trade).toBe("Windows"));
    it("does not flag unit count as missing ('15 windows')", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("unit count");
    });
    it("does not flag material as missing ('vinyl')", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("material");
    });
    it("flags replacement type as still missing", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("replacement type");
    });
  });

  // ── 10. Kitchen Remodel ──────────────────────────────────────────────────
  describe("Kitchen remodel with custom cabinets.", () => {
    const result = buildProjectIntake("Kitchen remodel with custom cabinets.");

    it("classifies trade as Kitchen Remodel", () => expect(result.trade).toBe("Kitchen Remodel"));
    it("does not flag cabinet scope as missing", () => {
      expect(result.missingInformation.map((m) => m.field)).not.toContain("cabinet scope");
    });
    it("flags countertop material as still missing", () => {
      expect(result.missingInformation.map((m) => m.field)).toContain("countertop material");
    });
  });

  // ── Universal assertions across all 10 required scopes ──────────────────
  describe("every result", () => {
    const scopes = [
      "Build a 16x20 treated deck with stairs.",
      "Replace a 32 square architectural shingle roof.",
      "Complete master bathroom remodel.",
      "Install 240 feet of privacy fence.",
      "Pour a 20x30 concrete patio.",
      "Remove three maple trees and grind stumps.",
      "Install LP SmartSide siding.",
      "Build a 30x40 pole barn.",
      "Replace 15 vinyl windows.",
      "Kitchen remodel with custom cabinets.",
    ];

    it.each(scopes)("has all required top-level fields for: %s", (scope) => {
      const r = buildProjectIntake(scope);
      expect(r).toHaveProperty("trade");
      expect(r).toHaveProperty("projectType");
      expect(r).toHaveProperty("category");
      expect(Array.isArray(r.missingInformation)).toBe(true);
      expect(Array.isArray(r.followUpQuestions)).toBe(true);
      expect(r).toHaveProperty("confidenceScore");
      expect(r.proposalDraft).toHaveProperty("scopeOfWork");
      expect(r.proposalDraft).toHaveProperty("assumptions");
      expect(r.proposalDraft).toHaveProperty("exclusions");
      expect(r.proposalDraft).toHaveProperty("timeline");
      expect(r.proposalDraft).toHaveProperty("paymentSchedule");
    });

    it.each(scopes)("classifies a real trade (not null) for: %s", (scope) => {
      expect(buildProjectIntake(scope).trade).not.toBeNull();
    });

    it.each(scopes)("every missingInformation item has field/reason/importance for: %s", (scope) => {
      const { missingInformation } = buildProjectIntake(scope);
      for (const item of missingInformation) {
        expect(typeof item.field).toBe("string");
        expect(typeof item.reason).toBe("string");
        expect(["Critical", "Recommended", "Optional"]).toContain(item.importance);
      }
    });

    it.each(scopes)("followUpQuestions has one entry per missing field for: %s", (scope) => {
      const { missingInformation, followUpQuestions } = buildProjectIntake(scope);
      expect(followUpQuestions.length).toBe(missingInformation.length);
    });

    it.each(scopes)("confidenceScore shape is well-formed for: %s", (scope) => {
      const { confidenceScore } = buildProjectIntake(scope);
      expect(confidenceScore.score).toBeGreaterThanOrEqual(0);
      expect(confidenceScore.score).toBeLessThanOrEqual(100);
      expect(["Very Low", "Low", "Moderate", "High", "Very High"]).toContain(confidenceScore.level);
      expect(confidenceScore.missingCritical).toBeGreaterThanOrEqual(0);
      expect(confidenceScore.missingRecommended).toBeGreaterThanOrEqual(0);
      expect(typeof confidenceScore.reasoning).toBe("string");
      expect(confidenceScore.reasoning.length).toBeGreaterThan(0);
    });

    it.each(scopes)("proposal draft has no pricing/materials/labor fields for: %s", (scope) => {
      const { proposalDraft } = buildProjectIntake(scope);
      expect(proposalDraft).not.toHaveProperty("priceBand");
      expect(proposalDraft).not.toHaveProperty("priceLow");
      expect(proposalDraft).not.toHaveProperty("priceHigh");
      expect(proposalDraft).not.toHaveProperty("materials");
      expect(proposalDraft).not.toHaveProperty("laborCost");
    });
  });

  // ── Unrecognized scope ───────────────────────────────────────────────────
  describe("unrecognized scope", () => {
    const result = buildProjectIntake("Need someone to come take a look at some general property work.");

    it("returns null trade", () => expect(result.trade).toBeNull());
    it("falls back to General Contracting projectType", () => expect(result.projectType).toBe("General Contracting"));
    it("falls back to Uncategorized category", () => expect(result.category).toBe("Uncategorized"));
    it("flags project type as the missing field", () => {
      expect(result.missingInformation).toHaveLength(1);
      expect(result.missingInformation[0].field).toBe("project type");
      expect(result.missingInformation[0].importance).toBe("Critical");
    });
    it("has a very low confidence score", () => {
      expect(result.confidenceScore.level).toBe("Very Low");
      expect(result.confidenceScore.score).toBeLessThan(25);
    });
  });

  // ── Punch list (CodeRabbit #1371 thread 8) ─────────────────────────────
  describe("Crowell Condo #3 Final Punch List & Cleanup scope.", () => {
    const scope = [
      "Final Punch List & Cleanup",
      "1. Bathtub deep cleaning: Deep-clean the bathtub, remove heavy surface buildup, and rinse and wipe down the tub. Cleaning only; no refinishing.",
      "2. New flooring cleanup: Vacuum approximately 600 sq. ft. of new flooring to remove loose dust and debris, then damp-mop with a cleaner approved for the flooring. No waxing or polishing.",
      "3. Cabinet painting: Clean and prep one 4-ft. cabinet, then prime and paint the doors and exposed cabinet surfaces white. Cabinet interiors are not included.",
      "4. Window cleaning: Wash 11 accessible windows inside and out. Remove paint spots and sticker residue where it can be done safely without damaging the glass.",
      "5. Paint touch-ups and caulking: Spot-touch up existing wall and trim paint throughout the unit and caulk minor gaps at agreed punch-list locations. Includes up to five labor hours; no full-wall repainting.",
      "6. Final detail cleaning: Wipe down counters, fixtures, trim, and other accessible surfaces. Remove dust and debris generated by the punch-list work.",
      "7. Garage door wall switch and remotes: Install one compatible, owner-supplied wall switch using existing wiring. Sync the existing remotes and test operation. No opener replacement or new wiring.",
    ].join("\n");
    const result = buildProjectIntake(scope);

    it("classifies as a punch list with no single trade", () => {
      expect(result.trade).toBeNull();
      expect(result.projectType).toBe("Punch List / Final Cleanup");
    });

    it("does not flag the already-known project type as missing", () => {
      expect(result.missingInformation.map((item) => item.field)).not.toContain("project type");
      expect(result.followUpQuestions.join(" ")).not.toMatch(/What type of project is this/);
    });

    it("scores the confident detection instead of the false 80 with one critical missing", () => {
      expect(result.confidenceScore.score).toBe(97);
      expect(result.confidenceScore.level).toBe("Very High");
      expect(result.confidenceScore.missingCritical).toBe(0);
    });

    it("still asks the one genuinely open punch-list question (site access)", () => {
      expect(result.followUpQuestions).toEqual(
        expect.arrayContaining([expect.stringContaining("site access")])
      );
    });
  });

  // ── Punch-list questions (CodeRabbit #1371, 09:33 review) ─────────────
  describe("Punch-list follow-up questions accept answered fields.", () => {
    it("accepts a bullet list plus an explicit completeness statement (thread: completeness)", () => {
      const result = buildProjectIntake(
        "Final punch list:\n- Touch up paint: 2 hours\n- Repair drywall: 3 hours\nAll items listed"
      );
      expect(result.projectType).toBe("Punch List / Final Cleanup");
      expect(result.missingInformation.map((item) => item.field)).not.toContain("punch-list items");
      // Sourcing and site access are still genuinely open; exclusions too.
      expect(result.confidenceScore.score).toBe(86);
    });

    it("does not treat list numbering as a work quantity (thread: quantities)", () => {
      const result = buildProjectIntake("Final punch list: 1. Touch up paint. 2. Repair drywall.");
      expect(result.missingInformation.map((item) => item.field)).toContain("item quantities");
      expect(result.confidenceScore.score).toBe(78);
    });

    it("still accepts explicit counts and measurements as quantities (thread: quantities guard)", () => {
      const result = buildProjectIntake(
        "Final punch list: 1. Touch up paint: 2 hours. 2. Repair drywall: 3 hours."
      );
      expect(result.missingInformation.map((item) => item.field)).not.toContain("item quantities");
      expect(result.confidenceScore.score).toBe(86);
    });

    it("does not accept 'one' inside 'done' as a quantity word (thread: quantities guard)", () => {
      const result = buildProjectIntake(
        "Final punch list: 1. Touch up paint — already done. 2. Repair drywall."
      );
      expect(result.missingInformation.map((item) => item.field)).toContain("item quantities");
    });

    it("accepts contractor-supplied materials as answered sourcing (thread: sourcing)", () => {
      const result = buildProjectIntake(
        "Final punch list: 1. Touch up paint: 2 hours. 2. Repair drywall: 3 hours. All materials contractor-supplied."
      );
      expect(result.missingInformation.map((item) => item.field)).not.toContain("owner-supplied materials");
      expect(result.confidenceScore.score).toBe(94);
    });

    it("accepts 'No exclusions' as an answered exclusions field (thread: exclusions)", () => {
      const result = buildProjectIntake(
        "Final punch list: 1. Touch up paint: 2 hours. 2. Repair drywall: 3 hours. No exclusions."
      );
      expect(result.missingInformation.map((item) => item.field)).not.toContain("exclusions");
      expect(result.confidenceScore.score).toBe(89);
    });

    it("still accepts 'No work excluded' as an answered exclusions field (thread: exclusions guard)", () => {
      const result = buildProjectIntake(
        "Final punch list: 1. Touch up paint: 2 hours. 2. Repair drywall: 3 hours. No work excluded."
      );
      expect(result.missingInformation.map((item) => item.field)).not.toContain("exclusions");
    });
  });

  describe("A genuinely unrecognized scope still asks what type of project this is.", () => {
    const result = buildProjectIntake("asdf qwer zxcv");

    it("flags project type as the missing critical field", () => {
      expect(result.missingInformation.map((item) => item.field)).toContain("project type");
      expect(result.followUpQuestions.join(" ")).toMatch(/What type of project is this/);
    });
  });
});
