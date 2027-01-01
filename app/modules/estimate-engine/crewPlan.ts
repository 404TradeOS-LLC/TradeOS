/**
 * Internal Crew Plan (Billy, Jan 1 2027): every estimate gets a
 * Billy-only schedule / helper-allocation recommendation — how much
 * help, which days, what the helper does vs. what the lead keeps —
 * so help is allocated where it pays instead of overspent.
 *
 * Deterministic logic over the estimate's labor lines (no model call,
 * no invented helper wage): the guardrail is expressed in helper
 * hours and helper share of total labor hours. Skilled work stays
 * with the lead (tile, drywall finish, fixtures/faucet, spray work,
 * electrical/plumbing, concrete cutting); helper-friendly work
 * (washing, cleaning, masking, sanding, roll/brush paint, demo,
 * haul-off, landscaping) is mostly helper hours with the lead on
 * setup, edges, and quality. Everything else splits.
 *
 * INTERNAL ONLY: the plan lives on the estimate behind
 * ESTIMATE_CREW_PLAN_ENABLED (default OFF, exact "true") and is
 * served only on the authenticated internal estimate routes. It is
 * never part of proposal, portal, invoice, or PDF payloads — those
 * renderers build from line items and proposal fields and have no
 * crew-plan input. On accepted-proposal job creation the saved plan
 * is copied into the job's manager-only accepted baseline.
 */

export const CREW_PLAN_FLAG = "ESTIMATE_CREW_PLAN_ENABLED";

export function isCrewPlanEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[CREW_PLAN_FLAG] === "true";
}

export interface CrewPlanLineInput {
  description: string;
  section?: string | null;
  costType?: string | null;
  quantity: number;
  unitOfMeasure: string;
}

export type CrewAllocationKind = "lead" | "helper" | "split";

export interface CrewPlanAllocation {
  description: string;
  section: string;
  kind: CrewAllocationKind;
  hours: number;
  leadHours: number;
  helperHours: number;
  reason: string;
}

export interface CrewPlanDay {
  day: number;
  leadTasks: string[];
  helperTasks: string[];
  leadHours: number;
  helperHours: number;
}

export interface CrewPlanRecommendation {
  totalLaborHours: number;
  leadHours: number;
  helperHours: number;
  /** Helper hours as a percent of total labor hours (0–100). */
  helperSharePct: number;
  recommendedHelpers: number;
  /** Helper-days at 8h (summed across helpers). */
  helperDays: number;
  elapsedDaysSolo: number;
  elapsedDaysWithHelp: number;
  allocations: CrewPlanAllocation[];
  days: CrewPlanDay[];
  guardrail: {
    /** Recommended ceiling for helper share of labor hours. */
    maxHelperSharePct: number;
    status: "ok" | "watch" | "over";
    message: string;
  };
  /** Labor lines whose hours could not be read (non-hourly unit). */
  unmeasuredLaborLines: string[];
  summary: string;
}

/** Contractor-edited plan, stored verbatim on the estimate. */
export interface SavedCrewPlan {
  version: 1;
  helperCount: number;
  helperDays: number;
  notes: string;
  allocations: Array<{
    description: string;
    section: string;
    leadHours: number;
    helperHours: number;
  }>;
  updatedAt: string;
}

const HOURS_PER_DAY = 8;
export const MAX_HELPER_SHARE_PCT = 40;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function isHourlyCrewUnit(unitOfMeasure: string): boolean {
  return ["hr", "hour", "hours"].includes(unitOfMeasure.trim().toLowerCase());
}

// Skilled work the lead keeps. Checked before helper keywords so a
// combined line ("drywall + paint", "prep and install tile") stays
// with the lead instead of leaking finish hours to the helper.
const LEAD_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\btile\b|\bgrout\b/, reason: "Tile work stays with the lead" },
  { pattern: /drywall|mud|tape|skim|popcorn/, reason: "Drywall finish stays with the lead" },
  { pattern: /plumbing|fixture|faucet|vanity|toilet|water heater|shutoff|supply line/, reason: "Fixtures and plumbing stay with the lead" },
  { pattern: /spray/, reason: "Spray work stays with the lead" },
  { pattern: /electrical|gfci|outlet|light fixture|exhaust fan|wiring/, reason: "Electrical stays with the lead" },
  { pattern: /concrete|channel|threshold patch|spall/, reason: "Concrete work stays with the lead" },
  { pattern: /finish|trim install|casing|base trim|hardware install|lock|deadbolt/, reason: "Finish work stays with the lead" },
];

const HELPER_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /pressure wash|wash|clean|scrub/, reason: "Washing/cleaning is helper work" },
  { pattern: /demo|demolition|cleanout|haul|debris|dump/, reason: "Demo and haul-off are helper work" },
  { pattern: /mask|drop cloth|plastic|protect/, reason: "Masking and protection are helper work" },
  { pattern: /sand|scrape|prep/, reason: "Sanding/prep is helper work" },
  { pattern: /ivy|landscape|brush|yard|tree|fence/, reason: "Exterior volume work suits a helper" },
  { pattern: /roll|brush paint|paint.*(fence|deck|door|exterior|siding)/, reason: "Roll/brush paint volume suits a helper" },
  { pattern: /paint/, reason: "Paint volume suits a helper; lead keeps edges" },
];

function classify(description: string): { kind: CrewAllocationKind; helperShare: number; reason: string } {
  const text = description.toLowerCase();
  for (const { pattern, reason } of LEAD_PATTERNS) {
    if (pattern.test(text)) return { kind: "lead", helperShare: 0, reason };
  }
  for (const { pattern, reason } of HELPER_PATTERNS) {
    // Helper does the volume; the lead keeps setup, edges, and QC.
    if (pattern.test(text)) return { kind: "helper", helperShare: 0.7, reason };
  }
  return { kind: "split", helperShare: 0.4, reason: "General labor splits lead/helper" };
}

export function buildCrewPlanRecommendation(lines: CrewPlanLineInput[]): CrewPlanRecommendation {
  const allocations: CrewPlanAllocation[] = [];
  const unmeasuredLaborLines: string[] = [];

  for (const line of lines) {
    if ((line.costType ?? "other") !== "labor") continue;
    const hours = Number(line.quantity);
    if (!isHourlyCrewUnit(line.unitOfMeasure) || !Number.isFinite(hours) || hours <= 0) {
      unmeasuredLaborLines.push(line.description);
      continue;
    }
    const { kind, helperShare, reason } = classify(line.description);
    const helperHours = round1(hours * helperShare);
    allocations.push({
      description: line.description,
      section: line.section?.trim() || "General",
      kind,
      hours: round1(hours),
      leadHours: round1(hours - helperHours),
      helperHours,
      reason,
    });
  }

  const totalLaborHours = round1(allocations.reduce((sum, a) => sum + a.hours, 0));
  let helperHours = round1(allocations.reduce((sum, a) => sum + a.helperHours, 0));
  // Under half a day of helper work is not worth bringing help in:
  // fold those hours back to the lead so allocations, day plan, and
  // guardrail all describe the solo plan actually recommended.
  if (helperHours < 4) {
    for (const allocation of allocations) {
      allocation.leadHours = allocation.hours;
      allocation.helperHours = 0;
    }
    helperHours = 0;
  }
  const leadHours = round1(totalLaborHours - helperHours);
  const helperSharePct = totalLaborHours > 0 ? round1((helperHours / totalLaborHours) * 100) : 0;

  const recommendedHelpers = helperHours < 4 ? 0 : Math.min(3, Math.max(1, Math.ceil(helperHours / 40)));
  const helperDays = recommendedHelpers === 0 ? 0 : Math.ceil(helperHours / HOURS_PER_DAY);
  const elapsedDaysSolo = totalLaborHours > 0 ? Math.ceil(totalLaborHours / HOURS_PER_DAY) : 0;
  const elapsedDaysWithHelp =
    totalLaborHours === 0
      ? 0
      : recommendedHelpers === 0
        ? elapsedDaysSolo
        : Math.max(
            Math.ceil(leadHours / HOURS_PER_DAY),
            Math.ceil(helperHours / (HOURS_PER_DAY * recommendedHelpers)),
            Math.ceil(totalLaborHours / (HOURS_PER_DAY * (1 + recommendedHelpers)))
          );

  // Day plan: walk allocations in estimate order, splitting each
  // across days at the remaining lead/helper daily capacity so no
  // day exceeds 8h for the lead or 8h per helper.
  const days: CrewPlanDay[] = [];
  const helperDailyCap = HOURS_PER_DAY * Math.max(recommendedHelpers, 1);
  let current: CrewPlanDay | null = null;
  const openDay = (): CrewPlanDay => {
    current = { day: days.length + 1, leadTasks: [], helperTasks: [], leadHours: 0, helperHours: 0 };
    days.push(current);
    return current;
  };
  for (const allocation of allocations) {
    let leadLeft = allocation.leadHours;
    let helperLeft = recommendedHelpers > 0 ? allocation.helperHours : 0;
    while (leadLeft > 0 || helperLeft > 0) {
      const day: CrewPlanDay = current ?? openDay();
      const leadRoom = round1(HOURS_PER_DAY - day.leadHours);
      const helperRoom = round1(helperDailyCap - day.helperHours);
      if ((leadLeft > 0 && leadRoom <= 0) || (helperLeft > 0 && helperRoom <= 0 && leadLeft <= 0)) {
        openDay();
        continue;
      }
      const leadTake = Math.min(leadLeft, Math.max(leadRoom, 0));
      const helperTake = Math.min(helperLeft, Math.max(helperRoom, 0));
      if (leadTake > 0) {
        if (!day.leadTasks.includes(allocation.description)) day.leadTasks.push(allocation.description);
        day.leadHours = round1(day.leadHours + leadTake);
        leadLeft = round1(leadLeft - leadTake);
      }
      if (helperTake > 0) {
        if (!day.helperTasks.includes(allocation.description)) day.helperTasks.push(allocation.description);
        day.helperHours = round1(day.helperHours + helperTake);
        helperLeft = round1(helperLeft - helperTake);
      }
      if (leadTake === 0 && helperTake === 0) openDay();
    }
  }

  const guardrailStatus: CrewPlanRecommendation["guardrail"]["status"] =
    helperSharePct > 50 ? "over" : helperSharePct > MAX_HELPER_SHARE_PCT ? "watch" : "ok";
  const guardrailMessage =
    guardrailStatus === "over"
      ? `Helper hours are ${helperSharePct}% of labor — over half the job. Trim helper days or move volume back to the lead before committing.`
      : guardrailStatus === "watch"
        ? `Helper hours are ${helperSharePct}% of labor, above the ${MAX_HELPER_SHARE_PCT}% guardrail. Worth it only if the elapsed-day savings matter.`
        : `Helper hours are ${helperSharePct}% of labor, inside the ${MAX_HELPER_SHARE_PCT}% guardrail.`;

  const summary =
    totalLaborHours === 0
      ? "No hourly labor lines yet — add labor hours to get a crew recommendation."
      : recommendedHelpers === 0
        ? `${totalLaborHours} labor hrs, about ${elapsedDaysSolo} day${elapsedDaysSolo === 1 ? "" : "s"} solo. Not enough helper-friendly volume to bring help in.`
        : `${totalLaborHours} labor hrs: lead ${leadHours}h, helper ${helperHours}h over ${helperDays} helper-day${helperDays === 1 ? "" : "s"} (${recommendedHelpers} helper${recommendedHelpers === 1 ? "" : "s"}). About ${elapsedDaysWithHelp} elapsed days with help vs ${elapsedDaysSolo} solo.`;

  return {
    totalLaborHours,
    leadHours,
    helperHours,
    helperSharePct,
    recommendedHelpers,
    helperDays,
    elapsedDaysSolo,
    elapsedDaysWithHelp,
    allocations,
    days,
    guardrail: { maxHelperSharePct: MAX_HELPER_SHARE_PCT, status: guardrailStatus, message: guardrailMessage },
    unmeasuredLaborLines,
    summary,
  };
}

/** Validate/normalize a contractor-edited plan; null when unusable. */
export function normalizeSavedCrewPlan(value: unknown, now: Date = new Date()): SavedCrewPlan | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const helperCount = Number(raw.helperCount);
  const helperDays = Number(raw.helperDays);
  if (!Number.isInteger(helperCount) || helperCount < 0 || helperCount > 10) return null;
  if (!Number.isFinite(helperDays) || helperDays < 0 || helperDays > 365) return null;
  if (!Array.isArray(raw.allocations) || raw.allocations.length > 1000) return null;
  const allocations: SavedCrewPlan["allocations"] = [];
  for (const entry of raw.allocations) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const row = entry as Record<string, unknown>;
    const description = typeof row.description === "string" ? row.description.trim() : "";
    const leadHours = Number(row.leadHours);
    const helperHours = Number(row.helperHours);
    if (!description || description.length > 500) return null;
    if (!Number.isFinite(leadHours) || leadHours < 0 || leadHours > 10_000) return null;
    if (!Number.isFinite(helperHours) || helperHours < 0 || helperHours > 10_000) return null;
    allocations.push({
      description,
      section: typeof row.section === "string" && row.section.trim() ? row.section.trim().slice(0, 120) : "General",
      leadHours: round1(leadHours),
      helperHours: round1(helperHours),
    });
  }
  return {
    version: 1,
    helperCount,
    helperDays: round1(helperDays),
    notes: typeof raw.notes === "string" ? raw.notes.trim().slice(0, 2000) : "",
    allocations,
    updatedAt: now.toISOString(),
  };
}

/** Parse a stored plan back out of JSON; null when absent/malformed. */
export function parseSavedCrewPlan(value: unknown): SavedCrewPlan | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const updatedAt = typeof raw.updatedAt === "string" ? new Date(raw.updatedAt) : new Date();
  const normalized = normalizeSavedCrewPlan(value, Number.isNaN(updatedAt.getTime()) ? new Date() : updatedAt);
  return normalized;
}
