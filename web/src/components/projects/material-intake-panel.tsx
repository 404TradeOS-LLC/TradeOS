"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardList, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { clientFetch, ClientApiError } from "@/lib/clientApi";
import {
  bindIntakeResult,
  draftProvenanceBanner,
  formatMoney,
  INTAKE_PHOTO_SIZE_HINT,
  materialIntakeInputKey,
  resolveIntakePhotoSelection,
  shouldAcceptIntakeResponse,
  visibleIntakeResult,
  type MaterialIntakeBoundResult,
  type MaterialIntakeDraft,
  type MaterialIntakeInputIdentity,
  type MaterialIntakePhotoOption,
} from "@/lib/material-intake";

/**
 * Athena material intake panel (Q2 live extraction, dark-flagged).
 *
 * Renders nothing until GET /athena/capabilities reports
 * photoIntakeEnabled — while the flag is off the surface does not exist
 * for the user, matching the route's 404. When the surface is on but
 * live extraction is off, results are labelled sample data (banner +
 * fallback reason); the panel never implies a photo was read when it
 * was not. Drafts are review-only: no estimate write, nothing
 * customer-facing.
 *
 * Photos come in pre-filtered (stored JPEG only, no fileUrl — see
 * eligibleIntakePhotos); the request sends project/file ids only.
 *
 * Draft/error are bound to the submitted project+input identity
 * (materialIntakeInputKey): if the photo list changes under the panel
 * and the effective selection moves to another photo, the old result
 * stops rendering, and an in-flight response for the old input is
 * discarded on arrival — a draft can never appear under the wrong
 * photo (#1599 follow-up).
 */

interface CapabilitiesResponse {
  transport?: {
    photoIntakeEnabled?: unknown;
    materialIntakeLiveExtractionEnabled?: unknown;
  };
}

type IntakeMode = "photo" | "note";

export function MaterialIntakePanel({
  projectId,
  photos,
}: {
  projectId: string;
  photos: MaterialIntakePhotoOption[];
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [liveEnabled, setLiveEnabled] = useState(false);
  const [mode, setMode] = useState<IntakeMode>("photo");
  const [fileId, setFileId] = useState<string>(photos[0]?.id ?? "");
  const [noteText, setNoteText] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorResult, setErrorResult] =
    useState<MaterialIntakeBoundResult<string> | null>(null);
  const [draftResult, setDraftResult] =
    useState<MaterialIntakeBoundResult<MaterialIntakeDraft> | null>(null);

  useEffect(() => {
    let cancelled = false;
    clientFetch<CapabilitiesResponse>("/api/v1/athena/capabilities")
      .then((capabilities) => {
        if (cancelled) return;
        setEnabled(capabilities.transport?.photoIntakeEnabled === true);
        setLiveEnabled(
          capabilities.transport?.materialIntakeLiveExtractionEnabled === true,
        );
      })
      .catch(() => {
        if (!cancelled) setEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedFileId = resolveIntakePhotoSelection(photos, fileId);
  const currentInput: MaterialIntakeInputIdentity =
    mode === "photo"
      ? { source: "jobsite_photo", projectId, fileId: selectedFileId }
      : { source: "handwritten_note", projectId, noteText };
  const currentInputKey = materialIntakeInputKey(currentInput);
  // Latest input identity for the in-flight check: props (photo list,
  // project) can change while a request is pending even though the
  // panel's own controls are disabled while busy.
  const currentInputKeyRef = useRef(currentInputKey);
  useEffect(() => {
    currentInputKeyRef.current = currentInputKey;
  }, [currentInputKey]);

  if (enabled !== true) return null;

  const draft = visibleIntakeResult(draftResult, currentInputKey);
  const error = visibleIntakeResult(errorResult, currentInputKey);
  const canSubmit =
    !busy && (mode === "photo" ? Boolean(selectedFileId) : noteText.trim().length > 0);

  async function submit() {
    const submittedInput = currentInput;
    const submittedInputKey = currentInputKey;
    setBusy(true);
    setErrorResult(null);
    try {
      const body =
        submittedInput.source === "jobsite_photo"
          ? {
              source: "jobsite_photo",
              projectId: submittedInput.projectId,
              fileId: submittedInput.fileId,
            }
          : { source: "handwritten_note", noteText: submittedInput.noteText.trim() };
      const result = await clientFetch<{ draft: MaterialIntakeDraft }>(
        "/api/v1/athena/material-intake/extract",
        { method: "POST", body: JSON.stringify(body) },
      );
      if (!shouldAcceptIntakeResponse(submittedInputKey, currentInputKeyRef.current)) {
        return; // Input changed in flight; never show this under the new photo/note.
      }
      setDraftResult(bindIntakeResult(submittedInputKey, result.draft));
    } catch (caught) {
      if (!shouldAcceptIntakeResponse(submittedInputKey, currentInputKeyRef.current)) {
        return;
      }
      setDraftResult(null);
      setErrorResult(
        bindIntakeResult(
          submittedInputKey,
          caught instanceof ClientApiError
            ? caught.message
            : "Material intake could not run. Try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  const banner = draft ? draftProvenanceBanner(draft) : null;

  return (
    <Card className="border-border/70">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-accent-foreground" aria-hidden="true" />
          <CardTitle className="text-base">Athena material intake</CardTitle>
        </div>
        <p className="text-sm text-muted-foreground">
          Draft a material list from a saved project photo or a note. Prices come
          from Costbook only; every draft needs your review before estimate use.
          {!liveEnabled
            ? " Live extraction is off here, so results are labelled sample data."
            : ""}
        </p>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex gap-2" role="group" aria-label="Intake source">
          <Button
            type="button"
            variant={mode === "photo" ? "default" : "outline"}
            size="sm"
            aria-pressed={mode === "photo"}
            disabled={busy}
            onClick={() => { setMode("photo"); setDraftResult(null); setErrorResult(null); }}
          >
            Project photo
          </Button>
          <Button
            type="button"
            variant={mode === "note" ? "default" : "outline"}
            size="sm"
            aria-pressed={mode === "note"}
            disabled={busy}
            onClick={() => { setMode("note"); setDraftResult(null); setErrorResult(null); }}
          >
            Note text
          </Button>
        </div>

        {mode === "photo" ? (
          photos.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No stored JPEG project photos yet. Upload a JPEG photo to this
              project first — older saved-photo links can&apos;t be read by Athena.
            </p>
          ) : (
            <div className="grid gap-2">
              <Label htmlFor="material-intake-photo">Saved photo</Label>
              <select
                id="material-intake-photo"
                className="h-10 rounded-md border border-border bg-background px-3 text-sm"
                value={selectedFileId}
                disabled={busy}
                onChange={(event) => { setFileId(event.target.value); setDraftResult(null); setErrorResult(null); }}
              >
                {photos.map((photo) => (
                  <option key={photo.id} value={photo.id}>
                    {photo.fileName}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">{INTAKE_PHOTO_SIZE_HINT}</p>
            </div>
          )
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="material-intake-note">Handwritten note</Label>
            <Textarea
              id="material-intake-note"
              value={noteText}
              maxLength={4000}
              rows={4}
              placeholder={"e.g.\n40 corner CMU\n6 ton #53 limestone"}
              disabled={busy}
              onChange={(event) => { setNoteText(event.target.value); setDraftResult(null); setErrorResult(null); }}
            />
          </div>
        )}

        <Button type="button" disabled={!canSubmit} onClick={submit}>
          <ClipboardList className="size-4" aria-hidden="true" />
          {busy ? "Reading…" : "Draft material list"}
        </Button>

        {error ? (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm">
            {error}
          </p>
        ) : null}

        {draft ? (
          <section aria-label="Draft material list" className="grid gap-3">
            {banner ? (
              <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                {banner}
              </p>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                Extracted by Athena — review every line before estimate use.
              </p>
            )}
            {draft.warnings.length > 0 ? (
              <ul className="grid gap-1 text-xs text-muted-foreground">
                {draft.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
            <ul className="grid gap-2">
              {draft.lines.map((line, index) => (
                <li
                  key={`${line.description}-${index}`}
                  className="rounded-xl border border-border/70 bg-background/80 px-3 py-2 text-sm"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{line.description}</span>
                    <span className="font-mono tabular-nums">
                      {line.quantityWithWaste} {line.unit} · {formatMoney(line.lineTotal)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {line.quantity} {line.unit} + {line.wastePct}% waste · confidence{" "}
                    {Math.round(line.confidence * 100)}%
                    {line.unitPrice !== null
                      ? ` · ${formatMoney(line.unitPrice)}/${line.priceUnit ?? line.unit}`
                      : ""}
                    {line.costbookTrace
                      ? ` · ${line.costbookTrace.supplier}, observed ${line.costbookTrace.observedAt}`
                      : ""}
                  </p>
                  {line.labels.length > 0 ? (
                    <ul className="mt-1 grid gap-0.5 text-xs text-warning-foreground">
                      {line.labels.map((label) => (
                        <li key={label}>{label}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
            {draft.unquantifiedNotes.length > 0 ? (
              <div className="text-sm text-muted-foreground">
                <p className="font-medium text-foreground">Not quantified</p>
                <ul className="mt-1 grid gap-0.5">
                  {draft.unquantifiedNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="text-sm">
              Priced subtotal{" "}
              <span className="font-mono font-semibold tabular-nums">
                {formatMoney(draft.pricedSubtotal)}
              </span>
              {draft.unpricedLineCount > 0
                ? ` · ${draft.unpricedLineCount} unpriced line${draft.unpricedLineCount === 1 ? "" : "s"} excluded`
                : ""}
              {draft.staleLineCount > 0
                ? ` · ${draft.staleLineCount} stale price${draft.staleLineCount === 1 ? "" : "s"} — confirm before quoting`
                : ""}
            </p>
            <p className="text-xs text-muted-foreground">
              Review required — this draft is not saved to an estimate and is not
              customer-facing.
            </p>
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}
