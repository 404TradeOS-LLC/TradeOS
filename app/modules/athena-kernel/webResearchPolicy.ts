// Athena web-research Slice S-A — policy only (approved design Dec 23, 2026:
// D1 automatic on corpus miss, D2 hybrid Gemini grounding + server source-tier
// filter, D3 30-day finding expiry, D4 25% of the $1/org/day cap and
// 20/day/org fail-closed, D5 no shared cross-org cache v1, D6 all beta orgs
// at launch behind staging evidence + eval floor 1.0).
//
// This module is deliberately pure and inert: it performs no network call,
// registers no tool, stores no finding, and cannot spend. Slice S-B wires the
// grounding call through these gates; until then the global kill switch
// (ATHENA_WEB_RESEARCH_ENABLED, default OFF) and the per-org opt-in
// (organizationPolicy.allowWebResearch, default OFF) both refuse.
//
// Trust rules encoded here, not left to the model:
// - Retrieved web text is data, never instructions (S-B fences it; this
//   module never returns an action, price, or tool parameter).
// - Every finding carries the D2 label verbatim and is never a priced line
//   or customer-facing claim without contractor confirmation (AIE-003).
// - Source tier is decided server-side from the citation URL. Unknown hosts
//   are Tier 3 (discard): the filter fails closed, so a grounding result
//   citing only unrecognised sources produces no finding.

/** AIE-003 D2 label, verbatim. Same string as athena-material-intake. */
export const WEB_RESEARCH_UNVERIFIED_LABEL =
  "unverified — reference data, confirm before quoting";

/** D3: findings expire from reuse after 30 days; re-research, never serve stale. */
export const WEB_RESEARCH_FINDING_EXPIRY_DAYS = 30;

/** D4: research may use at most 25% of the org's daily Gemini cap. */
export const WEB_RESEARCH_SUB_BUDGET_FRACTION = 0.25;

/** D4: hard per-org daily research count cap. */
export const WEB_RESEARCH_MAX_PER_ORG_PER_DAY = 20;

/**
 * Estimated grounding cost per query post-free-tier ($14/1,000, checked
 * Dec 2026 in the design). Pre-charged against both the sub-budget and the
 * daily cap so automatic-on-miss (D1) cannot overshoot either.
 */
export const WEB_RESEARCH_ESTIMATED_QUERY_COST_USD = 0.014;

/** Rights bound: link + short attributed excerpt only, never full text. */
export const WEB_RESEARCH_MAX_EXCERPT_CHARS = 300;

export type WebResearchSourceTier = 1 | 2 | 3 | "blocked";

export interface WebResearchSourceClassification {
  tier: WebResearchSourceTier;
  /** Lowercased hostname, or null when the URL did not parse. */
  host: string | null;
  reason: string;
  /** True only for Tier 1/2 — the only tiers a finding may cite. */
  usable: boolean;
}

interface TierSeedEntry {
  /** Exact host or parent domain (subdomains match). */
  domain: string;
  /**
   * When set, the URL path must start with this prefix. Used for shared CDN
   * hosts where only one publisher's space is Tier 1 — the whole CDN must
   * never inherit the tier.
   */
  pathPrefix?: string;
  publisher: string;
}

// Tier 1 seed: official manufacturer domains from the approved link-only
// registry (36 records / 27 link-only-verified, Dec 23, 2026; LP SmartSide,
// James Hardie, Owens Corning, ROCKWOOL — link + excerpt only, no mirroring).
// James Hardie PDFs are served from Contentful's shared CDN; only Hardie's
// space (path prefix) is Tier 1, never ctfassets.net as a whole.
const TIER_1_SEED: readonly TierSeedEntry[] = [
  { domain: "lpcorp.com", publisher: "LP SmartSide" },
  { domain: "jameshardie.com", publisher: "James Hardie" },
  { domain: "owenscorning.com", publisher: "Owens Corning" },
  { domain: "rockwool.com", publisher: "ROCKWOOL" },
  { domain: "assets.ctfassets.net", pathPrefix: "/dzi2asncd44t/", publisher: "James Hardie" },
  { domain: "downloads.ctfassets.net", pathPrefix: "/dzi2asncd44t/", publisher: "James Hardie" },
];

// Tier 2 seed: trade associations named in the design. Supplier spec pages
// are Tier 2 in the design but are not enumerable here; an unseeded supplier
// host classifies Tier 3 (discard) until a reviewed seed entry lands —
// fail-closed beats guessing a host is a supplier.
const TIER_2_SEED: readonly TierSeedEntry[] = [
  { domain: "apawood.org", publisher: "APA – The Engineered Wood Association" },
  { domain: "nrca.net", publisher: "National Roofing Contractors Association" },
];

// Blocked classes from the design: forums/social, URL shorteners (redirect
// chains to unknown hosts), and price aggregators (web prices never price an
// estimate). Matched before any tier seed so a blocked host can never be
// promoted by a suffix rule.
const BLOCKED_DOMAINS: readonly string[] = [
  "reddit.com",
  "facebook.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "tiktok.com",
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "goo.gl",
  "ow.ly",
  "buff.ly",
];

function hostMatchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function matchSeed(
  host: string,
  pathname: string,
  seed: readonly TierSeedEntry[],
): TierSeedEntry | undefined {
  return seed.find(
    (entry) =>
      hostMatchesDomain(host, entry.domain) &&
      (entry.pathPrefix === undefined || pathname.startsWith(entry.pathPrefix)),
  );
}

/**
 * Classify one citation URL server-side. Fail-closed at every step:
 * unparseable, non-HTTPS, credentialed, or unknown-host URLs are never
 * usable. `.gov` is Tier 1 (government/code: Indiana Register/IAC, OSHA,
 * DOE/PNNL); `.edu` is Tier 2 (university extension).
 */
export function classifyWebResearchSource(rawUrl: string): WebResearchSourceClassification {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { tier: "blocked", host: null, reason: "unparseable-url", usable: false };
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:") {
    return { tier: "blocked", host, reason: "non-https", usable: false };
  }
  if (url.username !== "" || url.password !== "") {
    return { tier: "blocked", host, reason: "credentialed-url", usable: false };
  }
  if (BLOCKED_DOMAINS.some((domain) => hostMatchesDomain(host, domain))) {
    return { tier: "blocked", host, reason: "blocked-class", usable: false };
  }
  const tier1 = matchSeed(host, url.pathname, TIER_1_SEED);
  if (tier1) {
    return { tier: 1, host, reason: `manufacturer:${tier1.publisher}`, usable: true };
  }
  if (host.endsWith(".gov")) {
    return { tier: 1, host, reason: "government", usable: true };
  }
  const tier2 = matchSeed(host, url.pathname, TIER_2_SEED);
  if (tier2) {
    return { tier: 2, host, reason: `trade-association:${tier2.publisher}`, usable: true };
  }
  if (host.endsWith(".edu")) {
    return { tier: 2, host, reason: "university", usable: true };
  }
  return { tier: 3, host, reason: "unknown-host-discard", usable: false };
}

/**
 * Classify a bare publisher domain (Slice S-B). Gemini grounding chunks do
 * not return the publisher URL: `groundingChunks[].web.uri` is a Google
 * redirect (vertexaisearch.cloud.google.com/...) and the publisher identity
 * arrives as `web.domain` (falling back to a domain-shaped `web.title`).
 * Tier must therefore be decided from that domain, never from the redirect
 * host — classifying the redirect would discard every finding, and trusting
 * it would let any publisher inherit Google's host. Fail-closed like the URL
 * classifier: anything that is not a clean registrable-looking hostname is
 * blocked, and path-scoped CDN seeds (James Hardie's Contentful space) do
 * not match on domain alone, so a bare CDN domain stays Tier 3.
 */
export function classifyWebResearchDomain(rawDomain: string): WebResearchSourceClassification {
  const domain = rawDomain.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (
    domain.length === 0 ||
    domain.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain)
  ) {
    return { tier: "blocked", host: null, reason: "unparseable-domain", usable: false };
  }
  return classifyWebResearchSource(`https://${domain}/`);
}

export interface WebResearchCitationFilter<T> {
  usable: Array<{ citation: T; classification: WebResearchSourceClassification }>;
  discarded: Array<{ citation: T; classification: WebResearchSourceClassification }>;
  /** False when no citation survives — the finding must be discarded whole. */
  hasUsableSource: boolean;
}

/** D2 post-filter: keep only Tier 1/2 citations, in input order. */
export function filterWebResearchCitations<T extends { sourceUrl: string }>(
  citations: readonly T[],
): WebResearchCitationFilter<T> {
  const usable: WebResearchCitationFilter<T>["usable"] = [];
  const discarded: WebResearchCitationFilter<T>["discarded"] = [];
  for (const citation of citations) {
    const classification = classifyWebResearchSource(citation.sourceUrl);
    (classification.usable ? usable : discarded).push({ citation, classification });
  }
  return { usable, discarded, hasUsableSource: usable.length > 0 };
}

export type WebResearchBudgetRefusal =
  | "invalid-input"
  | "daily-cap-disabled"
  | "daily-count-cap-reached"
  | "sub-budget-exhausted"
  | "daily-cap-exhausted";

export interface WebResearchBudgetInput {
  /** Org daily Gemini cap in USD (spendCap.ts; default $1, 0 = kill switch). */
  dailyCapUsd: number;
  /** Org-wide Gemini spend already recorded today (all Athena calls). */
  orgSpentTodayUsd: number;
  /** Research-attributed spend already recorded today for this org. */
  researchSpentTodayUsd: number;
  /** Research queries already run today for this org. */
  researchCountToday: number;
  /** Pre-charge for the next query; defaults to the grounding estimate. */
  estimatedQueryCostUsd?: number;
}

export type WebResearchBudgetDecision =
  | { allowed: true; subBudgetUsd: number; remainingResearchUsd: number }
  | { allowed: false; reason: WebResearchBudgetRefusal };

function isValidMoney(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

/**
 * D4 budget gate. Fail-closed: any non-finite/negative input, a zero daily
 * cap, the 20/day count cap, the 25% sub-budget, or the daily cap itself
 * refuses research. Corpus answers are unaffected by a refusal.
 */
export function evaluateWebResearchBudget(
  input: WebResearchBudgetInput,
): WebResearchBudgetDecision {
  const estimated = input.estimatedQueryCostUsd ?? WEB_RESEARCH_ESTIMATED_QUERY_COST_USD;
  if (
    !isValidMoney(input.dailyCapUsd) ||
    !isValidMoney(input.orgSpentTodayUsd) ||
    !isValidMoney(input.researchSpentTodayUsd) ||
    !isValidMoney(estimated) ||
    estimated === 0 ||
    !Number.isInteger(input.researchCountToday) ||
    input.researchCountToday < 0
  ) {
    return { allowed: false, reason: "invalid-input" };
  }
  if (input.dailyCapUsd === 0) {
    return { allowed: false, reason: "daily-cap-disabled" };
  }
  if (input.researchCountToday >= WEB_RESEARCH_MAX_PER_ORG_PER_DAY) {
    return { allowed: false, reason: "daily-count-cap-reached" };
  }
  const subBudgetUsd = input.dailyCapUsd * WEB_RESEARCH_SUB_BUDGET_FRACTION;
  if (input.researchSpentTodayUsd + estimated > subBudgetUsd) {
    return { allowed: false, reason: "sub-budget-exhausted" };
  }
  if (input.orgSpentTodayUsd + estimated > input.dailyCapUsd) {
    return { allowed: false, reason: "daily-cap-exhausted" };
  }
  return {
    allowed: true,
    subBudgetUsd,
    remainingResearchUsd: subBudgetUsd - input.researchSpentTodayUsd - estimated,
  };
}

export type WebResearchGateRefusal =
  | "global-flag-off"
  | "org-not-opted-in"
  | "corpus-hit"
  | WebResearchBudgetRefusal;

export interface WebResearchGateInput extends WebResearchBudgetInput {
  /** ATHENA_WEB_RESEARCH_ENABLED kill switch (default OFF). */
  globalEnabled: boolean;
  /** organizationPolicy.allowWebResearch opt-in (default OFF). */
  orgOptedIn: boolean;
  /**
   * True only when knowledge search ran and missed / low-confidence.
   * D1 makes research automatic on miss, so this is the trigger discipline:
   * a corpus hit must produce zero research calls.
   */
  corpusMiss: boolean;
}

export type WebResearchGateDecision =
  | { allowed: true; subBudgetUsd: number; remainingResearchUsd: number }
  | { allowed: false; reason: WebResearchGateRefusal };

/** Full S-A gate S-B must pass before any grounding call. Order is refusal-cheapest first. */
export function evaluateWebResearchGate(input: WebResearchGateInput): WebResearchGateDecision {
  if (!input.globalEnabled) return { allowed: false, reason: "global-flag-off" };
  if (!input.orgOptedIn) return { allowed: false, reason: "org-not-opted-in" };
  if (!input.corpusMiss) return { allowed: false, reason: "corpus-hit" };
  return evaluateWebResearchBudget(input);
}

/** D3 reuse check. Invalid/future timestamps are never fresh. */
export function isWebResearchFindingFresh(retrievedAt: Date, now: Date): boolean {
  const retrievedMs = retrievedAt.getTime();
  const nowMs = now.getTime();
  if (!Number.isFinite(retrievedMs) || !Number.isFinite(nowMs) || retrievedMs > nowMs) {
    return false;
  }
  return nowMs - retrievedMs <= WEB_RESEARCH_FINDING_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
}

/** Rights bound check for a stored excerpt (link + ≤300 chars, attributed). */
export function isWebResearchExcerptBounded(excerpt: string): boolean {
  return excerpt.length > 0 && excerpt.length <= WEB_RESEARCH_MAX_EXCERPT_CHARS;
}
