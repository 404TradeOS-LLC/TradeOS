import type { Project, SiteVisit } from "@/lib/api";
import { formatDateTime } from "@/lib/document-workflow";
import { formatLeadBudget } from "@/lib/lead-qualification";
import { latestCapturedSiteVisit } from "@/lib/site-visit-scheduling";

/**
 * Lead context carried into the estimate workspace: recorded opportunity
 * facts, scope, and the latest captured Site Visit. Display only — visit
 * findings are estimator context, never auto-converted priced lines.
 * Renders nothing when the Project carries no lead facts yet.
 */
export function LeadContextPanel({ project, siteVisits }: { project: Project; siteVisits: SiteVisit[] }) {
  const latestVisit = latestCapturedSiteVisit(siteVisits);
  const budget = formatLeadBudget(project.budgetAmount);
  const facts: Array<{ label: string; value: string }> = [
    ...(budget ? [{ label: "Budget", value: budget }] : []),
    ...(project.timeline?.trim() ? [{ label: "Timeline", value: project.timeline.trim() }] : []),
    ...(project.source?.trim() ? [{ label: "Source", value: project.source.trim() }] : []),
    ...(project.qualifiedAt ? [{ label: "Qualified", value: formatDateTime(project.qualifiedAt) }] : []),
    ...(project.jobType ? [{ label: "Work type", value: project.jobType }] : []),
    ...(project.siteAddress ? [{ label: "Property", value: project.siteAddress }] : []),
  ];
  const measurements =
    latestVisit?.measurementsJson && typeof latestVisit.measurementsJson === "object"
      ? Object.entries(latestVisit.measurementsJson).filter(([, value]) => value !== null && value !== undefined && value !== "")
      : [];
  const missingInfo = Array.isArray(latestVisit?.missingInfoJson) ? latestVisit.missingInfoJson : [];

  if (facts.length === 0 && !latestVisit && !project.simpleScope?.trim()) return null;

  return (
    <section aria-label="Lead context carried into this estimate" className="rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:p-5">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent-foreground">Carried from the lead</p>
      {project.simpleScope?.trim() ? (
        <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">{project.simpleScope.trim()}</p>
      ) : null}
      {facts.length > 0 ? (
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {facts.map((fact) => (
            <div key={fact.label} className="rounded-xl border border-border/60 bg-background/80 px-3 py-2">
              <dt className="text-xs uppercase tracking-[0.14em] text-muted-foreground">{fact.label}</dt>
              <dd className="mt-0.5 truncate text-sm font-medium" title={fact.value}>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {latestVisit ? (
        <div className="mt-3 grid gap-2 text-sm text-muted-foreground">
          <p>
            Latest Site Visit: {measurements.length} measurement{measurements.length === 1 ? "" : "s"}
            {latestVisit.notes ? " · notes captured" : " · no visit notes"}
            {latestVisit.confidenceScore != null ? ` · intake confidence ${Math.round(latestVisit.confidenceScore)}%` : ""}
          </p>
          {latestVisit.notes ? <p className="whitespace-pre-wrap">{latestVisit.notes}</p> : null}
          {missingInfo.length > 0 ? (
            <p>Still missing: {missingInfo.slice(0, 4).join(" · ")}</p>
          ) : null}
        </div>
      ) : null}
      <p className="mt-3 text-xs text-muted-foreground">
        Lead and Site Visit context for estimator review — not converted into priced line items.
      </p>
    </section>
  );
}
