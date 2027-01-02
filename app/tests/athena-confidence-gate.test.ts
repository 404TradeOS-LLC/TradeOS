import { assessConfidence, isConfidenceGateEnabled, CONFIDENCE_GATE_FLAG } from "../modules/athena-talkthrough/confidenceGate";
import { TalkthroughSession } from "../modules/athena-talkthrough/session";

const jobs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `synthetic-${i}`, label: `Synthetic comparable ${i + 1}` }));
const evidence = (n: number) => ({
  comparableJobs: jobs(n),
  excludedJobs: [{ id: "synthetic-x", label: "Synthetic excluded", reason: "different trade" }],
  referenceFigure: 999,
  referenceRange: { low: 800, high: 1200 },
});
const dump = "For Synthetic Customer at 1 Test St, $30/hr, work: patch drywall (4 hours); make it 100";

describe("confidence gate", () => {
  it("dark by default, exact true only", () => {
    expect(isConfidenceGateEnabled({})).toBe(false);
    expect(isConfidenceGateEnabled({ [CONFIDENCE_GATE_FLAG]: "1" })).toBe(false);
    expect(isConfidenceGateEnabled({ [CONFIDENCE_GATE_FLAG]: "true" })).toBe(true);
  });
  it("thin (<5): reference-only D2, used/excluded shown, no confident range", () => {
    const a = assessConfidence(evidence(3), { ratePerHour: 30, statedTotal: 100 });
    expect(a.thinHistory).toBe(true);
    expect(a.label).toContain("unverified — reference data");
    expect(a.confidentRange).toBeNull();
    expect(a.jobsUsed).toHaveLength(3);
    expect(a.jobsExcluded[0].reason).toBe("different trade");
    expect(a.requiresContractorReview).toBe(true);
    expect(a.customerDraftEntry).toBe(false);
    expect(a.governing).toEqual({ ratePerHour: 30, statedTotal: 100 });
  });
  it("sufficient (>=5): no thin treatment, range allowed", () => {
    const a = assessConfidence(evidence(5), { ratePerHour: 30, statedTotal: null });
    expect(a.thinHistory).toBe(false);
    expect(a.label).toBeNull();
    expect(a.confidentRange).toEqual({ low: 800, high: 1200 });
  });
  it("session dark: gate null, behavior unchanged", () => {
    const s = new TalkthroughSession({ confidenceEvidence: evidence(2) }, { env: {}, manualDiscountEnabled: true });
    const r = s.scopeDump(dump);
    expect(r.confidenceGate).toBeNull();
    expect(r.total).toBe(100);
  });
  it("session lit thin: $30/stated govern, reference never in customer text or write plan", () => {
    const s = new TalkthroughSession(
      { confidenceEvidence: evidence(2) },
      { env: { [CONFIDENCE_GATE_FLAG]: "true" }, manualDiscountEnabled: true },
    );
    const r = s.scopeDump(dump);
    expect(r.confidenceGate?.thinHistory).toBe(true);
    expect(r.lines[0].ratePerHour).toBe(30);
    expect(r.total).toBe(100);
    expect(r.customerText).not.toContain("999");
    expect(r.customerText).not.toContain("reference");
    const done = s.confirm();
    expect(done.writePlan?.total).toBe(100);
    expect(JSON.stringify(done.writePlan)).not.toContain("999");
    expect(JSON.stringify(done.writePlan)).not.toContain("Synthetic comparable");
  });
});
