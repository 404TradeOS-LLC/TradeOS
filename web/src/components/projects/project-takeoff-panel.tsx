"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { clientFetch } from "@/lib/clientApi";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * S065 — project quantity takeoff panel.
 *
 * Contractor-entered dimensions/quantities only. Quantities are always
 * calculated by the server from the entered inputs (formula shown per
 * line); editing creates a new revision and returns the takeoff to
 * draft; applying to an estimate is an explicit reviewed action that
 * adds assembly lines through the existing Estimate Engine path.
 */

type TakeoffMethod = "area_rect" | "linear_run" | "count" | "volume_rect" | "direct";

interface TakeoffLine {
  key: string;
  label: string;
  method: TakeoffMethod;
  inputs: Record<string, number | string | undefined>;
  formula: string;
  quantity: number;
  unit: string;
  assemblyId: string | null;
  note: string | null;
}

interface Takeoff {
  id: string;
  name: string;
  status: "draft" | "reviewed";
  currentRevision: number;
  revisions: Array<{ id: string; revision: number; lines: TakeoffLine[]; note: string | null; createdAt: string }>;
  applications: Array<{ id: string; revision: number; estimateId: string; createdAt: string }>;
}

interface LineDraft {
  key: string;
  label: string;
  method: TakeoffMethod;
  lengthFt: string;
  widthFt: string;
  depthFt: string;
  count: string;
  quantity: string;
  unit: string;
  assemblyId: string;
  assemblyLabel: string;
}

const emptyLine = (index: number): LineDraft => ({
  key: `line-${index + 1}`,
  label: "",
  method: "area_rect",
  lengthFt: "",
  widthFt: "",
  depthFt: "",
  count: "",
  quantity: "",
  unit: "SF",
  assemblyId: "",
  assemblyLabel: "",
});

function lineDraftFromStored(line: TakeoffLine): LineDraft {
  const inputs = line.inputs;
  return {
    key: line.key,
    label: line.label,
    method: line.method,
    lengthFt: inputs.lengthFt != null ? String(inputs.lengthFt) : "",
    widthFt: inputs.widthFt != null ? String(inputs.widthFt) : "",
    depthFt: inputs.depthFt != null ? String(inputs.depthFt) : "",
    count: inputs.count != null ? String(inputs.count) : inputs.runs != null ? String(inputs.runs) : "",
    quantity: inputs.quantity != null ? String(inputs.quantity) : "",
    unit: typeof inputs.unit === "string" ? inputs.unit : "SF",
    assemblyId: line.assemblyId ?? "",
    assemblyLabel: line.assemblyId ? "Mapped assembly" : "",
  };
}

function linePayload(draft: LineDraft) {
  const num = (value: string) => (value.trim() ? Number(value) : undefined);
  const inputs: Record<string, number | string | undefined> = {};
  if (draft.method === "area_rect" || draft.method === "volume_rect") {
    inputs.lengthFt = num(draft.lengthFt);
    inputs.widthFt = num(draft.widthFt);
    if (draft.method === "volume_rect") inputs.depthFt = num(draft.depthFt);
    if (draft.count.trim()) inputs.count = num(draft.count);
  } else if (draft.method === "linear_run") {
    inputs.lengthFt = num(draft.lengthFt);
    if (draft.count.trim()) inputs.runs = num(draft.count);
  } else if (draft.method === "count") {
    inputs.quantity = num(draft.quantity);
  } else {
    inputs.quantity = num(draft.quantity);
    inputs.unit = draft.unit;
  }
  return {
    key: draft.key,
    label: draft.label,
    method: draft.method,
    inputs,
    assemblyId: draft.assemblyId || null,
  };
}

export function ProjectTakeoffPanel({
  projectId,
  estimates,
  canWrite,
}: {
  projectId: string;
  estimates: Array<{ id: string; version: number; status: string }>;
  canWrite: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [draftLines, setDraftLines] = useState<LineDraft[]>([emptyLine(0)]);
  const [editingTakeoffId, setEditingTakeoffId] = useState<string | null>(null);
  const [applyEstimateId, setApplyEstimateId] = useState<Record<string, string>>({});
  const [assemblyResults, setAssemblyResults] = useState<Record<number, Array<{ id: string; name: string; code: string; unitOfMeasure: string }>>>({});

  const { data: takeoffs, refetch } = useQuery({
    queryKey: ["project-takeoffs", projectId],
    queryFn: () => clientFetch<Takeoff[]>(`/projects/${projectId}/takeoffs`),
  });

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refetch();
      setError(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That takeoff action could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  async function searchAssemblies(index: number, query: string) {
    if (query.trim().length < 2) {
      setAssemblyResults((prev) => ({ ...prev, [index]: [] }));
      return;
    }
    try {
      const results = await clientFetch<Array<{ id: string; name: string; code: string; unitOfMeasure: string; source?: string }>>(
        `/assemblies/search?q=${encodeURIComponent(query)}`,
      );
      setAssemblyResults((prev) => ({
        ...prev,
        [index]: results.filter((result) => result.source !== "knowledge-reference").slice(0, 6),
      }));
    } catch {
      setAssemblyResults((prev) => ({ ...prev, [index]: [] }));
    }
  }

  const draftEstimates = estimates.filter((estimate) => estimate.status === "draft");

  return (
    <Card className="border-border/70">
      <CardContent className="flex flex-col gap-4 p-5">
        <div>
          <h2 className="text-base font-semibold text-foreground">Quantity takeoff</h2>
          <p className="text-sm text-muted-foreground">
            Enter measured dimensions per line. Quantities are calculated from your inputs, revisions are kept,
            and nothing reaches an estimate until you review the takeoff and apply it.
          </p>
        </div>

        {error ? (
          <p role="status" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">
            {error}
          </p>
        ) : null}

        {takeoffs === undefined ? (
          <p className="text-sm text-muted-foreground">Loading takeoffs…</p>
        ) : takeoffs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No takeoff yet for this project.</p>
        ) : (
          takeoffs.map((takeoff) => {
            const current = takeoff.revisions.find((revision) => revision.revision === takeoff.currentRevision);
            return (
              <section key={takeoff.id} className="rounded-lg border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium text-foreground">
                    {takeoff.name}{" "}
                    <span className="text-sm text-muted-foreground">
                      · revision {takeoff.currentRevision} · {takeoff.status}
                    </span>
                  </h3>
                  {canWrite ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () =>
                              clientFetch(`/projects/${projectId}/takeoffs/${takeoff.id}/status`, {
                                method: "POST",
                                body: JSON.stringify({ status: takeoff.status === "reviewed" ? "draft" : "reviewed" }),
                              }),
                            takeoff.status === "reviewed" ? "Takeoff reopened as draft." : "Takeoff marked reviewed.",
                          )
                        }
                      >
                        {takeoff.status === "reviewed" ? "Reopen as draft" : "Mark reviewed"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setEditingTakeoffId(takeoff.id);
                          setDraftLines((current?.lines ?? []).map(lineDraftFromStored));
                        }}
                      >
                        Edit (new revision)
                      </Button>
                    </div>
                  ) : null}
                </div>

                <ul className="mt-3 flex flex-col gap-1 text-sm text-foreground">
                  {(current?.lines ?? []).map((line) => (
                    <li key={line.key} className="flex flex-wrap justify-between gap-2">
                      <span>
                        {line.label}
                        {line.assemblyId ? "" : " · not mapped to an assembly"}
                      </span>
                      <span className="text-muted-foreground">{line.formula}</span>
                    </li>
                  ))}
                </ul>

                {takeoff.revisions.length > 1 ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Prior revisions retained: {takeoff.revisions.slice(0, -1).map((r) => `r${r.revision}`).join(", ")}
                  </p>
                ) : null}
                {takeoff.applications.length ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Applied: {takeoff.applications.map((a) => `r${a.revision}`).join(", ")} (estimate lines carry
                    takeoff provenance)
                  </p>
                ) : null}

                {canWrite && takeoff.status === "reviewed" ? (
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-sm text-foreground">
                      Apply reviewed quantities to draft estimate
                      <select
                        className="min-h-11 rounded-md border border-border bg-background px-2"
                        value={applyEstimateId[takeoff.id] ?? ""}
                        onChange={(event) =>
                          setApplyEstimateId((prev) => ({ ...prev, [takeoff.id]: event.target.value }))
                        }
                      >
                        <option value="">Choose estimate…</option>
                        {draftEstimates.map((estimate) => (
                          <option key={estimate.id} value={estimate.id}>
                            Estimate v{estimate.version} (draft)
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button
                      type="button"
                      disabled={busy || !applyEstimateId[takeoff.id]}
                      onClick={() =>
                        void run(
                          () =>
                            clientFetch(`/projects/${projectId}/takeoffs/${takeoff.id}/apply`, {
                              method: "POST",
                              body: JSON.stringify({ estimateId: applyEstimateId[takeoff.id] }),
                            }),
                          "Reviewed takeoff applied to the estimate.",
                        )
                      }
                    >
                      Apply to estimate
                    </Button>
                  </div>
                ) : null}
              </section>
            );
          })
        )}

        {canWrite ? (
          <form
            className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-4"
            onSubmit={(event) => {
              event.preventDefault();
              const lines = draftLines.map(linePayload);
              if (editingTakeoffId) {
                void run(async () => {
                  await clientFetch(`/projects/${projectId}/takeoffs/${editingTakeoffId}/revisions`, {
                    method: "POST",
                    body: JSON.stringify({ lines }),
                  });
                  setEditingTakeoffId(null);
                  setDraftLines([emptyLine(0)]);
                }, "New takeoff revision saved as draft. Review it before applying.");
              } else {
                void run(async () => {
                  await clientFetch(`/projects/${projectId}/takeoffs`, {
                    method: "POST",
                    body: JSON.stringify({ name, lines }),
                  });
                  setName("");
                  setDraftLines([emptyLine(0)]);
                }, "Takeoff created as draft. Review it before applying.");
              }
            }}
          >
            <h3 className="font-medium text-foreground">
              {editingTakeoffId ? "Edit takeoff (saves a new revision)" : "New takeoff"}
            </h3>
            {!editingTakeoffId ? (
              <label className="flex flex-col gap-1 text-sm text-foreground">
                Name
                <input
                  className="min-h-11 rounded-md border border-border bg-background px-2"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Kitchen remodel takeoff"
                  required
                />
              </label>
            ) : null}

            {draftLines.map((draft, index) => (
              <fieldset key={index} className="flex flex-col gap-2 rounded-md border border-border p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-sm text-foreground">
                    Line label
                    <input
                      className="min-h-11 rounded-md border border-border bg-background px-2"
                      value={draft.label}
                      onChange={(event) =>
                        setDraftLines((prev) => prev.map((d, i) => (i === index ? { ...d, label: event.target.value } : d)))
                      }
                      placeholder="e.g. Kitchen floor"
                      required
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-foreground">
                    Measurement
                    <select
                      className="min-h-11 rounded-md border border-border bg-background px-2"
                      value={draft.method}
                      onChange={(event) =>
                        setDraftLines((prev) =>
                          prev.map((d, i) => (i === index ? { ...d, method: event.target.value as TakeoffMethod } : d)),
                        )
                      }
                    >
                      <option value="area_rect">Area — length × width (SF)</option>
                      <option value="linear_run">Linear — length × runs (LF)</option>
                      <option value="count">Count (EA)</option>
                      <option value="volume_rect">Volume — L × W × depth (CY)</option>
                      <option value="direct">Direct quantity</option>
                    </select>
                  </label>
                </div>

                <div className="grid gap-2 sm:grid-cols-4">
                  {draft.method !== "count" && draft.method !== "direct" ? (
                    <label className="flex flex-col gap-1 text-sm text-foreground">
                      Length (ft)
                      <input inputMode="decimal" className="min-h-11 rounded-md border border-border bg-background px-2" value={draft.lengthFt}
                        onChange={(e) => setDraftLines((prev) => prev.map((d, i) => (i === index ? { ...d, lengthFt: e.target.value } : d)))} required />
                    </label>
                  ) : null}
                  {draft.method === "area_rect" || draft.method === "volume_rect" ? (
                    <label className="flex flex-col gap-1 text-sm text-foreground">
                      Width (ft)
                      <input inputMode="decimal" className="min-h-11 rounded-md border border-border bg-background px-2" value={draft.widthFt}
                        onChange={(e) => setDraftLines((prev) => prev.map((d, i) => (i === index ? { ...d, widthFt: e.target.value } : d)))} required />
                    </label>
                  ) : null}
                  {draft.method === "volume_rect" ? (
                    <label className="flex flex-col gap-1 text-sm text-foreground">
                      Depth (ft)
                      <input inputMode="decimal" className="min-h-11 rounded-md border border-border bg-background px-2" value={draft.depthFt}
                        onChange={(e) => setDraftLines((prev) => prev.map((d, i) => (i === index ? { ...d, depthFt: e.target.value } : d)))} required />
                    </label>
                  ) : null}
                  {draft.method !== "count" && draft.method !== "direct" ? (
                    <label className="flex flex-col gap-1 text-sm text-foreground">
                      {draft.method === "linear_run" ? "Runs" : "Count"}
                      <input inputMode="numeric" className="min-h-11 rounded-md border border-border bg-background px-2" value={draft.count}
                        onChange={(e) => setDraftLines((prev) => prev.map((d, i) => (i === index ? { ...d, count: e.target.value } : d)))} placeholder="1" />
                    </label>
                  ) : null}
                  {draft.method === "count" || draft.method === "direct" ? (
                    <label className="flex flex-col gap-1 text-sm text-foreground">
                      Quantity
                      <input inputMode="decimal" className="min-h-11 rounded-md border border-border bg-background px-2" value={draft.quantity}
                        onChange={(e) => setDraftLines((prev) => prev.map((d, i) => (i === index ? { ...d, quantity: e.target.value } : d)))} required />
                    </label>
                  ) : null}
                  {draft.method === "direct" ? (
                    <label className="flex flex-col gap-1 text-sm text-foreground">
                      Unit
                      <select className="min-h-11 rounded-md border border-border bg-background px-2" value={draft.unit}
                        onChange={(e) => setDraftLines((prev) => prev.map((d, i) => (i === index ? { ...d, unit: e.target.value } : d)))}>
                        {["SF", "SQ", "SY", "LF", "EA", "CY", "LS"].map((unit) => (
                          <option key={unit} value={unit}>{unit}</option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>

                <label className="flex flex-col gap-1 text-sm text-foreground">
                  Map to installed assembly (required before applying to an estimate)
                  <input
                    className="min-h-11 rounded-md border border-border bg-background px-2"
                    value={draft.assemblyLabel}
                    placeholder="Search assemblies…"
                    onChange={(event) => {
                      const value = event.target.value;
                      setDraftLines((prev) =>
                        prev.map((d, i) => (i === index ? { ...d, assemblyLabel: value, assemblyId: "" } : d)),
                      );
                      void searchAssemblies(index, value);
                    }}
                  />
                </label>
                {(assemblyResults[index] ?? []).length ? (
                  <ul className="flex flex-col gap-1">
                    {(assemblyResults[index] ?? []).map((assembly) => (
                      <li key={assembly.id}>
                        <button
                          type="button"
                          className="min-h-11 w-full rounded-md border border-border px-2 text-left text-sm text-foreground"
                          onClick={() => {
                            setDraftLines((prev) =>
                              prev.map((d, i) =>
                                i === index
                                  ? { ...d, assemblyId: assembly.id, assemblyLabel: `${assembly.name} (${assembly.unitOfMeasure})` }
                                  : d,
                              ),
                            );
                            setAssemblyResults((prev) => ({ ...prev, [index]: [] }));
                          }}
                        >
                          {assembly.name} · {assembly.code} · per {assembly.unitOfMeasure}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </fieldset>
            ))}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDraftLines((prev) => [...prev, emptyLine(prev.length)])}
              >
                Add line
              </Button>
              {editingTakeoffId ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setEditingTakeoffId(null);
                    setDraftLines([emptyLine(0)]);
                  }}
                >
                  Cancel edit
                </Button>
              ) : null}
              <Button type="submit" disabled={busy}>
                {editingTakeoffId ? "Save new revision" : "Create takeoff"}
              </Button>
            </div>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
