import type { Metadata } from "next";
import { Suspense } from "react";
import { AthenaSectionTabs } from "@/components/athena/athena-section-tabs";
import { AthenaStatePanel } from "@/components/athena/athena-state-panel";
import { AthenaWindowSwitcher } from "@/components/athena/athena-window-switcher";
import { PageHeader } from "@/components/shared/page-header";
import { SummaryMetricCard } from "@/components/shared/summary-metric-card";
import { TableSection } from "@/components/shared/table-section";
import { EmptyState } from "@/components/ui/empty-state";
import { getAthenaOperatorContext } from "@/lib/athena-access";
import {
  buildAthenaWindow,
  formatAthenaCount,
  formatAthenaMs,
  formatAthenaUsd,
  resolveAthenaWindowPreset,
} from "@/lib/athena-overview-model";
import { describeAthenaLoadError, type AthenaLoadOutcome } from "@/lib/athena-state";
import { getAthenaCostSummary, getAthenaDailySpend, getAthenaModelMetrics, getAthenaMonthlySpend, type AthenaCostSummary, type AthenaModelMetric, type AthenaMonthlySpend } from "@/lib/api";

export const metadata: Metadata = {
  title: "Athena Models & Cost | TradeOS",
  description: "Per-model invocation volume, token usage, and estimated cost for Athena.",
};

export default async function AthenaModelsPage({ searchParams }: { searchParams: Promise<{ window?: string }> }) {
  const [access, query] = await Promise.all([getAthenaOperatorContext(), searchParams]);

  if (!access.granted) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Models & Cost" backHref="/athena" backLabel="Athena" description="Per-model usage and estimated cost for Athena." />
        <AthenaStatePanel state={access.state} />
      </div>
    );
  }

  const preset = resolveAthenaWindowPreset(query.window);
  const window = buildAthenaWindow(preset);

  const { token } = access;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Models & Cost" backHref="/athena" backLabel="Athena" description="Per-model usage and estimated cost for Athena." />
      <AthenaSectionTabs active="models" />
      <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading daily spend…</p>}>
        <DailySpendPanel token={token} />
      </Suspense>
      <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading monthly spend…</p>}>
        <MonthlySpendPanel token={token} />
      </Suspense>
      <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading model history…</p>}>
        <ModelHistory token={token} preset={preset} window={window} />
      </Suspense>
    </div>
  );
}

async function ModelHistory({ token, preset, window }: {
  token: string;
  preset: ReturnType<typeof resolveAthenaWindowPreset>;
  window: ReturnType<typeof buildAthenaWindow>;
}) {
  let models: AthenaModelMetric[] = [];
  let cost: AthenaCostSummary | null = null;
  let loadState: AthenaLoadOutcome | null = null;

  try {
    [models, cost] = await Promise.all([getAthenaModelMetrics(token, window), getAthenaCostSummary(token, window)]);
  } catch (error) {
    loadState = describeAthenaLoadError(error);
  }

  const isEmpty = models.length === 0 && (!cost || cost.totalEstimatedUsd === 0);

  return (
    <>
      {loadState || !cost ? (
        <AthenaStatePanel state={loadState ?? { kind: "error", message: "Unable to load model and cost metrics." }} />
      ) : (
        <>
          <AthenaWindowSwitcher basePath="/athena/models" active={preset} />

          {isEmpty ? (
            <EmptyState
              title="No model activity in this window"
              description="No model usage was recorded in the selected time window."
            />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <SummaryMetricCard label="Estimated cost" value={formatAthenaUsd(cost.totalEstimatedUsd)} />
                <SummaryMetricCard label="Est. cost / request" value={formatAthenaUsd(cost.costPerRequestUsd)} />
                <SummaryMetricCard label="Est. cost / successful request" value={formatAthenaUsd(cost.costPerSuccessfulRequestUsd)} />
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <TableSection title="Cost by provider" description="Estimated spend for this window, grouped by provider.">
                  {cost.byProvider.length === 0 ? (
                    <EmptyState title="No provider cost yet" description="No provider spend recorded in this window." />
                  ) : (
                    <table className="min-w-[280px] text-left text-sm">
                      <tbody>
                        {cost.byProvider.map((row) => (
                          <tr key={row.provider} className="border-b border-border/50">
                            <td className="px-3 py-2 font-medium text-foreground">{row.provider}</td>
                            <td className="px-3 py-2 text-right text-foreground">{formatAthenaUsd(row.estimatedUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </TableSection>

                <TableSection title="Cost by model" description="Estimated spend for this window, grouped by model.">
                  {cost.byModel.length === 0 ? (
                    <EmptyState title="No model cost yet" description="No per-model spend recorded in this window." />
                  ) : (
                    <table className="min-w-[280px] text-left text-sm">
                      <tbody>
                        {cost.byModel.map((row) => (
                          <tr key={`${row.provider}:${row.model}`} className="border-b border-border/50">
                            <td className="px-3 py-2 font-medium text-foreground">
                              {row.model}
                              <span className="ml-1 text-xs text-muted-foreground">{row.provider}</span>
                            </td>
                            <td className="px-3 py-2 text-right text-foreground">{formatAthenaUsd(row.estimatedUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </TableSection>
              </div>

              {models.length === 0 ? (
                <EmptyState title="No model invocations" description="No model metrics recorded in this window." />
              ) : (
                <TableSection title="Models" description={`${models.length} model${models.length === 1 ? "" : "s"} invoked in this window.`}>
                  <table className="min-w-[860px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border/70 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                        <th scope="col" className="px-3 py-2">Provider / Model</th>
                        <th scope="col" className="px-3 py-2">Invocations</th>
                        <th scope="col" className="px-3 py-2">Failures</th>
                        <th scope="col" className="px-3 py-2">Tokens (in / out)</th>
                        <th scope="col" className="px-3 py-2">Estimated cost</th>
                        <th scope="col" className="px-3 py-2">Latency p50</th>
                        <th scope="col" className="px-3 py-2">Latency p95</th>
                      </tr>
                    </thead>
                    <tbody>
                      {models.map((model) => (
                        <tr key={`${model.provider}:${model.model}`} className="border-b border-border/50">
                          <td className="px-3 py-3">
                            <div className="font-medium text-foreground">{model.model}</div>
                            <div className="text-xs text-muted-foreground">{model.provider}</div>
                          </td>
                          <td className="px-3 py-3 text-foreground">{formatAthenaCount(model.invocationCount)}</td>
                          <td className="px-3 py-3 text-foreground">{formatAthenaCount(model.failureCount)}</td>
                          <td className="px-3 py-3 text-foreground">
                            {formatAthenaCount(model.inputTokens)} / {formatAthenaCount(model.outputTokens)}
                          </td>
                          <td className="px-3 py-3 text-foreground">{formatAthenaUsd(model.estimatedUsd)}</td>
                          <td className="px-3 py-3 text-foreground">{formatAthenaMs(model.latencyMsP50)}</td>
                          <td className="px-3 py-3 text-foreground">{formatAthenaMs(model.latencyMsP95)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableSection>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}


async function DailySpendPanel({ token }: { token: string }) {
  const budget = await getAthenaDailySpend(token).catch(() => null);
  const active = budget && budget.state !== "inactive" ? budget : null;
  return (
    <TableSection title="Daily Gemini circuit breaker" description="Current UTC day. In-flight requests may add spend.">
      {active ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <SummaryMetricCard label="Recorded spend today" value={formatAthenaUsd(active.estimatedSpendUsd)} />
            <SummaryMetricCard label="Daily trigger" value={formatAthenaUsd(active.capUsd)} />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            {active.state === "reached" ? "Gemini drafts are paused by the circuit breaker." : "Recorded spend is below the circuit breaker."}
            {active.capUsd !== 0 ? (
              <> Resets at <time dateTime={active.resetsAt}>midnight UTC</time>.</>
            ) : null}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {budget?.state === "inactive" ? "Gemini drafts are inactive in this deployment." : "Daily spend status unavailable."}
        </p>
      )}
    </TableSection>
  );
}

async function MonthlySpendPanel({ token }: { token: string }) {
  const budget = await getAthenaMonthlySpend(token).catch(() => null);
  const active = budget?.state === "below_limit" || budget?.state === "reached" ? budget : null;
  const inactiveDescription: Partial<Record<AthenaMonthlySpend["state"], string>> = {
    inactive: "Gemini drafts are inactive in this deployment.",
    invalid: "Monthly spending configuration has paused real model drafts.",
    unconfigured: "Monthly spending limit is unconfigured.",
  };

  return (
    <TableSection title="Monthly Gemini spend" description="Current UTC month. In-flight requests may add spend.">
      {active ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <SummaryMetricCard label="Estimated spend this month" value={formatAthenaUsd(active.estimatedSpendUsd)} />
            <SummaryMetricCard label="Monthly trigger" value={formatAthenaUsd(active.capUsd)} />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            {active.state === "reached" ? "The monthly limit is blocking new Gemini drafts." : "Recorded spend is below the monthly trigger."}
            {active.capUsd > 0 ? (
              <> Resets at <time dateTime={active.resetsAt}>00:00 UTC on {active.resetsAt.slice(0, 10)}</time>.</>
            ) : null}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {(budget && inactiveDescription[budget.state]) ?? "Monthly spend status unavailable."}
        </p>
      )}
    </TableSection>
  );
}
