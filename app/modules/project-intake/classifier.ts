import { Trade } from "./types";

export interface ClassificationResult {
  trade: Trade | null;
  projectType: string;
  category: string;
}

/**
 * Scope intent for a multi-trade punch list / final cleanup (Dec 9, 2026
 * staging walkthrough): a scope that names punch-list work across several
 * trades is not one trade — crowning the keyword-count winner ("Bathroom
 * Remodel" on staging, "Painting" on current main for the same Crowell
 * scope) mislabels the job and, through the matcher, boosts that trade's
 * records so the cleaning and small-item candidates never surface. A
 * punch-list scope classifies with no single trade; the draft matches
 * each described item on its own instead (see structuredEstimator.ts).
 */
export const PUNCH_LIST_PROJECT_TYPE = "Punch List / Final Cleanup";

const PUNCH_LIST_SIGNALS = [
  "punch list",
  "punch-list",
  "final cleanup",
  "final clean-up",
  "detail cleaning",
  "final detail",
  "touch-up",
  "touch up",
];

/**
 * True when the scope reads as a multi-trade punch list: it carries a
 * punch-list signal and names work in at least two distinct trades. A
 * single-trade scope that happens to mention a touch-up ("touch up the
 * bathroom paint") stays single-trade — the multi-trade requirement is
 * what separates a punch list from one trade's finish work. A room name
 * is not a work activity: "bathroom" names where the painting happens,
 * not a second trade, so a trade counts only when the scope matches one
 * of its non-room keywords.
 */
export function isPunchListScope(scope: string): boolean {
  const normalized = scope.toLowerCase();
  if (!PUNCH_LIST_SIGNALS.some((signal) => normalized.includes(signal))) return false;
  const trades = new Set<Trade>();
  for (const rule of TRADE_RULES) {
    if (
      rule.keywords.some(
        (keyword) => !ROOM_ONLY_KEYWORDS.has(keyword) && normalized.includes(keyword)
      )
    ) {
      trades.add(rule.trade);
    }
  }
  return trades.size >= 2;
}

// Trade-rule keywords that name a room and no work: "bathroom", "kitchen",
// "garage" and their variants. "Kitchen remodel" and "bath remodel" are
// NOT in this set — they name work, so they still count.
const ROOM_ONLY_KEYWORDS = new Set([
  "bathroom",
  "master bath",
  "kitchen",
  "garage",
  "attached garage",
  "detached garage",
  "garage bay",
  "car garage",
]);

// Ordered by trade name only for readability — matching itself is score-based, not order-based,
// so overlapping vocabulary (e.g. "replace" appearing under multiple trades) can't cause an
// earlier rule to shadow a better-fitting later one.
const TRADE_RULES: Array<{ trade: Trade; keywords: string[] }> = [
  {
    trade: "Deck",
    keywords: [
      "deck", "decking", "ledger", "joist", "guard rail", "deck stairs",
      "pt deck", "treated deck", "composite deck", "cedar deck",
    ],
  },
  {
    trade: "Roofing",
    keywords: [
      "roof", "roofing", "shingle", "reroof", "re-roof", "tear off", "tear-off",
      "resheet", "re-sheet", "standing seam", "flashing", "ridge vent",
      "square of shingles", "architectural shingle",
    ],
  },
  {
    trade: "Bathroom Remodel",
    keywords: ["bathroom", "bath remodel", "shower", "bathtub", "vanity", "toilet", "master bath"],
  },
  {
    trade: "Kitchen Remodel",
    keywords: ["kitchen", "custom cabinet", "cabinet", "countertop", "backsplash", "kitchen remodel"],
  },
  {
    trade: "Whole Home Remodel",
    keywords: [
      "whole home remodel", "whole house remodel", "full home renovation",
      "entire home", "gut the house", "whole house reno",
    ],
  },
  {
    trade: "Fence",
    keywords: ["fence", "fencing", "privacy fence", "chain link", "picket fence", "fence gate"],
  },
  {
    trade: "Concrete",
    keywords: [
      "concrete", "slab", "patio pour", "driveway", "footing", "sidewalk",
      "pour a", "pour concrete", "flatwork", "stamped concrete",
    ],
  },
  {
    trade: "Tree Service",
    keywords: [
      "tree", "stump", "stump grind", "arborist", "maple", "oak tree", "pine tree",
      "remove tree", "trim tree", "brush hog",
    ],
  },
  {
    trade: "Excavation",
    keywords: ["excavate", "excavation", "grade the lot", "grading", "dig out", "brush hog", "clear the lot", "site grading"],
  },
  {
    trade: "Landscaping",
    keywords: [
      "landscap", "sod", "mulch", "retaining wall", "irrigation", "planting bed",
      "hardscape", "paver patio",
    ],
  },
  {
    trade: "Flooring",
    keywords: ["floor", "flooring", "hardwood floor", "lvp", "laminate floor", "carpet", "vinyl plank"],
  },
  {
    trade: "Painting",
    keywords: ["paint", "painting", "repaint", "interior paint", "exterior paint", "primer coat"],
  },
  {
    trade: "Drywall",
    keywords: ["drywall", "sheetrock", "gypsum board", "tape and mud", "drywall texture"],
  },
  {
    trade: "Electrical",
    keywords: ["electrical", "rewire", "circuit breaker", "panel upgrade", "outlet", "wiring", "electrician"],
  },
  {
    trade: "HVAC",
    keywords: ["hvac", "furnace", "heat pump", "mini split", "ductwork", "air conditioner", "ac unit", "boiler"],
  },
  {
    trade: "Plumbing",
    keywords: ["plumbing", "repipe", "water heater", "sewer line", "drain line", "supply line", "plumber"],
  },
  {
    trade: "Siding",
    keywords: [
      "siding", "hardie", "lp smartside", "vinyl siding", "fiber cement siding",
      "soffit", "fascia", "residing",
    ],
  },
  {
    trade: "Windows",
    keywords: ["window", "vinyl window", "replacement window", "window install"],
  },
  {
    trade: "Doors",
    keywords: ["entry door", "sliding door", "french door", "interior door", "exterior door", "door install"],
  },
  {
    trade: "Garage",
    keywords: ["garage", "attached garage", "detached garage", "garage bay", "car garage"],
  },
  {
    trade: "Pole Barn",
    keywords: ["pole barn", "metal barn", "pole building", "post frame building"],
  },
  {
    trade: "Addition",
    keywords: ["home addition", "room addition", "bump out", "add a room", "second story addition"],
  },
  {
    trade: "Demolition",
    keywords: ["demo", "demolition", "tear down", "haul away", "gut demo", "selective demo"],
  },
];

const TRADE_METADATA: Record<Trade, { projectType: string; category: string }> = {
  "Deck":               { projectType: "Outdoor Structure",             category: "Exterior Improvements" },
  "Roofing":            { projectType: "Roof Replacement / Repair",     category: "Exterior Improvements" },
  "Bathroom Remodel":   { projectType: "Interior Renovation",           category: "Interior Improvements" },
  "Kitchen Remodel":    { projectType: "Interior Renovation",           category: "Interior Improvements" },
  "Whole Home Remodel": { projectType: "Full-Property Renovation",      category: "Interior Improvements" },
  "Fence":              { projectType: "Site Enclosure",                category: "Site Work" },
  "Concrete":           { projectType: "Flatwork / Foundation",         category: "Site Work" },
  "Tree Service":       { projectType: "Tree Removal / Trimming",       category: "Site Work" },
  "Excavation":         { projectType: "Earthwork / Site Prep",         category: "Site Work" },
  "Landscaping":        { projectType: "Landscape Installation",        category: "Site Work" },
  "Flooring":           { projectType: "Flooring Installation",         category: "Interior Improvements" },
  "Painting":           { projectType: "Interior / Exterior Painting",  category: "Finish Work" },
  "Drywall":            { projectType: "Drywall Installation / Repair", category: "Interior Improvements" },
  "Electrical":         { projectType: "Electrical Installation / Repair", category: "Mechanical Systems" },
  "HVAC":               { projectType: "HVAC Installation / Repair",    category: "Mechanical Systems" },
  "Plumbing":           { projectType: "Plumbing Installation / Repair", category: "Mechanical Systems" },
  "Siding":             { projectType: "Siding Installation",           category: "Exterior Improvements" },
  "Windows":            { projectType: "Window Replacement",            category: "Exterior Improvements" },
  "Doors":              { projectType: "Door Replacement",              category: "Exterior Improvements" },
  "Garage":             { projectType: "Garage Construction",           category: "Outdoor Structure" },
  "Pole Barn":          { projectType: "Pole Barn Construction",        category: "Outdoor Structure" },
  "Addition":           { projectType: "Home Addition",                 category: "Structural Expansion" },
  "Demolition":         { projectType: "Selective Demo / Removal",      category: "Site Work" },
};

export function classifyScope(scope: string): ClassificationResult {
  const normalized = scope.toLowerCase();

  const scores = new Map<Trade, number>();
  for (const rule of TRADE_RULES) {
    const score = rule.keywords.reduce((count, keyword) => (normalized.includes(keyword) ? count + 1 : count), 0);
    if (score > 0) scores.set(rule.trade, score);
  }

  if (scores.size === 0) {
    return { trade: null, projectType: "General Contracting", category: "Uncategorized" };
  }

  // Multi-trade punch list / final cleanup: no single trade owns the job,
  // so no trade is crowned — the matcher must not boost one trade's
  // records over the rest (see isPunchListScope). The project type names
  // the intent instead; confidence is scored for the punch list itself
  // (see calculatePunchListConfidence), not for a trade that was never
  // identified.
  if (isPunchListScope(scope)) {
    return { trade: null, projectType: PUNCH_LIST_PROJECT_TYPE, category: "Finish Work" };
  }

  // Whole-scope winner: highest keyword count, earliest rule on ties
  // (the long-standing behavior — a single-trade scope resolves exactly
  // as before).
  let bestTrade: Trade | null = null;
  let bestScore = 0;
  for (const rule of TRADE_RULES) {
    const score = scores.get(rule.trade) ?? 0;
    if (score > bestScore) {
      bestScore = score;
      bestTrade = rule.trade;
    }
  }

  // Near-tie break by lead work (AM-003): when the count winner leads the
  // first-mentioned trade by at most one keyword hit, the scope's own
  // ordering decides. The lead item is the primary work; a later clause
  // describing a secondary repair must not outrank it on keyword count
  // alone. "Install new windows and repair roof flashing." counts
  // Roofing 2 ("roof", "flashing") over Windows 1 ("window"), but the
  // lead work is windows. A clear winner (margin > 1) still wins outright.
  const firstMentioned = firstMentionedTrade(scope);
  if (firstMentioned && bestTrade && firstMentioned !== bestTrade) {
    const firstScore = scores.get(firstMentioned) ?? 0;
    if (bestScore - firstScore <= 1) {
      return { trade: firstMentioned, ...TRADE_METADATA[firstMentioned] };
    }
  }

  if (!bestTrade) {
    return { trade: null, projectType: "General Contracting", category: "Uncategorized" };
  }

  return { trade: bestTrade, ...TRADE_METADATA[bestTrade] };
}

// Best-scoring trade in one text fragment, earliest rule on ties — the
// same scoring the whole-scope winner uses, applied per clause.
function bestTradeInText(normalized: string): Trade | null {
  let bestTrade: Trade | null = null;
  let bestScore = 0;
  for (const rule of TRADE_RULES) {
    const score = rule.keywords.reduce((count, keyword) => (normalized.includes(keyword) ? count + 1 : count), 0);
    if (score > bestScore) {
      bestScore = score;
      bestTrade = rule.trade;
    }
  }
  return bestTrade;
}

// Clause separators contractors type between punch-list items (see
// scopeItems.ts), plus the word "and" joining two described items.
// Multiword trade keywords that contain a separator ("tape and mud"
// contains "and") are masked before splitting and restored after, so the
// keyword still matches as one phrase in its clause — splitting on every
// "and" broke it into fragments that cannot match, and the lead work then
// read as the wrong trade (Codex P2, #1265).
// Mask character for the inner spaces of a protected keyword. It must be a
// word character ("_" is one; a control character is not), so that \band\b
// finds no word boundary around the "and" inside the masked keyword.
const CLAUSE_MASK = "_";
const KEYWORDS_WITH_SEPARATOR = TRADE_RULES.flatMap((rule) => rule.keywords).filter((keyword) =>
  /\band\b/i.test(keyword),
);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitScopeClauses(scope: string): string[] {
  let masked = scope;
  for (const keyword of KEYWORDS_WITH_SEPARATOR) {
    masked = masked.replace(
      new RegExp(escapeRegExp(keyword), "gi"),
      keyword.replace(/ /g, CLAUSE_MASK),
    );
  }
  return masked
    .split(/[;\n,]+|\band\b/i)
    .map((clause) => clause.trim().replaceAll(CLAUSE_MASK, " "))
    .filter((clause) => clause.length > 0);
}

function firstMentionedTrade(scope: string): Trade | null {
  for (const clause of splitScopeClauses(scope)) {
    const trade = bestTradeInText(clause.toLowerCase());
    if (trade) return trade;
  }
  return null;
}
