import { buildProjectIntake } from "../project-intake/service";
import { PUNCH_LIST_PROJECT_TYPE } from "../project-intake/classifier";
import { containsSubsequence, getKnowledgeRepositorySnapshot, searchKnowledgeRecords, tokenizeToWords } from "./repository";
import { DeterministicMatchInput, ScopeMatchResult } from "./types";
import { findNumberUnitMatches, QuantityUnitAlternative } from "../shared/quantityText";

// Unit alternatives for a quantity cue, in the original regex's alternation
// order. See quantityText.ts: the scanner is linear-time, the regex it
// replaces backtracked polynomially on digit runs (CodeQL #39).
const QUANTITY_CUE_UNITS: QuantityUnitAlternative[] = [
  { words: ["sq", "ft"] },
  { words: ["square", "feet"] },
  { words: ["sf"] },
  { words: ["lf"] },
  { words: ["linear", "ft"] },
  { words: ["linear", "feet"] },
  { words: ["ft"] },
  { words: ["inch"] },
  { words: ["inches"] },
  { words: ["ea"] },
  { words: ["each"] },
  { words: ["yard"] },
  { words: ["yards"] },
  { words: ["cy"] },
  { words: ["job"] },
];

export function matchScopeDeterministically(input: DeterministicMatchInput): ScopeMatchResult {
  const scopeText = input.scopeText.trim();
  const limit = input.limit ?? 5;
  const repository = getKnowledgeRepositorySnapshot();
  const intake = buildProjectIntake(scopeText);

  const assemblyCandidates = searchKnowledgeRecords(repository.assemblies, scopeText, 15);
  const costItemCandidates = searchKnowledgeRecords(repository.costItems, scopeText, 15);
  const detectedTrade = resolveDetectedTrade(intake.trade, intake.projectType, assemblyCandidates, costItemCandidates);
  const matchedAssemblies = rerankByTradeAndScope(assemblyCandidates, detectedTrade, scopeText, limit);
  const matchedCostItems = rerankByTradeAndScope(costItemCandidates, detectedTrade, scopeText, limit);
  const missingInformation = intake.missingInformation.map((item) => item.field);
  const assumptions = buildAssumptions(scopeText, detectedTrade, matchedAssemblies, matchedCostItems);
  const reviewWarnings = buildReviewWarnings(scopeText, intake.confidenceScore.score, missingInformation, matchedAssemblies, matchedCostItems);
  const rationale = buildRationale(scopeText, intake.trade, matchedAssemblies, matchedCostItems, missingInformation);
  const confidenceWarningCount = reviewWarnings.filter((warning) => !isInformationalProvenanceWarning(warning)).length;
  const confidenceScore = calculateConfidence(intake.confidenceScore.score, matchedAssemblies, matchedCostItems, confidenceWarningCount);

  return {
    detectedTrade,
    confidenceScore,
    assumptions,
    rationale,
    missingInformation,
    reviewWarnings,
    matchedAssemblies,
    matchedCostItems,
    missingInputs: missingInformation,
    humanReviewWarnings: reviewWarnings,
  };
}

function resolveDetectedTrade(
  intakeTrade: string | null,
  intakeProjectType: string,
  assemblies: ScopeMatchResult["matchedAssemblies"],
  costItems: ScopeMatchResult["matchedCostItems"]
) {
  if (intakeTrade) {
    return intakeTrade;
  }

  // A multi-trade punch list has no single trade by design: falling back
  // to the first candidate's trade would re-crown one trade (and the
  // +30 rerank boost would again bury the other trades' candidates — the
  // Dec 9 walkthrough failure). Null keeps ranking on scope relevance
  // alone, so each described item competes on its own match.
  if (intakeProjectType === PUNCH_LIST_PROJECT_TYPE) {
    return null;
  }

  const bestTrade =
    assemblies.find((entry) => entry.trade)?.trade ??
    costItems.find((entry) => entry.trade)?.trade;

  return bestTrade ?? null;
}

function calculateConfidence(
  intakeConfidence: number,
  assemblies: ScopeMatchResult["matchedAssemblies"],
  costItems: ScopeMatchResult["matchedCostItems"],
  warningCount: number
) {
  const bestAssembly = assemblies[0]?.confidence ?? 0;
  const bestCostItem = costItems[0]?.confidence ?? 0;
  const baseScore = intakeConfidence;
  const retrievalLift = Math.min(25, Math.round((bestAssembly + bestCostItem) / 10));
  const warningPenalty = warningCount * 4;
  return Math.max(18, Math.min(99, baseScore + retrievalLift - warningPenalty));
}

function isInformationalProvenanceWarning(warning: string) {
  return warning.startsWith("Matched pricing includes ");
}

function buildAssumptions(
  scopeText: string,
  detectedTrade: string | null,
  assemblies: ScopeMatchResult["matchedAssemblies"],
  costItems: ScopeMatchResult["matchedCostItems"]
) {
  const assumptions: string[] = [];

  if (detectedTrade) {
    assumptions.push(`Matching assumes this is a ${detectedTrade} scope and ranks Knowledge Engine records for that trade first.`);
  }

  if (!hasQuantityCue(scopeText)) {
    assumptions.push("No field quantity was detected, so assemblies and cost items are being matched as a single-job scope until measurements are confirmed.");
  }

  if (!hasDisposalCue(scopeText)) {
    assumptions.push("Disposal and haul-off are not explicit in the scope text and should be confirmed before pricing is finalized.");
  }

  if (!hasAccessCue(scopeText)) {
    assumptions.push("Site access, protection, and staging constraints were not explicit and may change labor or equipment assumptions.");
  }

  if (assemblies.length === 0 && costItems.length > 0) {
    assumptions.push("Assembly packaging is incomplete for this scope, so cost-item matches may need to be bundled manually by an estimator.");
  }

  return assumptions.slice(0, 4);
}

function buildReviewWarnings(
  scopeText: string,
  intakeConfidence: number,
  missingInformation: string[],
  assemblies: ScopeMatchResult["matchedAssemblies"],
  costItems: ScopeMatchResult["matchedCostItems"]
) {
  const warnings: string[] = [];
  if (intakeConfidence < 60) warnings.push("Low intake confidence. Confirm trade classification and field measurements before using these matches.");
  if (missingInformation.length > 0) warnings.push(`Missing estimating inputs: ${missingInformation.slice(0, 4).join(", ")}.`);
  if (assemblies.length === 0) warnings.push("No strong assembly match was found. Cost-item suggestions may need manual packaging.");
  if (costItems.length === 0) warnings.push("No strong cost-item match was found. Review the scope wording or fall back to manual estimate entry.");
  if (!hasQuantityCue(scopeText)) warnings.push("No clear quantity cue was detected in the scope. Suggested quantities should be treated as placeholders.");
  const provenanceWarning = buildProvenanceWarning(assemblies, costItems);
  if (provenanceWarning) warnings.push(provenanceWarning);
  return warnings;
}

/**
 * Never let a match imply verified/current/local/nationally-authoritative
 * pricing when its provenanceStatus says otherwise (2026-09-08 audit). Only
 * "documented" is silent here; "unverified-legacy" and "placeholder" always
 * surface an explicit caution in the same reviewWarnings list every other
 * human-review-first signal already flows through.
 */
export function buildProvenanceWarning(
  assemblies: ScopeMatchResult["matchedAssemblies"],
  costItems: ScopeMatchResult["matchedCostItems"]
): string | null {
  const statuses = new Set(
    [...assemblies, ...costItems]
      .map((match) => match.provenanceStatus)
      .filter((status) => status !== "documented")
  );
  if (statuses.size === 0) return null;

  const label = [...statuses].sort().join(" and ");
  return `Matched pricing includes ${label} Knowledge Engine data that has not been through the documented provenance/review pipeline; confirm current market costs before relying on it.`;
}

function buildRationale(
  scopeText: string,
  intakeTrade: string | null,
  assemblies: ScopeMatchResult["matchedAssemblies"],
  costItems: ScopeMatchResult["matchedCostItems"],
  missingInformation: string[]
) {
  const rationale = [
    intakeTrade
      ? `Deterministic intake classified this scope as ${intakeTrade}.`
      : "Deterministic intake could not confidently classify the trade, so repository matches were used as fallback context.",
  ];

  if (assemblies[0]) {
    rationale.push(`Top assembly match: ${assemblies[0].name}. ${assemblies[0].rationale}`);
  }

  if (costItems[0]) {
    rationale.push(`Top cost-item match: ${costItems[0].name}. ${costItems[0].rationale}`);
  }

  if (missingInformation.length > 0) {
    rationale.push(`The scope still needs ${missingInformation.slice(0, 3).join(", ")} before an estimator should trust the draft.`);
  }

  if (!hasQuantityCue(scopeText)) {
    rationale.push("No direct measurement or quantity phrase was found, so the match should be reviewed with field dimensions.");
  }

  return rationale;
}

function hasQuantityCue(scopeText: string) {
  return findNumberUnitMatches(scopeText, QUANTITY_CUE_UNITS, { caseInsensitive: true }).length > 0;
}

function hasDisposalCue(scopeText: string) {
  return /\b(haul|disposal|remove|dumpster|cleanup|debris)\b/i.test(scopeText);
}

function hasAccessCue(scopeText: string) {
  return /\b(access|staging|protection|interior|exterior|gate|driveway|traffic|occupied)\b/i.test(scopeText);
}

// Exported for unit tests: the rerank is a pure function of its inputs.
// AIE-009: boosts are whole-word / whole-phrase only. The previous version
// compared raw substrings, so "street" earned the "tree" boost, "overhaul"
// earned the "haul" boost, and a "Decking" category earned the "Deck"
// trade boost — a partial word could outrank the record the scope names.
export function rerankByTradeAndScope(
  results: ScopeMatchResult["matchedAssemblies"] | ScopeMatchResult["matchedCostItems"],
  detectedTrade: string | null,
  scopeText: string,
  limit: number
) {
  const scopeTokens = new Set(tokenizeToWords(scopeText));

  return [...results]
    .map((result) => {
      const nameTokens = new Set(tokenizeToWords(result.name));
      let score = result.confidence;
      if (detectedTrade && result.trade === detectedTrade) score += 30;
      if (
        detectedTrade &&
        containsSubsequence(tokenizeToWords(result.category), tokenizeToWords(detectedTrade))
      ) {
        score += 12;
      }
      if (scopeTokens.has("driveway") && nameTokens.has("driveway")) score += 18;
      if (scopeTokens.has("tree") && nameTokens.has("tree")) score += 18;
      if (scopeTokens.has("stump") && nameTokens.has("stump")) score += 12;
      if (scopeTokens.has("haul") && (nameTokens.has("haul") || nameTokens.has("disposal"))) score += 10;
      return { result, score };
    })
    .sort((a, b) => b.score - a.score || a.result.name.localeCompare(b.result.name))
    .map(({ result }) => result)
    .slice(0, limit);
}
