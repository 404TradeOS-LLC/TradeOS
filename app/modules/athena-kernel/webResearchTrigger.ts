// Athena web-research automatic in-chat trigger (Q3, approved design
// Dec 23, 2026; Billy override D-1: AUTOMATIC on corpus miss, no tap).
//
// This module is the deterministic gate between a chat turn and
// runWebResearch. It never calls the network and never spends: it only
// decides (a) whether the message is a researchable technical question,
// (b) what the corpus search actually returned, and (c) how a finding /
// refusal renders in chat. Every spend gate still lives in the service:
// global flag default OFF, per-org opt-in default OFF, PII-safe query
// admission (admitted technical subject only, raw sentence never
// forwarded), and the atomic D4 budget reservation (fail-closed).
//
// Trigger discipline (eval floor 1.0): a corpus hit produces zero
// research calls. "Hit" means the knowledge provider returned at least
// one admitted document passage for this question. Cost-item/assembly
// rows alone do not answer an install/code/method question, so they do
// not count as a hit; stats/trades metadata never counts. If the corpus
// was not searched (provider absent/degraded), the outcome is
// not_searched and research refuses — automatic spend never runs on an
// unsearched corpus.

import { buildWebResearchQueryDetailed } from "./webResearchQuery";
import {
  isResearchableQuestion,
  type WebResearchCorpusOutcome,
  type WebResearchFinding,
  type WebResearchOutcome,
  type WebResearchQuestionClass,
} from "./webResearchService";

export interface WebResearchTrigger {
  questionClass: WebResearchQuestionClass;
  /** Message bounded to the research schema limit; query is rebuilt PII-safe. */
  question: string;
}

const MAX_TRIGGER_QUESTION_CHARS = 500;

// Actions Athena must never turn into research: mutations, dispatch,
// customer/business-record work. The service's non-researchable gate
// (pricing/customer/scheduling) also applies; this is the chat-shaped
// complement (a mutation verb means the turn belongs to tools/draft).
const MUTATION_OR_RECORD_PATTERNS: readonly RegExp[] = [
  /\b(send|delete|remove|cancel|approve|reject|charge|pay|assign|create|update|sign|book|schedule|dispatch)\b/i,
  /\b(my|this|the) (job|project|customer|client|estimate|invoice|schedule|crew)\b/i,
  /\b(active jobs|dispatch board|job board|who'?s working)\b/i,
];

const QUESTION_SHAPE =
  /(\?|\b(how|what|which|when|where|why|can|does|do|is|are|should|tell me|explain)\b)/i;

const CLASS_PATTERNS: readonly { questionClass: WebResearchQuestionClass; pattern: RegExp }[] = [
  {
    questionClass: "code_permit",
    pattern:
      /\b(code|permit|nec|irc|ibc|iecc|osha|setback|zoning|inspection|inspector|egress|fire rating|fire separation|smoke alarm|carbon monoxide|gfci|afci|clearance|required|requirement|allowed|compliant|compliance)\b/i,
  },
  {
    questionClass: "product_compatibility",
    pattern:
      /\b(compatible|compatibility|can i use|work with|works with|over existing|on top of|instead of|substitute|pair with|bond to|adhere to)\b/i,
  },
  {
    questionClass: "install_spec",
    pattern:
      /\b(install|installation|fastener|fastening|nailing|spacing|torque|flashing|manufacturer|spec|specification|instructions|detail|overlap|exposure|underlayment|ventilation|fasten|screw pattern|nail pattern)\b/i,
  },
  {
    questionClass: "method",
    pattern: /\b(how do i|how to|best way|steps to|method|technique|repair|replace|remove and|prepare|prep)\b/i,
  },
];

/**
 * Classify a chat message as an automatic-research candidate, or null.
 * Conservative by construction: question shape + a researchable class +
 * enough admitted technical subject to build a PII-safe query. Anything
 * else stays on the normal draft/tool paths and can never spend.
 */
export function classifyWebResearchTrigger(message: string): WebResearchTrigger | null {
  const question = message.trim().slice(0, MAX_TRIGGER_QUESTION_CHARS);
  if (question.length < 8) return null;
  if (!QUESTION_SHAPE.test(question)) return null;
  if (!isResearchableQuestion(question)) return null;
  if (MUTATION_OR_RECORD_PATTERNS.some((pattern) => pattern.test(question))) return null;
  const match = CLASS_PATTERNS.find((entry) => entry.pattern.test(question));
  if (!match) return null;
  // PII-safe admission is part of the trigger: if the admitted technical
  // subject is too thin, there is nothing safe to research.
  const built = buildWebResearchQueryDetailed({
    question,
    questionClass: match.questionClass,
  });
  if (!built.sufficient || !built.query) return null;
  return { questionClass: match.questionClass, question };
}

interface KnowledgeSectionData {
  documents?: unknown[];
  results?: unknown[];
  error?: unknown;
}

/**
 * Corpus outcome from the assembled knowledgeEngine section data.
 * `searched` is whether the provider section is present at all; a
 * missing/degraded section is not a miss, it is not_searched.
 *
 * Dark-gate E1 (#1738): failure is not a miss. The provider sets
 * `documents: []` only when the document search actually ran and
 * admitted nothing; a lookup error/timeout (or the assembler's
 * excludeDocuments retry) leaves `documents` absent. Absent or
 * malformed documents — and any error-shaped section — therefore
 * derive not_searched: no research fires, no budget is reserved,
 * and the failure is surfaced instead of masked behind research
 * output. Only a genuine empty result counts as a miss.
 */
export function deriveCorpusOutcome(
  sectionData: unknown,
  searched: boolean,
): WebResearchCorpusOutcome {
  if (!searched || !sectionData || typeof sectionData !== "object") return "not_searched";
  const data = sectionData as KnowledgeSectionData;
  if (data.error !== undefined && data.error !== null) return "not_searched";
  if (!Array.isArray(data.documents)) return "not_searched";
  // One admitted, quotable passage is a hit: zero research calls. The
  // provider already relevance-ranks and quotability-filters passages.
  if (data.documents.length >= 1) return "hit";
  return "miss";
}

/** Deterministic in-chat rendering. The model never paraphrases a finding. */
export function renderAutomaticWebResearchFinding(finding: WebResearchFinding): string {
  const citations = finding.citations
    .map(
      (citation) =>
        `- [Tier ${citation.tier}] ${citation.publisher} — ${citation.sourceUrl}`,
    )
    .join("\n");
  return [
    "Not in my corpus — I researched it on the web.",
    `Web research (${finding.label}):`,
    finding.claim,
    citations,
    `Retrieved ${finding.retrievedAt}; this finding expires ${finding.expiresAt} and is pending your confirmation in the research queue. Confirm it before using it in any draft — it cannot price a line or go to a customer unconfirmed.`,
  ].join("\n");
}

const REFUSAL_WARNINGS: Record<string, string> = {
  "corpus-hit": "Web research was not run: the knowledge corpus already covers this.",
  "corpus-not-searched": "Web research was not run: the knowledge corpus could not be searched.",
  "global-flag-off": "Web research is not enabled.",
  "org-not-opted-in":
    "Not in my corpus. Web research is not enabled for this organization, so this answer is not web-verified.",
  "daily-count-cap-reached":
    "Not in my corpus. Web research daily limit reached for this organization, so this answer is not web-verified.",
  "sub-budget-exhausted":
    "Not in my corpus. Web research budget for today is used up, so this answer is not web-verified.",
  "daily-cap-exhausted":
    "Not in my corpus. Athena's daily budget for today is used up, so this answer is not web-verified.",
  "daily-cap-disabled": "Web research is not enabled.",
  "question-class-not-researchable": "Web research was not run for this question type.",
  "question-not-researchable": "Web research was not run for this question type.",
  "query-empty-after-redaction":
    "Not researched: the question did not contain enough technical subject to build a PII-safe query.",
  "invalid-input": "Web research was not run.",
};

/** Warning text for a non-finding outcome; the draft still answers. */
export function webResearchOutcomeWarning(outcome: WebResearchOutcome): string {
  if (outcome.status === "finding") {
    return `Web research finding: ${outcome.finding.label}.`;
  }
  if (outcome.status === "refused") {
    return REFUSAL_WARNINGS[outcome.reason] ?? "Web research was refused.";
  }
  if (outcome.status === "rejected") {
    return "Not in my corpus, and web research found no usable Tier 1/2 source for this; nothing was saved as a finding.";
  }
  if (outcome.reason === "grounding_quota_exhausted") {
    return "Not in my corpus, and web research quota is exhausted at the provider (grounding needs a billed Gemini project); this answer is not web-verified.";
  }
  return "Not in my corpus, and web research is temporarily unavailable; this answer is not web-verified.";
}
