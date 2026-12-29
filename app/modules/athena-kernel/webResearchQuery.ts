// Athena web-research Slice S-C — PII-safe query construction (blocker (a)
// from the Dec 24 S-B review). The free-form question is NEVER forwarded:
// identifier-pattern redaction cannot reliably remove a customer name in
// prose ("what clearance does John Crowell's panel need?"), so the outbound
// query is built only from admitted technical subject data:
//
// - allowlisted trade/spec/code vocabulary and manufacturer phrases,
// - bounded specification tokens (2x6, 3/16, R-19, 15-amp, model codes),
// - code citations (NEC 210.8, IRC R302.1),
// - the caller-supplied product field, admitted through the same filter,
// - the caller-supplied jurisdiction, admitted only as a US state (name or
//   abbreviation) or a "<name> County" geography.
//
// Everything else — proper names, quoted spans, possessives, street
// addresses, org/customer wording, free prose — is dropped by construction,
// not redacted after the fact. A question with too little admitted technical
// subject refuses instead of researching a guess. The identifier-pattern
// redactor below stays as a second line over the admitted output.

export type WebResearchQueryClass =
  | "install_spec"
  | "code_permit"
  | "product_compatibility"
  | "method";

// Bounded quantifiers throughout (CodeQL polynomial-ReDoS): every
// user-input pattern caps its repetitions.
// Patterns that must never leave in an outbound query (second line; the
// allowlist above is the first).
const PII_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,255}\.[A-Z]{2,24}/gi, // email
  /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/g, // phone, separated
  /\(\d{3}\)\s?\d{3}[-.\s]?\d{4}\b/g, // phone, parenthesized area code
  /\b(?:\+?1)?\d{10}\b/g, // phone, contiguous ten digits
  /\b\d{3}-\d{2}-\d{4}\b/g, // SSN-shaped
  /\b\d(?:[ -]?\d){12,18}\b/g, // card-shaped digit runs
  /\b\d{1,6}\s{1,3}[A-Za-z0-9.'-]{1,30}(?:\s{1,3}[A-Za-z0-9.'-]{1,30}){0,3}\s{1,3}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Ln|Lane|Dr|Drive|Ct|Court|Pl|Place|Hwy|Highway)\b\.?/gi, // street address
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, // UUID
  /https?:\/\/\S{1,2048}/gi, // URLs (may carry tokens / customer links)
];

export function redactWebResearchQueryText(text: string): string {
  let redacted = text;
  for (const pattern of PII_PATTERNS) redacted = redacted.replace(pattern, " ");
  return redacted.replace(/\s+/g, " ").trim();
}

// Manufacturer / product phrases admitted as units. A bare surname that
// happens to match a manufacturer ("Hardie" the customer) is the accepted
// homonym bound — it carries no identifying context into the query.
const ADMITTED_PHRASES: readonly string[] = [
  "james hardie", "hardie plank", "hardieplank", "lp smartside", "smartside",
  "owens corning", "rockwool", "gaf timberline", "timberline", "certainteed",
  "tyvek", "zip system", "advantech", "huber", "simpson strong-tie",
  "strong-tie", "trex", "azek", "fiber cement", "engineered wood",
  "vapor barrier", "air barrier", "house wrap", "ice and water shield",
  "ice dam", "drip edge", "step flashing", "counter flashing", "kickout flashing",
  "ridge vent", "soffit vent", "gable vent", "attic ventilation",
  "load bearing", "bearing wall", "shear wall", "rim joist", "floor joist",
  "ceiling joist", "roof truss", "truss", "header", "king stud", "jack stud",
  "top plate", "bottom plate", "sill plate", "anchor bolt", "hold down",
  "hurricane tie", "joist hanger", "post base", "ledger board", "deck ledger",
  "guard rail", "guardrail", "handrail", "stair stringer", "riser", "tread",
  "egress window", "window well", "fire separation", "fire rating",
  "smoke alarm", "carbon monoxide", "gfci", "afci", "breaker panel",
  "service panel", "subpanel", "junction box", "conduit", "romex",
  "grounding electrode", "bonding", "receptacle", "dedicated circuit",
  "water heater", "expansion tank", "backflow preventer", "drain pipe",
  "vent stack", "p-trap", "shutoff valve", "supply line", "pex", "cpvc",
  "cast iron", "sewer line", "septic", "leach field", "french drain",
  "sump pump", "foundation wall", "footing", "stem wall", "slab on grade",
  "crawl space", "crawlspace", "basement", "retaining wall", "grade beam",
  "control joint", "expansion joint", "rebar", "wire mesh", "vapor retarder",
  "radiant barrier", "spray foam", "blown insulation", "batt insulation",
  "rigid foam", "xps", "eps", "polyiso", "mineral wool", "fiberglass",
  "cellulose", "drywall", "gypsum", "cement board", "backer board",
  "thinset", "grout", "tile", "laminate", "luxury vinyl", "hardwood",
  "subfloor", "underlayment", "roof deck", "decking", "shingle", "shingles",
  "asphalt shingle", "architectural shingle", "metal roof", "standing seam",
  "flat roof", "epdm", "tpo", "modified bitumen", "roof coating",
  "siding", "lap siding", "board and batten", "vinyl siding", "stucco",
  "brick veneer", "stone veneer", "trim", "fascia", "soffit", "gutter",
  "downspout", "window flashing", "door flashing", "threshold", "weatherstripping",
  "hvac", "furnace", "heat pump", "air conditioner", "condenser", "ductwork",
  "duct", "return air", "supply register", "thermostat", "mini split",
  "exhaust fan", "bath fan", "range hood", "makeup air", "combustion air",
  "flue", "chimney", "fireplace", "wood stove", "clearance to combustibles",
];

// Single technical terms. Deliberately no generic verbs/pronouns and no
// words that commonly double as surnames in a customer context.
const ADMITTED_TERMS: ReadonlySet<string> = new Set([
  // spec / measurement language
  "clearance", "spacing", "fastener", "fasteners", "nail", "nails", "screw",
  "screws", "bolt", "bolts", "anchor", "anchors", "torque", "span", "load",
  "loads", "deflection", "slope", "pitch", "grade", "setback", "height",
  "width", "depth", "thickness", "diameter", "radius", "angle", "gap",
  "overlap", "exposure", "offset", "tolerance", "minimum", "maximum",
  "required", "requirement", "requirements", "specification", "specifications",
  "spec", "specs", "installation", "install", "installed", "installing",
  "instructions", "manual", "guide", "guidance", "detail", "details",
  "assembly", "compatible", "compatibility", "approved", "listed", "rated",
  "rating", "ratings", "warranty", "maintenance", "repair", "replacement",
  "removal", "inspection", "inspect", "permit", "permits", "code", "codes",
  "ordinance", "regulation", "regulations", "standard", "standards",
  "section", "article", "table", "exception", "amendment", "edition",
  "nec", "irc", "ibc", "ifc", "imc", "ipc", "iecc", "nfpa", "osha", "iac",
  "ansi", "astm", "ul", "fm", "icc", "apa", "nrca", "ashrae", "acc a",
  // units
  "inch", "inches", "foot", "feet", "yard", "psi", "psf", "amp", "amps",
  "ampere", "volt", "volts", "watt", "watts", "gauge", "mil", "mils",
  "r-value", "u-factor", "cfm", "btu", "gpm", "sq", "square", "cubic",
  "gallon", "gallons", "pound", "pounds", "ounce", "ounces",
  // structure / envelope
  "roof", "roofing", "wall", "walls", "floor", "floors", "ceiling",
  "foundation", "concrete", "masonry", "brick", "block", "stone", "wood",
  "lumber", "plywood", "osb", "sheathing", "framing", "frame", "stud",
  "studs", "joist", "joists", "beam", "beams", "column", "post", "posts",
  "deck", "porch", "balcony", "stair", "stairs", "railing", "railings",
  "window", "windows", "door", "doors", "skylight", "vent", "vents",
  "ventilation", "insulation", "insulated", "flashing", "sealant", "caulk",
  "membrane", "barrier", "wrap", "felt", "paper", "primer", "paint",
  "coating", "adhesive", "mortar", "grout", "stucco", "siding", "trim",
  "gutter", "gutters", "drainage", "drain", "drains", "grading", "soil",
  "gravel", "sand", "aggregate", "cement", "asphalt", "shingle", "shingles",
  "metal", "steel", "aluminum", "copper", "galvanized", "stainless",
  "treated", "pressure-treated", "composite", "vinyl", "fiberglass",
  "cellulose", "foam", "mineral", "wool", "batt", "batts", "blown",
  // electrical / plumbing / mechanical
  "electrical", "circuit", "circuits", "breaker", "breakers", "panel",
  "panels", "wire", "wiring", "cable", "conduit", "outlet", "outlets",
  "switch", "switches", "lighting", "fixture", "fixtures", "grounding",
  "grounded", "bonding", "gfci", "afci", "generator", "battery", "solar",
  "plumbing", "pipe", "pipes", "piping", "valve", "valves", "faucet",
  "toilet", "shower", "tub", "sink", "water", "sewer", "septic", "well",
  "pump", "pumps", "heater", "heaters", "furnace", "boiler", "hvac",
  "duct", "ducts", "ductwork", "thermostat", "condenser", "evaporator",
  "refrigerant", "exhaust", "intake", "flue", "chimney", "fireplace",
  "alarm", "alarms", "detector", "detectors", "sprinkler", "sprinklers",
  "egress", "fire", "smoke", "carbon", "monoxide", "radon", "mold",
  "moisture", "condensation", "freeze", "frost", "snow", "wind", "seismic",
  "hurricane", "flood", "zone", "zones", "climate", "energy", "thermal",
  "air", "sealing", "leakage", "infiltration",
  // product / method words
  "paneling", "plank", "planks", "board", "boards", "sheet", "sheets",
  "roll", "rolls", "bundle", "bundles", "kit", "system", "systems",
  "method", "methods", "technique", "procedure", "sequence", "pattern",
  "layout", "joint", "joints", "butt", "seam", "seams", "edge", "edges", "corner",
  "corners", "surface", "substrate", "underlayment", "overlay", "layer",
  "layers", "course", "courses", "starter", "ridge", "valley", "hip",
  "eave", "eaves", "rake", "gable", "dormer", "chimney", "penetration",
  "penetrations", "boot", "collar", "cap", "caps", "screen", "screens",
  "louver", "louvers", "damper", "dampers", "filter", "filters",
]);

const US_STATES: ReadonlyMap<string, string> = new Map([
  ["alabama", "Alabama"], ["alaska", "Alaska"], ["arizona", "Arizona"],
  ["arkansas", "Arkansas"], ["california", "California"], ["colorado", "Colorado"],
  ["connecticut", "Connecticut"], ["delaware", "Delaware"], ["florida", "Florida"],
  ["georgia", "Georgia"], ["hawaii", "Hawaii"], ["idaho", "Idaho"],
  ["illinois", "Illinois"], ["indiana", "Indiana"], ["iowa", "Iowa"],
  ["kansas", "Kansas"], ["kentucky", "Kentucky"], ["louisiana", "Louisiana"],
  ["maine", "Maine"], ["maryland", "Maryland"], ["massachusetts", "Massachusetts"],
  ["michigan", "Michigan"], ["minnesota", "Minnesota"], ["mississippi", "Mississippi"],
  ["missouri", "Missouri"], ["montana", "Montana"], ["nebraska", "Nebraska"],
  ["nevada", "Nevada"], ["new hampshire", "New Hampshire"], ["new jersey", "New Jersey"],
  ["new mexico", "New Mexico"], ["new york", "New York"],
  ["north carolina", "North Carolina"], ["north dakota", "North Dakota"],
  ["ohio", "Ohio"], ["oklahoma", "Oklahoma"], ["oregon", "Oregon"],
  ["pennsylvania", "Pennsylvania"], ["rhode island", "Rhode Island"],
  ["south carolina", "South Carolina"], ["south dakota", "South Dakota"],
  ["tennessee", "Tennessee"], ["texas", "Texas"], ["utah", "Utah"],
  ["vermont", "Vermont"], ["virginia", "Virginia"], ["washington", "Washington"],
  ["west virginia", "West Virginia"], ["wisconsin", "Wisconsin"], ["wyoming", "Wyoming"],
  ["district of columbia", "District of Columbia"],
]);

const STATE_ABBREVIATIONS: ReadonlySet<string> = new Set([
  "al", "ak", "az", "ar", "ca", "co", "ct", "de", "fl", "ga", "hi", "id",
  "il", "in", "ia", "ks", "ky", "la", "me", "md", "ma", "mi", "mn", "ms",
  "mo", "mt", "ne", "nv", "nh", "nj", "nm", "ny", "nc", "nd", "oh", "ok",
  "or", "pa", "ri", "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv",
  "wi", "wy", "dc",
]);

const CLASS_FRAMING: Record<WebResearchQueryClass, readonly string[]> = {
  install_spec: ["manufacturer", "installation", "instructions"],
  code_permit: ["code", "requirement"],
  product_compatibility: ["compatibility", "specifications"],
  method: ["manufacturer", "guidance"],
};

const MAX_QUERY_CHARS = 300;
const MAX_SUBJECT_TOKENS = 24;

interface RawToken {
  lower: string;
  /** True when the source token started with an uppercase letter. */
  capitalized: boolean;
}

function tokenize(text: string): RawToken[] {
  // Quoted spans are dropped whole: names, addresses, and dictated notes
  // ride in quotes, and no admitted subject needs them.
  const withoutQuotes = text.replace(/"[^"]{0,500}"|'[^']{2,500}'|“[^”]{0,500}”/g, " ");
  const redacted = redactWebResearchQueryText(withoutQuotes);
  const tokens: RawToken[] = [];
  for (const match of redacted.matchAll(/[A-Za-z0-9][A-Za-z0-9./#-]{0,62}[A-Za-z0-9]|[A-Za-z0-9]/g)) {
    const raw = match[0];
    tokens.push({
      lower: raw.toLowerCase().replace(/[./-]{1,10}$/, ""),
      capitalized: /^[A-Z]/.test(raw),
    });
  }
  return tokens;
}

function isSpecToken(token: string): boolean {
  if (/\d{5,}/.test(token)) return false; // ZIP / phone / account runs
  return (
    /^\d{1,10}(?:x\d{1,10}){1,5}$/.test(token) || // 2x6, 2x4x8
    /^\d{1,10}\/\d{1,10}$/.test(token) || // 3/16, 5/8
    /^\d{1,10}\.\d{1,10}$/.test(token) || // section / decimal spec (admission gated by context below)
    /^r-?\d{1,10}$/.test(token) || // R-19
    /^#\d{1,10}$/.test(token) || // #8 screw
    /^\d{1,10}(?:\.\d{1,10})?(?:in|ft|mm|cm|psi|psf|amp|amps|a|v|w|ga|mil|lb|oz|cfm|btu|gpm)$/.test(token) ||
    /^\d{1,10}-(?:tab|ply|gauge|amp|volt|inch|ft|year|story|stories)$/.test(token) ||
    // Model codes only: digit-led (15lb, 3tab handled above) or a short
    // 1-3 letter prefix + digits (HT22, X200). A name+digits token
    // (john123) is identifier-shaped and admits nothing.
    /^\d{1,10}[a-z]{1,4}$/.test(token) ||
    /^[a-z]{1,3}\d{1,10}[a-z]?$/.test(token)
  );
}

/**
 * Admit technical subject tokens from free text. Order-preserving, deduped.
 * Pure numbers are admitted only next to an admitted technical/code token
 * (a year after NEC, a count before "inch") and never before a capitalized
 * word (the street-address shape "7933 Mulberry").
 */
export function admitTechnicalSubjectTokens(text: string): string[] {
  const tokens = tokenize(text);
  const admitted: string[] = [];
  const seen = new Set<string>();
  const push = (token: string) => {
    if (!seen.has(token) && admitted.length < MAX_SUBJECT_TOKENS) {
      seen.add(token);
      admitted.push(token);
    }
  };

  const consumed = new Array<boolean>(tokens.length).fill(false);
  // Phrases first, longest match wins at each position.
  const phrasesByFirst = new Map<string, string[][]>();
  for (const phrase of ADMITTED_PHRASES) {
    const parts = phrase.split(" ");
    const list = phrasesByFirst.get(parts[0]) ?? [];
    list.push(parts);
    phrasesByFirst.set(parts[0], list);
  }
  for (const list of phrasesByFirst.values()) list.sort((a, b) => b.length - a.length);

  for (let i = 0; i < tokens.length; i += 1) {
    if (consumed[i]) continue;
    const candidates = phrasesByFirst.get(tokens[i].lower) ?? [];
    let matched = false;
    for (const parts of candidates) {
      if (parts.every((part, offset) => tokens[i + offset]?.lower === part)) {
        push(parts.join(" "));
        for (let offset = 0; offset < parts.length; offset += 1) consumed[i + offset] = true;
        i += parts.length - 1;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    const token = tokens[i].lower;
    if (ADMITTED_TERMS.has(token)) {
      push(token);
      consumed[i] = true;
      continue;
    }
    // Hyphenated compound of admitted parts ("pressure-treated" is in the
    // set; this covers e.g. "fire-rated", "load-bearing" variants).
    if (token.includes("-")) {
      const parts = token.split("-");
      if (parts.every((part) => ADMITTED_TERMS.has(part) || isSpecToken(part))) {
        push(token);
        consumed[i] = true;
        continue;
      }
    }
    if (isSpecToken(token) && !/^\d{1,10}\.\d{1,10}$/.test(token)) {
      push(token);
      consumed[i] = true;
    }
  }

  // Second pass: bare numbers / decimal sections only in technical context.
  for (let i = 0; i < tokens.length; i += 1) {
    if (consumed[i]) continue;
    const token = tokens[i].lower;
    if (!/^\d{1,4}$/.test(token) && !/^\d{1,10}\.\d{1,10}(?:\.\d{1,10})?$/.test(token)) continue;
    const next = tokens[i + 1];
    if (next?.capitalized && !ADMITTED_TERMS.has(next.lower)) continue; // address shape
    const prevAdmitted = i > 0 && consumed[i - 1];
    const nextAdmitted = next !== undefined && consumed[i + 1];
    if (prevAdmitted || nextAdmitted) push(token);
  }
  return admitted;
}

/**
 * Admit a jurisdiction only as public geography: a US state name or
 * abbreviation, optionally with a "<words> County" prefix. A person's name
 * or a street address in this field admits nothing.
 */
export function admitJurisdiction(jurisdiction: string | undefined): string | null {
  if (!jurisdiction) return null;
  const clean = redactWebResearchQueryText(jurisdiction).toLowerCase().replace(/,/g, " ");
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 6) return null;
  let county: string | null = null;
  let rest = words;
  const countyIndex = words.indexOf("county");
  if (countyIndex > 0 && countyIndex <= 2) {
    const countyWords = words.slice(0, countyIndex);
    if (countyWords.every((word) => /^[a-z][a-z-]{0,30}$/.test(word))) {
      county = `${countyWords.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ")} County`;
      rest = words.slice(countyIndex + 1);
    }
  }
  const restText = rest.join(" ");
  const state = US_STATES.get(restText) ??
    (rest.length === 1 && STATE_ABBREVIATIONS.has(rest[0]) ? rest[0].toUpperCase() : null);
  if (!state && !county) return null;
  if (!state && rest.length > 0) return null;
  return [county, state].filter(Boolean).join(", ");
}

export interface WebResearchQueryBuild {
  /** Server-built outbound query; empty when the subject is insufficient. */
  query: string;
  /** Admitted technical subject tokens (audit/tests; never raw prose). */
  subjectTokens: string[];
  jurisdiction: string | null;
  sufficient: boolean;
}

/**
 * Build the outbound query from admitted technical subject data only.
 * Sufficient = at least two admitted subject tokens from question+product
 * (framing/jurisdiction do not count), so a name-only or vague question
 * refuses rather than spending on a guess.
 */
export function buildWebResearchQueryDetailed(input: {
  question: string;
  questionClass: WebResearchQueryClass;
  jurisdiction?: string;
  product?: string;
}): WebResearchQueryBuild {
  const subjectTokens = admitTechnicalSubjectTokens(input.question);
  if (input.product) {
    for (const token of admitTechnicalSubjectTokens(input.product)) {
      if (!subjectTokens.includes(token) && subjectTokens.length < MAX_SUBJECT_TOKENS) {
        subjectTokens.push(token);
      }
    }
  }
  const jurisdiction = admitJurisdiction(input.jurisdiction);
  const sufficient = subjectTokens.length >= 2;
  if (!sufficient) return { query: "", subjectTokens, jurisdiction, sufficient };
  const parts = [...subjectTokens];
  for (const framing of CLASS_FRAMING[input.questionClass]) {
    if (!parts.some((part) => part.split(" ").includes(framing))) parts.push(framing);
  }
  if (jurisdiction) parts.push(jurisdiction);
  const query = redactWebResearchQueryText(parts.join(" ")).slice(0, MAX_QUERY_CHARS).trim();
  return { query, subjectTokens, jurisdiction, sufficient: query.length > 0 };
}

export function buildWebResearchQuery(input: {
  question: string;
  questionClass?: WebResearchQueryClass;
  jurisdiction?: string;
  product?: string;
}): string {
  return buildWebResearchQueryDetailed({
    ...input,
    questionClass: input.questionClass ?? "method",
  }).query;
}
