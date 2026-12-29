"use client";

import { useActionState, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Camera, ClipboardPenLine } from "lucide-react";
import {
  rescheduleSiteVisitAction,
  saveSiteVisitAction,
  scheduleSiteVisitAction,
  uploadSiteVisitPhotoAction,
} from "@/app/actions/projects";
import {
  MAX_SITE_VISIT_PHOTOS,
  prepareSiteVisitPhoto,
  validateSiteVisitPhotoSelection,
} from "@/lib/site-visit-photo-upload";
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
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-accent-foreground">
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
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-foreground">Scheduled site visit</p>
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

function newCaptureRequestKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `capture-${Date.now()}-${Math.random().toString(36).slice(2)}`;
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
 *
 * Photo transport (audit Dec 27 night, finding 1): the visit saves first
 * (notes only), then each photo is downscaled on the device and uploaded
 * in its own bounded request — one combined request cannot fit the 4.25MB
 * server-action body limit. A failed photo keeps the visit and the photos
 * that landed; retrying re-uploads only the failures.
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
  const router = useRouter();
  const [captureRequestKey, setCaptureRequestKey] = useState(newCaptureRequestKey);
  // Set once the visit itself is saved; photo uploads and retries target it.
  const [savedSiteVisitId, setSavedSiteVisitId] = useState<string | null>(null);
  // The visit a fully successful save just completed. Success navigates to
  // the intake page already on screen, so this form stays mounted with its
  // props briefly stale; until the refresh lands, the completed scheduled
  // visit must not be targeted again. Editing it later (?edit=latest) still
  // targets it explicitly.
  const [completedSiteVisitId, setCompletedSiteVisitId] = useState<string | null>(null);
  const propVisitId =
    editingVisit?.id ??
    (scheduledVisit && scheduledVisit.id !== completedSiteVisitId ? scheduledVisit.id : null);
  const visitId = savedSiteVisitId ?? propVisitId;
  // Each selected photo carries its thumbnail object URL ("" for HEIC,
  // which most browsers cannot render); URLs are revoked on remove/retry.
  const [selectedPhotos, setSelectedPhotos] = useState<Array<{ file: File; previewUrl: string }>>([]);
  const [photoResults, setPhotoResults] = useState<
    Array<{ fileName: string; status: "uploaded" | "failed"; error?: string }>
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const punchMaterialsDefault = editingVisit
    ? [...(editingVisit.detailsJson?.punchList ?? []), ...(editingVisit.detailsJson?.materialsNeeded ?? [])].join("\n")
    : "";

  function toSelectedPhoto(file: File) {
    const previewable =
      file.type.startsWith("image/") && file.type !== "image/heic" && file.type !== "image/heif";
    return { file, previewUrl: previewable ? URL.createObjectURL(file) : "" };
  }

  // After a fully successful save the next capture starts blank: fresh
  // request key, no saved-visit target, photos/results cleared with their
  // preview URLs revoked, and both note boxes emptied (they are
  // uncontrolled, so clearing state alone would leave the typed text).
  // Retry state is retained only for incomplete saves (partial photo
  // failure), which never reach this reset.
  function resetCompletedCapture(completedVisitId: string) {
    selectedPhotos.forEach((entry) => {
      if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
    });
    setSelectedPhotos([]);
    setPhotoResults([]);
    setError(null);
    setSavedSiteVisitId(null);
    setCompletedSiteVisitId(completedVisitId);
    setCaptureRequestKey(newCaptureRequestKey());
    if (fileInputRef.current) fileInputRef.current.value = "";
    const form = formRef.current;
    if (form) {
      for (const name of ["notes", "punchMaterials"]) {
        const field = form.elements.namedItem(name);
        if (field instanceof HTMLTextAreaElement) field.value = "";
      }
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    const formData = new FormData(event.currentTarget);
    const selectionErrors = validateSiteVisitPhotoSelection(selectedPhotos.map((entry) => entry.file));
    if (selectionErrors.length > 0) {
      setError(selectionErrors.join(" "));
      return;
    }
    setError(null);
    setPhotoResults([]);
    setIsPending(true);
    try {
      // 1) Save the visit (notes only — photos never ride this request).
      setProgress("Saving visit…");
      const saveData = new FormData();
      saveData.set("projectId", projectId);
      if (jobId) saveData.set("jobId", jobId);
      if (visitId) saveData.set("visitId", visitId);
      saveData.set("captureRequestKey", captureRequestKey);
      saveData.set("notes", String(formData.get("notes") ?? ""));
      saveData.set("punchMaterials", String(formData.get("punchMaterials") ?? ""));
      const saved = await saveSiteVisitAction(undefined, saveData);
      if (saved?.error || !saved?.savedSiteVisitId) {
        setError(saved?.error ?? "Could not save the visit. Your notes and photos are still here — try again.");
        return;
      }
      const targetVisitId = saved.savedSiteVisitId;
      setSavedSiteVisitId(targetVisitId);

      // 2) One downscaled photo per request, sequentially, result per photo.
      const results: typeof photoResults = [];
      const failedPhotos: File[] = [];
      for (const [index, { file: photo }] of selectedPhotos.entries()) {
        setProgress(`Uploading photo ${index + 1} of ${selectedPhotos.length}: ${photo.name}…`);
        try {
          const prepared = await prepareSiteVisitPhoto(photo);
          const photoData = new FormData();
          photoData.set("projectId", projectId);
          photoData.set("siteVisitId", targetVisitId);
          photoData.set("photo", prepared);
          const result = await uploadSiteVisitPhotoAction(undefined, photoData);
          if (result?.error || !result?.uploadedFileId) {
            throw new Error(result?.error ?? "Upload failed.");
          }
          results.push({ fileName: photo.name, status: "uploaded" });
        } catch (photoError) {
          failedPhotos.push(photo);
          results.push({
            fileName: photo.name,
            status: "failed",
            error: photoError instanceof Error ? photoError.message : "Upload failed.",
          });
        }
        setPhotoResults([...results]);
      }

      if (failedPhotos.length > 0) {
        // Partial success: keep only the failures selected for retry. The
        // visit and uploaded photos stay saved and linked.
        selectedPhotos.forEach((entry) => {
          if (entry.previewUrl && !failedPhotos.includes(entry.file)) URL.revokeObjectURL(entry.previewUrl);
        });
        setSelectedPhotos(selectedPhotos.filter((entry) => failedPhotos.includes(entry.file)));
        if (fileInputRef.current) fileInputRef.current.value = "";
        const uploadedCount = results.length - failedPhotos.length;
        setError(
          `Visit saved${uploadedCount > 0 ? ` and ${uploadedCount} photo${uploadedCount === 1 ? "" : "s"} uploaded` : ""}. ` +
            `${failedPhotos.length} photo${failedPhotos.length === 1 ? "" : "s"} didn’t upload (listed below). ` +
            `Tap ${editingVisit ? "Save visit changes" : "Finish Visit"} again to retry only ${failedPhotos.length === 1 ? "that photo" : "those photos"} — it won’t create a duplicate visit or re-upload the saved photos.`,
        );
        return;
      }

      // 3) Everything landed: reset so the next capture cannot overwrite
      // this visit, then back to intake, preserving the Job context.
      resetCompletedCapture(targetVisitId);
      router.push(jobId ? `/projects/${projectId}/intake?job=${encodeURIComponent(jobId)}` : `/projects/${projectId}/intake`);
      router.refresh();
    } catch {
      setError("Something went wrong saving the visit. Your notes and photos are still here — try again.");
    } finally {
      setProgress(null);
      setIsPending(false);
    }
  }

  return (
    <Card id="capture" className="scroll-mt-24 border-border/70 bg-card/95">
      <CardHeader className="border-b border-border/60">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-accent-foreground">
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
        <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-5">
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
            <Input
              ref={fileInputRef}
              id="photos"
              name="photos"
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              disabled={isPending}
              className="mt-3"
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []).filter((file) => file.size > 0);
                setSelectedPhotos((current) => [...current, ...picked.map(toSelectedPhoto)]);
                setPhotoResults([]);
                setError(null);
                event.target.value = "";
              }}
            />
            <p className="mt-2 text-xs text-muted-foreground">
              Up to {MAX_SITE_VISIT_PHOTOS} photos per save. Large photos are resized on your phone
              before upload (longest side 1600px, each upload 4MB or smaller) and sent one at a
              time, so a full camera batch works on jobsite signal. They link to this visit.
            </p>
            {selectedPhotos.length > 0 ? (
              <ul className="mt-3 grid gap-2">
                {selectedPhotos.map(({ file: photo, previewUrl }, index) => (
                  <li key={`${photo.name}-${photo.size}-${index}`} className="flex items-center gap-3 text-sm">
                    {previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- local object-URL preview
                      <img src={previewUrl} alt="" className="size-11 shrink-0 rounded-md object-cover" />
                    ) : (
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                        <Camera className="size-4" aria-hidden="true" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">
                      {photo.name}
                      <span className="text-muted-foreground"> ({(photo.size / (1024 * 1024)).toFixed(1)}MB)</span>
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isPending}
                      className="min-h-11 shrink-0"
                      aria-label={`Remove ${photo.name}`}
                      onClick={() => {
                        if (previewUrl) URL.revokeObjectURL(previewUrl);
                        setSelectedPhotos((current) => current.filter((_, i) => i !== index));
                      }}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {photoResults.length > 0 ? (
              <ul className="mt-3 grid gap-1 text-sm" aria-live="polite">
                {photoResults.map((result, index) => (
                  <li
                    key={`${result.fileName}-${index}`}
                    className={result.status === "uploaded" ? "text-foreground" : "text-destructive"}
                  >
                    {result.status === "uploaded"
                      ? `Uploaded: ${result.fileName}`
                      : `Failed: ${result.fileName}${result.error ? ` — ${result.error}` : ""}`}
                  </li>
                ))}
              </ul>
            ) : null}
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

          {progress ? <p role="status" className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-sm text-foreground">{progress}</p> : null}
          {error ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p> : null}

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
