"use client";

/**
 * Staff cover options on the proposal PDF preview (Dec 27, dark/local
 * stack). Mounts CoverPicturePicker in the generate/preview flow:
 * includeCover + coverImageRef {projectId, fileId} only — never a URL —
 * threaded as query params through the documents proxy to the staff
 * PDF route, which pins the reference to this proposal's project
 * server-side (#870). Preview only: nothing is sent from here, and the
 * send path keeps the org default unless a future slice persists a
 * per-proposal choice.
 */
import { useState } from "react";
import {
  CoverPicturePicker,
  type CoverPictureFileOption,
  type CoverPictureRef,
} from "./cover-picture-picker";

export function proposalCoverPdfUrl(
  pdfUrl: string,
  includeCover: boolean,
  coverImageRef: CoverPictureRef | null,
): string {
  const params = new URLSearchParams();
  params.set("includeCover", includeCover ? "true" : "false");
  if (includeCover && coverImageRef) {
    params.set("coverProjectId", coverImageRef.projectId);
    params.set("coverFileId", coverImageRef.fileId);
  }
  const separator = pdfUrl.includes("?") ? "&" : "?";
  return `${pdfUrl}${separator}${params.toString()}`;
}

export function ProposalCoverOptions({
  projectId,
  files,
  initialIncludeCover,
  pdfUrl,
}: {
  projectId: string;
  files: CoverPictureFileOption[];
  /** Org default from Brand Studio document settings (default ON). */
  initialIncludeCover: boolean;
  pdfUrl: string;
}) {
  const [includeCover, setIncludeCover] = useState(initialIncludeCover);
  const [coverImageRef, setCoverImageRef] = useState<CoverPictureRef | null>(null);
  const previewUrl = proposalCoverPdfUrl(pdfUrl, includeCover, coverImageRef);

  return (
    <div className="mb-4 rounded-xl border border-border/70 bg-background p-4">
      <CoverPicturePicker
        projectId={projectId}
        files={files}
        includeCover={includeCover}
        onIncludeCoverChange={setIncludeCover}
        value={coverImageRef}
        onChange={setCoverImageRef}
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <a
          href={previewUrl}
          target="_blank"
          rel="noreferrer"
          className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
        >
          Preview PDF with cover options
        </a>
        <p className="text-xs text-muted-foreground">
          Preview only — nothing is sent. The picture is a stored reference
          {" { projectId, fileId }"}, never a URL; no picture uses the sketch fallback.
        </p>
      </div>
    </div>
  );
}
