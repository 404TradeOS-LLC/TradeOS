"use client";

import { useActionState, useRef, useState } from "react";
import { uploadProjectDocumentAction } from "@/app/actions/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const DOCUMENT_TYPES = [
  { value: "plans", label: "Plans" },
  { value: "permits", label: "Permits" },
  { value: "specifications", label: "Specifications" },
  { value: "customer_upload", label: "Customer upload" },
  { value: "document", label: "General document" },
] as const;

export function ProjectDocumentUpload({ projectId }: { projectId: string }) {
  const [state, formAction, isPending] = useActionState(uploadProjectDocumentAction, undefined);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <form action={formAction} className="grid gap-4 rounded-2xl border border-dashed border-border/70 bg-muted/20 p-5">
      <input type="hidden" name="projectId" value={projectId} />
      <div>
        <h3 className="text-base font-semibold text-foreground">Upload project documents</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Drop plans, permits, specs, photos, and customer files into the project record — several at once is fine.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-[220px_1fr]">
        <div className="grid gap-2">
          <Label htmlFor="fileType">Document type</Label>
          <select
            id="fileType"
            name="fileType"
            className="h-10 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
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
              Select several photos and PDFs in one pass. Each file up to 12MB.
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
      <div>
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
