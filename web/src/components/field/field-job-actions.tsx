"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { transitionFieldJobAction, type FieldActionState } from "@/app/actions/field";
import { useOnlineStatus } from "./use-online-status";
import type { FieldJobDetail } from "@/lib/api";

const EMPTY_STATE: FieldActionState = undefined;

type FieldTransition = "startTravel" | "arrive" | "pause" | "resume" | "complete";

const ACTION_COPY: Record<FieldTransition, string> = {
  startTravel: "Start travel",
  arrive: "Arrived",
  pause: "Pause work",
  resume: "Resume work",
  complete: "Complete job",
};

function primaryTransitionFor(status: FieldJobDetail["status"]): FieldTransition | null {
  if (status === "dispatched") return "startTravel";
  if (status === "traveling") return "arrive";
  if (status === "on_site") return "complete";
  if (status === "paused") return "resume";
  return null;
}

function primaryHintFor(transition: FieldTransition) {
  if (transition === "startTravel") return "Updates this assigned job to Traveling.";
  if (transition === "arrive") return "Marks this assigned job On site.";
  if (transition === "complete") return "Completes field work. Invoice handoff stays separate.";
  if (transition === "resume") return "Returns this assigned job to On site.";
  return "";
}

export function FieldJobActions({
  job,
  offlineQueueEnabled = false,
}: {
  job: FieldJobDetail;
  /** Dark slice gate, resolved server-side; off = shipped behavior. */
  offlineQueueEnabled?: boolean;
}) {
  const [state, action, pending] = useActionState(transitionFieldJobAction, EMPTY_STATE);
  const online = useOnlineStatus();
  // Dark offline slice: transitions are never queued (they carry a job
  // revision and conflict on reconnect), so while the gate is on an
  // offline tap is blocked with the reason instead of failing silently
  // and losing a typed pause reason.
  const offlineBlocked = offlineQueueEnabled && !online;
  const primaryTransition = primaryTransitionFor(job.status);
  const canPause = job.status === "on_site";

  if (!primaryTransition && !canPause) {
    if (["completed", "cancelled"].includes(job.status)) return null;
    return <p className="text-sm text-muted-foreground">The next field action becomes available after dispatch.</p>;
  }

  // Below 1900px the primary action is fixed at the viewport bottom, so an
  // in-flow error can sit above the viewport on a long page while the button
  // label resets — the failure would be invisible. Render the error inside
  // the fixed shell at those widths and keep the in-flow copy only where the
  // shell is static (>=1900px); display:none keeps exactly one alert exposed.
  const renderError = (visibilityClass: string) =>
    state?.error ? (
      <p
        className={`${visibilityClass} rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive`}
        role="alert"
      >
        {state.error}
      </p>
    ) : null;

  return (
    <div className="grid gap-3">
      {primaryTransition ? renderError("hidden min-[1900px]:block") : renderError("")}

      {canPause ? (
        <form action={action} className="grid gap-2 rounded-xl border border-border/70 bg-background/70 p-3">
          <input type="hidden" name="jobId" value={job.id} />
          <input type="hidden" name="expectedUpdatedAt" value={job.updatedAt ?? ""} />
          <input type="hidden" name="transition" value="pause" />
          <label className="grid gap-1.5 text-sm font-medium text-foreground">
            <span>Need to pause?</span>
            <Input name="reason" placeholder="Why are you pausing?" aria-label="Pause reason" />
          </label>
          <Button type="submit" disabled={pending || offlineBlocked} variant="outline" className="min-h-11 w-full">
            {pending ? "Saving…" : ACTION_COPY.pause}
          </Button>
          {offlineBlocked ? (
            <p role="status" className="text-xs text-muted-foreground">
              You&apos;re offline. Reconnect before pausing — job actions aren&apos;t queued.
            </p>
          ) : null}
        </form>
      ) : null}

      {primaryTransition ? (
        <div className="fixed inset-x-4 bottom-[var(--control-dock-clearance)] z-30 mx-auto max-w-4xl rounded-2xl border border-border/70 bg-card/95 p-2 shadow-(--elev-2) backdrop-blur-xl min-[1900px]:static min-[1900px]:mx-0 min-[1900px]:max-w-none min-[1900px]:border-0 min-[1900px]:bg-transparent min-[1900px]:p-0 min-[1900px]:shadow-none min-[1900px]:backdrop-blur-none">
          {renderError("mb-2 min-[1900px]:hidden")}
          <form action={action} className="grid gap-1.5">
            <input type="hidden" name="jobId" value={job.id} />
          <input type="hidden" name="expectedUpdatedAt" value={job.updatedAt ?? ""} />
            <input type="hidden" name="transition" value={primaryTransition} />
            <Button type="submit" disabled={pending || offlineBlocked} className="min-h-12 w-full text-sm font-semibold">
              {pending ? "Saving…" : ACTION_COPY[primaryTransition]}
            </Button>
            <p className="px-1 text-center text-[11px] leading-4 text-muted-foreground">
              {offlineBlocked
                ? "You're offline. Reconnect before saving — job actions aren't queued."
                : primaryHintFor(primaryTransition)}
            </p>
          </form>
        </div>
      ) : null}
    </div>
  );
}
