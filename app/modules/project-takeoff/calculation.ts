/**
 * S065 — project quantity-takeoff calculation contract (pure library).
 *
 * A takeoff line is contractor-entered dimensions/quantities only: no
 * plan-image/PDF parsing, AI measurement, or external takeoff service.
 * The server always recomputes the quantity from the entered inputs with
 * this module and stores inputs + formula + quantity together, so the
 * same inputs always produce the same quantity and the derivation stays
 * inspectable from the revision record. Client-supplied quantities and
 * formulas are never trusted.
 *
 * Measurement families and unit validity come from the assembly
 * measurement contract (`assemblies-database/measurement.ts`): a takeoff
 * measures area, linear, count, volume, or allowance — never time or
 * mass. Applying a line to an assembly goes through that module's
 * `deriveAssemblyQuantity`; nothing here prices anything.
 */
import { normalizeAssemblyCatalogUnit } from "../assemblies-database/catalog";
import {
  MAX_DECIMAL_12_4_QUANTITY,
  TAKEOFF_FAMILIES,
  familyForUnit,
  type MeasurementFamily,
} from "../assemblies-database/measurement";

export const TAKEOFF_METHODS = [
  "area_rect",
  "linear_run",
  "count",
  "volume_rect",
  "direct",
] as const;
export type TakeoffMethod = (typeof TAKEOFF_METHODS)[number];

/** Units a contractor may enter directly (subset of catalog units). */
export const TAKEOFF_DIRECT_UNITS = ["SF", "SQ", "SY", "LF", "EA", "CY", "LS"] as const;
export type TakeoffDirectUnit = (typeof TAKEOFF_DIRECT_UNITS)[number];

export interface TakeoffLineInput {
  /** Stable key within a revision; provenance sourceKeys embed it. */
  key: string;
  label: string;
  method: TakeoffMethod;
  /** Entered dimensions/quantities. Only the fields the method uses. */
  inputs: {
    lengthFt?: number;
    widthFt?: number;
    depthFt?: number;
    /** Repeat count for area/volume (e.g. identical rooms), default 1. */
    count?: number;
    /** Number of identical runs for linear_run, default 1. */
    runs?: number;
    /** Directly entered quantity for count/direct. */
    quantity?: number;
    /** Entered unit for direct. */
    unit?: string;
  };
  /** Optional installed-assembly mapping; required before estimate application. */
  assemblyId?: string | null;
  note?: string | null;
}

export interface CalculatedTakeoffLine {
  key: string;
  label: string;
  method: TakeoffMethod;
  inputs: TakeoffLineInput["inputs"];
  /** Human-inspectable derivation, e.g. "12 ft × 10 ft × 2 = 240 SF". */
  formula: string;
  quantity: number;
  unit: string;
  family: MeasurementFamily;
  assemblyId: string | null;
  note: string | null;
}

export type TakeoffCalculationResult =
  | { ok: true; line: CalculatedTakeoffLine }
  | { ok: false; reasons: string[] };

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10000) / 10000);
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function positive(
  reasons: string[],
  label: string,
  value: number | undefined,
): value is number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    reasons.push(`${label} must be a finite positive number`);
    return false;
  }
  return true;
}

function repeatCount(
  reasons: string[],
  label: string,
  value: number | undefined,
): number {
  if (value === undefined) return 1;
  if (!Number.isInteger(value) || value < 1 || value > 10000) {
    reasons.push(`${label} must be a whole number between 1 and 10000`);
    return 1;
  }
  return value;
}

/**
 * Calculate one takeoff line from its entered inputs. Deterministic:
 * identical inputs always produce the identical quantity and formula.
 * Fail-closed on missing/non-positive dimensions, unknown units,
 * time/mass units, lump sums other than exactly 1, and quantities that
 * round to zero or exceed the Decimal(12,4) range estimate lines use.
 */
export function calculateTakeoffLine(input: TakeoffLineInput): TakeoffCalculationResult {
  const reasons: string[] = [];
  if (!KEY_PATTERN.test(input.key ?? "")) {
    reasons.push("line key must be 1-64 letters, digits, dashes, or underscores");
  }
  if (!input.label?.trim() || input.label.trim().length > 200) {
    reasons.push("line label is required (max 200 characters)");
  }
  if (!(TAKEOFF_METHODS as readonly string[]).includes(input.method)) {
    reasons.push(`unknown takeoff method "${input.method}"`);
    return { ok: false, reasons };
  }

  const { inputs } = input;
  let quantity = NaN;
  let unit = "";
  let formula = "";

  switch (input.method) {
    case "area_rect": {
      const count = repeatCount(reasons, "count", inputs.count);
      if (positive(reasons, "lengthFt", inputs.lengthFt) && positive(reasons, "widthFt", inputs.widthFt)) {
        quantity = inputs.lengthFt * inputs.widthFt * count;
        unit = "SF";
        formula = `${fmt(inputs.lengthFt)} ft × ${fmt(inputs.widthFt)} ft${count > 1 ? ` × ${count}` : ""} = ${fmt(round4(quantity))} SF`;
      }
      break;
    }
    case "linear_run": {
      const runs = repeatCount(reasons, "runs", inputs.runs);
      if (positive(reasons, "lengthFt", inputs.lengthFt)) {
        quantity = inputs.lengthFt * runs;
        unit = "LF";
        formula = `${fmt(inputs.lengthFt)} ft${runs > 1 ? ` × ${runs} runs` : ""} = ${fmt(round4(quantity))} LF`;
      }
      break;
    }
    case "count": {
      if (positive(reasons, "quantity", inputs.quantity)) {
        quantity = inputs.quantity;
        unit = "EA";
        formula = `${fmt(inputs.quantity)} EA (entered count)`;
      }
      break;
    }
    case "volume_rect": {
      const count = repeatCount(reasons, "count", inputs.count);
      if (
        positive(reasons, "lengthFt", inputs.lengthFt) &&
        positive(reasons, "widthFt", inputs.widthFt) &&
        positive(reasons, "depthFt", inputs.depthFt)
      ) {
        const cubicFeet = inputs.lengthFt * inputs.widthFt * inputs.depthFt * count;
        quantity = cubicFeet / 27;
        unit = "CY";
        formula = `${fmt(inputs.lengthFt)} ft × ${fmt(inputs.widthFt)} ft × ${fmt(inputs.depthFt)} ft${count > 1 ? ` × ${count}` : ""} ÷ 27 = ${fmt(round4(quantity))} CY`;
      }
      break;
    }
    case "direct": {
      const normalized = inputs.unit ? normalizeAssemblyCatalogUnit(inputs.unit) : null;
      if (!normalized || !(TAKEOFF_DIRECT_UNITS as readonly string[]).includes(normalized)) {
        reasons.push(
          `direct unit "${inputs.unit ?? ""}" is not a takeoff unit (${TAKEOFF_DIRECT_UNITS.join(", ")})`,
        );
        break;
      }
      if (positive(reasons, "quantity", inputs.quantity)) {
        if (normalized === "LS" && inputs.quantity !== 1) {
          reasons.push("a lump-sum (LS) takeoff line must be exactly 1");
          break;
        }
        quantity = inputs.quantity;
        unit = normalized;
        formula = `${fmt(inputs.quantity)} ${normalized} (entered quantity)`;
      }
      break;
    }
  }

  if (reasons.length) return { ok: false, reasons };

  const normalizedUnit = normalizeAssemblyCatalogUnit(unit);
  if (!normalizedUnit) return { ok: false, reasons: [`calculated unit "${unit}" is not a catalog unit`] };
  const family = familyForUnit(normalizedUnit);
  if (!TAKEOFF_FAMILIES.includes(family)) {
    return { ok: false, reasons: [`takeoff unit ${unit} measures ${family}, which a takeoff never measures`] };
  }

  const rounded = round4(quantity);
  if (!Number.isFinite(rounded) || rounded <= 0 || rounded > MAX_DECIMAL_12_4_QUANTITY) {
    return {
      ok: false,
      reasons: [
        `calculated quantity ${rounded} ${unit} is outside the representable range (positive, maximum ${MAX_DECIMAL_12_4_QUANTITY})`,
      ],
    };
  }

  return {
    ok: true,
    line: {
      key: input.key,
      label: input.label.trim(),
      method: input.method,
      inputs: { ...inputs },
      formula,
      quantity: rounded,
      unit,
      family,
      assemblyId: input.assemblyId ?? null,
      note: input.note?.trim() ? input.note.trim() : null,
    },
  };
}

export type TakeoffRevisionCalculationResult =
  | { ok: true; lines: CalculatedTakeoffLine[] }
  | { ok: false; reasons: string[] };

/** Calculate a whole revision: 1-200 lines, unique keys, all-or-nothing. */
export function calculateTakeoffRevision(
  inputs: readonly TakeoffLineInput[],
): TakeoffRevisionCalculationResult {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    return { ok: false, reasons: ["a takeoff revision needs at least one line"] };
  }
  if (inputs.length > 200) {
    return { ok: false, reasons: ["a takeoff revision is limited to 200 lines"] };
  }
  const reasons: string[] = [];
  const seen = new Set<string>();
  const lines: CalculatedTakeoffLine[] = [];
  for (const input of inputs) {
    if (seen.has(input.key)) {
      reasons.push(`duplicate line key "${input.key}"`);
      continue;
    }
    seen.add(input.key);
    const result = calculateTakeoffLine(input);
    if (!result.ok) {
      reasons.push(...result.reasons.map((reason) => `line "${input.key}": ${reason}`));
    } else {
      lines.push(result.line);
    }
  }
  if (reasons.length) return { ok: false, reasons };
  return { ok: true, lines };
}

/**
 * Re-derive a stored revision's lines from their stored inputs and verify
 * the stored quantity/formula/unit still match. Application to an
 * estimate runs this first, so a drifted or tampered record can never
 * silently become an estimate quantity.
 */
export function verifyStoredTakeoffLines(
  stored: readonly CalculatedTakeoffLine[],
): TakeoffRevisionCalculationResult {
  const recalculated = calculateTakeoffRevision(
    stored.map((line) => ({
      key: line.key,
      label: line.label,
      method: line.method,
      inputs: line.inputs,
      assemblyId: line.assemblyId,
      note: line.note,
    })),
  );
  if (!recalculated.ok) return recalculated;
  const reasons: string[] = [];
  recalculated.lines.forEach((line, index) => {
    const original = stored[index];
    if (!original || original.quantity !== line.quantity || original.unit !== line.unit || original.formula !== line.formula) {
      reasons.push(
        `stored line "${line.key}" does not match its entered inputs (stored ${original?.quantity} ${original?.unit}, recalculated ${line.quantity} ${line.unit}); create a new revision instead of applying it`,
      );
    }
  });
  if (reasons.length) return { ok: false, reasons };
  return recalculated;
}

/** Provenance sourceKey for the estimate line a takeoff line creates. */
export function buildTakeoffSourceKey(takeoffId: string, revision: number, lineKey: string): string {
  return `takeoff:${takeoffId}:r${revision}:${lineKey}`;
}
