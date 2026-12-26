import type { Customer, Project, ProjectFile, SiteVisit } from "./api.ts";
import { latestCapturedSiteVisit, nextScheduledSiteVisit } from "./site-visit-scheduling.ts";

/**
 * Deterministic lead-qualification model for the Project-backed lead.
 *
 * Everything here is derived from saved facts (Project opportunity fields,
 * Customer contact, Site Visit capture) with plain rules — no model call,
 * no invented values. The Athena rail renders these suggestions labelled
 * as deterministic checks so the UI never claims AI output it did not get.
 */

export interface LeadChecklistItem {
  id: string;
  label: string;
  done: boolean;
  detail: string;
}

export interface LeadSuggestion {
  id: string;
  title: string;
  detail: string;
}

export interface LeadQualificationModel {
  qualified: boolean;
  readyToEstimate: boolean;
  /** Opportunity facts still not recorded: "budget" | "timeline" | "source". */
  missingOpportunityFields: string[];
  /** Estimate handoff checklist, in handoff order. */
  handoffChecklist: LeadChecklistItem[];
  /** Athena rail suggestions (deterministic, from saved facts). */
  suggestions: LeadSuggestion[];
  /** Extracted/recorded facts worth showing in the Athena rail. */
  extractedFacts: Array<{ label: string; value: string }>;
  /** Scheduled-but-not-captured visit whose time has passed. */
  visitOverdue: boolean;
}

export function formatLeadBudget(budgetAmount: number | null | undefined): string | null {
  if (budgetAmount == null || !Number.isFinite(budgetAmount)) return null;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: budgetAmount % 1 === 0 ? 0 : 2,
  }).format(budgetAmount);
}

function measurementEntries(visit: SiteVisit | null): Array<[string, unknown]> {
  if (!visit?.measurementsJson) return [];
  return Object.entries(visit.measurementsJson).filter(
    ([, value]) => value !== null && value !== undefined && value !== ""
  );
}

export function buildLeadQualificationModel(input: {
  project: Project;
  customer: Customer | null;
  siteVisits: SiteVisit[];
  projectFiles: ProjectFile[];
  estimateCount: number;
  now?: Date;
}): LeadQualificationModel {
  const { project, customer, siteVisits, projectFiles, estimateCount } = input;
  const now = input.now ?? new Date();
  const latestVisit = latestCapturedSiteVisit(siteVisits);
  const scheduledVisit = nextScheduledSiteVisit(siteVisits);
  const qualified = Boolean(project.qualifiedAt);
  const readyToEstimate = Boolean(latestVisit && estimateCount === 0);
  const photoCount = projectFiles.filter((file) => file.fileType === "photo").length;
  const measurements = measurementEntries(latestVisit);
  const missingInfo = Array.isArray(latestVisit?.missingInfoJson) ? latestVisit.missingInfoJson : [];
  const aiQuestions = Array.isArray(latestVisit?.aiQuestionsJson) ? latestVisit.aiQuestionsJson : [];
  const budget = formatLeadBudget(project.budgetAmount);

  const missingOpportunityFields = [
    ...(project.budgetAmount == null ? ["budget"] : []),
    ...(!project.timeline?.trim() ? ["timeline"] : []),
    ...(!project.source?.trim() ? ["source"] : []),
  ];

  const handoffChecklist: LeadChecklistItem[] = [
    {
      id: "scope",
      label: "Scope recorded",
      done: Boolean(project.simpleScope?.trim()),
      detail: project.simpleScope?.trim() ? "Carries into the estimate scope editor." : "Add the simple scope before pricing.",
    },
    {
      id: "qualified",
      label: "Lead qualified",
      done: qualified,
      detail: qualified ? "Qualification is stamped on the Project." : "Qualify the lead once budget, timeline, and fit are known.",
    },
    {
      id: "opportunity",
      label: "Budget / timeline / source",
      done: missingOpportunityFields.length === 0,
      detail:
        missingOpportunityFields.length === 0
          ? `${budget ?? ""} · ${project.timeline} · ${project.source}`
          : `Still missing: ${missingOpportunityFields.join(", ")}.`,
    },
    {
      id: "visit",
      label: "Site Visit captured",
      done: Boolean(latestVisit),
      detail: latestVisit
        ? `${photoCount} photo${photoCount === 1 ? "" : "s"} · ${measurements.length} measurement${measurements.length === 1 ? "" : "s"} · ${latestVisit.notes ? "notes captured" : "no visit notes"}`
        : scheduledVisit
          ? "A visit is scheduled; capture it on site."
          : "Schedule and capture a Site Visit before pricing.",
    },
    {
      id: "missing-info",
      label: "Open questions reviewed",
      done: Boolean(latestVisit) && missingInfo.length === 0,
      detail: !latestVisit
        ? "Missing-information checks run on the captured visit."
        : missingInfo.length > 0
          ? `${missingInfo.length} missing-information item${missingInfo.length === 1 ? "" : "s"} still open.`
          : "No missing-information items on the latest capture.",
    },
  ];

  const suggestions: LeadSuggestion[] = [];
  if (!customer?.phone && !customer?.email) {
    suggestions.push({
      id: "contact",
      title: "Add a way to respond",
      detail: "No phone or email is saved for this customer, so Message/Respond actions stay hidden.",
    });
  }
  if (!project.simpleScope?.trim()) {
    suggestions.push({
      id: "scope",
      title: "Record what they need",
      detail: "A one-paragraph scope carries into the estimate and sharpens every later step.",
    });
  }
  if (missingOpportunityFields.length > 0) {
    suggestions.push({
      id: "opportunity",
      title: `Ask about ${missingOpportunityFields.join(", ")}`,
      detail: "Budget, timeline, and source are the qualification facts estimators price against.",
    });
  }
  if (!qualified && missingOpportunityFields.length === 0 && project.simpleScope?.trim()) {
    suggestions.push({
      id: "qualify",
      title: "Ready to qualify",
      detail: "Scope and opportunity facts are recorded — stamp the lead qualified.",
    });
  }
  if (!latestVisit && !scheduledVisit) {
    suggestions.push({
      id: "schedule-visit",
      title: "Schedule the Site Visit",
      detail: "Photos, measurements, and notes from the visit carry into the estimate handoff.",
    });
  }
  if (scheduledVisit?.scheduledAt && Date.parse(scheduledVisit.scheduledAt) <= now.getTime() && !latestVisit) {
    suggestions.push({
      id: "capture-visit",
      title: "Visit time has passed — capture or reschedule",
      detail: "The scheduled visit is not captured yet. Finish Visit on site, or move the appointment.",
    });
  }
  if (latestVisit && photoCount === 0) {
    suggestions.push({
      id: "photos",
      title: "No project photos yet",
      detail: "Photos from the visit help the estimator price conditions without a second trip.",
    });
  }
  if (missingInfo.length > 0) {
    suggestions.push({
      id: "missing-info",
      title: "Close the open questions",
      detail: missingInfo.slice(0, 2).join(" · "),
    });
  }
  if (aiQuestions.length > 0) {
    suggestions.push({
      id: "follow-ups",
      title: `${aiQuestions.length} follow-up question${aiQuestions.length === 1 ? "" : "s"} from intake`,
      detail: aiQuestions[0],
    });
  }
  if (readyToEstimate) {
    suggestions.push({
      id: "create-estimate",
      title: "Create the Estimate",
      detail: "Scope, budget, timeline, source, and the latest visit context carry into the estimate workspace.",
    });
  }

  const extractedFacts: LeadQualificationModel["extractedFacts"] = [
    ...(project.jobType ? [{ label: "Work type", value: project.jobType }] : []),
    ...(project.siteAddress ? [{ label: "Property", value: project.siteAddress }] : []),
    ...(budget ? [{ label: "Budget", value: budget }] : []),
    ...(project.timeline?.trim() ? [{ label: "Timeline", value: project.timeline.trim() }] : []),
    ...(project.source?.trim() ? [{ label: "Source", value: project.source.trim() }] : []),
    ...measurements.map(([key, value]) => ({
      label: key.replace(/([A-Z])/g, " $1").replace(/^./, (char) => char.toUpperCase()),
      value: String(value),
    })),
    ...(latestVisit?.confidenceScore != null
      ? [{ label: "Intake confidence", value: `${Math.round(latestVisit.confidenceScore)}%` }]
      : []),
  ];

  return {
    qualified,
    readyToEstimate,
    missingOpportunityFields,
    handoffChecklist,
    suggestions,
    extractedFacts,
    visitOverdue: Boolean(
      scheduledVisit?.scheduledAt && Date.parse(scheduledVisit.scheduledAt) <= now.getTime() && !latestVisit
    ),
  };
}
