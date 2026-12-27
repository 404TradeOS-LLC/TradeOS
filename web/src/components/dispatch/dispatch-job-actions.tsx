"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { DispatchJob } from "@/lib/api";
import { withJobRevision } from "@/lib/job-revision";
import { toZonedInputValue, zonedInputToIso } from "@/lib/schedule-timezone";
import { ClientApiError, clientFetch } from "@/lib/clientApi";

const fieldClass =
  "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

type ScheduleConflictResult = {
  conflicts: unknown[];
  overrideAllowed: boolean;
};

type CrewMember = {
  userId: string;
  fullName: string | null;
  email: string;
  status: string;
  role?: string;
};

// Mirrors ASSIGNABLE_CREW_ROLES in app/modules/jobs/service.ts: owner/admin
// members who work the job are assignable crew, dispatcher is office-only.
const ASSIGNABLE_CREW_ROLES = new Set(["technician", "owner", "admin"]);


export function DispatchJobActions({
  job,
  canManageInvoiceReadiness,
  canManageSchedule,
  timezone,
}: {
  job: DispatchJob;
  canManageInvoiceReadiness: boolean;
  /** Owner/admin/dispatcher only — mirrors MANAGER_ROLES in the jobs service. */
  canManageSchedule: boolean;
  /** Organization timezone: entry and display both use this zone. */
  timezone: string;
}) {
  const [open, setOpen] = useState(false);
  const [assignmentUserId, setAssignmentUserId] = useState("");
  const [assignmentRole, setAssignmentRole] = useState<"lead" | "technician" | "helper">("technician");
  const [scheduledStart, setScheduledStart] = useState(toZonedInputValue(job.scheduledStart, timezone));
  const [scheduledEnd, setScheduledEnd] = useState(toZonedInputValue(job.scheduledEnd, timezone));
  const [overrideConflict, setOverrideConflict] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [confirmDispatchReversal, setConfirmDispatchReversal] = useState(false);
  const [crewMembers, setCrewMembers] = useState<CrewMember[] | null>(null);
  const [crewLoadError, setCrewLoadError] = useState<string | null>(job.project ? null : "Crew list unavailable for this job.");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<string | null>(null);

  // Reuse the existing project task-assignees members list (manager-gated,
  // org-scoped) as the crew picker source instead of a raw UUID input.
  // Refetch on every open (no cached list): a member added in Settings while
  // this panel was closed must appear when it reopens, and a failed load
  // must retry instead of sticking on the fallback input.
  const assignedCrewKey = job.assignedTechnicians.map((technician) => technician.userId).join(",");
  useEffect(() => {
    if (!open || !job.project) return;
    let cancelled = false;
    clientFetch<{ canAssign: boolean; members: CrewMember[] }>("/projects/" + job.project.id + "/task-assignees")
      .then((result) => {
        if (cancelled) return;
        const assignedIds = new Set(assignedCrewKey ? assignedCrewKey.split(",") : []);
        setCrewLoadError(null);
        setCrewMembers(
          result.members.filter(
            (member) => !assignedIds.has(member.userId) && (!member.role || ASSIGNABLE_CREW_ROLES.has(member.role))
          )
        );
      })
      .catch(() => {
        if (!cancelled) setCrewLoadError("Could not load the crew list.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, job.project, assignedCrewKey]);

  async function run(label: string, operation: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    setConflicts(null);
    try {
      await operation();
      window.location.reload();
    } catch (caught) {
      const message = caught instanceof ClientApiError
        ? caught.message + (caught.status ? " (HTTP " + caught.status + ")" : "")
        : caught instanceof Error
          ? caught.message
          : "The dispatcher action failed.";
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  function schedulePayload() {
    const start = zonedInputToIso(scheduledStart, timezone);
    const end = zonedInputToIso(scheduledEnd, timezone);
    if (!start || !end || new Date(end) <= new Date(start)) {
      throw new Error("Enter a valid start and end time.");
    }
    return withJobRevision(job.updatedAt, { scheduledStart: start, scheduledEnd: end, overrideConflict, overrideReason: overrideReason.trim() || undefined, ...(job.status === "dispatched" ? { confirmDispatchReversal } : {}) });
  }

  async function checkConflicts() {
    setBusy("Checking conflicts");
    setError(null);
    setConflicts(null);
    try {
      const payload = schedulePayload();
      const query = new URLSearchParams({ scheduledFrom: payload.scheduledStart, scheduledTo: payload.scheduledEnd });
      const result = await clientFetch<ScheduleConflictResult>("/schedule/conflicts?" + query.toString());
      const count = Array.isArray(result.conflicts) ? result.conflicts.length : 0;
      setConflicts(count > 0 ? String(count) + " overlapping assignment" + (count === 1 ? "." : "s.") : "No overlapping assignments found.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to check schedule conflicts.");
    } finally {
      setBusy(null);
    }
  }

  // Presentation gate only; the jobs service independently requires a
  // manager role. Non-managers get an explanation instead of controls
  // that would only fail on submit.
  if (!canManageSchedule) {
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        Scheduling and crew changes need an owner, admin, or dispatcher.
      </p>
    );
  }

  return (
    <div className="mt-3">
      <button
        type="button"
        className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "Hide actions" : "Manage job"}
      </button>

      {open ? (
        <div className="mt-3 grid gap-3 rounded-lg border border-border/70 bg-muted/20 p-3 text-left" aria-label={"Actions for " + job.jobNumber}>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium text-foreground">
              Crew member
              {crewLoadError ? (
                <input className={fieldClass} value="" disabled placeholder="Crew list unavailable" aria-label="Crew member (crew list unavailable)" />
              ) : (
                <select className={fieldClass} value={assignmentUserId} onChange={(event) => setAssignmentUserId(event.target.value)} disabled={crewMembers === null}>
                  <option value="">{crewMembers === null ? "Loading crew…" : crewMembers.length === 0 ? "No assignable crew available" : "Select a crew member"}</option>
                  {(crewMembers ?? []).map((member) => (
                    <option key={member.userId} value={member.userId}>
                      {(member.fullName || member.email) + (member.role ? " (" + member.role + ")" : "")}
                    </option>
                  ))}
                </select>
              )}
              {crewLoadError ? <span className="font-normal text-muted-foreground">{crewLoadError} Close and reopen Manage job to retry.</span> : null}
            </label>
            <label className="grid gap-1 text-xs font-medium text-foreground">
              Assignment role
              <select className={fieldClass} value={assignmentRole} onChange={(event) => setAssignmentRole(event.target.value as typeof assignmentRole)}>
                <option value="technician">Technician</option>
                <option value="lead">Lead</option>
                <option value="helper">Helper</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!assignmentUserId.trim() || busy !== null}
              className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground outline-none transition-colors hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              onClick={() => run("Assigning", () => clientFetch("/jobs/" + job.id + "/assignments", { method: "POST", body: JSON.stringify({ userId: assignmentUserId.trim(), assignmentRole, isLead: assignmentRole === "lead" }) }))}
            >
              {busy === "Assigning" ? "Assigning…" : "Assign crew"}
            </button>
            {job.assignedTechnicians.map((technician) => (
              <button
                key={technician.assignmentId ?? technician.userId}
                type="button"
                disabled={!technician.assignmentId || busy !== null}
                className="rounded-md border border-destructive/40 px-2.5 py-1.5 text-xs font-medium text-destructive outline-none transition-colors hover:bg-destructive/10 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                onClick={() => technician.assignmentId && run("Unassigning", () => clientFetch("/jobs/" + job.id + "/assignments/" + technician.assignmentId, { method: "DELETE", body: JSON.stringify({ reason: "Removed from dispatcher workspace" }) }))}
              >
                Remove {technician.name}
              </button>
            ))}
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium text-foreground">
              Start ({timezone})
              <input className={fieldClass} type="datetime-local" value={scheduledStart} onChange={(event) => setScheduledStart(event.target.value)} />
            </label>
            <label className="grid gap-1 text-xs font-medium text-foreground">
              End ({timezone})
              <input className={fieldClass} type="datetime-local" value={scheduledEnd} onChange={(event) => setScheduledEnd(event.target.value)} />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input type="checkbox" checked={overrideConflict} onChange={(event) => setOverrideConflict(event.target.checked)} />
            Override a detected conflict
          </label>
          {overrideConflict ? (
            <label className="grid gap-1 text-xs font-medium text-foreground">
              Override reason
              <input className={fieldClass} value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} placeholder="Required by owner/admin policy" />
            </label>
          ) : null}
          {job.status === "dispatched" ? (
            <div className="grid gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5 text-xs text-foreground">
              <p className="font-medium">This job is dispatched. Rescheduling reverses the dispatch — the job returns to scheduled and must be dispatched again.</p>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={confirmDispatchReversal} onChange={(event) => setConfirmDispatchReversal(event.target.checked)} />
                Reverse dispatch and reschedule
              </label>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy !== null} className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50" onClick={checkConflicts}>
              {busy === "Checking conflicts" ? "Checking…" : "Check conflicts"}
            </button>
            <button
              type="button"
              disabled={busy !== null || (job.status === "dispatched" && !confirmDispatchReversal)}
              className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground outline-none transition-colors hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              onClick={() => run(job.scheduledStart ? "Rescheduling" : "Scheduling", () => clientFetch("/jobs/" + job.id + "/" + (job.scheduledStart ? "reschedule" : "schedule"), { method: job.scheduledStart ? "POST" : "PUT", body: JSON.stringify(schedulePayload()) }))}
            >
              {busy === "Rescheduling" ? "Rescheduling…" : busy === "Scheduling" ? "Scheduling…" : job.scheduledStart ? "Reschedule" : "Schedule"}
            </button>
            {job.status === "scheduled" ? (
              <button
                type="button"
                disabled={busy !== null}
                className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                onClick={() => run("Dispatching", () => clientFetch("/jobs/" + job.id + "/dispatch", { method: "POST", body: JSON.stringify(withJobRevision(job.updatedAt, {})) }))}
              >
                {busy === "Dispatching" ? "Dispatching…" : "Mark dispatched"}
              </button>
            ) : null}
            {canManageInvoiceReadiness && job.status === "completed" && !job.readyForInvoiceAt ? (
              <button
                type="button"
                disabled={busy !== null}
                className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground outline-none transition-colors hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                onClick={() => run("Marking ready", () => clientFetch("/jobs/" + job.id + "/ready-for-invoice", { method: "POST", body: JSON.stringify(withJobRevision(job.updatedAt, {})) }))}
              >
                {busy === "Marking ready" ? "Marking ready…" : "Mark ready for invoice"}
              </button>
            ) : null}
            {job.readyForInvoiceAt && job.project ? (
              <Link href={`/projects/${job.project.id}/invoices/new`} className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
                Open billing
              </Link>
            ) : null}
          </div>

          {conflicts ? <p className="text-xs text-muted-foreground" role="status">{conflicts}</p> : null}
          {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
