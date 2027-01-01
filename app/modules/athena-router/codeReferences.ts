// Keep location extraction explicit. Project scope and inferred locations do
// not establish the authority having jurisdiction.
const US_STATES = new Map([
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"],
  ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"],
  ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"],
  ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"],
  ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"],
  ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"],
  ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"],
  ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"],
  ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"],
  ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"], ["SC", "South Carolina"],
  ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"],
  ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"],
  ["WI", "Wisconsin"], ["WY", "Wyoming"], ["DC", "District of Columbia"],
]);
const STATE_CODES_BY_NAME = new Map([...US_STATES].map(([code, name]) => [name.toLowerCase(), code]));
const REFERENCE_REQUEST = /^(?:please +)?(?:what\b|which\b|find\b|show\b|list\b|look up\b|do (?:i|we) need\b)/i;
const CODE_OR_PERMIT = /\b(?:permits?|(?:building|construction|electrical|plumbing|mechanical|residential) codes?|code references)\b/i;
const RECORD_REQUEST = /\b(?:(?:my|our|existing) permits?|permit status)\b/i;
const LOCATION_SUFFIX = /^(?:([a-z][a-z .'-]{0,72})\s+county,\s*)?([a-z][a-z ]{1,23})[?!.]*$/i;
// City form ("Terre Haute, IN", "permit in Terre Haute, Indiana"):
// municipal passages key on US-<STATE>-<CITY>, so a city-form permit
// question must parse the city, not just county/state (data audit
// Jan 1). City names are capitalized words; the state must still
// resolve, so "roofing, IN" style fragments stay out via the caller
// requiring a code/permit context or a bare-location reply.
const CITY_LOCATION_SUFFIX = /^([A-Z][a-z]+(?:[ .'-][A-Z][a-z]+){0,3}),\s*([A-Za-z][A-Za-z ]{1,23})[?!.]*$/;

export interface ParsedLocation {
  state: string;
  county?: string;
  city?: string;
}

function parseLocationSegment(segment: string): ParsedLocation | null {
  const trimmed = segment.trim();
  const countyForm = LOCATION_SUFFIX.exec(trimmed);
  if (countyForm) {
    const [, county, rawState] = countyForm;
    const state = resolveStateCode(rawState.trim());
    if (state) return { state, ...(county ? { county: county.trim() } : {}) };
  }
  const cityForm = CITY_LOCATION_SUFFIX.exec(trimmed);
  if (cityForm) {
    const [, city, rawState] = cityForm;
    const state = resolveStateCode(rawState.trim());
    if (state) return { state, city: city.trim() };
  }
  return null;
}

export function isCodeReferenceRequest(message: string): boolean {
  return (
    (REFERENCE_REQUEST.test(message) &&
      CODE_OR_PERMIT.test(message) &&
      !RECORD_REQUEST.test(message)) ||
    // A bare location is the answer to the kernel's "Which state is the
    // job in?" clarification; the chat route sends only the new reply, so
    // the location alone must still route to the lookup.
    parseBareLocation(message) !== null
  );
}

const SPECIFIC_TOPICS = [
  ["electrical", /\belectrical\b/i],
  ["signage", /\b(?:signage|sign permits?)\b/i],
  ["structural", /\bstructural\b/i],
  ["right-of-way", /\bright[- ]of[- ]way\b/i],
] as const;
type SpecificTopic = (typeof SPECIFIC_TOPICS)[number][0];

export function parseCodeReferenceQuery(message: string): ParsedLocation & { topic?: SpecificTopic } | null {
  const segments = message.trim().split(/\b(?:in|for)\s+/i);
  // A bare location reply ("Vigo County, IN") carries no "in"/"for"
  // segment — see parseBareLocation below.
  if (segments.length < 2) return parseBareLocation(message);
  // The location need not be the final segment: "What permits do I need
  // in Texas for electrical work?" splits after both "in" and "for", and
  // only the middle segment is the location. Try each segment in order;
  // the first that resolves to a real state wins, and the topic is
  // matched against the rest of the message.
  for (let i = 1; i < segments.length; i++) {
    const location = parseLocationSegment(segments[i]);
    if (!location) continue;
    const request = [...segments.slice(0, i), ...segments.slice(i + 1)].join(" ");
    const topics = SPECIFIC_TOPICS.filter(([, pattern]) => pattern.test(request));
    return {
      ...location,
      ...(topics.length === 1 ? { topic: topics[0][0] } : {}),
    };
  }
  return null;
}

/**
 * AIE-011 (CodeRabbit round on PR #1280): the document search terms
 * for a question, with the parsed location removed. "How much does a
 * scaffold cost in Vigo County, IN?" must not send "vigo" and
 * "county" as search terms: the federal scaffold passage is admitted
 * by the jurisdiction filter (US governs Vigo County) but the scorer
 * rejects it because the passage never mentions Vigo — AND semantics
 * on both the Postgres candidate fetch and the in-process scorer.
 * The location stays in the jurisdiction filter, and the original
 * message still goes to generation. When no location parses — or
 * stripping it would leave nothing (a bare location reply such as
 * "Vigo County, IN") — the message is returned unchanged, so that
 * path keeps today's behavior. Mirrors parseCodeReferenceQuery's
 * segment walk: the first segment that resolves to a real state is
 * the location.
 */
export function deriveDocumentSearchQuery(message: string): string {
  const segments = message.trim().split(/\b(?:in|for)\s+/i);
  for (let i = 1; i < segments.length; i++) {
    if (!parseLocationSegment(segments[i])) continue;
    const stripped = [...segments.slice(0, i), ...segments.slice(i + 1)]
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return stripped.length > 0 ? stripped : message.trim();
  }
  return message.trim();
}

// State codes are uppercase in US_STATES; accept "tx" as well as "TX".
// The full-name lookup stays case-insensitive ("texas" -> "TX").
function resolveStateCode(rawState: string): string | undefined {
  return US_STATES.has(rawState.toUpperCase())
    ? rawState.toUpperCase()
    : STATE_CODES_BY_NAME.get(rawState.toLowerCase());
}

// Parses a bare location reply ("Vigo County, IN", "IN", "Texas") — the
// answer to the kernel's "Which state is the job in?" clarification. The
// chat route sends only the new reply to the kernel, so the original
// permit question is gone; the location alone must still complete the
// lookup (the code-reference tool accepts a topic-less {state, county}
// input). Anchored: the whole message must be just a location, so
// "What's the price of copper in Texas?" never matches here — and the
// state resolution rejects non-state text, so "Submit a permit in IN."
// stays out too.
export function parseBareLocation(message: string): ParsedLocation | null {
  const trimmed = message.trim();
  // Explicit county form wins over the city fallback ("Vigo County,
  // indiana" is a county, not a city named Vigo County).
  if (/\bcounty,/i.test(trimmed)) {
    const countyForm = LOCATION_SUFFIX.exec(trimmed);
    if (countyForm?.[1]) {
      const state = resolveStateCode(countyForm[2].trim());
      if (state) return { state, county: countyForm[1].trim() };
    }
  }
  // City form: "Terre Haute, IN" is a bare location reply too.
  const cityForm = CITY_LOCATION_SUFFIX.exec(trimmed);
  if (cityForm) {
    const state = resolveStateCode(cityForm[2].trim());
    if (state) return { state, city: cityForm[1].trim() };
  }
  const location = LOCATION_SUFFIX.exec(trimmed);
  if (!location) return null;
  const [, county, rawState] = location;
  const stateText = rawState.trim();
  // CodeRabbit: "Hi" and "Ok" are conversational words, not Hawaii and
  // Oklahoma. A two-letter bare code must be typed in uppercase to count
  // as a code; full state names stay case-insensitive. (Inside a full
  // question — "Do I need a permit in tx?" — lowercase codes still
  // resolve through the segment path above; only the bare-reply path is
  // strict.) Residual ambiguity: an all-caps "OK" acknowledgment would
  // still route to the lookup; it is a read-only reference search, and
  // blocking "OK" would break a real Oklahoma reply.
  if (/^[a-z]{2}$/i.test(stateText) && stateText !== stateText.toUpperCase()) return null;
  const state = resolveStateCode(stateText);
  if (!state) return null;
  return {
    state,
    ...(county ? { county: county.trim() } : {}),
  };
}
