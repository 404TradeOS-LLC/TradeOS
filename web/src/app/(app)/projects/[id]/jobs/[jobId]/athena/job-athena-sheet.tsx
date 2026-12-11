"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { formatStatusLabel } from "@/components/shared/status-badge";
import { useMediaQuery } from "@/hooks/use-media-query";
import { JobAthenaWorkspace } from "./job-athena-workspace";

interface JobAthenaSheetProps {
  jobId: string;
  projectId: string;
  customerId?: string;
  estimateId?: string;
  jobNumber: string;
  jobTitle: string;
  jobStatus: string;
  scopeDetails: Record<string, string>;
  canReviewApprovals: boolean;
}

/**
 * DES-4 mobile context sheet (canonical Figma frame 289:165): the job-scoped
 * Athena workspace presented as a bottom sheet at phone widths.
 *
 * The sheet chrome follows the frame — drag handle, "Athena" heading with the
 * Job scoped badge, the job identity line, and the workspace in its compact
 * form with the composer pinned to the sheet's bottom. The sheet floats
 * between the app header and the Control Dock (8px side margins, ending
 * above the dock), over the app canvas; the product bar and dock stay visible
 * around it, as drawn.
 *
 * Content is the same job workspace as the desktop route: same DES-4 role
 * gating (decided server-side before this renders), same kernel, same
 * Confirm Write flow — the card renders inside the sheet unchanged. Closing
 * the sheet returns to the job page, the route's parent.
 *
 * Frame behaviors not specified and therefore not invented here: true
 * drag-to-dismiss / snap points (the frame shows a handle but no drag
 * physics). Dismissal is backdrop, Escape, or Close — the production sheet
 * contract. The "Job scoped" badge uses the production outline Badge, the
 * same treatment as the workspace's scope label; the frame's solid blue fill
 * has no production Badge variant.
 */
export function JobAthenaSheet({
  jobId,
  projectId,
  customerId,
  estimateId,
  jobNumber,
  jobTitle,
  jobStatus,
  scopeDetails,
  canReviewApprovals,
}: JobAthenaSheetProps) {
  const router = useRouter();
  // The sheet mounts only below the md breakpoint. CSS hiding alone
  // (md:hidden) would leave it mounted at desktop widths, where its scroll
  // lock and Tab/Escape handling would break the desktop workspace. Returning
  // null unmounts it, which releases those effects; resizing across the
  // breakpoint mounts or unmounts it accordingly.
  const isPhoneViewport = useMediaQuery("(max-width: 767px)");

  const handleClose = useCallback(() => {
    router.push(`/projects/${projectId}/jobs/${jobId}`);
  }, [projectId, jobId, router]);

  if (!isPhoneViewport) return null;

  return (
    <BottomSheet
      label={`Athena · ${jobTitle}`}
      closeLabel="Close Athena"
      onClose={handleClose}
      panelClassName="inset-x-2 top-28 bottom-[var(--control-dock-clearance)] flex max-h-none flex-col rounded-2xl border pb-4"
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-heading text-xl font-semibold text-foreground">Athena</h2>
            <Badge variant="outline">Job scoped</Badge>
          </div>
          {/* Only the title truncates; job number/status stay visible
              behind a long title (DES-4 D4). */}
          <p className="mt-1 flex items-baseline gap-1.5 text-sm text-muted-foreground">
            <span className="min-w-0 truncate">{jobTitle}</span>
            <span className="shrink-0 whitespace-nowrap">· {jobNumber} · {formatStatusLabel(jobStatus)}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="min-h-11 shrink-0 rounded-lg px-3 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Close
        </button>
      </div>

      {/* Flex column so the workspace fills the sheet and its composer
          anchors to the sheet bottom in the empty state (DES-4 D4). */}
      <div className="flex flex-1 flex-col">
        <JobAthenaWorkspace
          jobId={jobId}
          projectId={projectId}
          customerId={customerId}
          estimateId={estimateId}
          jobNumber={jobNumber}
          jobTitle={jobTitle}
          scopeDetails={scopeDetails}
          canReviewApprovals={canReviewApprovals}
          compact
          stickyComposer
        />
      </div>
    </BottomSheet>
  );
}
