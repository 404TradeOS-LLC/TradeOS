/**
 * Athena talk-through (Dec 26, 2026): scope in -> estimate out fast.
 * Scripted Crowell conversation, synthetic data only. Turn-count is
 * asserted: 1 scope dump + 1 combined adjustment + 1 confirm = 3
 * contractor turns to a confirmed, footing $800 estimate. Nothing sent.
 */
import {
  TalkthroughSession, isTalkthroughEnabled, D2_LABEL,
} from "../modules/athena-talkthrough/session";

const CROWELL_DUMP =
  "Demo/cleanout only for John Crowell at 7927 S Sweetleaf St, Terre Haute, IN, $30/hr, owner provides dumpster: " +
  "contents/furniture cleanout all rooms to dumpster; upstairs carpet removal approx. 600 sq ft including pad and tack strip; " +
  "remove 2 toilets; remove half knee wall; kitchen countertops + sink removal; remove 2 upstairs bathroom vanities; " +
  "appliances pulled carefully for owner resale; protect downstairs flooring; final broom sweep / debris pass; wallpaper removal";

const DISCOUNT_ON = { manualDiscountEnabled: true };

describe("athena talk-through: Crowell end-to-end (synthetic)", () => {
  it("scope dump -> review in ONE turn, 27h/$810 after wallpaper removal, make it 800, confirm", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const review = s.scopeDump(CROWELL_DUMP);
    expect(review.state).toBe("review"); // no interrogation sequence
    expect(review.turnCount).toBe(1);
    expect(review.blockers).toEqual([]);
    expect(review.lines).toHaveLength(10); // incl. wallpaper, pre-removal
    expect(review.warnings.join(" ")).toContain(D2_LABEL); // suggested hours labelled

    const adjusted = s.adjust("Remove wallpaper entirely and make it 800");
    expect(adjusted.turnCount).toBe(2);
    expect(adjusted.lines).toHaveLength(9);
    expect(adjusted.lines.map((l) => l.hours)).toEqual([8, 4, 2, 2, 3, 3, 2, 1, 2]);
    expect(adjusted.totalHours).toBe(27);
    expect(adjusted.grossTotal).toBe(810);
    expect(adjusted.discountAmount).toBe(10);
    expect(adjusted.total).toBe(800);
    expect(adjusted.customerText.toLowerCase()).not.toContain("wallpaper");
    expect(adjusted.customerText).toContain("Discount — -$10.00");
    expect(adjusted.customerText).toContain("Total — $800.00");
    expect(adjusted.sent).toBe(false);

    const done = s.confirm();
    expect(done.turnCount).toBe(3); // dump + adjustment + confirm, asserted
    expect(done.state).toBe("confirmed");
    expect(done.writePlan).toMatchObject({ total: 800, discountAmount: 10, manualStatedTotal: 800, sent: false });
  });

  it("missing address/customer/rate = ONE blocker round listing all, then review", () => {
    const s = new TalkthroughSession();
    const blocked = s.scopeDump("Demo only: remove 2 toilets; broom sweep");
    expect(blocked.state).toBe("blockers");
    expect(blocked.blockers).toHaveLength(3); // asked together, never serially
    const review = s.answerBlockers({ customerName: "Synthetic Customer", address: "1 Example St", ratePerHour: 30 });
    expect(review.state).toBe("review");
    expect(review.turnCount).toBe(2);
  });

  it("defaults from history are labelled with provenance, no blocker asked", () => {
    const s = new TalkthroughSession({ ratePerHour: 30, rateProvenance: "history", customerName: "Synthetic Customer", address: "1 Example St" });
    const review = s.scopeDump("Demo only: remove 2 toilets; broom sweep");
    expect(review.state).toBe("review");
    expect(review.warnings.join(" ")).toContain("from your history");
  });

  it("refuses to invent a price", () => {
    const s = new TalkthroughSession({ customerName: "Synthetic Customer", address: "1 Example St" });
    const review = s.scopeDump("Demo only, you pick the price: remove 2 toilets");
    expect(review.warnings.join(" ")).toContain("won't invent a price");
    expect(s.confirm().writePlan).toBeNull();
  });

  it("over-discount / stated above gross refused, total unchanged", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    s.scopeDump(CROWELL_DUMP);
    const r = s.adjust("Remove wallpaper entirely and make it 900");
    expect(r.discountAmount).toBe(0);
    expect(r.total).toBe(810);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it("exclude keeps a visible exclusion; remove-entirely scrubs the term", () => {
    const s = new TalkthroughSession();
    s.scopeDump(CROWELL_DUMP);
    const excluded = s.adjust("Exclude wallpaper");
    expect(excluded.exclusions).toEqual(["Wallpaper"]);
    expect(excluded.customerText).toContain("Not included: Wallpaper.");
    const removed = s.adjust("Remove wallpaper entirely");
    expect(removed.exclusions).toEqual([]);
    expect(removed.customerText.toLowerCase()).not.toContain("wallpaper");
  });

  it("editing hours re-foots and surfaces stated-total variance honestly", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    s.scopeDump(CROWELL_DUMP);
    s.adjust("Remove wallpaper entirely and make it 800");
    const edited = s.adjust("carpet 5 hours");
    expect(edited.grossTotal).toBe(840);
    expect(edited.total).toBe(830); // discount held fixed at $10
    expect(edited.statedVariance).toBe(30);
    expect(edited.customerText).toContain("Total — $830.00");
  });

  // Dark-gate C1 (#1737): scope edits after a discount is set must
  // never store discount > gross or a negative total.
  it("C1: removing lines after 'make it' clamps discount to gross, labelled", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    s.scopeDump(CROWELL_DUMP);
    const discounted = s.adjust("Remove wallpaper entirely and make it 100");
    expect(discounted.discountAmount).toBe(710);
    const edited = s.adjust("Remove carpet entirely");
    expect(edited.grossTotal).toBe(690);
    expect(edited.discountAmount).toBe(690); // clamped, never > gross
    expect(edited.total).toBe(0); // never negative
    expect(edited.warnings.join(" ")).toContain("discount was reduced to $690.00");
    expect(edited.customerText).toContain("Total — $0.00");
    const done = s.confirm();
    expect(done.writePlan).toMatchObject({ total: 0, discountAmount: 690, sent: false });
  });

  it("C1: exclude / hours cut / rate cut after discount all clamp; re-derive clears", () => {
    for (const edit of ["Exclude carpet", "carpet 0 hours", "$1/hr"]) {
      const s = new TalkthroughSession({}, DISCOUNT_ON);
      s.scopeDump(CROWELL_DUMP);
      s.adjust("Remove wallpaper entirely and make it 100");
      const edited = s.adjust(edit);
      expect(edited.discountAmount).toBeLessThanOrEqual(edited.grossTotal);
      expect(edited.total).toBeGreaterThanOrEqual(0);
      expect(edited.warnings.join(" ")).toContain("discount was reduced");
    }
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    s.scopeDump(CROWELL_DUMP);
    s.adjust("Remove wallpaper entirely and make it 100");
    s.adjust("Remove carpet entirely");
    const rederived = s.adjust("make it 600");
    expect(rederived.discountAmount).toBe(90);
    expect(rederived.total).toBe(600);
    expect(rederived.warnings.join(" ")).not.toContain("discount was reduced");
  });

  it("contractor-stated hours are not labelled suggested", () => {
    const s = new TalkthroughSession({ customerName: "Synthetic Customer", address: "1 Example St", ratePerHour: 30 });
    const review = s.scopeDump("Demo only: remove 2 toilets (2 hours); broom sweep (2 hours)");
    expect(review.lines.every((l) => l.hoursProvenance === "contractor")).toBe(true);
    expect(review.warnings.join(" ")).not.toContain(D2_LABEL);
    expect(review.total).toBe(120);
  });

  it("pathological repetitions do not hang the bounded parsers (CodeQL ReDoS)", () => {
    const s = new TalkthroughSession({ customerName: "Synthetic Customer", address: "1 Example St", ratePerHour: 30 });
    const started = Date.now();
    // Shapes CodeQL flagged: long '0' runs, 'remove '/'take ' + space runs,
    // 'exclude a' + space runs, and a letter + space runs before hours.
    s.scopeDump(`Demo only: carpet ${"0".repeat(50_000)}; broom sweep`);
    s.adjust(`remove ${" ".repeat(50_000)}wallpaper`);
    s.adjust(`take ${"  ".repeat(25_000)}wallpaper`);
    s.adjust(`exclude a${" ".repeat(50_000)}`);
    s.adjust(`a${" ".repeat(50_000)}5`);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("flag defaults OFF, exact true only", () => {
    expect(isTalkthroughEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isTalkthroughEnabled({ ATHENA_TALKTHROUGH_ESTIMATE_ENABLED: "1" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isTalkthroughEnabled({ ATHENA_TALKTHROUGH_ESTIMATE_ENABLED: "true" } as NodeJS.ProcessEnv)).toBe(true);
  });
});

describe("athena talk-through: natural dictated dump (Dec 31 staging)", () => {
  it("comma/and dump with word-number rate parses to lines, not one $0 mega-line", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump(
      "For Demo Customer, 1 Example Street, thirty dollars an hour, remove the contents, pull the carpet and broom clean the whole place, make it 800 dollars",
    );
    expect(r.customerName).toBe("Demo Customer");
    expect(r.address).toBe("1 Example Street");
    expect(r.blockers).toEqual([]);
    expect(r.lines.length).toBeGreaterThanOrEqual(3);
    expect(r.lines.every((l) => l.ratePerHour === 30)).toBe(true);
    expect(r.grossTotal).toBeGreaterThan(0);
    expect(r.customerText).not.toContain("thirty dollars");
  });

  it("sentence dump with stated hours and total foots exactly", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump(
      "Cleanout for Demo Customer at 1 Example St. Rate is $30 an hour. Remove contents (8 hours), pull carpet (4 hours), broom clean (2 hours). Total should be $420.",
    );
    expect(r.customerName).toBe("Demo Customer");
    expect(r.address).toBe("1 Example St");
    expect(r.lines.map((l) => l.hours)).toEqual([8, 4, 2]);
    expect(r.total).toBe(420);
    expect(r.state).toBe("review");
  });

  it("comma dump without hours uses labelled suggestions at the stated rate", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump(
      "for Demo Customer at 1 Example St, $30/hr, demo the bathroom, remove vanity and toilet, patch drywall",
    );
    expect(r.customerName).toBe("Demo Customer");
    expect(r.lines.length).toBeGreaterThanOrEqual(3);
    expect(r.total).toBeGreaterThan(0);
    expect(r.warnings.join(" ")).toContain(D2_LABEL);
  });
});

describe("athena talk-through: review-finding regressions", () => {
  it("shared stated hours across 'and' are not doubled", () => {
    const s = new TalkthroughSession({ customerName: "Demo Customer", address: "1 Example St", ratePerHour: 30 }, DISCOUNT_ON);
    const r = s.scopeDump("remove sink and countertop (3 hours), broom clean (2 hours)");
    expect(r.totalHours).toBe(5);
    expect(r.total).toBe(150);
  });
  it("capitalized work after address is not consumed as city", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump("For Demo Customer at 1 Example St, Remove Carpet (4 hours), broom clean (2 hours), $30/hr");
    expect(r.address).toBe("1 Example St");
    expect(r.lines.map((l) => l.hours)).toEqual([4, 2]);
  });
  it("cleanout as work keeps its suggestion; zero hours preserved", () => {
    const s = new TalkthroughSession({ customerName: "Demo Customer", address: "1 Example St", ratePerHour: 30 }, DISCOUNT_ON);
    expect(s.scopeDump("Scope: cleanout garage; broom sweep").total).toBe(300);
    const z = new TalkthroughSession({ customerName: "Demo Customer", address: "1 Example St", ratePerHour: 30 }, DISCOUNT_ON);
    expect(z.scopeDump("remove contents (0 hours); broom clean (2 hours)").total).toBe(60);
  });
  it("lowercase customer and hundred rate parse; total hours is not money", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump("for john crowell, 1 Example St, one hundred thirty dollars an hour: remove contents (8 hours); broom clean (2 hours); total 10 hours");
    expect(r.customerName).toBe("John Crowell");
    expect(r.lines[0].ratePerHour).toBe(130);
    expect(r.discountAmount).toBe(0);
    expect(r.total).toBe(1300);
  });
});

describe("athena talk-through: CodeRabbit regressions", () => {
  it("hundred rates/hours, demo customer lowercase, comma-less address", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump("for demo customer, 1 Example St Terre Haute IN 47802, one hundred twenty dollars an hour: remove carpet (4 hours); broom clean (2 hours)");
    expect(r.customerName).toBe("Demo Customer");
    expect(r.address).toBe("1 Example St Terre Haute IN 47802");
    expect(r.lines[0].ratePerHour).toBe(120);
    expect(r.total).toBe(720);
  });
  it("quantity total is not money; fractional and short lines kept", () => {
    const s = new TalkthroughSession({ customerName: "Demo Customer", address: "1 Example St", ratePerHour: 30 }, DISCOUNT_ON);
    const r = s.scopeDump("remove carpet (4 hours), total 3 rooms");
    expect(r.discountAmount).toBe(0);
    const f = new TalkthroughSession({ customerName: "Demo Customer", address: "1 Example St", ratePerHour: 30 }, DISCOUNT_ON);
    const fr = f.scopeDump("Scope: dig (2 hours); remove sink two and a half hours; wipe half an hour");
    expect(fr.lines.map((l) => l.hours)).toEqual([2, 2.5, 0.5]);
    expect(fr.total).toBe(150);
  });
  it("stated total held until rate blocker answered", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    s.scopeDump("For Demo Customer at 1 Example St, remove carpet (4 hours), make it 100");
    const r = s.answerBlockers({ ratePerHour: 30 });
    expect(r.total).toBe(100);
    expect(r.state).toBe("review");
  });
});

describe("athena talk-through: dump gaps (diagnosis lane)", () => {
  it("rate forms, placeholder order, customer-is, labelled fields", () => {
    for (const rate of ["30/hr", "$30/hour", "30 bucks an hour", "$30 hourly"]) {
      const s = new TalkthroughSession({}, DISCOUNT_ON);
      const r = s.scopeDump(`Demo Customer, 1 Example St, ${rate}, remove carpet (4 hours), broom clean (2 hours)`);
      expect(r.customerName).toBe("Demo Customer");
      expect(r.total).toBe(180);
    }
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump("Customer: Demo Customer, Address: 1 Example St, Rate: $30/hr, Work: remove carpet (4 hours); broom clean (2 hours)");
    expect(r.customerName).toBe("Demo Customer");
    expect(r.total).toBe(180);
  });
  it("exclusions in dump are not charged; including/and traps stay one line", () => {
    const s = new TalkthroughSession({ customerName: "Demo Customer", address: "1 Example St", ratePerHour: 30 }, DISCOUNT_ON);
    const r = s.scopeDump("remove carpet, including pad and tack strip, wallpaper is not included, remove countertops and sink (3 hours)");
    expect(r.exclusions).toContain("Wallpaper");
    expect(r.lines.some((l) => /wallpaper/i.test(l.description))).toBe(false);
    expect(r.lines).toHaveLength(2);
  });
  it("time colon and no-suffix address", () => {
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump("For Demo Customer at 7927 S Sweetleaf, Terre Haute, $30/hr, start at 8:00, remove carpet (4 hours)");
    expect(r.address).toBe("7927 S Sweetleaf");
    expect(r.total).toBe(120);
  });
});

describe("athena talk-through: #1810 review regressions", () => {
  it("title-cased work, lowercase work after address, including+verb, customer furniture", () => {
    const d = { customerName: "Demo Customer", address: "1 Example St", ratePerHour: 30 };
    expect(new TalkthroughSession(d, DISCOUNT_ON).scopeDump("Scope: Remove Carpet; Broom Clean").total).toBe(180);
    const s = new TalkthroughSession({}, DISCOUNT_ON);
    const r = s.scopeDump("For Demo Customer at 1 Example St remove carpet in the bedrooms, $30/hr");
    expect(r.address).toBe("1 Example St");
    expect(r.total).toBe(120);
    const inc = new TalkthroughSession(d, DISCOUNT_ON).scopeDump("remove carpet including pad and paint the walls");
    expect(inc.lines).toHaveLength(2);
    const cust = new TalkthroughSession({}, DISCOUNT_ON).scopeDump("remove customer furniture, 1 Example St, $30/hr");
    expect(cust.customerName).toBeNull();
  });
});
