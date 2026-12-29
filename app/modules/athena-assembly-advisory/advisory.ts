/**
 * Issue #518 — takeoff → Assembly Catalog connection + Athena advisory.
 *
 * S065 landed the persisted takeoff → *installed* assembly → estimate
 * path (a takeoff line maps to an installed assemblyId, review is the
 * verification step, application is explicit). The remaining gap this
 * module closes is the step before that: a takeoff line whose work is
 * not installed yet had no connection to the Assembly Catalog, so the
 * contractor had to leave the takeoff, browse Costbook, install a
 * recipe, then come back and search for it — with no unit-compatibility
 * guidance at any point.
 *
 * This is the advisory half only, and it is deliberately inert:
 * - Pure library: no database, no HTTP, no pricing, no writes. It reads
 *   a calculated takeoff line and the expanded catalog and returns
 *   suggestions. It cannot install a recipe, map a line, price
 *   anything, or write an estimate — those stay the existing reviewed
 *   Costbook install + S065 reviewed-application paths.
 * - Ask-first, never silent-apply: every suggestion carries
 *   `action: "ask_first"` with the question Athena should ask, and
 *   `autoInstall` / `autoMap` / `autoApply` are literally `false`.
 *   Accepting a suggestion is a contractor decision that then runs
 *   through the existing reviewed flows, never this module.
 * - D2 (AIE-003): every suggestion carries the unverified label
 *   verbatim and `customerFacing: false`. A suggestion is reference
 *   data for the contractor's own review; it must never appear in a
 *   customer-facing estimate/proposal claim without that review (the
 *   reviewed install + takeoff review + explicit application are the
 *   review).
 * - Phase 6000 (Completion and Inspection) is out of scope for v1
 *   (Billy, 2026-12-24): templates in that phase are excluded even if
 *   recipes are added later, until the scope decision changes.
 * - Install-blocked recipes (`blockingReasons`) are never suggested:
 *   suggesting work the installer will reject helps no one.
 * - Compatibility is the measurement contract, not a guess: a template
 *   is suggested only when its output family matches the takeoff
 *   line's family, with the exact area conversion (SF/SQ/SY) as the
 *   only cross-unit case — the same rule `deriveAssemblyQuantity`
 *   enforces at application time. The preview quantity here is
 *   arithmetic for the ask-first question only; it is NOT a verified
 *   derivation and nothing may persist it as one.
 *
 * Dark behind ATHENA_ASSEMBLY_ADVISORY_ENABLED (default OFF, exact
 * "true" only, same posture as ATHENA_CONVERSATIONS_ENABLED /
 * ATHENA_ACTUALS_LEARNING_ENABLED). The controller 404s while off.
 */
import { normalizeAssemblyCatalogUnit } from "../assemblies-database/catalog";
import {
  ASSEMBLY_OUTPUT_UNITS,
  MAX_DECIMAL_12_4_QUANTITY,
  TAKEOFF_FAMILIES,
  convertArea,
  familyForTemplateOutput,
  familyForUnit,
  isAreaUnit,
  type AssemblyOutputUnit,
  type MeasurementFamily,
} from "../assemblies-database/measurement";
import { EXPANDED_ASSEMBLY_CATALOG } from "../assemblies-database/tradeosCatalogAdapter";
import type { CalculatedTakeoffLine } from "../project-takeoff/calculation";

export const ASSEMBLY_ADVISORY_FLAG = "ATHENA_ASSEMBLY_ADVISORY_ENABLED";

export function isAssemblyAdvisoryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ASSEMBLY_ADVISORY_FLAG] === "true";
}

/** AIE-003 D2 label, verbatim. Same string as athena-material-intake. */
export const ASSEMBLY_ADVISORY_D2_LABEL =
  "unverified — reference data, confirm before quoting";

/** NAHB phase excluded from v1 scope (Billy, 2026-12-24). */
export const ASSEMBLY_ADVISORY_EXCLUDED_PHASE = "6000";

/**
 * Structural template shape the advisory needs. The expanded catalog
 * satisfies it; tests can pass synthetic templates (including a
 * phase-6000 one) without touching catalog data.
 */
export interface AdvisoryCatalogTemplate {
  id: string;
  code: string;
  name: string;
  unitOfMeasure: string;
  nahbGroup: string;
  trade: string;
  measurementBasis: string;
  review: { status: string };
  nahbPhase?: string;
  blockingReasons?: readonly string[];
}

export interface AssemblyAdvisorySuggestion {
  templateId: string;
  code: string;
  name: string;
  trade: string;
  nahbGroup: string;
  /** Catalog output unit the preview quantity is expressed in. */
  unitOfMeasure: AssemblyOutputUnit;
  measurementBasis: string;
  reviewStatus: string;
  /** Arithmetic preview for the ask-first question. Never persisted. */
  previewQuantity: number;
  /** Exact area conversion applied to the preview, if any. */
  conversionApplied: { from: string; to: string } | null;
  /** D2 label, verbatim, on every suggestion. */
  label: typeof ASSEMBLY_ADVISORY_D2_LABEL;
  /** Suggestions are contractor-review reference data, never a customer claim. */
  customerFacing: false;
  requiresReview: true;
  action: "ask_first";
  /** The question Athena asks; a "yes" runs the existing reviewed flows. */
  question: string;
  autoInstall: false;
  autoMap: false;
  autoApply: false;
  /** Reviewed path a contractor acceptance would take, in order. */
  nextSteps: readonly string[];
}

export interface AssemblyAdvisoryResult {
  status: "suggestions" | "already_mapped" | "no_compatible_catalog_recipe";
  lineKey: string;
  label: typeof ASSEMBLY_ADVISORY_D2_LABEL;
  customerFacing: false;
  askFirst: true;
  suggestions: AssemblyAdvisorySuggestion[];
  /** Why the list is empty, when it is. Never a silent empty result. */
  reason: string | null;
}

const NEXT_STEPS: readonly string[] = [
  "Install the recipe in Costbook, mapping every component slot to your own Cost Items and reviewing waste/production assumptions",
  "Map the installed assembly to this takeoff line",
  "Review the takeoff (review is the verification step)",
  "Apply the reviewed takeoff to a draft estimate explicitly",
];

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 2),
  );
}

function isExcludedPhase(template: AdvisoryCatalogTemplate): boolean {
  return (
    template.nahbPhase === ASSEMBLY_ADVISORY_EXCLUDED_PHASE ||
    template.nahbGroup.startsWith(`${ASSEMBLY_ADVISORY_EXCLUDED_PHASE} `) ||
    template.nahbGroup === "Completion and Inspection"
  );
}

interface RankedSuggestion {
  suggestion: AssemblyAdvisorySuggestion;
  score: number;
  exactUnit: boolean;
  reviewed: boolean;
}

/**
 * Suggest catalog recipes compatible with one calculated takeoff line.
 * Deterministic: same line + same catalog + same query → same list.
 * Ranking: query/label token overlap, then exact-unit before converted,
 * then reviewed before research, then template id.
 */
export function suggestCatalogAssembliesForTakeoffLine(
  line: Pick<CalculatedTakeoffLine, "key" | "label" | "quantity" | "unit" | "assemblyId">,
  options: {
    query?: string;
    limit?: number;
    catalog?: readonly AdvisoryCatalogTemplate[];
  } = {},
): AssemblyAdvisoryResult {
  const base = {
    lineKey: line.key,
    label: ASSEMBLY_ADVISORY_D2_LABEL as typeof ASSEMBLY_ADVISORY_D2_LABEL,
    customerFacing: false as const,
    askFirst: true as const,
  };

  if (line.assemblyId) {
    return {
      ...base,
      status: "already_mapped",
      suggestions: [],
      reason:
        "This takeoff line is already mapped to an installed assembly; Athena does not suggest replacing a contractor's mapping.",
    };
  }

  const normalizedUnit = normalizeAssemblyCatalogUnit(line.unit);
  if (
    !normalizedUnit ||
    !Number.isFinite(line.quantity) ||
    line.quantity <= 0
  ) {
    return {
      ...base,
      status: "no_compatible_catalog_recipe",
      suggestions: [],
      reason: `Takeoff line "${line.key}" has no usable quantity/unit (${line.quantity} ${line.unit}) to match against the catalog.`,
    };
  }
  const lineFamily: MeasurementFamily = familyForUnit(normalizedUnit);
  if (!TAKEOFF_FAMILIES.includes(lineFamily)) {
    return {
      ...base,
      status: "no_compatible_catalog_recipe",
      suggestions: [],
      reason: `Takeoff unit ${line.unit} measures ${lineFamily}; a takeoff never measures time or mass, so no catalog recipe can match it.`,
    };
  }

  const catalog: readonly AdvisoryCatalogTemplate[] =
    options.catalog ?? EXPANDED_ASSEMBLY_CATALOG;
  const wanted = tokens(`${line.label} ${options.query ?? ""}`);
  const ranked: RankedSuggestion[] = [];

  for (const template of catalog) {
    if (isExcludedPhase(template)) continue;
    if (template.blockingReasons?.length) continue;
    if (!(ASSEMBLY_OUTPUT_UNITS as readonly string[]).includes(template.unitOfMeasure)) continue;
    const outputUnit = template.unitOfMeasure as AssemblyOutputUnit;
    if (familyForTemplateOutput(outputUnit) !== lineFamily) continue;

    let previewQuantity = line.quantity;
    let conversionApplied: AssemblyAdvisorySuggestion["conversionApplied"] = null;
    if (normalizedUnit !== outputUnit) {
      if (!isAreaUnit(normalizedUnit) || !isAreaUnit(outputUnit)) continue;
      previewQuantity = convertArea(line.quantity, normalizedUnit, outputUnit);
      conversionApplied = { from: normalizedUnit, to: outputUnit };
    }
    const rounded = Math.round(previewQuantity * 10000) / 10000;
    if (!Number.isFinite(rounded) || rounded <= 0 || rounded > MAX_DECIMAL_12_4_QUANTITY) continue;

    const haystack = tokens(`${template.name} ${template.trade} ${template.nahbGroup} ${template.code}`);
    let score = 0;
    for (const token of wanted) if (haystack.has(token)) score += 1;

    ranked.push({
      score,
      exactUnit: conversionApplied === null,
      reviewed: template.review.status === "reviewed",
      suggestion: {
        templateId: template.id,
        code: template.code,
        name: template.name,
        trade: template.trade,
        nahbGroup: template.nahbGroup,
        unitOfMeasure: outputUnit,
        measurementBasis: template.measurementBasis,
        reviewStatus: template.review.status,
        previewQuantity: rounded,
        conversionApplied,
        label: ASSEMBLY_ADVISORY_D2_LABEL,
        customerFacing: false,
        requiresReview: true,
        action: "ask_first",
        question:
          `For "${line.label}" (${line.quantity} ${normalizedUnit}), the catalog has ` +
          `"${template.name}" (${template.code}, per ${outputUnit}` +
          `${conversionApplied ? `, preview ${rounded} ${outputUnit}` : ""}). ` +
          `Want to install it in Costbook and map it to this line? ` +
          `Nothing is installed, mapped, or priced until you review it. ` +
          `[${ASSEMBLY_ADVISORY_D2_LABEL}]`,
        autoInstall: false,
        autoMap: false,
        autoApply: false,
        nextSteps: NEXT_STEPS,
      },
    });
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.exactUnit) - Number(a.exactUnit) ||
      Number(b.reviewed) - Number(a.reviewed) ||
      a.suggestion.templateId.localeCompare(b.suggestion.templateId),
  );

  const limit = Math.min(Math.max(options.limit ?? 5, 1), 20);
  const suggestions = ranked.slice(0, limit).map((entry) => entry.suggestion);
  if (suggestions.length === 0) {
    return {
      ...base,
      status: "no_compatible_catalog_recipe",
      suggestions,
      reason:
        `No installable catalog recipe outputs ${lineFamily} quantities compatible with ` +
        `${line.quantity} ${normalizedUnit} (phase ${ASSEMBLY_ADVISORY_EXCLUDED_PHASE} is out of scope for v1). ` +
        `Map an installed assembly manually or build one in Costbook.`,
    };
  }
  return { ...base, status: "suggestions", suggestions, reason: null };
}
