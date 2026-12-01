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

export function isCodeReferenceRequest(message: string): boolean {
  return REFERENCE_REQUEST.test(message) && CODE_OR_PERMIT.test(message) && !RECORD_REQUEST.test(message);
}

const SPECIFIC_TOPICS = [
  ["electrical", /\belectrical\b/i],
  ["signage", /\b(?:signage|sign permits?)\b/i],
  ["structural", /\bstructural\b/i],
  ["right-of-way", /\bright[- ]of[- ]way\b/i],
] as const;
type SpecificTopic = (typeof SPECIFIC_TOPICS)[number][0];

export function parseCodeReferenceQuery(message: string): { state: string; county?: string; topic?: SpecificTopic } | null {
  const segments = message.trim().split(/\b(?:in|for)\s+/i);
  if (segments.length < 2) return null;
  const location = LOCATION_SUFFIX.exec(segments[segments.length - 1]);
  if (!location) return null;

  const [, county, rawState] = location;
  const stateName = rawState.trim();
  const state = US_STATES.has(stateName) ? stateName : STATE_CODES_BY_NAME.get(stateName.toLowerCase());
  if (!state) return null;
  const request = segments.slice(0, -1).join(" ");
  const topics = SPECIFIC_TOPICS.filter(([, pattern]) => pattern.test(request));
  return {
    state,
    ...(county ? { county: county.trim() } : {}),
    ...(topics.length === 1 ? { topic: topics[0][0] } : {}),
  };
}
