"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clientFetch } from "@/lib/clientApi";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface CrewAllocation {
  description: string;
  section: string;
  kind?: "lead" | "helper" | "split";
  hours?: number;
  leadHours: number;
  helperHours: number;
  reason?: string;
}

interface CrewPlanResponse {
  recommendation: {
    totalLaborHours: number;
    leadHours: number;
    helperHours: number;
    helperSharePct: number;
    recommendedHelpers: number;
    helperDays: number;
    elapsedDaysSolo: number;
    elapsedDaysWithHelp: number;
    allocations: CrewAllocation[];
    days: Array<{ day: number; leadTasks: string[]; helperTasks: string[]; leadHours: number; helperHours: number }>;
    guardrail: { maxHelperSharePct: number; status: "ok" | "watch" | "over"; message: string };
    unmeasuredLaborLines: string[];
    summary: string;
  };
  saved: {
    helperCount: number;
    helperDays: number;
    notes: string;
    allocations: CrewAllocation[];
    updatedAt: string;
  } | null;
}

/**
 * Internal Crew Plan (Billy, Jan 1 2027): helper recommendation +
 * editable allocation on the estimate Review stage. Internal only —
 * never rendered on proposal, portal, or PDF surfaces. The builder
 * mounts this only when the server flag (ESTIMATE_CREW_PLAN_ENABLED)
 * is on.
 */
export function EstimateCrewPlanPanel({ estimateId }: { estimateId: string }) {
  const queryClient = useQueryClient();
  const { data, isPending, isError } = useQuery({
    queryKey: ["estimate-crew-plan", estimateId],
    queryFn: () => clientFetch<CrewPlanResponse>(`/estimates/${estimateId}/crew-plan`),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const [draft, setDraft] = useState<CrewAllocation[] | null>(null);
  const [helperCount, setHelperCount] = useState<string | null>(null);
  const [helperDays, setHelperDays] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (plan: unknown) =>
      clientFetch(`/estimates/${estimateId}/crew-plan`, { method: "PUT", body: JSON.stringify({ plan }) }),
    onSuccess: () => {
      setDraft(null);
      setHelperCount(null);
      setHelperDays(null);
      void queryClient.invalidateQueries({ queryKey: ["estimate-crew-plan", estimateId] });
    },
  });

  if (isPending) {
    return (
      <section aria-label="Internal crew plan" className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="text-sm text-muted-foreground">Loading crew plan…</p>
      </section>
    );
  }
  if (isError || !data) {
    return (
      <section aria-label="Internal crew plan" className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="text-sm text-destructive" role="alert">Crew plan could not be loaded. Try reloading the estimate.</p>
      </section>
    );
  }

  const rec = data.recommendation;
  const allocations = draft ?? data.saved?.allocations ?? rec.allocations;
  // Guardrail describes the displayed (draft/saved) allocation, not
  // just the original recommendation.
  const displayedHelper = allocations.reduce((sum, row) => sum + row.helperHours, 0);
  const displayedTotal = allocations.reduce((sum, row) => sum + row.leadHours + row.helperHours, 0);
  const displayedShare = displayedTotal > 0 ? Math.round((displayedHelper / displayedTotal) * 1000) / 10 : 0;
  const displayedGuardrail = {
    status: displayedShare > 50 ? "over" : displayedShare > rec.guardrail.maxHelperSharePct ? "watch" : "ok",
    message:
      displayedShare > 50
        ? `Helper hours are ${displayedShare}% of labor — over half the job. Trim helper days or move volume back to the lead before committing.`
        : displayedShare > rec.guardrail.maxHelperSharePct
          ? `Helper hours are ${displayedShare}% of labor, above the ${rec.guardrail.maxHelperSharePct}% guardrail. Worth it only if the elapsed-day savings matter.`
          : `Helper hours are ${displayedShare}% of labor, inside the ${rec.guardrail.maxHelperSharePct}% guardrail.`,
  } as const;
  const savedStale =
    data.saved !== null &&
    (data.saved.allocations.length !== rec.allocations.length ||
      data.saved.allocations.some((row, i) => {
        const current = rec.allocations[i];
        return !current || current.description !== row.description || Math.abs(current.leadHours + current.helperHours - (row.leadHours + row.helperHours)) > 0.05;
      }));
  const shownHelperCount = helperCount ?? String(data.saved?.helperCount ?? rec.recommendedHelpers);
  const shownHelperDays = helperDays ?? String(data.saved?.helperDays ?? rec.helperDays);
  const edited = draft !== null || helperCount !== null || helperDays !== null;

  const updateAllocation = (index: number, field: "leadHours" | "helperHours", value: string) => {
    const next = allocations.map((row, i) =>
      i === index ? { ...row, [field]: Number.isFinite(Number(value)) ? Number(value) : 0 } : row
    );
    setDraft(next);
  };

  return (
    <section aria-label="Internal crew plan" className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <h2 className="font-semibold text-foreground">Crew plan <span className="text-xs font-normal text-muted-foreground">(internal — never on the customer copy)</span></h2>
      <p className="mt-1 text-sm text-muted-foreground">{rec.summary}</p>
      <p className={`mt-2 text-sm ${displayedGuardrail.status === "ok" ? "text-muted-foreground" : "text-warning"}`} role={displayedGuardrail.status === "ok" ? undefined : "alert"}>
        {displayedGuardrail.message}
      </p>
      {savedStale ? (
        <p className="mt-2 text-sm text-warning" role="alert">
          Labor lines changed since this plan was saved — review the allocation against the current lines before relying on it.
        </p>
      ) : null}
      {rec.unmeasuredLaborLines.length > 0 ? (
        <p className="mt-2 text-xs text-warning" role="status">
          Not counted (no hourly quantity): {rec.unmeasuredLaborLines.join("; ")}
        </p>
      ) : null}

      <div className="mt-4 grid grid-cols-2 gap-3 sm:max-w-md">
        <div>
          <Label htmlFor="crew-helper-count">Helpers</Label>
          <Input id="crew-helper-count" type="number" min="0" max="10" step="1" inputMode="numeric"
            value={shownHelperCount} disabled={save.isPending} onChange={(e) => setHelperCount(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="crew-helper-days">Helper-days</Label>
          <Input id="crew-helper-days" type="number" min="0" step="0.5" inputMode="decimal"
            value={shownHelperDays} disabled={save.isPending} onChange={(e) => setHelperDays(e.target.value)} />
        </div>
      </div>

      {allocations.length > 0 ? (
        <ul className="mt-4 space-y-3">
          {allocations.map((row, index) => (
            <li key={`${row.section}-${row.description}-${index}`} className="border-b border-border/60 pb-3">
              <p className="text-sm text-foreground">
                <span className="text-xs text-muted-foreground">{row.section} · </span>
                {row.description}
              </p>
              {row.reason ? <p className="text-xs text-muted-foreground">{row.reason}</p> : null}
              <div className="mt-2 grid grid-cols-2 gap-3 sm:max-w-md">
                <div>
                  <Label htmlFor={`crew-lead-${index}`}>Lead hrs</Label>
                  <Input id={`crew-lead-${index}`} type="number" min="0" step="0.5" inputMode="decimal"
                    value={row.leadHours} disabled={save.isPending} onChange={(e) => updateAllocation(index, "leadHours", e.target.value)} />
                </div>
                <div>
                  <Label htmlFor={`crew-helper-${index}`}>Helper hrs</Label>
                  <Input id={`crew-helper-${index}`} type="number" min="0" step="0.5" inputMode="decimal"
                    value={row.helperHours} disabled={save.isPending} onChange={(e) => updateAllocation(index, "helperHours", e.target.value)} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Add hourly labor lines to get an allocation.</p>
      )}

      {rec.days.length > 0 ? (
        <details className="mt-4 border-t border-border pt-3">
          <summary className="cursor-pointer text-sm font-medium text-foreground">
            Day-by-day ({rec.elapsedDaysWithHelp} days with help · {rec.elapsedDaysSolo} solo)
          </summary>
          <ul className="mt-3 space-y-2 text-sm text-foreground">
            {rec.days.map((day) => (
              <li key={day.day}>
                <span className="font-medium">Day {day.day}</span>
                <span className="text-muted-foreground"> — lead {day.leadHours}h{day.helperHours > 0 ? `, helper ${day.helperHours}h` : ""}</span>
                {day.leadTasks.length > 0 ? <span className="block text-xs text-muted-foreground">Lead: {day.leadTasks.join("; ")}</span> : null}
                {day.helperTasks.length > 0 ? <span className="block text-xs text-muted-foreground">Helper: {day.helperTasks.join("; ")}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" disabled={(!edited && data.saved !== null) || save.isPending || allocations.length === 0}
          onClick={() => save.mutate({
            helperCount: Number(shownHelperCount) || 0,
            helperDays: Number(shownHelperDays) || 0,
            notes: data.saved?.notes ?? "",
            allocations: allocations.map((row) => ({
              description: row.description,
              section: row.section,
              leadHours: row.leadHours,
              helperHours: row.helperHours,
            })),
          })}>
          {save.isPending ? "Saving…" : "Save crew plan"}
        </Button>
        {data.saved ? (
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>
            Clear saved plan
          </Button>
        ) : null}
      </div>
      {save.isError ? <p className="mt-2 text-sm text-destructive" role="alert">Crew plan could not be saved. Check the hours and try again.</p> : null}
      {data.saved && !edited ? (
        <p className="mt-2 text-xs text-muted-foreground">Saved plan shown. It carries into the job when the proposal is accepted.</p>
      ) : null}
    </section>
  );
}
