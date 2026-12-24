"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteProjectFileAction } from "@/app/actions/projects";

interface ProjectDocumentDeleteProps {
  projectId: string;
  fileId: string;
  fileName: string;
}

// Delete control for non-photo project documents. The server action owns
// authorization (crm.write metadata delete first, then storage removal with
// the server-resolved path); this component only confirms intent, reports
// failure inline, and returns the user to the Documents tab on success.
export function ProjectDocumentDelete({ projectId, fileId, fileName }: ProjectDocumentDeleteProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  return (
    <div className="grid justify-items-end gap-1">
      <button
        type="button"
        disabled={isPending}
        aria-label={`Delete ${fileName}`}
        className="inline-flex rounded-md border border-destructive/30 px-3 py-1.5 text-sm text-destructive outline-none transition-colors hover:bg-destructive/10 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={() => {
          if (
            !window.confirm(
              `Delete "${fileName}"? This permanently removes the document from the project and cannot be undone.`,
            )
          ) {
            return;
          }
          setError(null);
          startTransition(async () => {
            const formData = new FormData();
            formData.set("projectId", projectId);
            formData.set("fileId", fileId);
            formData.set("returnTo", "documents");
            try {
              const result = await deleteProjectFileAction(formData);
              if (result?.cleanupFailed) {
                // Carry the notice in the URL: this component lives inside
                // the deleted row, so row-scoped state would unmount with
                // the row on refresh/revalidation and the warning would
                // vanish. The project page renders the banner instead.
                router.push(`/projects/${projectId}?tab=documents&cleanupFailed=1`);
                router.refresh();
                return;
              }
              // The action redirects back to the Documents tab; if it ever
              // returns without redirecting, refresh so the list drops the
              // deleted file instead of showing a stale row.
              router.refresh();
            } catch (err) {
              // Next.js signals the action's redirect by throwing; let the
              // framework handle that navigation instead of reporting it
              // as a delete failure.
              if (
                typeof err === "object" &&
                err !== null &&
                "digest" in err &&
                typeof err.digest === "string" &&
                err.digest.startsWith("NEXT_REDIRECT")
              ) {
                throw err;
              }
              setError("Couldn't delete this document. Refresh and try again.");
            }
          });
        }}
      >
        {isPending ? "Deleting…" : "Delete document"}
      </button>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
