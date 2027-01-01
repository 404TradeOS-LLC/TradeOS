// Athena web-research Slice S-C — client contract for the dark research
// panel + review queue. Defensive parsing: a malformed payload renders as
// unavailable, never as a finding. The D2 label is verbatim and is
// re-asserted client-side so a finding can never render without it.

export const WEB_RESEARCH_UNVERIFIED_LABEL =
  "unverified — reference data, confirm before quoting";

export type WebResearchQuestionClass =
  | "install_spec"
  | "code_permit"
  | "product_compatibility"
  | "method";

export type WebResearchFindingStatus =
  | "pending_confirmation"
  | "confirmed"
  | "discarded"
  | "in_review";

export interface WebResearchCitation {
  sourceUrl: string;
  publisher: string;
  title: string;
  tier: 1 | 2;
  excerpt: string;
  retrievedAt: string;
}

/** Mirrors the server bound on stored Search Suggestions HTML. */
export const WEB_RESEARCH_MAX_SEARCH_SUGGESTIONS_HTML_CHARS = 65_536;

export interface WebResearchFinding {
  id: string;
  status: WebResearchFindingStatus;
  label: typeof WEB_RESEARCH_UNVERIFIED_LABEL;
  claim: string;
  citations: WebResearchCitation[];
  /** Google Search Suggestions HTML unmodified; null when Google sent
   * none / legacy row. Rendered only in a sandboxed iframe. */
  searchSuggestionsHtml: string | null;
  query: string;
  questionClass: string;
  retrievedAt: string;
  expiresAt: string;
  expired: boolean;
}

export type WebResearchOutcome =
  | { status: "finding"; finding: WebResearchFinding }
  | { status: "refused"; reason: string }
  | { status: "rejected"; reason: string }
  | { status: "unavailable"; reason: string };

const REFUSAL_MESSAGES: Record<string, string> = {
  "corpus-hit": "Not researched: the knowledge corpus already covers this.",
  "corpus-not-searched": "Not researched: the knowledge corpus has not been searched yet.",
  "global-flag-off": "Web research is not enabled.",
  "org-not-opted-in":
    "Web research is not enabled for this organization. An owner or admin can opt in under Settings → Athena.",
  "daily-count-cap-reached": "Web research daily limit reached for this organization.",
  "sub-budget-exhausted": "Web research budget for today is used up.",
  "daily-cap-exhausted": "Athena's daily budget for today is used up.",
  "daily-cap-disabled": "Web research is not enabled.",
  "question-not-researchable":
    "Not researched: web research covers install specs, code/permit rules, product compatibility, and methods — never pricing, customer data, or scheduling.",
  "question-class-not-researchable": "Not researched: that question class is not researchable.",
  "query-empty-after-redaction":
    "Not researched: the question did not contain enough technical subject to build a PII-safe query. Name the product, material, or code topic and try again.",
};

export function webResearchOutcomeMessage(outcome: WebResearchOutcome): string {
  if (outcome.status === "finding") return "";
  if (outcome.status === "refused") {
    return REFUSAL_MESSAGES[outcome.reason] ?? "Web research was refused.";
  }
  if (outcome.status === "rejected") {
    return "Web research found no usable Tier 1/2 source for this; nothing was saved as a finding.";
  }
  if (outcome.reason === "grounding_quota_exhausted") {
    return "Web research quota is exhausted at the provider — Google Search grounding needs a billed Gemini project. This answer is not web-verified.";
  }
  return "Web research is temporarily unavailable.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function parseWebResearchFinding(value: unknown): WebResearchFinding | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  const claim = asString(value.claim);
  const status = value.status;
  if (!id || !claim) return null;
  if (
    status !== "pending_confirmation" &&
    status !== "confirmed" &&
    status !== "discarded" &&
    status !== "in_review"
  ) {
    return null;
  }
  if (!Array.isArray(value.citations) || value.citations.length === 0) return null;
  const citations: WebResearchCitation[] = [];
  for (const raw of value.citations) {
    if (!isRecord(raw)) return null;
    const sourceUrl = asString(raw.sourceUrl);
    const publisher = asString(raw.publisher);
    const excerpt = asString(raw.excerpt);
    if (!sourceUrl || !publisher || !excerpt) return null;
    if (raw.tier !== 1 && raw.tier !== 2) return null;
    citations.push({
      sourceUrl,
      publisher,
      title: asString(raw.title) ?? publisher,
      tier: raw.tier,
      excerpt: excerpt.slice(0, 300),
      retrievedAt: asString(raw.retrievedAt) ?? "",
    });
  }
  // Suggestions are display-required when Google sent them: a present
  // but malformed/oversized value rejects the whole finding client-side
  // rather than rendering the grounded claim without them. Absent/null
  // (legacy rows, Google sent none) renders with no suggestions frame.
  const rawSuggestions = value.searchSuggestionsHtml;
  if (
    rawSuggestions !== undefined &&
    rawSuggestions !== null &&
    (typeof rawSuggestions !== "string" ||
      rawSuggestions.length === 0 ||
      rawSuggestions.length > WEB_RESEARCH_MAX_SEARCH_SUGGESTIONS_HTML_CHARS)
  ) {
    return null;
  }
  return {
    id,
    status,
    label: WEB_RESEARCH_UNVERIFIED_LABEL,
    claim,
    citations,
    searchSuggestionsHtml: typeof rawSuggestions === "string" ? rawSuggestions : null,
    query: asString(value.query) ?? "",
    questionClass: asString(value.questionClass) ?? "",
    retrievedAt: asString(value.retrievedAt) ?? "",
    expiresAt: asString(value.expiresAt) ?? "",
    expired: value.expired === true,
  };
}

export function parseWebResearchOutcome(value: unknown): WebResearchOutcome | null {
  if (!isRecord(value)) return null;
  if (value.status === "finding") {
    const finding = parseWebResearchFinding(value.finding);
    return finding ? { status: "finding", finding } : null;
  }
  if (value.status === "refused" || value.status === "rejected" || value.status === "unavailable") {
    const reason = asString(value.reason);
    return reason ? { status: value.status, reason } : null;
  }
  return null;
}

export function parseWebResearchFindings(value: unknown): WebResearchFinding[] {
  if (!isRecord(value) || !Array.isArray(value.findings)) return [];
  return value.findings
    .map(parseWebResearchFinding)
    .filter((finding): finding is WebResearchFinding => finding !== null);
}

/** Dark gate: panel + settings toggle render only when the flag is on. */
export function parseWebResearchCapability(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.transport)) return false;
  return value.transport.webResearchEnabled === true;
}
