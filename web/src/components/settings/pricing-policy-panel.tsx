"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ClientApiError } from "@/lib/clientApi";
import {
  activatePricingPolicy,
  createPricingPolicy,
  describePricingValues,
  fetchPricingPolicyAudit,
  fetchPricingPolicyVersions,
  rollbackPricingPolicy,
  type PricingPolicy,
  type PricingPolicyAuditEntry,
  type PricingPolicyMode,
} from "@/lib/pricing-policy";

/**
 * S081 pricing-policy management (Settings > Pricing, owner/admin).
 * Versions are immutable: changing policy creates a new version,
 * rollback re-activates a superseded version's values as a new
 * version. Activating a policy changes no estimate — it only changes
 * the suggestion the estimate author may explicitly apply.
 * The panel hides itself when the versions endpoint 403s (anyone who
 * is not owner/admin), so mounting it is safe for every role.
 */
export function PricingPolicyPanel() {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "hidden" }
    | { kind: "error"; message: string }
    | { kind: "ready"; versions: PricingPolicy[]; audit: PricingPolicyAuditEntry[] }
  >({ kind: "loading" });
  const [mode, setMode] = useState<PricingPolicyMode>("markup");
  const [pct, setPct] = useState("");
  const [overheadPct, setOverheadPct] = useState("0");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [activate, setActivate] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchState = useCallback(async (): Promise<typeof state> => {
    let versions: PricingPolicy[];
    try {
      versions = await fetchPricingPolicyVersions();
    } catch (error) {
      if (error instanceof ClientApiError && error.status === 403) {
        return { kind: "hidden" };
      }
      return {
        kind: "error",
        message: error instanceof Error ? error.message : "Pricing policy could not be loaded.",
      };
    }
    // Audit is supporting detail; its failure must not hide versions.
    const audit = await fetchPricingPolicyAudit().catch(() => []);
    return {
      kind: "ready",
      versions: [...versions].sort((a, b) => b.version - a.version),
      audit: [...audit]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 10),
    };
  }, []);

  const load = useCallback(async () => {
    setState(await fetchState());
  }, [fetchState]);

  useEffect(() => {
    let cancelled = false;
    void fetchState().then((next) => {
      if (!cancelled) setState(next);
    });
    return () => { cancelled = true; };
  }, [fetchState]);

  async function run(action: string, operation: () => Promise<PricingPolicy>, done: string) {
    setBusy(action);
    setFormError(null);
    setNotice(null);
    try {
      const policy = await operation();
      setNotice(`${done} (v${policy.version}, ${policy.status}).`);
      await load();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Pricing policy change failed.");
    } finally {
      setBusy(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const pctValue = Number(pct);
    const overheadValue = Number(overheadPct || 0);
    if (pct.trim() === "" || !Number.isFinite(pctValue) || pctValue < 0) {
      setFormError("Enter a percentage of 0 or more.");
      return;
    }
    if (mode === "targetMargin" && pctValue >= 100) {
      setFormError("Target margin must be below 100%.");
      return;
    }
    if (!Number.isFinite(overheadValue) || overheadValue < 0) {
      setFormError("Overhead must be 0% or more.");
      return;
    }
    void run(
      "create",
      () =>
        createPricingPolicy({
          mode,
          ...(mode === "markup" ? { markupPct: pctValue } : { targetMarginPct: pctValue }),
          overheadPct: overheadValue,
          ...(effectiveFrom ? { effectiveFrom: new Date(`${effectiveFrom}T00:00:00`).toISOString() } : {}),
          activate,
        }),
      activate ? "Pricing policy created and activated" : "Pricing policy draft created",
    );
  }

  if (state.kind === "loading" || state.kind === "hidden") return null;

  return (
    <Card className="rounded-[24px] border-border/70">
      <CardHeader>
        <CardTitle>Pricing policy</CardTitle>
        <CardDescription>
          The governing policy — the activated version whose effective date has arrived —
          is the suggestion offered on new draft estimates. Activating a future-effective
          version schedules it: the earlier version keeps governing until that date. A
          policy is never applied automatically, and changing it reprices nothing that
          already exists. Versions are immutable; rollback restores a prior version&apos;s
          values as a new version.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Mutation feedback stays visible even when the refresh after
            a successful write fails and the panel shows its error
            branch — the change succeeded; only the reload did not. */}
        {notice ? <p role="status" className="text-sm text-muted-foreground">{notice}</p> : null}
        {formError ? <p role="alert" className="text-sm text-destructive">{formError}</p> : null}
        {state.kind === "error" ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-destructive">{state.message}</p>
            <Button type="button" variant="outline" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="pricing-policy-mode">Pricing mode</Label>
                <select
                  id="pricing-policy-mode"
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                  value={mode}
                  onChange={(event) => setMode(event.target.value as PricingPolicyMode)}
                  disabled={busy != null}
                >
                  <option value="markup">Markup</option>
                  <option value="targetMargin">Target margin</option>
                </select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="pricing-policy-pct">{mode === "markup" ? "Markup %" : "Target margin %"}</Label>
                <Input
                  id="pricing-policy-pct"
                  type="number"
                  min="0"
                  max={mode === "targetMargin" ? "99.99" : undefined}
                  step="0.01"
                  value={pct}
                  onChange={(event) => setPct(event.target.value)}
                  required
                  disabled={busy != null}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="pricing-policy-overhead">Overhead %</Label>
                <Input
                  id="pricing-policy-overhead"
                  type="number"
                  min="0"
                  step="0.01"
                  value={overheadPct}
                  onChange={(event) => setOverheadPct(event.target.value)}
                  disabled={busy != null}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="pricing-policy-effective">Effective from (optional)</Label>
                <Input
                  id="pricing-policy-effective"
                  type="date"
                  value={effectiveFrom}
                  onChange={(event) => setEffectiveFrom(event.target.value)}
                  disabled={busy != null}
                />
              </div>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <Checkbox
                  checked={activate}
                  onCheckedChange={(checked) => setActivate(Boolean(checked))}
                  disabled={busy != null}
                />
                <span>Activate now — a future effective date schedules it to govern from that date (otherwise saved as a draft)</span>
              </label>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={busy != null}>
                  {busy === "create"
                    ? "Saving…"
                    : activate
                      ? "Create and activate new version"
                      : "Create draft version"}
                </Button>
              </div>
            </form>

            <div className="space-y-2">
              <h3 className="text-sm font-medium text-foreground">Versions</h3>
              {state.versions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No pricing policy yet. Until one governs, estimates offer the legacy
                  markup default above as a suggestion only — new estimates still start
                  at 0% until you apply it, and the legacy suggestion carries 0%
                  overhead. A policy is the only suggestion that can also carry
                  overhead, and in markup mode its percentage becomes the
                  estimate&apos;s profit percentage when applied — so confirm the
                  mapping before copying the pricing defaults above into a policy.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {state.versions.map((policy) => (
                    <li key={policy.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-sm">
                      <span className="font-medium">v{policy.version}</span>
                      <Badge variant={policy.status === "active" ? "default" : "outline"}>
                        {policy.status}
                      </Badge>
                      <span>{describePricingValues(policy)}</span>
                      <span className="text-muted-foreground">
                        effective {formatDate(policy.effectiveFrom)}
                      </span>
                      <span className="ml-auto flex gap-2">
                        {policy.status === "draft" ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy != null}
                            onClick={() =>
                              void run(
                                `activate-${policy.id}`,
                                () => activatePricingPolicy(policy.id),
                                "Pricing policy activated",
                              )
                            }
                          >
                            {busy === `activate-${policy.id}` ? "Activating…" : "Activate"}
                          </Button>
                        ) : null}
                        {policy.status === "superseded" ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy != null}
                            onClick={() =>
                              void run(
                                `rollback-${policy.id}`,
                                () => rollbackPricingPolicy(policy.id),
                                "Rolled back as a new version",
                              )
                            }
                          >
                            {busy === `rollback-${policy.id}` ? "Rolling back…" : "Roll back"}
                          </Button>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {state.audit.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">Recent activity</h3>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  {state.audit.map((entry) => (
                    <li key={entry.id}>
                      <span className="font-medium capitalize text-foreground">{entry.action}</span>{" "}
                      {entry.fromVersion != null || entry.toVersion != null
                        ? `${entry.fromVersion != null ? `v${entry.fromVersion}` : "—"} → ${entry.toVersion != null ? `v${entry.toVersion}` : "—"} · `
                        : ""}
                      {describePricingValues(entry.values)} · {entry.actorRole} ·{" "}
                      {formatDateTime(entry.createdAt)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function formatDate(value: string): string {
  // Date-only values parse as local dates so the shown day never
  // shifts with timezone.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}
