"use client";

import { useActionState, useState } from "react";
import { CalendarClock, Camera, ClipboardPenLine } from "lucide-react";
import { createSiteVisitAction, rescheduleSiteVisitAction, scheduleSiteVisitAction } from "@/app/actions/projects";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StickyTaskAction } from "@/components/shared/sticky-task-action";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { formatScheduleInZone } from "@/lib/document-workflow";
import { toZonedDateTimeLocalValue } from "@/lib/site-visit-scheduling";
import type { SiteVisit } from "@/lib/api";


export function ScheduleSiteVisitCard({
  projectId,
  jobId = null,
  timeZone,
}: {
  projectId: string;
  jobId?: string | null;
  timeZone: string;
}) {
  const [state, formAction, isPending] = useActionState(scheduleSiteVisitAction, undefined);
  return (
    <Card className="border-primary/25 bg-primary/5">
      <CardHeader className="border-b border-border/60">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <CalendarClock className="size-5" aria-hidden="true" />
          </div>
          <div>
            <CardTitle>Schedule site visit</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              Pick the future date and time in the organization timezone ({timeZone}). Scheduling does not mark the visit captured.
            </p>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-5">
        <form action={formAction} className="grid gap-4">
          <input type="hidden" name="projectId" value={projectId} />
          {jobId ? <input type="hidden" name="jobId" value={jobId} /> : null}
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="flex flex-col gap-2">
              <Label htmlFor="scheduledAt">Visit date and time</Label>
              <Input id="scheduledAt" name="scheduledAt" type="datetime-local" step={60} required className="min-h-11" />
              <p className="text-xs text-muted-foreground">Shown and saved in {timeZone}.</p>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="scheduleNotes">Prep notes (optional)</Label>
              <Textarea id="scheduleNotes" name="notes" rows={3} placeholder="Access, gate code, who will be home, what to measure." />
              <p className="text-xs text-muted-foreground">Kept on the visit after capture — finishing the visit won’t overwrite these.</p>
            </div>
          </div>
          {state?.error ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{state.error}</p> : null}
          <Button type="submit" disabled={isPending} className="min-h-11 w-full sm:w-auto sm:justify-self-start">
            {isPending ? "Scheduling…" : "Schedule Visit"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function RescheduleSiteVisitForm({
  projectId,
  visit,
  timeZone,
  returnTo = "intake",
  jobId = null,
}: {
  projectId: string;
  visit: SiteVisit;
  timeZone: string;
  returnTo?: "workspace" | "intake";
  jobId?: string | null;
}) {
  const [state, formAction, isPending] = useActionState(rescheduleSiteVisitAction, undefined);
  if (!visit.scheduledAt) return null;
  return (
    <form action={formAction} className="grid gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="siteVisitId" value={visit.id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {jobId ? <input type="hidden" name="jobId" value={jobId} /> : null}
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Scheduled site visit</p>
        <p className="mt-1 text-sm font-medium text-foreground">
          {formatScheduleInZone(visit.scheduledAt, timeZone)} ({timeZone})
        </p>
        {visit.notes ? <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">Prep: {visit.notes}</p> : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`reschedule-${visit.id}`}>Reschedule to</Label>
          <Input
            id={`reschedule-${visit.id}`}
            name="scheduledAt"
            type="datetime-local"
            step={60}
            required
            defaultValue={toZonedDateTimeLocalValue(visit.scheduledAt, timeZone)}
            className="min-h-11"
          />
        </div>
        <Button type="submit" variant="outline" disabled={isPending} className="min-h-11">
          {isPending ? "Rescheduling…" : "Reschedule"}
        </Button>
      </div>
      {state?.error ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{state.error}</p> : null}
    </form>
  );
}

/**
 * Simplified capture (Billy, Dec 27 2026): photos + exactly two note boxes —
 * Scope notes and Punch / materials — then Finish Visit. GPS, arrival/
 * departure, measurements, transcript, and the customer/safety boxes are
 * gone from the form; their stored data stays readable on the visit record
 * (workspace tab) because the backend merges instead of replacing.
 *
 * `visit` is the record this capture writes to: the scheduled visit being
 * completed, or the latest captured visit when editing. Null starts a new
 * visit, guarded by a per-submission captureRequestKey so a retry after a
 * photo failure reuses the saved visit instead of duplicating it.
 */
export function SiteVisitForm({
  projectId,
  jobId = null,
  timeZone,
  scheduledVisit = null,
  editingVisit = null,
}: {
  projectId: string;
  jobId?: string | null;
  timeZone: string;
  scheduledVisit?: SiteVisit | null;
  editingVisit?: SiteVisit | null;
}) {
  const [state, formAction, isPending] = useActionState(createSiteVisitAction, undefined);
  // One key per mounted form: stable across a photo-failure retry, fresh for
  // the next genuinely new visit.
  const [captureRequestKey] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `capture-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
  const visit = editingVisit ?? scheduledVisit;
  // After a photo failure the action hands back the saved visit id; the
  // retry PATCHes that same visit.
  const visitId = state?.savedSiteVisitId ?? visit?.id ?? null;
  const punchMaterialsDefault = editingVisit
    ? [...(editingVisit.detailsJson?.punchList ?? []), ...(editingVisit.detailsJson?.materialsNeeded ?? [])].join("\n")
    : "";

  return (
    <Card id="capture" className="scroll-mt-24 border-border/70 bg-card/95">
      <CardHeader className="border-b border-border/60">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <ClipboardPenLine className="size-5" aria-hidden="true" />
          </div>
          <div>
            <CardTitle>{editingVisit ? "Edit last visit" : "Capture"}</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              {editingVisit
                ? "Fix the scope or punch/materials on the last visit. Photos you add link to that same visit."
                : "Photos, scope, and punch/materials — that’s the whole visit. Finish Visit saves it and refreshes what’s still missing."}
            </p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-5">
        <form action={formAction} className="flex flex-col gap-5">
          <input type="hidden" name="projectId" value={projectId} />
          {jobId ? <input type="hidden" name="jobId" value={jobId} /> : null}
          {visitId ? <input type="hidden" name="visitId" value={visitId} /> : null}
          <input type="hidden" name="captureRequestKey" value={captureRequestKey} />
          {scheduledVisit?.scheduledAt && !editingVisit ? (
            <p className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-sm text-foreground">
              Capturing the visit scheduled for {formatScheduleInZone(scheduledVisit.scheduledAt, timeZone)} ({timeZone}).
              Finishing completes that scheduled record instead of creating a duplicate.
              {scheduledVisit.notes ? (
                <span className="mt-1 block whitespace-pre-wrap text-muted-foreground">Prep: {scheduledVisit.notes}</span>
              ) : null}
            </p>
          ) : null}

          <div className="rounded-xl border border-border/60 bg-muted/15 p-4">
            <div className="flex items-center gap-2">
              <Camera className="size-4 text-muted-foreground" aria-hidden="true" />
              <Label htmlFor="photos" className="font-medium">Photos</Label>
            </div>
            <Input id="photos" name="photos" type="file" accept="image/*" capture="environment" multiple className="mt-3" />
            <p className="mt-2 text-xs text-muted-foreground">
              Up to 4 photos, 6MB each. They link to this visit.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="notes">Scope notes</Label>
            <Textarea
              id="notes"
              name="notes"
              rows={6}
              defaultValue={editingVisit?.notes ?? ""}
              placeholder="What’s the job? Existing conditions, customer requests, hidden risks, access, finish intent — anything that changes scope or price. Dictate or type it all here."
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="punchMaterials">Punch / materials</Label>
            <Textarea
              id="punchMaterials"
              name="punchMaterials"
              rows={4}
              defaultValue={punchMaterialsDefault}
              placeholder={"One per line:\nConfirm wall structure\nDumpster\nMatching fascia"}
            />
          </div>

          {state?.error ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{state.error}</p> : null}

          <StickyTaskAction
            label={isPending ? "Saving visit…" : editingVisit ? "Save visit changes" : "Finish Visit"}
            type="submit"
            disabled={isPending}
            className="-mx-1 px-1 md:mx-0 md:px-0"
            hint={
              <>
                {editingVisit
                  ? "Saving updates the last visit in place — no duplicate visit, prep notes and earlier details stay on the record."
                  : `Finish Visit saves this capture${jobId ? ", keeps it linked to this scheduled Job," : ","} links the photos to it, and refreshes the still-missing list. Then build the estimate below.`}
              </>
            }
          />
        </form>
      </CardContent>
    </Card>
  );
}
