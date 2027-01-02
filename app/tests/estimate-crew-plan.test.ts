import fs from "node:fs";
import path from "node:path";
import {
  buildCrewPlanRecommendation,
  isCrewPlanEnabled,
  normalizeSavedCrewPlan,
  parseSavedCrewPlan,
} from "../modules/estimate-engine/crewPlan";

const condoLines = [
  { description: "Drywall + paint laundry", section: "Laundry", costType: "labor", quantity: 10, unitOfMeasure: "HR" },
  { description: "Prep and install tile", section: "Laundry", costType: "labor", quantity: 6, unitOfMeasure: "HR" },
  { description: "Install fixtures: vanity light, faucet, exhaust fan, mirror", section: "Half bath", costType: "labor", quantity: 2, unitOfMeasure: "HR" },
  { description: "Siding pressure wash", section: "Exterior", costType: "labor", quantity: 2, unitOfMeasure: "HR" },
  { description: "Fences + gate: clean and paint both sides", section: "Exterior", costType: "labor", quantity: 6, unitOfMeasure: "HR" },
  { description: "Deck clean + paint", section: "Exterior", costType: "labor", quantity: 5, unitOfMeasure: "HR" },
  { description: "Patio concrete: cut drainage channel, patch spalls, porch paint", section: "Exterior", costType: "labor", quantity: 9, unitOfMeasure: "HR" },
  { description: "Patch drywall and spray garage walls/ceiling", section: "Garage", costType: "labor", quantity: 13, unitOfMeasure: "HR" },
  { description: "Two overhead doors: roll paint + weather seal", section: "Garage", costType: "labor", quantity: 3, unitOfMeasure: "HR" },
  { description: "Tile material", section: "Laundry", costType: "material", quantity: 44, unitOfMeasure: "SF" },
];

describe("internal Crew Plan recommendation", () => {
  it("keeps skilled work with the lead and gives volume to the helper", () => {
    const rec = buildCrewPlanRecommendation(condoLines);
    const byDescription = new Map(rec.allocations.map((a) => [a.description, a]));
    expect(byDescription.get("Prep and install tile")?.helperHours).toBe(0);
    expect(byDescription.get("Drywall + paint laundry")?.helperHours).toBe(0);
    expect(byDescription.get("Patch drywall and spray garage walls/ceiling")?.helperHours).toBe(0);
    expect(byDescription.get("Siding pressure wash")?.helperHours).toBeGreaterThan(0);
    expect(byDescription.get("Fences + gate: clean and paint both sides")?.helperHours).toBeGreaterThan(0);
    expect(rec.totalLaborHours).toBe(56);
    expect(rec.leadHours + rec.helperHours).toBeCloseTo(rec.totalLaborHours, 1);
    expect(rec.recommendedHelpers).toBe(1);
    expect(rec.helperDays).toBeGreaterThan(0);
    expect(rec.elapsedDaysWithHelp).toBeLessThan(rec.elapsedDaysSolo);
    expect(rec.days.length).toBeGreaterThan(0);
  });

  it("recommends no helper for a small skilled-only job", () => {
    const rec = buildCrewPlanRecommendation([
      { description: "Install faucet", section: "Bath", costType: "labor", quantity: 2, unitOfMeasure: "HR" },
    ]);
    expect(rec.recommendedHelpers).toBe(0);
    expect(rec.helperDays).toBe(0);
    expect(rec.elapsedDaysWithHelp).toBe(rec.elapsedDaysSolo);
  });

  it("flags helper share above the guardrail without inventing a wage", () => {
    const rec = buildCrewPlanRecommendation([
      { description: "Pressure wash siding", section: "Exterior", costType: "labor", quantity: 30, unitOfMeasure: "HR" },
      { description: "Clean and paint fence", section: "Exterior", costType: "labor", quantity: 30, unitOfMeasure: "HR" },
    ]);
    expect(rec.helperSharePct).toBeGreaterThan(40);
    expect(rec.guardrail.status).not.toBe("ok");
    expect(JSON.stringify(rec)).not.toMatch(/\$\d|\bwage\b|hourly rate/i);
  });

  it("reports non-hourly labor lines as unmeasured instead of guessing hours", () => {
    const rec = buildCrewPlanRecommendation([
      { description: "Roofing labor", section: "Roof", costType: "labor", quantity: 12, unitOfMeasure: "SQ" },
    ]);
    expect(rec.totalLaborHours).toBe(0);
    expect(rec.unmeasuredLaborLines).toEqual(["Roofing labor"]);
  });

  it("flag is dark by default and exact-true only", () => {
    expect(isCrewPlanEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isCrewPlanEnabled({ ESTIMATE_CREW_PLAN_ENABLED: "1" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isCrewPlanEnabled({ ESTIMATE_CREW_PLAN_ENABLED: "true" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("validates contractor-edited saved plans", () => {
    const saved = normalizeSavedCrewPlan({
      helperCount: 1,
      helperDays: 3,
      notes: "Helper Days 1, 4, 5",
      allocations: [{ description: "Fence paint", section: "Exterior", leadHours: 2, helperHours: 4 }],
    });
    expect(saved?.helperCount).toBe(1);
    expect(parseSavedCrewPlan(saved)?.helperDays).toBe(3);
    expect(normalizeSavedCrewPlan({ helperCount: -1, helperDays: 1, allocations: [] })).toBeNull();
    expect(
      normalizeSavedCrewPlan({
        helperCount: 1,
        helperDays: 1,
        allocations: [{ description: "X", leadHours: Number.NaN, helperHours: 1 }],
      })
    ).toBeNull();
    expect(parseSavedCrewPlan(null)).toBeNull();
    expect(parseSavedCrewPlan("junk")).toBeNull();
  });

  it("never reaches customer-facing renderers (proposal, portal, documents/PDF, invoices)", () => {
    const root = path.resolve(__dirname, "..");
    const customerDirs = [
      "modules/proposals",
      "modules/proposal-generator",
      "modules/customer-portal",
      "modules/documents",
      "modules/invoices",
      "modules/portal-payments",
    ];
    for (const dir of customerDirs) {
      const abs = path.join(root, dir);
      if (!fs.existsSync(abs)) continue;
      for (const entry of fs.readdirSync(abs, { recursive: true }) as string[]) {
        if (!entry.endsWith(".ts")) continue;
        const source = fs.readFileSync(path.join(abs, entry), "utf8");
        expect({ dir, entry, leaked: /crewPlan|CrewPlan|internalCrewPlan/.test(source) }).toEqual({
          dir,
          entry,
          leaked: false,
        });
      }
    }
  });
});

describe("crew plan review regressions (PR #1841)", () => {
  it("elapsed days respect helper capacity", () => {
    const rec = buildCrewPlanRecommendation([
      { description: "Paint fence", section: "Exterior", costType: "labor", quantity: 40, unitOfMeasure: "HR" },
    ]);
    // 12 lead / 28 helper, 1 helper -> helper needs 4 days.
    expect(rec.elapsedDaysWithHelp).toBeGreaterThanOrEqual(4);
  });
  it("splits long allocations across 8h days", () => {
    const rec = buildCrewPlanRecommendation([
      { description: "Install tile", section: "Bath", costType: "labor", quantity: 24, unitOfMeasure: "HR" },
    ]);
    expect(rec.days).toHaveLength(3);
    for (const day of rec.days) expect(day.leadHours).toBeLessThanOrEqual(8);
  });
  it("plumbing stays with the lead even combined with demo", () => {
    const rec = buildCrewPlanRecommendation([
      { description: "Plumbing and demolition", section: "Bath", costType: "labor", quantity: 16, unitOfMeasure: "HR" },
    ]);
    expect(rec.allocations[0].helperHours).toBe(0);
  });
  it("zero-helper recommendation folds helper hours back to lead", () => {
    const rec = buildCrewPlanRecommendation([
      { description: "Pressure wash siding", section: "Exterior", costType: "labor", quantity: 4, unitOfMeasure: "HR" },
    ]);
    expect(rec.recommendedHelpers).toBe(0);
    expect(rec.helperHours).toBe(0);
    expect(rec.leadHours).toBe(4);
    expect(rec.days[0].leadHours).toBe(4);
  });
});
