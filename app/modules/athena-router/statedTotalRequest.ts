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

const GUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const GUID_PATTERN = new RegExp(`^${GUID}$`);
// $700 / $700.00 / $1,250.50 — no bare decimals, no ranges.
const AMOUNT = String.raw`\$(\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\d+(?:\.\d{2})?)`;

const HEADER = new RegExp(
  String.raw`^\s*(?:please\s+)?create\s+a\s+stated-total\s+estimate\s+for\s+(?:project\s+(${GUID})|this\s+project)\s+with\s+a\s+stated\s+total\s+of\s+${AMOUNT}\s*:\s*$`,
  "i",
);
// "1. Bathtub deep cleaning — $120" (separator optional: —, –, -, :)
const LINE = new RegExp(String.raw`^\s*(\d+)[.)]\s+(.+?)\s*(?:[—–:-]\s*)?${AMOUNT}\s*$`);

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

function parseAmount(raw: string): number {
  return Math.round(Number(raw.replace(/,/g, "")) * 100) / 100;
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
  const statedTotal = parseAmount(header[2] as string);
  if (!(statedTotal > 0)) return null;

  const lines: StatedTotalEstimateRequestLine[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const match = LINE.exec(rows[i] as string);
    if (!match) return null;
    const clauseIndex = Number(match[1]);
    // Sequential numbering from 1: a gap, repeat, or reorder is
    // ambiguity about which amount belongs to which clause.
    if (clauseIndex !== i) return null;
    const description = (match[2] as string).trim();
    // A semicolon or a second amount inside the description would make
    // the scope-clause alignment (and which amount is the line's)
    // ambiguous downstream; refuse rather than guess.
    if (!description || description.includes(";") || description.includes("$")) return null;
    const unitCost = parseAmount(match[3] as string);
    if (!(unitCost > 0)) return null;
    lines.push({ clauseIndex, description, quantity: 1, unitOfMeasure: "EA", unitCost });
  }
  if (lines.length === 0 || lines.length > 200) return null;

  // Variance ≠ $0 refuses pre-write (design §3); the service re-checks
  // before any write, so this is the same gate, not a weaker one.
  const sumCents = lines.reduce((total, line) => total + Math.round(line.unitCost * 100), 0);
  if (sumCents !== Math.round(statedTotal * 100)) return null;

  return {
    projectId,
    statedTotal: { amount: statedTotal, currency: "USD" },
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
