// Deterministic stated-total estimate request parsing for chat planner
// discovery (stated-total §10 / #1276: the create-stated-total-estimate
// tool was registered and governed but unreachable from chat — no parser,
// so discovery offered no candidate and the kernel denied the mutate
// request). Mirrors assignRequest.ts: explicit identifiers and amounts
// only, never inferred.
//
// Grammar (the contractor's own numbers are the §12 confirmation, per
// Billy's 2026-12-17 decision):
//
//   Create a stated-total estimate for project <guid> with a stated
//   total of $700:
//   1. Bathtub deep cleaning — $120
//   2. Window cleaning, 11 windows inside/out — $165
//   …
//
// "for this project" resolves only from the chat's selected scope.
// Every line is numbered sequentially from 1 and ends with its explicit
// amount; the amounts must sum to the stated total to the cent
// (variance ≠ $0 refuses here, pre-write, and again in the service).
// Anything that does not parse exactly returns null and the request
// stays on the existing denied mutate path — no total, line, or amount
// is ever invented, scaled, or plugged by this parser.
//
// Materials (design §4): v1 covers labor lines only. A line that says
// its amount includes contractor-supplied materials refuses here,
// before discovery, so material dollars are never silently persisted
// as labor (the service's includesMaterials refusal is the same gate
// for non-chat callers). Owner-/customer-supplied materials and
// explicit material exclusions are labor-only wording and still parse.

const GUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const GUID_PATTERN = new RegExp(`^${GUID}$`);
// $700 / $700.00 / $1,250.50 — no bare decimals, no ranges. Captured
// loosely here; parseAmountCents validates grouping and range exactly.
const AMOUNT = String.raw`\$([\d,]+(?:\.\d{2})?)`;

const HEADER = new RegExp(
  String.raw`^\s*(?:please\s+)?create\s+a\s+stated-total\s+estimate\s+for\s+(?:project\s+(${GUID})|this\s+project)\s+with\s+a\s+stated\s+total\s+of\s+${AMOUNT}\s*:\s*$`,
  "i",
);
// Line prefix only ("1. " / "2) "); the rest of the line is split
// manually below. A single regex over the whole line had overlapping
// whitespace matches (\s+ vs the description) that backtracked
// catastrophically on a line padded with thousands of spaces.
const LINE_PREFIX = /^(\d+)[.)][ \t]+/;

// Downstream storage limits (app/prisma/schema.prisma): the stated
// total is Decimal(14,2) and a line's unitCost (quantity 1) is
// Decimal(12,4). Amounts beyond those ranges cannot be stored, and
// amounts anywhere near float precision limits cannot retain exact
// cents, so both refuse here instead of overflowing downstream.
const MAX_STATED_TOTAL_CENTS = 99_999_999_999_999n; // $999,999,999,999.99
const MAX_LINE_CENTS = 9_999_999_999n; // $99,999,999.99

// The create-stated-total tool caps a line description at 500 chars
// (createStatedTotalEstimate.tool.ts). A longer description would
// discover here and then be rejected by the action engine, so it
// refuses pre-discovery instead; contractor text is never truncated
// to fit. (The tool's 20,000-char scopeText cap needs no mirror: the
// scope text is built from the message, and chat messages cap at
// 4,000 chars, so it cannot be reached from here.)
const MAX_DESCRIPTION_LENGTH = 500;

export interface StatedTotalEstimateRequestLine {
  clauseIndex: number;
  description: string;
  quantity: 1;
  unitOfMeasure: "EA";
  unitCost: number;
}

export interface StatedTotalEstimateRequest {
  projectId: string;
  statedTotal: { amount: number; currency: "USD" };
  scopeText: string;
  lines: StatedTotalEstimateRequestLine[];
}

/**
 * Exact integer cents for an amount string ("700", "1,250.50"), or
 * null when the grouping is malformed or the value exceeds maxCents.
 * String/BigInt arithmetic only — a float parse loses the cent (and
 * eventually overflows to Infinity) on very large amounts, which
 * would let a one-cent variance pass as $0.
 */
function parseAmountCents(raw: string, maxCents: bigint): bigint | null {
  const parts = raw.split(".");
  if (parts.length > 2) return null;
  const [integerPart, fractionPart] = parts;
  if (!integerPart || (fractionPart !== undefined && !/^\d{2}$/.test(fractionPart))) return null;
  let digits: string;
  if (integerPart.includes(",")) {
    const groups = integerPart.split(",");
    if (!/^\d{1,3}$/.test(groups[0] as string) || groups.slice(1).some((group) => !/^\d{3}$/.test(group))) return null;
    digits = groups.join("");
  } else {
    if (!/^\d+$/.test(integerPart)) return null;
    digits = integerPart;
  }
  const cents = BigInt(digits) * 100n + BigInt(fractionPart ?? "0");
  return cents > 0n && cents <= maxCents ? cents : null;
}

// Labor-only material wording, stripped before the inclusive check so
// it cannot trip it: owner-/customer-supplied materials are $0 by
// absence of material lines (design §4), and an explicit exclusion
// states the amount carries no materials at all.
const LABOR_ONLY_MATERIAL_PHRASES: readonly RegExp[] = [
  /\b(?:owner|customer|client)[-\s](?:supplied|provided)\s+materials?\b/gi,
  /\bmaterials?\s+(?:supplied|provided)\s+by\s+(?:the\s+)?(?:owner|customer|client)\b/gi,
  /\b(?:excluding|excludes?|without|no|not\s+including|does\s+not\s+include)\s+(?:contractor[-\s]supplied\s+|contractor\s+)?materials?\b/gi,
  /\bmaterials?\s+(?:excluded|not\s+included)\b/gi,
];

// Explicitly material-inclusive wording: the amount is said to carry
// contractor-supplied material dollars, which v1 does not cover.
const MATERIAL_INCLUSIVE_PHRASES: readonly RegExp[] = [
  /\bcontractor[-\s]supplied\s+materials?\b/i,
  /\bmaterials?\s*(?:and|&|\+)\s*labor\b/i,
  /\blabor\s*(?:and|&|\+)\s*materials?\b/i,
  /\b(?:including|includes?|incl\.|plus|with)\s+(?:contractor[-\s]supplied\s+|contractor\s+)?materials?\b/i,
  /\bmaterials?[-\s]included\b/i,
  /\bmaterials?\s+(?:supplied|provided)\s+by\s+(?:the\s+)?contractor\b/i,
  /\bmaterials?[-\s]inclusive\b/i,
  /\band\s+materials?(?:\s+(?:costs?|charges?|labor))?\s*$/i,
  /\b(?:supply|supplies|supplying|provide|provides|providing|furnish|furnishes|furnishing)\s+(?:the\s+|all\s+)?materials?\b/i,
  /\bmaterials?\s+(?:costs?|charges?)\b/i,
  /^\s*materials?\s*(?::|$)/i,
  /^\s*materials?\s+(?:costs?|charges?|allowance)\s*$/i,
];

function isMaterialInclusive(description: string): boolean {
  let rest = description;
  for (const phrase of LABOR_ONLY_MATERIAL_PHRASES) rest = rest.replace(phrase, " ");
  return MATERIAL_INCLUSIVE_PHRASES.some((phrase) => phrase.test(rest));
}

/** Parses an explicit stated-total estimate request, or null when it does not parse exactly. */
export function parseStatedTotalEstimateRequest(
  message: string,
  scopeProjectId?: string,
): StatedTotalEstimateRequest | null {
  const rows = message.split(/\r?\n/).filter((row) => row.trim().length > 0);
  if (rows.length < 2) return null;

  const header = HEADER.exec(rows[0] as string);
  if (!header) return null;
  const projectId = header[1] ?? scopeProjectId;
  if (!projectId || !GUID_PATTERN.test(projectId)) return null;
  const statedTotalCents = parseAmountCents(header[2] as string, MAX_STATED_TOTAL_CENTS);
  if (statedTotalCents === null) return null;

  const lines: StatedTotalEstimateRequestLine[] = [];
  let sumCents = 0n;
  for (let i = 1; i < rows.length; i += 1) {
    // Deterministic split, no whole-line regex: strip the numbered
    // prefix, then the amount is the final $-token. Indented lines
    // parse; arbitrarily padded lines cost linear time either way.
    const row = (rows[i] as string).trim();
    const prefix = LINE_PREFIX.exec(row);
    if (!prefix) return null;
    const clauseIndex = Number(prefix[1]);
    // Sequential numbering from 1: a gap, repeat, or reorder is
    // ambiguity about which amount belongs to which clause.
    if (clauseIndex !== i) return null;
    const rest = row.slice(prefix[0].length).trim();
    const amountStart = rest.lastIndexOf("$");
    if (amountStart < 0) return null;
    // An attached minus ("-$50") is a sign, not a separator: stripping
    // it below would silently flip a credit into a positive line that
    // still sums to the total. Negative lines are not this grammar, so
    // refuse. A spaced hyphen ("Painting labor - $50") and attached
    // en/em dashes remain separators. (The header total already
    // refuses "-$" — the header pattern requires whitespace before $.)
    if (amountStart > 0 && rest[amountStart - 1] === "-") return null;
    const unitCostCents = parseAmountCents(rest.slice(amountStart + 1), MAX_LINE_CENTS);
    if (unitCostCents === null) return null;
    // Description is everything before the amount, minus one optional
    // trailing separator ("—", "–", "-", ":").
    let description = rest.slice(0, amountStart).trim();
    if (/[—–:-]$/.test(description)) description = description.slice(0, -1).trim();
    // A semicolon or a second amount inside the description would make
    // the scope-clause alignment (and which amount is the line's)
    // ambiguous downstream; refuse rather than guess. An embedded
    // numbered marker ("A 2. B") is the same hazard: the downstream
    // scope-clause splitter starts a new clause at a mid-line marker,
    // so the supplied lines would no longer align 1:1 with clauses.
    if (!description || description.length > MAX_DESCRIPTION_LENGTH) return null;
    if (description.includes(";") || description.includes("$")) return null;
    if (/(?:^|\s)\d+[.)]\s/.test(description)) return null;
    // Material-inclusive amounts refuse before discovery (design §4):
    // v1 is labor-only, and persisting them would misclassify material
    // dollars as labor. The denied mutate path asks for clarification
    // instead of silently treating them as labor.
    if (isMaterialInclusive(description)) return null;
    sumCents += unitCostCents;
    lines.push({
      clauseIndex,
      description,
      quantity: 1,
      unitOfMeasure: "EA",
      unitCost: Number(unitCostCents) / 100,
    });
  }
  if (lines.length === 0 || lines.length > 200) return null;

  // Variance ≠ $0 refuses pre-write (design §3); the service re-checks
  // before any write, so this is the same gate, not a weaker one.
  if (sumCents !== statedTotalCents) return null;

  return {
    projectId,
    statedTotal: { amount: Number(statedTotalCents) / 100, currency: "USD" },
    // Numbered scope text built from the contractor's own descriptions,
    // so the service's clause parse aligns 1:1 with the supplied lines.
    scopeText: lines.map((line) => `${line.clauseIndex}. ${line.description}`).join("\n"),
    lines,
  };
}

/**
 * Header-shape check for the classifier: a stated-total request whose
 * line descriptions happen to contain a read-only phrase ("cost of …",
 * "my schedule …") must still classify as the mutation it is. This only
 * routes intent; discovery still requires the full exact parse above.
 */
export function isStatedTotalEstimateRequest(message: string): boolean {
  const firstRow = message.split(/\r?\n/).find((row) => row.trim().length > 0);
  return firstRow !== undefined && HEADER.test(firstRow);
}
