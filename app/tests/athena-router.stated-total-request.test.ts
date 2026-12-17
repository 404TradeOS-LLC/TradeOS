import { parseStatedTotalEstimateRequest } from "../modules/athena-router/statedTotalRequest";

const PROJECT = "33333333-3333-4333-8333-333333333333";

const FIXTURE = [
  `Create a stated-total estimate for project ${PROJECT} with a stated total of $700:`,
  "1. Bathtub deep cleaning — $120",
  "2. New flooring cleanup — $80",
  "3. Cabinet painting — $60",
  "4. Window cleaning, 11 windows inside/out — $165",
  "5. Paint touch-ups and caulking — $155",
  "6. Final detail cleaning — $80",
  "7. Garage door wall switch install — $40",
].join("\n");

describe("parseStatedTotalEstimateRequest", () => {
  it("parses the explicit fixture: project, total, numbered lines summing to the total", () => {
    const parsed = parseStatedTotalEstimateRequest(FIXTURE);
    expect(parsed).not.toBeNull();
    expect(parsed?.projectId).toBe(PROJECT);
    expect(parsed?.statedTotal).toEqual({ amount: 700, currency: "USD" });
    expect(parsed?.lines).toHaveLength(7);
    expect(parsed?.lines.map((line) => line.unitCost)).toEqual([120, 80, 60, 165, 155, 80, 40]);
    expect(parsed?.lines.map((line) => line.clauseIndex)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(parsed?.lines.every((line) => line.quantity === 1 && line.unitOfMeasure === "EA")).toBe(true);
    expect(parsed?.scopeText).toContain("1. Bathtub deep cleaning");
    expect(parsed?.scopeText).not.toContain("$700");
  });

  it("accepts cents and comma-grouped amounts", () => {
    const parsed = parseStatedTotalEstimateRequest(
      [
        `Create a stated-total estimate for project ${PROJECT} with a stated total of $1,250.50:`,
        "1. Demolition — $1,000.25",
        "2. Haul-off — $250.25",
      ].join("\n"),
    );
    expect(parsed?.statedTotal.amount).toBe(1250.5);
    expect(parsed?.lines.map((line) => line.unitCost)).toEqual([1000.25, 250.25]);
  });

  it("resolves 'this project' from the selected scope only", () => {
    const message = FIXTURE.replace(`project ${PROJECT}`, "this project");
    expect(parseStatedTotalEstimateRequest(message, PROJECT)?.projectId).toBe(PROJECT);
    expect(parseStatedTotalEstimateRequest(message)).toBeNull();
    expect(parseStatedTotalEstimateRequest(message, "not-a-guid")).toBeNull();
  });

  it("refuses variance: lines that do not sum to the stated total parse to null", () => {
    expect(parseStatedTotalEstimateRequest(FIXTURE.replace("$155", "$80"))).toBeNull();
    expect(parseStatedTotalEstimateRequest(FIXTURE.replace("$700", "$705"))).toBeNull();
  });

  it("refuses ambiguous or missing pieces instead of inventing them", () => {
    // No explicit project and no scope.
    expect(parseStatedTotalEstimateRequest(FIXTURE.replace(`project ${PROJECT}`, "the Crowell condo"))).toBeNull();
    // No stated total.
    expect(parseStatedTotalEstimateRequest(FIXTURE.replace(" with a stated total of $700", ""))).toBeNull();
    // A line without an amount.
    expect(parseStatedTotalEstimateRequest(FIXTURE.replace(" — $155", ""))).toBeNull();
    // Non-sequential numbering.
    expect(parseStatedTotalEstimateRequest(FIXTURE.replace("5. Paint", "6. Paint"))).toBeNull();
    // Trailing instruction smuggled after the lines.
    expect(parseStatedTotalEstimateRequest(`${FIXTURE}\nAnd send it to the customer`)).toBeNull();
    // Zero / negative amounts.
    expect(parseStatedTotalEstimateRequest(FIXTURE.replace("$40", "$0").replace("$700", "$660"))).toBeNull();
    // Free-form prose is not this grammar.
    expect(parseStatedTotalEstimateRequest("Create an estimate for the punch list, total labor $700")).toBeNull();
  });
});
