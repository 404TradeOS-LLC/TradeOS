"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CrewGroup, DispatchJob, OrganizationSiteVisit } from "@/lib/api";
import { clientFetch } from "@/lib/clientApi";

const fieldClass =
  "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";
const buttonClass =
  "rounded-md border border-border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50";

interface AssignableMember {
  userId: string;
  name: string | null;
  email: string;
  role: string;
}

interface CrewGroupsPanelProps {
  initialGroups: CrewGroup[];
  loadError?: string | null;
  /** Jobs currently in the dispatch queue, offered as assign targets. */
  jobs: Pick<DispatchJob, "id" | "jobNumber" | "title">[];
  /** Scheduled site visits, offered as crew assign targets. */
  siteVisits?: Pick<OrganizationSiteVisit, "id" | "projectName" | "customerName" | "scheduledAt">[];
}

/**
 * Crew groups on the dispatch workspace (beta fix-list item 16): named
 * groups of crew members with their assigned jobs and site visits,
 * created and assigned as one unit through /api/v1/crew-groups,
 * /api/v1/crew-assignments, and /api/v1/site-visit-crew-assignments.
 * Assignment conflicts and lead rules stay server-owned; this panel only
 * surfaces the service's deterministic refusal.
 */
export function CrewGroupsPanel({ initialGroups, loadError, jobs, siteVisits = [] }: CrewGroupsPanelProps) {
  const router = useRouter();
  const [groups, setGroups] = useState(initialGroups);
  const [members, setMembers] = useState<AssignableMember[] | null>(null);
  const [name, setName] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [leadUserId, setLeadUserId] = useState("");
  const [assignJobByGroup, setAssignJobByGroup] = useState<Record<string, string>>({});
  const [assignVisitByGroup, setAssignVisitByGroup] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(loadError ?? null);

  useEffect(() => {
    let cancelled = false;
    clientFetch<AssignableMember[]>("/crew-groups/assignable-members")
      .then((result) => {
        if (!cancelled) setMembers(result);
      })
      .catch(() => {
        if (!cancelled) setMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Crew group action failed.");
    } finally {
      setBusy(null);
    }
  }

  async function createGroup() {
    await run("create", async () => {
      const created = await clientFetch<CrewGroup>("/crew-groups", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          memberUserIds: selectedMemberIds,
          ...(leadUserId ? { leadUserId } : {}),
        }),
      });
      setGroups((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
      setName("");
      setSelectedMemberIds([]);
      setLeadUserId("");
    });
  }

  async function assignGroup(group: CrewGroup) {
    const jobId = assignJobByGroup[group.id];
    if (!jobId) return;
    await run(`assign-${group.id}`, async () => {
      await clientFetch("/crew-assignments", {
        method: "POST",
        body: JSON.stringify({ jobId, crewGroupId: group.id }),
      });
      const refreshed = await clientFetch<CrewGroup[]>("/crew-groups");
      setGroups(refreshed);
    });
  }

  async function assignGroupToSiteVisit(group: CrewGroup) {
    const siteVisitId = assignVisitByGroup[group.id];
    if (!siteVisitId) return;
    await run(`assign-visit-${group.id}`, async () => {
      await clientFetch("/site-visit-crew-assignments", {
        method: "POST",
        body: JSON.stringify({ siteVisitId, crewGroupId: group.id }),
      });
      const refreshed = await clientFetch<CrewGroup[]>("/crew-groups");
      setGroups(refreshed);
    });
  }

  async function removeSiteVisitCrewAssignment(siteVisitCrewAssignmentId: string) {
    await run(`remove-visit-${siteVisitCrewAssignmentId}`, async () => {
      await clientFetch(`/site-visit-crew-assignments/${siteVisitCrewAssignmentId}`, { method: "DELETE" });
      const refreshed = await clientFetch<CrewGroup[]>("/crew-groups");
      setGroups(refreshed);
    });
  }

  async function removeCrewAssignment(jobCrewAssignmentId: string) {
    await run(`remove-${jobCrewAssignmentId}`, async () => {
      await clientFetch(`/crew-assignments/${jobCrewAssignmentId}`, { method: "DELETE" });
      const refreshed = await clientFetch<CrewGroup[]>("/crew-groups");
      setGroups(refreshed);
    });
  }

  function toggleMember(userId: string) {
    setSelectedMemberIds((current) =>
      current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]
    );
  }

  return (
    <section aria-labelledby="crew-groups-heading">
      <Card>
        <CardHeader>
          <CardTitle id="crew-groups-heading">Crew groups</CardTitle>
          <CardDescription>
            Named crews you can assign to a job or a scheduled site visit as one unit. Members already on the job
            are skipped; schedule conflicts refuse the whole crew.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error ? (
            <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          {groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No crew groups yet. Create one below — for example a framing crew — then assign it to jobs from here.
            </p>
          ) : (
            <ul className="space-y-3">
              {groups.map((group) => (
                <li key={group.id} className="rounded-lg border border-border/70 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium">{group.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {group.members.length === 0
                          ? "No members yet"
                          : group.members
                              .map((member) => `${member.name ?? member.email}${member.isLead ? " (lead)" : ""}`)
                              .join(", ")}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="sr-only" htmlFor={`crew-assign-job-${group.id}`}>
                        Assign {group.name} to job
                      </label>
                      <select
                        id={`crew-assign-job-${group.id}`}
                        className={fieldClass}
                        value={assignJobByGroup[group.id] ?? ""}
                        onChange={(event) =>
                          setAssignJobByGroup((current) => ({ ...current, [group.id]: event.target.value }))
                        }
                      >
                        <option value="">Choose a job…</option>
                        {jobs.map((job) => (
                          <option key={job.id} value={job.id}>
                            {job.jobNumber} — {job.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy !== null || !assignJobByGroup[group.id] || group.members.length === 0}
                        onClick={() => assignGroup(group)}
                      >
                        Assign crew
                      </button>
                    </div>
                  </div>
                  {group.assignedJobs.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {group.assignedJobs.map((assigned) => (
                        <li key={assigned.jobCrewAssignmentId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span>
                            {assigned.jobNumber} — {assigned.title} ({assigned.status})
                          </span>
                          <button
                            type="button"
                            className="font-medium underline-offset-2 hover:underline disabled:opacity-50"
                            disabled={busy !== null}
                            onClick={() => removeCrewAssignment(assigned.jobCrewAssignmentId)}
                          >
                            Remove crew
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">Not assigned to any job.</p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`crew-assign-visit-${group.id}`}>
                      Assign {group.name} to site visit
                    </label>
                    <select
                      id={`crew-assign-visit-${group.id}`}
                      className={fieldClass}
                      value={assignVisitByGroup[group.id] ?? ""}
                      onChange={(event) =>
                        setAssignVisitByGroup((current) => ({ ...current, [group.id]: event.target.value }))
                      }
                    >
                      <option value="">Choose a site visit…</option>
                      {siteVisits.map((visit) => (
                        <option key={visit.id} value={visit.id}>
                          {visit.projectName}
                          {visit.customerName ? ` — ${visit.customerName}` : ""} (
                          {new Date(visit.scheduledAt).toLocaleString()})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy !== null || !assignVisitByGroup[group.id] || group.members.length === 0}
                      onClick={() => assignGroupToSiteVisit(group)}
                    >
                      Assign crew to visit
                    </button>
                  </div>
                  {group.assignedSiteVisits.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {group.assignedSiteVisits.map((assigned) => (
                        <li
                          key={assigned.siteVisitCrewAssignmentId}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <span>
                            Site visit: {assigned.projectName}
                            {assigned.scheduledAt
                              ? ` (${new Date(assigned.scheduledAt).toLocaleString()})`
                              : ""}{" "}
                            —{" "}
                            {assigned.members
                              .map(
                                (member) =>
                                  `${member.name ?? member.email}${member.isLead ? " (lead)" : ""}`
                              )
                              .join(", ")}
                          </span>
                          <button
                            type="button"
                            className="font-medium underline-offset-2 hover:underline disabled:opacity-50"
                            disabled={busy !== null}
                            onClick={() => removeSiteVisitCrewAssignment(assigned.siteVisitCrewAssignmentId)}
                          >
                            Remove crew
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">Not assigned to any site visit.</p>
                  )}
                </li>
              ))}
            </ul>
          )}

          <form
            className="space-y-3 rounded-lg border border-border/70 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              void createGroup();
            }}
          >
            <div className="text-sm font-medium">Create a crew group</div>
            <div>
              <label className="text-xs text-muted-foreground" htmlFor="crew-group-name">
                Crew name
              </label>
              <input
                id="crew-group-name"
                className={fieldClass}
                value={name}
                maxLength={120}
                placeholder="Framing crew"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {members === null ? (
              <p className="text-xs text-muted-foreground">Loading crew members…</p>
            ) : members.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No assignable crew members found. Add technicians in Settings first.
              </p>
            ) : (
              <fieldset>
                <legend className="text-xs text-muted-foreground">Members</legend>
                <div className="mt-1 flex flex-wrap gap-3">
                  {members.map((member) => (
                    <label key={member.userId} className="flex items-center gap-1.5 text-sm">
                      <input
                        type="checkbox"
                        checked={selectedMemberIds.includes(member.userId)}
                        onChange={() => toggleMember(member.userId)}
                      />
                      {member.name ?? member.email}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div>
              <label className="text-xs text-muted-foreground" htmlFor="crew-group-lead">
                Crew lead (optional)
              </label>
              <select
                id="crew-group-lead"
                className={fieldClass}
                value={leadUserId}
                onChange={(event) => setLeadUserId(event.target.value)}
              >
                <option value="">First member leads</option>
                {(members ?? [])
                  .filter((member) => selectedMemberIds.includes(member.userId))
                  .map((member) => (
                    <option key={member.userId} value={member.userId}>
                      {member.name ?? member.email}
                    </option>
                  ))}
              </select>
            </div>
            <button type="submit" className={buttonClass} disabled={busy !== null || name.trim().length === 0}>
              Create crew group
            </button>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
