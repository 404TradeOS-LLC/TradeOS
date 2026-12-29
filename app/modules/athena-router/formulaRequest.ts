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
//   phrase AND every required input present as name = number.
//   Otherwise the tool's ask-first gate returns needs_input and
//   computes nothing (Billy's Dec 25 defaults: global flag,
//   ask-first hard gate, chat summary only, money same treatment).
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

  const allowed = new Set(definition.inputs.map((i) => i.name));
  const inputs: Record<string, number> = {};
  for (const match of message.matchAll(ASSIGNMENT)) {
    const [, key, raw, percent] = match;
    if (!allowed.has(key) || percent === "%" || key in inputs) return null;
    const value = Number(raw);
    if (!Number.isFinite(value)) return null;
    inputs[key] = value;
  }

  const complete = definition.inputs.every((i) => i.name in inputs);
  return {
    kind: "formula",
    formulaId: definition.id,
    inputs,
    inputsConfirmed: complete && CONFIRMATION.test(message),
  };
}

export function isFormulaRequest(message: string): boolean {
  return parseFormulaRequest(message) !== null;
}
