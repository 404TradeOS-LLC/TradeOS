/**
 * Athena talk-through workspace wiring (Dec 26, 2026): dictation/
 * composer turns replayed server-side, both dark flags enforced.
 * Synthetic Crowell proof: dump -> "Remove wallpaper entirely and
 * make it 800" -> confirm = 3 turns, $810 - $10 = $800, nothing sent.
 * The chat discount path must not bypass ESTIMATE_MANUAL_DISCOUNT_ENABLED.
 */
import { replayTalkthrough, type TalkthroughTurn } from "../modules/athena-talkthrough/wiring";
import { D2_LABEL } from "../modules/athena-talkthrough/session";

const DUMP =
  "Demo/cleanout only for John Crowell at 7927 S Sweetleaf St, Terre Haute, IN, $30/hr, owner provides dumpster: " +
  "contents/furniture cleanout all rooms to dumpster; upstairs carpet removal approx. 600 sq ft including pad and tack strip; " +
  "remove 2 toilets; remove half knee wall; kitchen countertops + sink removal; remove 2 upstairs bathroom vanities; " +
  "appliances pulled carefully for owner resale; protect downstairs flooring; final broom sweep / debris pass; wallpaper removal";

const CROWELL_TURNS: TalkthroughTurn[] = [
  { kind: "scope", text: DUMP },
  { kind: "adjust", text: "Remove wallpaper entirely and make it 800" },
  { kind: "confirm" },
];

const BOTH_ON = {
  ATHENA_TALKTHROUGH_ESTIMATE_ENABLED: "true",
  ESTIMATE_MANUAL_DISCOUNT_ENABLED: "true",
} as NodeJS.ProcessEnv;

describe("athena talk-through wiring: dark gates", () => {
  it("talkthrough flag OFF (default) -> 404, exact true only", () => {
    expect(replayTalkthrough(CROWELL_TURNS, {} as NodeJS.ProcessEnv))
      .toMatchObject({ ok: false, status: 404 });
    expect(replayTalkthrough(CROWELL_TURNS,
      { ATHENA_TALKTHROUGH_ESTIMATE_ENABLED: "1" } as NodeJS.ProcessEnv))
      .toMatchObject({ ok: false, status: 404 });
  });

  it("discount flag OFF: chat 'make it 800' refused, no bypass, total stays $810", () => {
    const result = replayTalkthrough(CROWELL_TURNS,
      { ATHENA_TALKTHROUGH_ESTIMATE_ENABLED: "true" } as NodeJS.ProcessEnv);
    if (!result.ok) throw new Error("expected ok replay");
    expect(result.flags.manualDiscountEnabled).toBe(false);
    expect(result.review.discountAmount).toBe(0);
    expect(result.review.total).toBe(810);
    expect(result.review.warnings.join(" ")).toContain("ESTIMATE_MANUAL_DISCOUNT_ENABLED");
    // Removal still applied; confirm hands off the honest $810 plan.
    expect(result.review.lines).toHaveLength(9);
    expect(result.writePlan).toMatchObject({ total: 810, discountAmount: 0, sent: false });
  });
});

describe("athena talk-through wiring: synthetic Crowell proof, both flags on", () => {
  it("3 turns: $810 - $10 = $800 write plan, nothing sent, wallpaper/ZIP absent", () => {
    const result = replayTalkthrough(CROWELL_TURNS, BOTH_ON);
    if (!result.ok) throw new Error("expected ok replay");
    expect(result.review.turnCount).toBe(3);
    expect(result.review.state).toBe("confirmed");
    expect(result.review.grossTotal).toBe(810);
    expect(result.review.discountAmount).toBe(10);
    expect(result.review.total).toBe(800);
    expect(result.review.sent).toBe(false);
    expect(result.writePlan).toMatchObject({
      total: 800, discountAmount: 10, manualStatedTotal: 800,
      handoff: "estimate-builder-write-plan", sendGate: "contractor-only", sent: false,
    });
    expect(result.writePlan!.lines).toHaveLength(9);
    const customerFacing = JSON.stringify({
      lines: result.writePlan!.lines,
      exclusions: result.writePlan!.exclusions,
      customerText: result.writePlan!.customerText,
    }).toLowerCase();
    expect(customerFacing).not.toContain("wallpaper");
    expect(customerFacing).not.toContain("47802"); // ZIP never guessed
    expect(result.review.warnings.join(" ")).toContain("ZIP not provided");
    expect(result.review.warnings.join(" ")).toContain(D2_LABEL); // verbatim
  });

  it("remove-entirely scrubs the term from surviving lines, keeps their work", () => {
    const dump = DUMP.replace(
      "protect downstairs flooring",
      "protect downstairs flooring from wallpaper dust",
    );
    const result = replayTalkthrough([
      { kind: "scope", text: dump },
      { kind: "adjust", text: "Remove wallpaper entirely" },
    ], BOTH_ON);
    if (!result.ok) throw new Error("expected ok replay");
    const protect = result.review.lines.find((l) => l.description.toLowerCase().includes("protect"));
    expect(protect).toBeDefined();
    expect(JSON.stringify(result.review.lines).toLowerCase()).not.toContain("wallpaper");
    expect(result.review.customerText.toLowerCase()).not.toContain("wallpaper");
    expect(result.review.exclusions).toEqual([]);
  });

  it("'send it to the customer' refused: send gate is contractor-only", () => {
    const result = replayTalkthrough([
      { kind: "scope", text: DUMP },
      { kind: "adjust", text: "Send it to the customer" },
      { kind: "confirm" },
    ], BOTH_ON);
    if (!result.ok) throw new Error("expected ok replay");
    expect(result.review.warnings.join(" ")).toContain("Nothing is sent from talk-through");
    expect(result.review.sent).toBe(false);
    expect(result.writePlan?.sent).toBe(false);
  });

  it("blockers answered in one chat utterance, then review", () => {
    const blocked = replayTalkthrough(
      [{ kind: "scope", text: "Demo only: remove 2 toilets; broom sweep" }], BOTH_ON);
    if (!blocked.ok) throw new Error("expected ok replay");
    expect(blocked.review.state).toBe("blockers");
    expect(blocked.review.blockers).toHaveLength(3);

    const answered = replayTalkthrough([
      { kind: "scope", text: "Demo only: remove 2 toilets; broom sweep" },
      { kind: "adjust", text: "For Synthetic Customer at 1 Example St, $30/hr" },
    ], BOTH_ON);
    if (!answered.ok) throw new Error("expected ok replay");
    expect(answered.review.state).toBe("review");
    expect(answered.review.turnCount).toBe(2);
  });

  it("turn sequence validated: scope first, one dump, confirm last", () => {
    expect(replayTalkthrough([{ kind: "adjust", text: "make it 800" }], BOTH_ON))
      .toMatchObject({ ok: false, status: 400 });
    expect(replayTalkthrough([
      { kind: "scope", text: DUMP }, { kind: "scope", text: DUMP },
    ], BOTH_ON)).toMatchObject({ ok: false, status: 400 });
    expect(replayTalkthrough([
      { kind: "scope", text: DUMP }, { kind: "confirm" },
      { kind: "adjust", text: "carpet 5 hours" },
    ], BOTH_ON)).toMatchObject({ ok: false, status: 400 });
  });

  it("no invented amounts: 'you pick the price' blocks confirm", () => {
    const result = replayTalkthrough([
      { kind: "scope", text: "Demo only for Synthetic Customer at 1 Example St, you pick the price: remove 2 toilets" },
      { kind: "confirm" },
    ], BOTH_ON);
    if (!result.ok) throw new Error("expected ok replay");
    expect(result.writePlan).toBeNull();
    expect(result.review.warnings.join(" ")).toContain("won't invent a price");
  });
});
