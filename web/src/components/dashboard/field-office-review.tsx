"use client";

import Link from "next/link";
import { useState } from "react";
import type { FieldOfficeReviewItem } from "@/lib/field-sync-model";
import { decideFieldOfficeReviewAction } from "@/app/actions/field-sync";

const KIND_LABEL: Record<FieldOfficeReviewItem["kind"], string> = {
  "job-note": "Job note",
  photo: "Photo",
  "task-status": "Task status",
  measurement: "Measurement",
  issue: "Issue",
  decision: "Decision",
  material: "Material",
};

export interface FieldOfficeReviewFeedItem extends FieldOfficeReviewItem {
  /** Server parked-record id; absent for locally-derived items. */
  id?: string;
}

/**
 * Office review lane — Jobs/Field TARGET surface (dark, 2026-12-29;
 * server feed + actions 2026-12-30). Parked field items (target
 * moved while the phone was offline) arrive here from
 * GET /api/v1/field-sync/office-review for an office decision:
 * apply, or discard with a reason (photos are evidence — discard is
 * audit-logged server-side and never deletes the stored photo).
 * Mounted only behind FIELD_JOBS_FIELD_TARGET_ENABLED outside
 * production. No sends, no money actions.
 */
export function FieldOfficeReview({ items }: { items: FieldOfficeReviewFeedItem[] }) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [decided, setDecided] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  async function decide(item: FieldOfficeReviewFeedItem, action: "apply" | "discard") {
    if (!item.id) return;
    const reason = reasons[item.id]?.trim();
    if (action === "discard" && item.discardRequiresReason && !reason) {
      setErrors((current) => ({
        ...current,
        [item.id!]: "Discarding a photo requires a reason. Photos are never auto-deleted.",
      }));
      return;
    }
    setBusyId(item.id);
    let result: Awaited<ReturnType<typeof decideFieldOfficeReviewAction>>;
    try {
      result = await decideFieldOfficeReviewAction(item.id, action, reason);
    } catch {
      setErrors((current) => ({
        ...current,
        [item.id!]: "That decision could not be recorded.",
      }));
      return;
    } finally {
      setBusyId(null);
    }
    if (result.ok) {
      setDecided((current) => ({
        ...current,
        [item.id!]: action === "apply" ? "Applied." : "Discarded — photo preserved on the project.",
      }));
    } else {
      setErrors((current) => ({ ...current, [item.id!]: result.error }));
    }
  }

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
              key={item.id ?? item.clientMutationId}
              className="grid gap-2 rounded-lg border border-border/70 bg-background/75 p-3"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {KIND_LABEL[item.kind]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.label}</span>
                  <span className="block text-xs text-muted-foreground">{item.reason}</span>
                  <span className="block text-xs text-muted-foreground">
                    Saved on phone {new Date(item.queuedAt).toLocaleString()}
                  </span>
                </span>
                {item.href ? (
                  <Link
                    href={item.href}
                    className="text-sm font-medium text-accent-foreground underline-offset-4 hover:underline"
                  >
                    Open record
                  </Link>
                ) : null}
              </div>
              {item.id && !decided[item.id] ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void decide(item, "apply")}
                    className="min-h-11 rounded-lg border border-border/70 px-3 py-2 text-sm font-medium disabled:opacity-50"
                  >
                    Apply
                  </button>
                  <input
                    value={reasons[item.id] ?? ""}
                    onChange={(event) =>
                      setReasons((current) => ({ ...current, [item.id!]: event.target.value }))
                    }
                    placeholder="Reason to discard (required for photos)"
                    aria-label={`Discard reason for ${item.label}`}
                    className="min-h-11 min-w-56 flex-1 rounded-lg border border-border/70 bg-background px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void decide(item, "discard")}
                    className="min-h-11 rounded-lg border border-border/70 px-3 py-2 text-sm font-medium disabled:opacity-50"
                  >
                    Discard
                  </button>
                </div>
              ) : null}
              {item.id && decided[item.id] ? (
                <p className="text-sm text-muted-foreground" role="status">
                  {decided[item.id]}
                </p>
              ) : null}
              {item.id && errors[item.id] ? (
                <p className="text-sm text-destructive" role="alert">
                  {errors[item.id]}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
