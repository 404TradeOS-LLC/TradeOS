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

  it("refuses material-inclusive lines instead of persisting them as labor (design §4)", () => {
    const oneLine = (description: string) =>
      [
        `Create a stated-total estimate for project ${PROJECT} with a stated total of $100:`,
        `1. ${description} — $100`,
      ].join("\n");
    // Explicitly material-inclusive amounts are out of scope for v1.
    expect(parseStatedTotalEstimateRequest(oneLine("Materials and labor"))).toBeNull();
    expect(parseStatedTotalEstimateRequest(oneLine("Labor and materials"))).toBeNull();
    expect(parseStatedTotalEstimateRequest(oneLine("Paint including contractor-supplied materials"))).toBeNull();
    expect(parseStatedTotalEstimateRequest(oneLine("Paint, materials included"))).toBeNull();
    expect(parseStatedTotalEstimateRequest(oneLine("Materials"))).toBeNull();
    expect(parseStatedTotalEstimateRequest(oneLine("Paint and materials"))).toBeNull();
    // Labor-only material wording still parses: owner-supplied
    // materials are $0 by absence of material lines, and an explicit
    // exclusion states the amount carries no materials.
    expect(parseStatedTotalEstimateRequest(oneLine("Install owner-supplied materials"))).not.toBeNull();
    expect(parseStatedTotalEstimateRequest(oneLine("Painting labor, owner-supplied materials and labor"))).not.toBeNull();
    expect(parseStatedTotalEstimateRequest(oneLine("Painting labor excluding materials"))).not.toBeNull();
    expect(parseStatedTotalEstimateRequest(oneLine("Remove materials and debris"))).not.toBeNull();
  });

  it("parses indented and heavily padded lines without regex backtracking", () => {
    // Regression: the old whole-line regex partitioned thousands of
    // spaces between \s+ and the description and took ~18s on a
    // padded line with no amount. The deterministic split returns
    // promptly either way; the assertion is the parse result, not a
    // wall-clock threshold (a backtracking regression would hang the
    // suite rather than pass it).
    const padded = [
      `Create a stated-total estimate for project ${PROJECT} with a stated total of $100:`,
      `1.${" ".repeat(3000)}Painting labor — $100`,
    ].join("\n");
    expect(parseStatedTotalEstimateRequest(padded)?.lines[0]?.description).toBe("Painting labor");
    const paddedNoAmount = [
      `Create a stated-total estimate for project ${PROJECT} with a stated total of $100:`,
      `1.${" ".repeat(3000)}Painting labor`,
    ].join("\n");
    expect(parseStatedTotalEstimateRequest(paddedNoAmount)).toBeNull();
    const indented = FIXTURE.replace("1. Bathtub", "    1. Bathtub").replace("2. New", "\t2. New");
    expect(parseStatedTotalEstimateRequest(indented)?.lines).toHaveLength(7);
  });

  it("rejects amounts that cannot retain exact cents or exceed downstream storage", () => {
    const oneLine = (total: string, amount: string) =>
      [
        `Create a stated-total estimate for project ${PROJECT} with a stated total of $${total}:`,
        `1. Painting labor — $${amount}`,
      ].join("\n");
    // A one-cent variance at float-precision limits is still variance.
    expect(parseStatedTotalEstimateRequest(oneLine("90071992547409.93", "90071992547409.94"))).toBeNull();
    // Overflow-range amounts refuse instead of becoming Infinity.
    expect(parseStatedTotalEstimateRequest(oneLine("9".repeat(310), "9".repeat(310)))).toBeNull();
    // Beyond Decimal(12,4) unitCost storage, even when total matches.
    expect(parseStatedTotalEstimateRequest(oneLine("100,000,000.00", "100,000,000.00"))).toBeNull();
    // Malformed comma grouping is not an amount.
    expect(parseStatedTotalEstimateRequest(oneLine("1,00.00", "1,00.00"))).toBeNull();
    // The largest storable line amount still parses exactly.
    const maxLine = parseStatedTotalEstimateRequest(oneLine("99,999,999.99", "99,999,999.99"));
    expect(maxLine?.statedTotal.amount).toBe(99999999.99);
    expect(maxLine?.lines[0]?.unitCost).toBe(99999999.99);
  });

  it("refuses a description containing an embedded numbered marker", () => {
    // The downstream scope-clause splitter starts a new clause at a
    // mid-line marker, so "A 2. B" would misalign clause provenance.
    const embedded = [
      `Create a stated-total estimate for project ${PROJECT} with a stated total of $100:`,
      "1. A 2. B — $50",
      "2. C — $50",
    ].join("\n");
    expect(parseStatedTotalEstimateRequest(embedded)).toBeNull();
    // Quantities and decimals are not markers.
    const quantities = [
      `Create a stated-total estimate for project ${PROJECT} with a stated total of $100:`,
      "1. Window cleaning, 11 windows inside/out — $60",
      "2. Touch-ups, 2.5 hours — $40",
    ].join("\n");
    expect(parseStatedTotalEstimateRequest(quantities)?.lines).toHaveLength(2);
  });

  it("refuses an attached minus sign instead of silently dropping it", () => {
    // "-$50" is a signed amount, not a separator: parsing it as +$50
    // would flip a credit into a charge and still sum to the total.
    // Negative lines are not this grammar, so refuse pre-discovery.
    const credit = [
      `Create a stated-total estimate for project ${PROJECT} with a stated total of $200:`,
      "1. Credit for cleanup -$50",
      "2. Painting labor — $150",
    ].join("\n");
    expect(parseStatedTotalEstimateRequest(credit)).toBeNull();
    // Attached minus with no space before it refuses the same way.
    expect(parseStatedTotalEstimateRequest(credit.replace("cleanup -$50", "cleanup-$50"))).toBeNull();
    // A spaced hyphen is the documented separator and stays valid, as
    // do attached en/em-dash separators (dashes, not minus signs).
    const spacedHyphen = [
      `Create a stated-total estimate for project ${PROJECT} with a stated total of $200:`,
      "1. Painting labor - $50",
      "2. Cleanup - $150",
    ].join("\n");
    expect(parseStatedTotalEstimateRequest(spacedHyphen)?.lines.map((line) => line.unitCost)).toEqual([50, 150]);
    const attachedDashes = [
      `Create a stated-total estimate for project ${PROJECT} with a stated total of $200:`,
      "1. Painting labor —$50",
      "2. Cleanup –$150",
    ].join("\n");
    expect(parseStatedTotalEstimateRequest(attachedDashes)?.lines.map((line) => line.unitCost)).toEqual([50, 150]);
    // The header total refuses an attached minus the same way.
    const negativeTotal = [
      `Create a stated-total estimate for project ${PROJECT} with a stated total of -$200:`,
      "1. Painting labor — $200",
    ].join("\n");
    expect(parseStatedTotalEstimateRequest(negativeTotal)).toBeNull();
  });

  it("refuses a description over the tool's 500-char limit instead of discovering then failing", () => {
    // The create-stated-total tool caps line descriptions at 500 chars;
    // a longer one would discover here and be rejected by the action
    // engine. Refuse pre-discovery; never truncate contractor text.
    const oneLine = (description: string) =>
      [
        `Create a stated-total estimate for project ${PROJECT} with a stated total of $100:`,
        `1. ${description} — $100`,
      ].join("\n");
    expect(parseStatedTotalEstimateRequest(oneLine("A".repeat(501)))).toBeNull();
    const atLimit = parseStatedTotalEstimateRequest(oneLine("A".repeat(500)));
    expect(atLimit?.lines[0]?.description).toHaveLength(500);
  });
});
