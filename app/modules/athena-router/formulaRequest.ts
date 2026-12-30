// Deterministic formula-registry request parsing for chat planner
// discovery (Lane 6, Dec 26 2026 — DARK). The formula tool
// (athena-tools/calculator/formula.tool.ts) was registered behind
// ATHENA_FORMULA_REGISTRY_ENABLED (default OFF) but not routed: no
// parser, so discovery offered no candidate and chat could never
// reach it even with the flag on. This mirrors assignRequest.ts /
// statedTotalRequest.ts: explicit identifiers only, never inferred,
// no model arithmetic, no expression evaluation.
//
// Grammar (the staging-proof harness prompts in
// scripts/beta-evidence/lib/formula-evidence-fixtures.mjs are the
// canonical examples):
//
//   Use the slab-yd3 formula (Slab volume in cubic yards). I confirm
//   these exact inputs: L = 10 ft, W = 12 ft, thickness_in = 4 in.
//   Calculate it ...
//   Calculate slab volume in cubic yards for my slab.   (ask-first)
//
// Rules, fail-closed throughout:
// - Exactly one of the 31 approved formulas must be named, by exact
//   id or exact title, with a calculate/compute/formula trigger.
//   Two named formulas, an unknown assignment key, a duplicate key,
//   a percent value, or a thousands-comma number all return null —
//   the request stays on the normal draft path, nothing is guessed.
// - inputsConfirmed is true ONLY with an explicit confirmation
//   phrase AND every required input present as name = number AND
//   every input carrying a unit that matches the definition's
//   declared unit (dark-gate D1, #1738: "L = 10 in" must never
//   confirm a feet formula — a confirmed value with wrong units
//   would feed estimating math as if verified). A missing,
//   mismatched, or unknown unit stays unconfirmed (ask-first),
//   never silently confirmed. Otherwise the tool's ask-first gate
//   returns needs_input and computes nothing (Billy's Dec 25
//   defaults: global flag, ask-first hard gate, chat summary only,
//   money same treatment).
// - Sizing asks (wire/beam/footing/pier/... size) parse as a
//   sizing_refusal so the kernel can answer with the registry
//   banner + D2 label and no value, instead of a model draft.
//   Routing alone never computes: while the global flag is off the
//   tool is undiscoverable and this parser changes nothing live.
import { FORMULA_DEFINITIONS } from "../formula-registry/definitions";

export type FormulaRequest =
  | {
      kind: "formula";
      formulaId: string;
      inputs: Record<string, number>;
      inputsConfirmed: boolean;
    }
  | { kind: "sizing_refusal"; subject: string };

const TRIGGER = /\b(?:calculate|compute|formula)\b/i;
const CONFIRMATION =
  /\bI confirm\b|\binputs confirmed\b|\bconfirm(?:ed)?\s+(?:these|the)\s+(?:exact\s+)?inputs\b/i;
// Protective/structural sizing subjects the registry must never size
// (banner: wire, beam, footing, pier, protective system).
const SIZING_SUBJECT =
  /\b(wire|conductor|breaker|beam|joist|rafter|header|footing|pier|post|column)\b[^.?!]{0,60}\bsize\b|\bsize\b[^.?!]{0,60}\b(wire|conductor|breaker|beam|joist|rafter|header|footing|pier|post|column)\b/i;
const ASSIGNMENT = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?)(%?)/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Whole-phrase unit aliases, applied after normalization. Deliberately
// small: an unlisted spelling stays unconfirmed (ask-first) rather
// than being guessed into a confirmation.
const UNIT_ALIASES: Record<string, string> = {
  foot: "ft",
  feet: "ft",
  inch: "in",
  inches: "in",
  "square foot": "sq ft",
  "square feet": "sq ft",
  "cubic foot": "cu ft",
  "cubic feet": "cu ft",
  hr: "hours",
  hrs: "hours",
  hour: "hours",
  dollar: "currency",
  dollars: "currency",
  usd: "currency",
  ratio: "decimal ratio",
};

function normalizeUnit(raw: string): string {
  const base = raw
    .toLowerCase()
    .replace(/\(.*$/, "") // parenthetical gloss: "(0.10 = 10%)", "(same unit as run)"
    .replace(/[-/]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s+(please|thanks|total)$/, "");
  return UNIT_ALIASES[base] ?? base;
}

/**
 * The unit phrase stated immediately after an assignment value, up to
 * the next comma/semicolon/sentence end/next assignment. Returns ""
 * when the next words are prose ("and", "calculate", ...) — that is a
 * missing unit, which never confirms.
 */
function statedUnitAfter(message: string, valueEnd: number): string {
  const rest = message.slice(valueEnd);
  const cut = rest.search(/[,;\n]|\.(?=\s|$)|\b[A-Za-z_][A-Za-z0-9_]*\s*=/);
  const segment = (cut === -1 ? rest : rest.slice(0, cut)).trim();
  if (!segment || /^(and|then|calculate|compute|formula|confirm|please)\b/i.test(segment)) {
    return "";
  }
  return normalizeUnit(segment);
}

function unitMatches(stated: string, declaredUnit: string): boolean {
  if (!stated) return false;
  const declared = normalizeUnit(declaredUnit);
  // Caller-defined dimensions ("input unit", "quantity unit",
  // "volume unit", and their per-package forms): the definition
  // cannot name the dimension, so any stated unit is the caller's
  // declaration — but a unit must be stated.
  if (/\b(input|quantity|volume) unit\b/.test(declared)) return true;
  return stated === declared;
}

/** Parses an explicit formula ask, or returns null (draft path). */
export function parseFormulaRequest(message: string): FormulaRequest | null {
  const sizing = SIZING_SUBJECT.exec(message);
  if (sizing && TRIGGER.test(message)) {
    return { kind: "sizing_refusal", subject: (sizing[1] ?? sizing[2]).toLowerCase() };
  }
  if (!TRIGGER.test(message)) return null;

  // Exact id or exact title; longest title first so e.g. "Slab volume
  // in cubic yards" cannot be shadowed by a shorter overlapping title.
  const matched = FORMULA_DEFINITIONS.filter((def) => {
    const byId = new RegExp(`\\b${escapeRegExp(def.id)}\\b`, "i").test(message);
    const byTitle = message.toLowerCase().includes(def.title.toLowerCase());
    return byId || byTitle;
  });
  if (matched.length !== 1) return null;
  const definition = matched[0];

  // Thousands commas ("cost = 1,000") would silently truncate to 1.
  if (/\d,\d/.test(message)) return null;

  const allowed = new Map(definition.inputs.map((i) => [i.name, i]));
  const inputs: Record<string, number> = {};
  let unitsOk = true;
  for (const match of message.matchAll(ASSIGNMENT)) {
    const [, key, raw, percent] = match;
    const declared = allowed.get(key);
    if (!declared || percent === "%" || key in inputs) return null;
    const value = Number(raw);
    if (!Number.isFinite(value)) return null;
    inputs[key] = value;
    const stated = statedUnitAfter(message, (match.index ?? 0) + match[0].length);
    if (!unitMatches(stated, declared.unit)) unitsOk = false;
  }

  const complete = definition.inputs.every((i) => i.name in inputs);
  return {
    kind: "formula",
    formulaId: definition.id,
    inputs,
    // D1: confirmation requires validated units on every input.
    inputsConfirmed: complete && unitsOk && CONFIRMATION.test(message),
  };
}

export function isFormulaRequest(message: string): boolean {
  return parseFormulaRequest(message) !== null;
}
