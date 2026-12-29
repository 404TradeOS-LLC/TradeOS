import Link from "next/link";
import { CalendarClock, Camera, CheckCircle2, ClipboardPenLine } from "lucide-react";
import { createEstimateAction } from "@/app/actions/projects";
import { buttonVariants, Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { ProjectPhotoPanel } from "@/components/projects/project-photo-panel";
import { RescheduleSiteVisitForm, ScheduleSiteVisitCard, SiteVisitForm } from "@/components/projects/site-visit-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getProject } from "@/lib/api";
import { getCachedOrganizationSettings } from "@/lib/cached-org-reads";
import { formatDateTime, formatScheduleInZone } from "@/lib/document-workflow";
import { getSessionToken } from "@/lib/session";
import { canCaptureSiteVisit, firstSiteVisitSearchParam, resolveSiteVisitJob } from "@/lib/site-visit-continuity";
import { latestCapturedSiteVisit, nextScheduledSiteVisit } from "@/lib/site-visit-scheduling";
import { buildLeadQualificationModel } from "@/lib/lead-qualification";

/**
 * Simplified Site Visit (Billy, Dec 27 2026): header (project / customer /
 * address / time) with Start capture + Reschedule, one Capture card (photos
 * + Scope notes + Punch/materials), a Last visit strip, the visit's photos,
 * and Finish Visit → Build estimate. The old tiles, readiness/summary/
 * measurements cards, and the dark Athena material panel are gone from this
 * page; their data stays on the visit record (workspace tab reads it back).
 * The #1631 handoff checklist lives inside the Build estimate card so it
 * doesn't lengthen the page.
 */
export default async function ProjectIntakePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ job?: string | string[]; cleanupFailed?: string; edit?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const token = await getSessionToken();
  const [project, settings] = await Promise.all([
    getProject(token ?? "", id),
    getCachedOrganizationSettings(token ?? ""),
  ]);
  const requestedJobId = firstSiteVisitSearchParam(query.job);
  const linkedJob = resolveSiteVisitJob(project.jobs, query.job);
  const timeZone = settings.settings.timezone || "America/Indiana/Indianapolis";
  // Same crm.write boundary the backend enforces (estimator included,
  // technician/viewer read-only): never render a form that 403s on submit.
  const canCapture = canCaptureSiteVisit(settings.currentRole);
  const latestProjectVisit = latestCapturedSiteVisit(project.siteVisits);
  const latestVisit = linkedJob
    ? latestCapturedSiteVisit(project.siteVisits, linkedJob.id)
    : latestProjectVisit;
  const scheduledVisit = nextScheduledSiteVisit(
    linkedJob ? project.siteVisits.filter((visit) => visit.jobId === linkedJob.id) : project.siteVisits
  );
  // Edit the latest captured visit in place (?edit=latest from the strip).
  // A pending scheduled visit takes precedence: capturing it is the next move.
  const editingVisit = canCapture && query.edit === "latest" && !scheduledVisit ? latestVisit : null;
  const latestEstimate = project.estimates[0] ?? null;
  const aiQuestions = Array.isArray(latestVisit?.aiQuestionsJson) ? latestVisit.aiQuestionsJson : [];
  const missingInfo = Array.isArray(latestVisit?.missingInfoJson) ? latestVisit.missingInfoJson : [];
  const stillMissing = missingInfo.length > 0 ? missingInfo.slice(0, 4) : aiQuestions.slice(0, 3);
  // Photos linked to the last visit (detailsJson.photoFileIds). Legacy
  // visits have no link, so fall back to all project photos, labelled as such.
  const linkedPhotoIds = new Set(latestVisit?.detailsJson?.photoFileIds ?? []);
  const lastVisitPhotos = project.projectFiles.filter(
    (file) => file.fileType === "photo" && linkedPhotoIds.has(file.id)
  );
  const hasLinkedPhotos = lastVisitPhotos.length > 0;
  const leadModel = buildLeadQualificationModel({
    project,
    customer: project.customer,
    siteVisits: project.siteVisits,
    projectFiles: project.projectFiles,
    estimateCount: project.estimates.length,
  });
  const headerTime = scheduledVisit?.scheduledAt
    ? `Visit ${formatScheduleInZone(scheduledVisit.scheduledAt, timeZone)}`
    : latestVisit
      ? `Last visit ${formatDateTime(latestVisit.capturedAt ?? latestVisit.createdAt)}`
      : "No visit scheduled yet";
  const editHref = `/projects/${project.id}/intake?${linkedJob ? `job=${encodeURIComponent(linkedJob.id)}&` : ""}edit=latest#capture`;

  return (
    <div className="flex flex-col gap-5">
      <header className="border-b border-border/70 pb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Link href={`/projects/${project.id}`} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
              ← Back to lead
            </Link>
            <p className="mt-4 text-xs font-semibold uppercase tracking-[0.2em] text-accent-foreground">Site Visit</p>
            <h1 className="mt-1 font-heading text-2xl font-semibold tracking-tight sm:text-3xl">{project.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {project.customer?.name ?? "No customer linked"} · {project.siteAddress ?? "No site address saved"}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-foreground">
              <CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />
              {headerTime}
              {scheduledVisit?.scheduledAt ? <span className="font-normal text-muted-foreground">({timeZone})</span> : null}
            </p>
          </div>
          <div className="flex flex-col items-end gap-3">
            <StatusBadge status={project.status} />
            {canCapture ? (
              <div className="flex flex-wrap justify-end gap-2">
                <a href="#capture" className={buttonVariants()}>
                  <ClipboardPenLine className="size-4" aria-hidden="true" />
                  Start capture
                </a>
                <a href="#schedule" className={buttonVariants({ variant: "outline" })}>
                  {scheduledVisit ? "Reschedule" : "Schedule visit"}
                </a>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {query.cleanupFailed === "1" ? (
        <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
          Photo removed from the project, but storage cleanup didn’t finish. No retry needed — retrying
          the delete can’t finish cleanup; the remaining file is queued for cleanup.
        </p>
      ) : null}

      {linkedJob ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3" aria-label="Linked scheduled job">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-foreground">Scheduled Job</p>
            <p className="mt-1 truncate text-sm font-medium text-foreground">
              {linkedJob.title} <span className="font-mono text-xs text-muted-foreground">#{linkedJob.jobNumber}</span>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {linkedJob.scheduledStart
                ? formatScheduleInZone(linkedJob.scheduledStart, timeZone)
                : "This Job is not scheduled yet."}
              {" · "}Finish Visit will keep this capture linked to the Job.
            </p>
          </div>
          <Link
            href={`/dispatch?view=all&q=${encodeURIComponent(linkedJob.jobNumber)}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Open in Schedule
          </Link>
        </section>
      ) : requestedJobId ? (
        <section className="rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning" role="status">
          Scheduled Job context is unavailable for this Project. This Site Visit will remain Project-only.
        </section>
      ) : null}

      {!canCapture ? (
        <p role="status" className="rounded-xl border border-border/70 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
          Your role can view this site visit but not capture, schedule, or reschedule it. Ask an owner,
          admin, dispatcher, or estimator to record the capture.
        </p>
      ) : null}

      {canCapture ? (
        <details id="schedule" className="scroll-mt-24 rounded-xl border border-border/70 bg-background">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-foreground">
            <span>
              {scheduledVisit?.scheduledAt
                ? `Scheduled ${formatScheduleInZone(scheduledVisit.scheduledAt, timeZone)} — reschedule`
                : "Schedule a visit"}
            </span>
            <CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />
          </summary>
          <div className="border-t border-border/70 p-4">
            {scheduledVisit ? (
              <RescheduleSiteVisitForm projectId={project.id} visit={scheduledVisit} timeZone={timeZone} returnTo="intake" jobId={linkedJob?.id ?? scheduledVisit.jobId} />
            ) : (
              <ScheduleSiteVisitCard projectId={project.id} jobId={linkedJob?.id ?? null} timeZone={timeZone} />
            )}
          </div>
        </details>
      ) : null}

      {canCapture ? (
        <SiteVisitForm
          projectId={project.id}
          jobId={linkedJob?.id ?? null}
          timeZone={timeZone}
          scheduledVisit={scheduledVisit}
          editingVisit={editingVisit}
        />
      ) : null}

      <section aria-label="Last visit" className="rounded-xl border border-border/70 bg-card px-4 py-3">
        {latestVisit ? (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-foreground">
                Last visit {formatDateTime(latestVisit.capturedAt ?? latestVisit.createdAt)}
                <span className="ml-2 inline-flex items-center gap-1 font-normal text-muted-foreground">
                  <Camera className="size-3.5" aria-hidden="true" />
                  {hasLinkedPhotos
                    ? `${lastVisitPhotos.length} photo${lastVisitPhotos.length === 1 ? "" : "s"}`
                    : "photos below"}
                </span>
                {latestVisit.confidenceScore != null ? (
                  <span className="ml-2 font-normal text-muted-foreground">
                    · intake completeness {Math.round(latestVisit.confidenceScore)}%
                  </span>
                ) : null}
              </p>
              {canCapture && !scheduledVisit ? (
                <Link href={editHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Edit last visit
                </Link>
              ) : null}
            </div>
            {latestVisit.notes ? (
              <p className="line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{latestVisit.notes}</p>
            ) : null}
            {stillMissing.length > 0 ? (
              <p className="text-sm text-foreground">
                <span className="font-medium">Still to capture:</span>{" "}
                <span className="text-muted-foreground">{stillMissing.join(" · ")}</span>
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-sm text-success">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                Nothing missing from the last intake pass.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No visit captured yet. Start capture above — photos, scope notes, punch/materials — then Finish Visit.
          </p>
        )}
      </section>

      <ProjectPhotoPanel
        projectFiles={hasLinkedPhotos ? lastVisitPhotos : project.projectFiles}
        projectId={project.id}
        editable={canCapture}
        title={hasLinkedPhotos ? "Photos from last visit" : "Project photos"}
        emptyMessage="No photos saved yet. Add them in Capture above and they’ll link to the visit."
      />

      <Card className="border-border/70">
        <CardHeader>
          <CardTitle className="text-base">Build estimate</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          <ul className="grid gap-1.5 sm:grid-cols-2" aria-label="Estimate handoff checklist">
            {leadModel.handoffChecklist.map((item) => (
              <li key={item.id} className="flex items-baseline gap-2 text-sm">
                <span aria-hidden="true" className={item.done ? "text-success" : "text-muted-foreground"}>{item.done ? "✓" : "○"}</span>
                <span className="min-w-0">
                  <span className="font-medium text-foreground">{item.label}</span>
                  <span className="block text-xs text-muted-foreground">{item.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          {latestEstimate ? (
            <>
              <p className="text-sm text-muted-foreground">
                An Estimate already exists for this Project. Open it to review scope, items, pricing, and any remaining assumptions.
              </p>
              <Link
                href={`/projects/${project.id}/estimates/${latestEstimate.id}`}
                className={buttonVariants()}
              >
                Open Estimate
              </Link>
            </>
          ) : !latestProjectVisit ? (
            <p className="text-sm text-muted-foreground">
              Finish a Site Visit first so the estimator has the captured field context available on this Project.
            </p>
          ) : canCapture ? (
            <>
              <p className="text-sm text-muted-foreground">
                Scope, budget, timeline, source, qualification, and Site Visit context carry into the estimate workspace; findings stay attached here for estimator review and are not silently converted into priced line items.
              </p>
              <form action={createEstimateAction}>
                <input type="hidden" name="projectId" value={project.id} />
                <Button type="submit" className="min-h-11 w-full">Build estimate</Button>
              </form>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              The visit is captured. An owner, admin, dispatcher, or estimator can build the estimate from here.
            </p>
          )}
          <SiteVisitForm projectId={project.id} jobId={linkedJob?.id ?? null} timeZone={timeZone} scheduledVisit={scheduledVisit} />
        </div>

        <aside className="grid content-start gap-4">
          <Card className="border-primary/20 bg-primary/5">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-accent-foreground" aria-hidden="true" />
                <CardTitle className="text-base">What still needs captured?</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="grid gap-4">
              <AIProgressIndicator label="Intake readiness" value={latestVisit?.confidenceScore ?? 0} />

              {!latestVisit ? (
                <p className="text-sm text-muted-foreground">
                  Finish the first Site Visit capture to generate the current missing-information and follow-up list.
                </p>
              ) : missingInfo.length > 0 || aiQuestions.length > 0 ? (
                <div className="grid gap-3">
                  {missingInfo.slice(0, 4).map((item) => (
                    <div key={item} className="rounded-xl border border-border/70 bg-background/80 px-3 py-2 text-sm">
                      <span className="font-medium text-foreground">{item}</span>
                    </div>
                  ))}
                  {missingInfo.length === 0
                    ? aiQuestions.slice(0, 3).map((question) => (
                        <div key={question} className="rounded-xl border border-border/70 bg-background/80 px-3 py-2 text-sm text-muted-foreground">
                          {question}
                        </div>
                      ))
                    : null}
                  <p className="text-xs text-muted-foreground">
                    This panel shows the latest intake analysis. Saving another Site Visit refreshes it.
                  </p>
                </div>
              ) : (
                <div className="flex gap-2 rounded-xl border border-success/25 bg-success/5 p-3 text-sm text-success">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  No missing-information items were returned by the latest intake pass.
                </div>
              )}
            </CardContent>
          </Card>

          {latestVisit ? (
            <Card className="border-border/70">
              <CardHeader>
                <CardTitle className="text-base">Captured so far</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-4">
                <SiteVisitSummaryCard visit={latestVisit} />
                <MeasurementsCard measurements={measurements} />
              </CardContent>
            </Card>
          ) : null}

          <ProjectPhotoPanel
            projectFiles={project.projectFiles}
            projectId={project.id}
            editable
            title="Saved project photos"
          />

          {/* Athena Q2 material intake: dark behind ATHENA_PHOTO_INTAKE_ENABLED
              (panel renders nothing while off). Stored JPEG photos only —
              eligibleIntakePhotos drops legacy fileUrl-only rows (#870). */}
          <MaterialIntakePanel
            projectId={project.id}
            photos={eligibleIntakePhotos(project.projectFiles)}
          />

          <Card className="border-border/70">
            <CardHeader>
              <CardTitle className="text-base">Estimate handoff</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <ul className="grid gap-1.5" aria-label="Estimate handoff checklist">
                {leadModel.handoffChecklist.map((item) => (
                  <li key={item.id} className="flex items-baseline gap-2 text-sm">
                    <span aria-hidden="true" className={item.done ? "text-success" : "text-muted-foreground"}>{item.done ? "✓" : "○"}</span>
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">{item.label}</span>
                      <span className="block text-xs text-muted-foreground">{item.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {latestEstimate ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    An Estimate already exists for this Project. Open it to review scope, items, pricing, and any remaining assumptions.
                  </p>
                  <Link
                    href={`/projects/${project.id}/estimates/${latestEstimate.id}`}
                    className={buttonVariants()}
                  >
                    Open Estimate
                  </Link>
                </>
              ) : !latestProjectVisit ? (
                <p className="text-sm text-muted-foreground">
                  Schedule and finish a Site Visit first so the estimator has the captured field context available on this Project.
                </p>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    Create the Project-linked Estimate when the capture is sufficient. Scope, budget, timeline, source, qualification, and Site Visit context carry into the estimate workspace; findings stay attached here for estimator review and are not silently converted into priced line items.
                  </p>
                  <form action={createEstimateAction}>
                    <input type="hidden" name="projectId" value={project.id} />
                    <Button type="submit" className="w-full">Create Estimate</Button>
                  </form>
                </>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
        </CardContent>
      </Card>
    </div>
  );
}
