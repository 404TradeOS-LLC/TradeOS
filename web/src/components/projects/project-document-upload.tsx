"use client";

import { useRef, useState, useTransition } from "react";
import {
  uploadProjectDocumentAction,
  type ProjectDocumentUploadState,
} from "@/app/actions/projects";
import type { DocumentUploadResult } from "@/lib/project-document-upload-batch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const DOCUMENT_TYPES = [
  // "photo" is the fileType the Photos panel, counts, and Athena key on;
  // without it an uploaded photo was invisible everywhere photos are read.
  { value: "photo", label: "Photo" },
  { value: "plans", label: "Plans" },
  { value: "permits", label: "Permits" },
  { value: "specifications", label: "Specifications" },
  { value: "customer_upload", label: "Customer upload" },
  { value: "document", label: "General document" },
] as const;

export function ProjectDocumentUpload({ projectId }: { projectId: string }) {
  const [state, setState] = useState<ProjectDocumentUploadState>(undefined);
  const [isPending, startTransition] = useTransition();
  const [isDragging, setIsDragging] = useState(false);
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  // Files whose upload failed stay held here so retry re-sends only them —
  // never the whole selection (which would duplicate successes) and never
  // forcing a re-pick from the device (field-offline packet, decision 5).
  const [failedFiles, setFailedFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadFiles = (files: File[], fileType: string) => {
    startTransition(async () => {
      // One bounded request per file: a single multipart request with
      // every file would exceed the server-action request limit and be
      // rejected before any per-file result could be reported. Each
      // request runs the same session/tenant/permission gates.
      const results: DocumentUploadResult[] = [];
      const stillFailed: File[] = [];
      for (const file of files) {
        if (file.size > 4 * 1024 * 1024) {
          results.push({
            fileName: file.name,
            status: "failed",
            error: "Each document must be 4MB or smaller.",
          });
          continue;
        }
        const formData = new FormData();
        formData.set("projectId", projectId);
        formData.set("fileType", fileType);
        formData.set("file", file);
        try {
          const result = await uploadProjectDocumentAction(undefined, formData);
          if (result?.uploadResults?.length) {
            results.push(...result.uploadResults);
            if (result.uploadResults.some((r) => r.status !== "uploaded")) {
              stillFailed.push(file);
            }
          } else {
            results.push({
              fileName: file.name,
              status: "failed",
              error: result?.error ?? "Upload failed.",
            });
            stillFailed.push(file);
          }
        } catch {
          results.push({ fileName: file.name, status: "failed", error: "Upload failed." });
          stillFailed.push(file);
        }
        setState({ uploadResults: [...results] });
      }
      const uploaded = results.filter((result) => result.status === "uploaded").length;
      const failed = results.length - uploaded;
      const message =
        failed === 0
          ? uploaded === 1
            ? "1 document uploaded."
            : `${uploaded} documents uploaded.`
          : uploaded === 0
            ? "None of the documents could be uploaded."
            : `${uploaded} of ${results.length} documents uploaded. ${failed} failed — see the list below.`;
      setState({
        ...(failed > 0 ? { error: message } : {}),
        uploadMessage: message,
        uploadResults: results,
      });
      setFailedFiles(stillFailed);
      // Always clear the picker: failures are held in failedFiles for
      // the retry button, and leaving successes in the input would let
      // the primary submit re-upload them as duplicates.
      if (fileInputRef.current) fileInputRef.current.value = "";
      setSelectedNames([]);
    });
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const fileType = String(new FormData(form).get("fileType") ?? "document");
        const files = Array.from(fileInputRef.current?.files ?? []);
        if (files.length === 0) {
          setState({ error: "Select at least one file to upload." });
          return;
        }
        uploadFiles(files, fileType);
      }}
      className="grid gap-4 rounded-2xl border border-dashed border-border/70 bg-muted/20 p-5">
      <input type="hidden" name="projectId" value={projectId} />
      <div>
        <h3 className="text-base font-semibold text-foreground">Upload project documents</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Drop plans, permits, specs, photos, and customer files into the project record — several at once is fine. Choose Photo as the type for jobsite photos so they show with the project photos.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-[220px_1fr]">
        <div className="grid gap-2">
          <Label htmlFor="fileType">Document type</Label>
          <select
            id="fileType"
            name="fileType"
            className="h-10 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
          >
            {DOCUMENT_TYPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <label
          htmlFor="file"
          className={`grid min-h-36 cursor-pointer place-items-center rounded-2xl border px-4 py-6 text-center transition-colors ${
            isDragging ? "border-foreground bg-background" : "border-border/70 bg-background/80"
          }`}
          onDragOver={(event) => {
            event.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setIsDragging(false);
            const dropped = event.dataTransfer.files;
            if (dropped.length > 0 && fileInputRef.current) {
              fileInputRef.current.files = dropped;
              setSelectedNames(Array.from(dropped).map((file) => file.name));
            }
          }}
        >
          <div className="grid gap-2">
            <span className="text-sm font-medium text-foreground">Drag files here or tap to browse</span>
            <span className="text-sm text-muted-foreground">
              Select several photos and PDFs in one pass — up to 25 files, each up to 4MB.
            </span>
            {selectedNames.length > 0 && (
              <span className="text-sm text-foreground">
                {selectedNames.length === 1
                  ? selectedNames[0]
                  : `${selectedNames.length} files selected: ${selectedNames.join(", ")}`}
              </span>
            )}
          </div>
          <Input
            ref={fileInputRef}
            id="file"
            name="file"
            type="file"
            multiple
            className="sr-only"
            onChange={(event) =>
              setSelectedNames(Array.from(event.target.files ?? []).map((file) => file.name))
            }
          />
        </label>
      </div>
      {state?.uploadMessage && !state.error && (
        <p className="text-sm text-foreground" role="status">
          {state.uploadMessage}
        </p>
      )}
      {state?.error && (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      )}
      {state?.uploadResults && state.uploadResults.length > 0 && (
        <ul className="grid gap-1 text-sm">
          {state.uploadResults.map((result, index) => (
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
      )}
      <div className="flex flex-wrap gap-2">
        {failedFiles.length > 0 && (
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={(event) => {
              const form = event.currentTarget.form;
              const fileType = String(
                (form ? new FormData(form).get("fileType") : null) ?? "document",
              );
              uploadFiles(failedFiles, fileType);
            }}
          >
            {isPending
              ? "Retrying…"
              : failedFiles.length === 1
                ? "Retry 1 failed file"
                : `Retry ${failedFiles.length} failed files`}
          </Button>
        )}
        <Button type="submit" disabled={isPending}>
          {isPending
            ? "Uploading…"
            : selectedNames.length > 1
              ? `Upload ${selectedNames.length} documents`
              : "Upload document"}
        </Button>
      </div>
    </form>
  );
}
