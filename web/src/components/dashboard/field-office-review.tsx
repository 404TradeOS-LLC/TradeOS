import Link from "next/link";
import type { FieldOfficeReviewItem } from "@/lib/field-sync-model";

const KIND_LABEL: Record<FieldOfficeReviewItem["kind"], string> = {
  "job-note": "Job note",
  photo: "Photo",
  "task-status": "Task status",
  measurement: "Measurement",
  issue: "Issue",
  decision: "Decision",
  material: "Material",
};

/**
 * Office review lane — Jobs/Field TARGET surface (dark, 2026-12-29).
 * Parked field items (conflict, stale revision, target gone) arrive
 * here for an office decision: apply, or discard with a reason for
 * photos. Presentational only in this slice: the server receipt /
 * parked-record feed lands with the photo-queue slice, so the lane
 * renders its honest empty state until then. Mounted only behind
 * FIELD_JOBS_FIELD_TARGET_ENABLED outside production. No sends, no
 * money actions; links go to the owning record only.
 */
export function FieldOfficeReview({ items }: { items: FieldOfficeReviewItem[] }) {
  return (
    <section aria-label="Field office review" className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
      <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        Field office review
      </h2>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          No parked field items. When a phone reconnects with work that conflicts
          with the office record, it will wait here for a decision instead of
          overwriting anything.
        </p>
      ) : (
        <ul className="mt-2 grid gap-2">
          {items.map((item) => (
            <li
              key={item.clientMutationId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/70 bg-background/75 p-3"
            >
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {KIND_LABEL[item.kind]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.label}</span>
                <span className="block text-xs text-muted-foreground">{item.reason}</span>
                {item.discardRequiresReason ? (
                  <span className="block text-xs text-muted-foreground">
                    Discarding this photo requires a reason.
                  </span>
                ) : null}
              </span>
              {item.href ? (
                <Link
                  href={item.href}
                  className="text-sm font-medium text-accent-foreground underline-offset-4 hover:underline"
                >
                  Open record
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
