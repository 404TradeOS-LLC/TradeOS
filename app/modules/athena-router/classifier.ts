import { isCodeReferenceRequest } from "./codeReferences";
import { isInterrogativeDispatchQuestion } from "./dispatchQuestion";
import { isEstimateLineRemovalRequest } from "./estimateRemoval";
import { isFormulaRequest } from "./formulaRequest";
import { isMaterialExtractionRequest } from "./materialExtraction";
import { isPermitFilingRequest } from "./permitFiling";
import { getPriceCheckSubject } from "./priceCheck";
import { isStatedTotalEstimateRequest } from "./statedTotalRequest";
import { AthenaRouterResult, AthenaRoutingStrategy } from "./types";

// Deterministic, non-LLM intent classification (docs/athena/04-system-architecture/
// README.md "Intent Router"). No model call - mirrors athena-kernel/policy.ts's
// classifyAthenaCapability precedent (word-boundary keyword matching).
//
// Order matters: dispatch-overview and knowledge-lookup phrases are checked
// BEFORE the generic mutation-verb match, not after. "dispatch" and
// "schedule" are themselves mutation keywords below - a mutation-first
// ordering would misclassify "show me the dispatch board" or "give me a
// schedule overview" as mutate_business_record, since those verbs appear as
// bare words inside otherwise read-only noun phrases. The more specific
// multi-word intent phrases are matched first so they win over the generic
// single-verb classification.
//
// 2026-11-25 draft-refusal regression: "What's on my schedule today?" and
// "How many active jobs do I have today?" were classified as mutations
// because "schedule" is a mutation keyword, so the planner produced a
// needs_clarification plan and the kernel denied the request ("Athena can't
// perform that action yet") in production. "my schedule" and "active jobs"
// are read-only noun phrases about work that already exists - the same
// carve-out as the dispatch-overview phrases above, mirrored in
// athena-kernel/policy.ts's classifyAthenaCapability. Genuine scheduling
// verbs ("Schedule a job for Friday") still fall through to the mutation
// match because they contain no read-only phrase.
// 2026-12-16 staging acceptance (Row 12b): "When is the dispatch scheduled
// to start for project …?" was denied 403 because bare "dispatch" is a
// mutation keyword and no read-only phrase matched. Interrogative dispatch
// questions (dispatchQuestion.ts) ask about an existing schedule and are
// checked alongside these phrases below; imperatives containing the same
// words ("Cancel the dispatch scheduled for tomorrow", "Dispatch
// scheduled crew at 7") match neither and stay mutations.
const DISPATCH_OVERVIEW_PHRASES: RegExp[] = [/\bdispatch board\b/i, /\bjob board\b/i, /\bschedule overview\b/i, /\bwho'?s working\b/i, /\btoday'?s jobs\b/i, /\bmy schedule\b/i, /\bactive jobs\b/i];

const KNOWLEDGE_LOOKUP_PHRASES: RegExp[] = [/\bcost of\b/i, /\bprice of\b/i, /\blabor rate\b/i, /\bmaterial cost\b/i, /\bhow much does\b/i];

// AIE-002: estimate and memory phrases are checked AFTER the mutation match
// on purpose. "Please approve this estimate" must stay a mutation (the
// approve verb wins); "What's the total on this estimate?" has no mutation
// verb, so it reaches the estimate branch and activates the estimate and
// costbook providers. Same for memory: "remember my preferred markup" is a
// read-only preference question, not a record change.
const ESTIMATE_REVIEW_PHRASES: RegExp[] = [/\bestimate\b/i, /\bquote\b/i, /\bchange order\b/i];

const EXPLICIT_PREFERENCE_PHRASES: readonly RegExp[] = [/\bmy preferences?\b/i, /\bI prefer\b/i, /\bwhat do you remember\b/i];
const MEMORY_PREFERENCES_PHRASES: readonly RegExp[] = [/\bremember\b/i, ...EXPLICIT_PREFERENCE_PHRASES];

const MUTATION_KEYWORDS = ["send", "delete", "remove", "cancel", "approve", "reject", "charge", "pay", "schedule", "dispatch", "assign", "create", "update", "sign", "book"];
const MUTATION_KEYWORD_PATTERN = new RegExp(`\\b(?:${MUTATION_KEYWORDS.join("|")})\\b`, "i");

/** Returns true when any deterministic intent pattern matches the message. */
function matchesAny(message: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(message));
}

/** Classifies a user message into Athena's deterministic routing intents and risk hints. */
export function classifyAthenaIntent(message: string): AthenaRouterResult {
  if (isPermitFilingRequest(message)) {
    return { intent: "mutate_business_record", riskHint: "high", requestedContextIntents: [], reasonCode: "athena_router_permit_filing_matched" };
  }
  if (isStatedTotalEstimateRequest(message)) {
    return { intent: "mutate_business_record", riskHint: "high", requestedContextIntents: [], reasonCode: "athena_router_stated_total_estimate_matched" };
  }
  if (isEstimateLineRemovalRequest(message)) {
    return { intent: "mutate_business_record", riskHint: "high", requestedContextIntents: [], reasonCode: "athena_router_estimate_line_removal_matched" };
  }
  // Formula asks (Lane 6, dark): explicit id/title + calculate trigger
  // only (formulaRequest.ts). Checked before knowledge/mutation phrases
  // so "labor cost" titles and money formulas are not hijacked by the
  // cost phrases; routing computes nothing while the global flag is off.
  if (isFormulaRequest(message)) {
    return { intent: "formula_calculation", riskHint: "low", requestedContextIntents: [], reasonCode: "athena_router_formula_calculation_matched" };
  }
  // Material extraction (2026-12-31 staging proof): a read-only draft
  // extraction ask ("extract the materials … create a draft material
  // list") was denied as a mutation on the bare "create" verb. Checked
  // before the knowledge/mutation phrases; genuine mutation verbs in
  // the same message still classify as mutations inside the check.
  if (isMaterialExtractionRequest(message)) {
    // Preserve lookup context the knowledge branch below would have
    // activated ("draft a material list … include the price of CMU
    // from my Costbook"): the Costbook provider is lazy and needs the
    // intent, or the draft loses its grounded prices (Codex review,
    // PR #1820).
    const requestedContextIntents = matchesAny(message, KNOWLEDGE_LOOKUP_PHRASES)
      ? ["knowledge_lookup", "costbook_lookup"]
      : [];
    return { intent: "draft_response", riskHint: "low", requestedContextIntents, reasonCode: "athena_router_material_extraction_matched" };
  }
  if (matchesAny(message, DISPATCH_OVERVIEW_PHRASES) || isInterrogativeDispatchQuestion(message)) {
    return { intent: "dispatch_overview", riskHint: "low", requestedContextIntents: ["dispatch_overview"], reasonCode: "athena_router_dispatch_overview_matched" };
  }
  if (isCodeReferenceRequest(message)) {
    return { intent: "code_references", riskHint: "low", requestedContextIntents: [], reasonCode: "athena_router_code_references_matched" };
  }
  const isPriceCheck = !MUTATION_KEYWORD_PATTERN.test(message) && getPriceCheckSubject(message) !== undefined;
  if (isPriceCheck || matchesAny(message, KNOWLEDGE_LOOKUP_PHRASES)) {
    const requestedContextIntents = ["knowledge_lookup", "costbook_lookup"];
    if (matchesAny(message, EXPLICIT_PREFERENCE_PHRASES) && !MUTATION_KEYWORD_PATTERN.test(message)) {
      requestedContextIntents.push("memory_preferences");
    }
    return { intent: "knowledge_lookup", riskHint: "low", requestedContextIntents, reasonCode: "athena_router_knowledge_lookup_matched" };
  }
  if (MUTATION_KEYWORD_PATTERN.test(message)) {
    return { intent: "mutate_business_record", riskHint: "high", requestedContextIntents: [], reasonCode: "athena_router_mutation_keyword_matched" };
  }
  // AIE-002: estimate and memory intents activate the providers that could
  // never fire before (the classifier only ever emitted dispatch_overview /
  // knowledge_lookup). Checked after the mutation match so an approval or
  // update verb still wins over the read-only phrase.
  if (matchesAny(message, ESTIMATE_REVIEW_PHRASES)) {
    // AIE-002 review repair: an estimate question that also asks about
    // preferences ("What are my preferences for this estimate?") must
    // still activate the memory provider — the estimate branch used to
    // return before the memory branch could run, so the model never saw
    // the saved preferences that were explicitly requested.
    const requestedContextIntents = ["estimate_review", "costbook_lookup"];
    if (matchesAny(message, MEMORY_PREFERENCES_PHRASES)) {
      requestedContextIntents.push("memory_preferences");
    }
    return { intent: "knowledge_lookup", riskHint: "low", requestedContextIntents, reasonCode: "athena_router_estimate_review_matched" };
  }
  if (matchesAny(message, MEMORY_PREFERENCES_PHRASES)) {
    return { intent: "draft_response", riskHint: "low", requestedContextIntents: ["memory_preferences"], reasonCode: "athena_router_memory_preferences_matched" };
  }
  return { intent: "draft_response", riskHint: "low", requestedContextIntents: [], reasonCode: "athena_router_default_draft_response" };
}

/** Creates the default keyword strategy, returning no match for the generic draft-response case. */
export function createKeywordAthenaRoutingStrategy(): AthenaRoutingStrategy {
  return {
    id: "keyword_classifier",
    route(message) {
      const result = classifyAthenaIntent(message);
      if (result.reasonCode === "athena_router_default_draft_response") {
        return null;
      }
      return result;
    },
  };
}
