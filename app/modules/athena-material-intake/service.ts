import { scoreNameMatch } from "../ai-estimate-assist/nameMatching";
import { SUPPLIER_PRICES_47802 } from "../costbook/supplierPrices47802";
import type { SupplierPriceObservation } from "../costbook/supplierPrices47802";
import type {
  DraftMaterialLine,
  DraftMaterialList,
  ExtractedMaterialItem,
  MaterialIntakeExtraction,
} from "./types";

/** AIE-003 D1: supplier material prices are current for 90 days. */
export const MATERIAL_PRICE_CURRENT_DAYS = 90;
export const DEFAULT_WASTE_PCT = 10;
export const LOW_CONFIDENCE_THRESHOLD = 0.7;
/** Same acceptance bar the estimate-assist name matcher uses. */
export const MIN_COSTBOOK_MATCH_SCORE = 75;

export const STALE_LABEL = "stale price — confirm before quoting";
export const UNVERIFIED_LABEL = "unverified — reference data, confirm before quoting";
export const UNMATCHED_LABEL = "no Costbook match — unpriced, needs manual pricing";
export const SPEC_CONFLICT_LABEL =
  "specification conflict — no compatible Costbook match, unpriced, needs manual pricing";
export const LOW_CONFIDENCE_LABEL = "low extraction confidence — verify quantity";

function ageDays(observedAt: string, now: Date): number {
  const observed = new Date(`${observedAt}T00:00:00Z`).getTime();
  return Math.floor((now.getTime() - observed) / 86_400_000);
}

/**
 * Specification tokens stated in a material name, grouped by kind: grade
 * numbers ("#53"), measurements by unit ("9 ft", "1-1/2\""), and dimension
 * tuples ("8x8x16"). Token-overlap name scoring alone can price the wrong
 * variant — "#57 Crushed Limestone" overlaps the stocked #53, and 9-foot SPF
 * overlaps the 8-foot product — so a candidate is only accepted when every
 * specification the extraction states is confirmed by the candidate: a
 * stated grade/measurement the candidate contradicts (disjoint values) or
 * does not state at all (unresolved variant) rejects the candidate, leaving
 * the line unpriced for manual pricing instead of silently mispriced.
 */
interface MaterialSpecs {
  /** Group key ("grade", a canonical unit, or "tuple") -> normalized values. */
  groups: Map<string, Set<string>>;
  /** Individual dimension-tuple components, e.g. {8, 16} for "8x8x16". */
  tupleComponents: Set<string>;
}

const SPEC_NUMBER = String.raw`\d+\s*-\s*\d+\/\d+|\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?`;

const SPEC_UNIT_ALIASES: Record<string, string> = {
  ft: "ft",
  foot: "ft",
  feet: "ft",
  "'": "ft",
  in: "in",
  inch: "in",
  inches: "in",
  '"': "in",
  ga: "gauge",
  gauge: "gauge",
  lb: "lb",
  lbs: "lb",
  gal: "gal",
  gallon: "gal",
  gallons: "gal",
  yr: "year",
  year: "year",
  years: "year",
};

function specNumberValue(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  const mixed = text.match(/^(\d+)[ -](\d+)\/(\d+)$/);
  const fraction = text.match(/^(\d+)\/(\d+)$/);
  const value = mixed
    ? Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3])
    : fraction
      ? Number(fraction[1]) / Number(fraction[2])
      : Number(text);
  // Round away binary residue so "1-1/2" and "1.5" key identically.
  return String(Math.round(value * 1_000_000) / 1_000_000);
}

function parseMaterialSpecs(name: string): MaterialSpecs {
  const groups = new Map<string, Set<string>>();
  const tupleComponents = new Set<string>();
  const add = (group: string, value: string) => {
    const values = groups.get(group) ?? new Set<string>();
    values.add(value);
    groups.set(group, values);
  };

  for (const match of name.matchAll(/#\s*(\d+(?:\.\d+)?)/g)) {
    add("grade", specNumberValue(match[1]));
  }

  const tuplePattern = new RegExp(
    String.raw`(?:${SPEC_NUMBER})(?:\s*x\s*(?:${SPEC_NUMBER}))+`,
    "gi",
  );
  for (const match of name.matchAll(tuplePattern)) {
    const components = match[0].split(/\s*x\s*/i).map(specNumberValue);
    add("tuple", components.join("x"));
    for (const component of components) tupleComponents.add(component);
  }

  const measurementPattern = new RegExp(
    String.raw`(${SPEC_NUMBER})\s*-?\s*(ft|foot|feet|in|inch|inches|gauge|ga|lbs?|gallons?|gal|years?|yr|psi|mil|mm|cm|oz|amps?|volts?|watts?)\b|(${SPEC_NUMBER})\s*(["'])`,
    "gi",
  );
  for (const match of name.matchAll(measurementPattern)) {
    const rawUnit = (match[2] ?? match[4]).toLowerCase();
    add(SPEC_UNIT_ALIASES[rawUnit] ?? rawUnit, specNumberValue(match[1] ?? match[3]));
  }

  return { groups, tupleComponents };
}

function specsCompatible(requested: MaterialSpecs, candidate: MaterialSpecs): boolean {
  for (const [group, requestedValues] of requested.groups) {
    const candidateValues = candidate.groups.get(group);
    if (!candidateValues || candidateValues.size === 0) {
      // A dimension tuple is only checked for contradiction: the same size
      // is often written as separate measurements ("2 in. x 4 in. x 8 ft.").
      if (group === "tuple") continue;
      // A stated measurement is resolved if the candidate's dimension tuple
      // carries the value ("8\" CMU" against "(8x8x16)").
      if (
        group !== "grade" &&
        [...requestedValues].every((value) => candidate.tupleComponents.has(value))
      ) {
        continue;
      }
      return false;
    }
    if (![...requestedValues].some((value) => candidateValues.has(value))) return false;
  }
  return true;
}

function bestCostbookMatch(
  description: string,
  observations: readonly SupplierPriceObservation[],
): { match: SupplierPriceObservation | null; specConflict: boolean } {
  const requestedSpecs = parseMaterialSpecs(description);
  let best: SupplierPriceObservation | null = null;
  let bestScore = 0;
  let specConflict = false;
  for (const observation of observations) {
    const score = Math.max(
      scoreNameMatch(description, observation.materialName),
      scoreNameMatch(description, observation.productName),
    );
    if (score < MIN_COSTBOOK_MATCH_SCORE) continue;
    const candidateSpecs = parseMaterialSpecs(
      `${observation.materialName} ${observation.productName}`,
    );
    if (!specsCompatible(requestedSpecs, candidateSpecs)) {
      specConflict = true;
      continue;
    }
    if (score > bestScore) {
      best = observation;
      bestScore = score;
    }
  }
  return { match: best, specConflict: best === null && specConflict };
}

function draftLine(
  item: ExtractedMaterialItem,
  observations: readonly SupplierPriceObservation[],
  now: Date,
): DraftMaterialLine {
  const wastePct = item.wastePct ?? DEFAULT_WASTE_PCT;
  // Epsilon guard: 100 * 1.10 is 110.00000000000001 in binary floating
  // point, and a bare Math.ceil would bill a phantom 111th purchase unit.
  const quantityWithWaste = Math.ceil(item.quantity * (1 + wastePct / 100) - 1e-9);
  const labels: string[] = [];
  if (item.confidence < LOW_CONFIDENCE_THRESHOLD) labels.push(LOW_CONFIDENCE_LABEL);

  const { match, specConflict } = bestCostbookMatch(item.description, observations);
  if (!match) {
    labels.push(UNMATCHED_LABEL);
    if (specConflict) labels.push(SPEC_CONFLICT_LABEL);
    return {
      description: item.description,
      quantity: item.quantity,
      unit: item.unit,
      wastePct,
      quantityWithWaste,
      priceState: "unmatched",
      unitPrice: null,
      priceUnit: null,
      lineTotal: null,
      costbookTrace: null,
      labels,
    };
  }

  const age = ageDays(match.observedAt, now);
  const stale = age > MATERIAL_PRICE_CURRENT_DAYS;
  if (stale) labels.push(STALE_LABEL, UNVERIFIED_LABEL);

  return {
    description: item.description,
    quantity: item.quantity,
    unit: item.unit,
    wastePct,
    quantityWithWaste,
    priceState: stale ? "stale" : "current",
    unitPrice: match.price,
    priceUnit: match.unit,
    lineTotal: Math.round(quantityWithWaste * match.price * 100) / 100,
    costbookTrace: {
      supplier: match.supplier,
      productKey: match.productKey,
      productName: match.productName,
      observedAt: match.observedAt,
      ageDays: age,
    },
    labels,
  };
}

/**
 * Build a review-only draft material list from an extraction. Pure and
 * read-only: prices come only from Costbook supplier observations, stale
 * lines are labelled, unmatched lines stay unpriced, and nothing is
 * written to any estimate, customer, or invoice record.
 */
export function buildDraftMaterialList(
  extraction: MaterialIntakeExtraction,
  options: { now?: Date; observations?: readonly SupplierPriceObservation[] } = {},
): DraftMaterialList {
  const now = options.now ?? new Date();
  const observations = options.observations ?? SUPPLIER_PRICES_47802;
  const lines = extraction.items.map((item) => draftLine(item, observations, now));
  return {
    source: extraction.source,
    requiresReview: true,
    customerFacing: false,
    lines,
    unquantifiedNotes: extraction.unquantifiedNotes,
    pricedSubtotal:
      Math.round(lines.reduce((sum, line) => sum + (line.lineTotal ?? 0), 0) * 100) / 100,
    unpricedLineCount: lines.filter((line) => line.priceState === "unmatched").length,
    staleLineCount: lines.filter((line) => line.priceState === "stale").length,
  };
}
