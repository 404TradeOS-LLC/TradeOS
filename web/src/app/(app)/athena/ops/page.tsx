import type { Metadata } from "next";
import { Suspense } from "react";
import { AthenaAlertsPanel } from "@/components/athena/athena-alerts-panel";
import { AthenaSectionTabs } from "@/components/athena/athena-section-tabs";
import { AthenaStatePanel } from "@/components/athena/athena-state-panel";
import { AthenaWindowSwitcher } from "@/components/athena/athena-window-switcher";
import { PageHeader } from "@/components/shared/page-header";
import { SummaryMetricCard } from "@/components/shared/summary-metric-card";
import { EmptyState } from "@/components/ui/empty-state";
import { getAthenaOperatorContext } from "@/lib/athena-access";
import {
  buildAthenaWindow,
  formatAthenaCount,
  formatAthenaMs,
  formatAthenaPercent,
  formatAthenaUsd,
  hasAthenaActivity,
  resolveAthenaWindowPreset,
} from "@/lib/athena-overview-model";
import { describeAthenaLoadError, type AthenaLoadOutcome } from "@/lib/athena-state";
import { getAthenaObservabilityOverview, getAthenaSourceReviews, listAthenaAlerts, type AthenaAlertRecord, type AthenaOverviewMetrics, type AthenaSourceReview } from "@/lib/api";

export const metadata: Metadata = {
  title: "Athena Ops | TradeOS",
  description: "Owner/admin observability for Athena request traces, tool/model health, cost, alerts, and event health.",
};

const sourceReviewLabels: Record<AthenaSourceReview["state"], string> = {
  pending: "Pending review",
  reviewed: "Reviewed",
  stale: "Review overdue",
  superseded: "Superseded",
  retired: "Retired",
};

interface AthenaOpsSearchParams {
  window?: string;
}

export default async function AthenaOpsPage({ searchParams }: { searchParams: Promise<AthenaOpsSearchParams> }) {
  const [access, query] = await Promise.all([getAthenaOperatorContext(), searchParams]);

  if (!access.granted) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Athena Ops"
          description="Owner/admin observability for Athena request traces, tool/model health, cost, alerts, and event health."
          backHref="/athena"
        />
        <AthenaStatePanel state={access.state} />
      </div>
    );
  }

  const preset = resolveAthenaWindowPreset(query.window);
  const window = buildAthenaWindow(preset);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Athena Ops"
        description="Owner/admin observability for Athena request traces, tool/model health, cost, alerts, and event health."
        backHref="/athena"
      />
      <AthenaSectionTabs active="overview" />

      <AthenaWindowSwitcher basePath="/athena/ops" active={preset} />

      <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading Athena telemetry…</p>}>
        <AthenaOpsTelemetry token={access.token} window={window} />
      </Suspense>
      <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading source reviews…</p>}>
        <AthenaSourceReviews token={access.token} />
      </Suspense>
    </div>
  );
}

async function AthenaOpsTelemetry({ token, window }: { token: string; window: ReturnType<typeof buildAthenaWindow> }) {
  let overview: AthenaOverviewMetrics | null = null;
  let alerts: AthenaAlertRecord[] = [];
  let loadState: AthenaLoadOutcome | null = null;
  let alertsLoadState: AthenaLoadOutcome | null = null;

  const [overviewResult, alertsResult] = await Promise.allSettled([
    getAthenaObservabilityOverview(token, window),
    listAthenaAlerts(token, { status: "active" }),
  ]);

  if (overviewResult.status === "fulfilled") overview = overviewResult.value;
  else loadState = describeAthenaLoadError(overviewResult.reason);

  if (alertsResult.status === "fulfilled") alerts = alertsResult.value;
  else alertsLoadState = describeAthenaLoadError(alertsResult.reason);

  return (
    <>
      {loadState || !overview ? (
        <AthenaStatePanel state={loadState ?? { kind: "error", message: "Unable to load Athena overview metrics." }} />
      ) : hasAthenaActivity(overview) ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryMetricCard label="Requests" value={formatAthenaCount(overview.requestCount)} />
          <SummaryMetricCard label="Success rate" value={formatAthenaPercent(overview.successRate)} />
          <SummaryMetricCard label="Error rate" value={formatAthenaPercent(overview.errorRate)} />
          <SummaryMetricCard label="Degraded rate" value={formatAthenaPercent(overview.degradedRate)} />
          <SummaryMetricCard label="Denied rate" value={formatAthenaPercent(overview.deniedRate)} />
          <SummaryMetricCard label="Latency p50" value={formatAthenaMs(overview.latencyMsP50)} />
          <SummaryMetricCard label="Latency p95" value={formatAthenaMs(overview.latencyMsP95)} />
          <SummaryMetricCard label="Latency p99" value={formatAthenaMs(overview.latencyMsP99)} />
          <SummaryMetricCard label="Estimated cost" value={formatAthenaUsd(overview.totalCostUsd)} />
          <SummaryMetricCard label="Avg. trace completeness" value={formatAthenaPercent(overview.averageTraceCompleteness)} />
        </div>
      ) : (
        <EmptyState
          title="No Athena activity in this window"
          description="No requests were recorded in the selected time window. Widen the window above, or check back once Athena has processed some requests."
        />
      )}

      {alertsLoadState ? <AthenaStatePanel state={alertsLoadState} /> : <AthenaAlertsPanel alerts={alerts} />}
    </>
  );
}

async function AthenaSourceReviews({ token }: { token: string }) {
  const reviews = await getAthenaSourceReviews(token, AbortSignal.timeout(3000)).catch(() => null);

  return (
    <section aria-labelledby="athena-source-reviews" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div>
        <h2 id="athena-source-reviews" className="font-heading text-lg font-semibold text-foreground">Source review status</h2>
        <p className="mt-1 text-sm text-muted-foreground">Review dates come from the Source Authority Registry. Provider connectivity is unmeasured.</p>
      </div>
      {!reviews ? (
        <p className="text-sm text-muted-foreground">Source review status is unavailable.</p>
      ) : reviews.sources.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sources are registered.</p>
      ) : (
        <ul className="divide-y divide-border">
          {reviews.sources.map((source) => (
            <li key={source.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between sm:gap-4">
              <div>
                <p className="text-sm font-medium text-foreground">{source.title}</p>
                <p className="text-sm text-muted-foreground">{source.authority}</p>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {source.dataAsOf ? <span>Data as of <time dateTime={source.dataAsOf}>{source.dataAsOf}</time></span> : null}
                  {source.lastReviewedAt ? <span>Reviewed <time dateTime={source.lastReviewedAt}>{source.lastReviewedAt}</time></span> : null}
                  {source.revalidateBy ? <span>Review due <time dateTime={source.revalidateBy}>{source.revalidateBy}</time></span> : null}
                </p>
              </div>
              <span className="shrink-0 text-sm font-medium text-foreground">{sourceReviewLabels[source.state]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
