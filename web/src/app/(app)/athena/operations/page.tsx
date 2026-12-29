import type { Metadata } from "next";
import Link from "next/link";
import { AthenaOperationsViewTabs, AthenaSectionTabs } from "@/components/athena/athena-section-tabs";
import { AthenaStatePanel } from "@/components/athena/athena-state-panel";
import { PageHeader } from "@/components/shared/page-header";
import { TableSection } from "@/components/shared/table-section";
import { EmptyState } from "@/components/ui/empty-state";
import { getAthenaOperatorContext } from "@/lib/athena-access";
import { resolveAthenaOperationsView } from "@/lib/athena-operator-nav";
import { resolveAthenaWindowPreset } from "@/lib/athena-overview-model";
import { describeAthenaLoadError, type AthenaLoadOutcome } from "@/lib/athena-state";
import {
  getOperatorStatus,
  listOperatorAthenaDeadLetters,
  listOperatorAthenaDeliveries,
  listOperatorEmailOutbox,
  listOperatorJobRuns,
} from "@/lib/api";
import { AthenaOverviewSection } from "@/components/athena/athena-overview-section";
import { AthenaEventsSection } from "@/components/athena/athena-events-section";
import { AthenaToolsSection } from "@/components/athena/athena-tools-section";
import { OperatorActionButton } from "./operations-actions";

export const metadata: Metadata = {
  title: "Athena Operations | TradeOS",
  description: "Athena operator home: overview, event and tool health, and retry/dead-letter recovery controls.",
};

function formatWhen(value: string | null): string {
  return value ? new Date(value).toLocaleString() : "—";
}

// The single Operations tab (Dec 27 cleanup): Overview, Events & DLQ, and
// Tool health are views here beside Recovery, instead of separate tabs.
// Only the selected view loads its data. S077 recovery rules unchanged:
// org-scoped owner/admin inspect + guarded recovery, email rows redacted,
// terminal email is mark-reviewed + re-issuance (never resend), mutations
// hidden until the backend flag is enabled after staging evidence.
export default async function AthenaOperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; window?: string }>;
}) {
  const [access, query] = await Promise.all([getAthenaOperatorContext(), searchParams]);
  const view = resolveAthenaOperationsView(query.view);
  const preset = resolveAthenaWindowPreset(query.window);

  if (!access.granted) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Operations" backHref="/athena" backLabel="Athena" description="Athena health and retry/dead-letter recovery controls." />
        <AthenaStatePanel state={access.state} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Operations"
        backHref="/athena"
        backLabel="Athena"
        description="Athena health and recovery in one place. Every recovery action is audited."
      />
      <AthenaSectionTabs active="operations" />
      <AthenaOperationsViewTabs active={view} />
      {view === "overview" ? (
        <AthenaOverviewSection token={access.token} preset={preset} />
      ) : view === "events" ? (
        <AthenaEventsSection token={access.token} preset={preset} />
      ) : view === "tools" ? (
        <AthenaToolsSection token={access.token} preset={preset} />
      ) : (
        <AthenaRecoverySection token={access.token} />
      )}
    </div>
  );
}

async function AthenaRecoverySection({ token }: { token: string }) {
  let loadState: AthenaLoadOutcome | null = null;
  let data: Awaited<ReturnType<typeof loadOperations>> | null = null;
  try {
    data = await loadOperations(token);
  } catch (error) {
    loadState = describeAthenaLoadError(error);
  }

  return (
    <>

      {loadState || !data ? (
        <AthenaStatePanel state={loadState ?? { kind: "error", message: "Unable to load operations." }} />
      ) : (
        <>
          {!data.mutationsEnabled ? (
            <p className="rounded-2xl border border-border/70 bg-card/85 px-4 py-3 text-sm text-muted-foreground">
              Recovery actions are disabled until staging evidence passes. Inspection below is read-only.
            </p>
          ) : null}

          <TableSection title="Email outbox" description="Invite and portal email for your organization. Recipients and links are never shown.">
            {data.email.rows.length === 0 ? (
              <EmptyState title="No email rows" description="No invite or portal email has been queued for this organization." />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border/70 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                      <th scope="col" className="px-3 py-2">Kind</th>
                      <th scope="col" className="px-3 py-2">Status</th>
                      <th scope="col" className="px-3 py-2">Attempts</th>
                      <th scope="col" className="px-3 py-2">Failure</th>
                      <th scope="col" className="px-3 py-2">Created</th>
                      <th scope="col" className="px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.email.rows.map((row) => (
                      <tr key={row.id} className="border-b border-border/50 align-top">
                        <td className="px-3 py-2 font-medium text-foreground">{row.kind}</td>
                        <td className="px-3 py-2 text-foreground">{row.status}{row.reviewed ? " (reviewed)" : ""}</td>
                        <td className="px-3 py-2 text-foreground">{row.attempts}</td>
                        <td className="px-3 py-2 text-foreground">{row.lastFailureCode ?? "—"}</td>
                        <td className="px-3 py-2 text-foreground">{formatWhen(row.createdAt)}</td>
                        <td className="px-3 py-2">
                          {data.mutationsEnabled && row.status === "pending" ? (
                            <OperatorActionButton path={`/api/v1/operations/email-outbox/${row.id}/dispatch-now`} label="Dispatch now" />
                          ) : null}
                          {(row.status === "dead_letter" || row.status === "sent") && row.reissuance ? (
                            <span className="flex max-w-xs flex-col gap-1 text-xs text-muted-foreground">
                              <span>{row.reissuance.warning}</span>
                              <Link className="font-medium text-foreground underline" href={row.reissuance.path}>
                                Re-issue from the original flow
                              </Link>
                              {data.mutationsEnabled && !row.reviewed ? (
                                <OperatorActionButton path={`/api/v1/operations/email-outbox/${row.id}/mark-reviewed`} label="Mark reviewed" />
                              ) : null}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TableSection>

          <TableSection title="Athena dead letters" description="Deliveries that exhausted retries. Replay is single-flight and audited.">
            {data.deadLetters.rows.length === 0 ? (
              <EmptyState title="No dead letters" description="No Athena event delivery has exhausted its retries." />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border/70 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                      <th scope="col" className="px-3 py-2">Event</th>
                      <th scope="col" className="px-3 py-2">Subscriber</th>
                      <th scope="col" className="px-3 py-2">Failure</th>
                      <th scope="col" className="px-3 py-2">Attempts</th>
                      <th scope="col" className="px-3 py-2">Resolution</th>
                      <th scope="col" className="px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.deadLetters.rows.map((row) => (
                      <tr key={row.id} className="border-b border-border/50 align-top">
                        <td className="px-3 py-2 font-medium text-foreground">{row.eventType ?? row.eventId}</td>
                        <td className="px-3 py-2 text-foreground">{row.subscriberId}</td>
                        <td className="px-3 py-2 text-foreground">{row.failureReason}</td>
                        <td className="px-3 py-2 text-foreground">{row.attemptCount}</td>
                        <td className="px-3 py-2 text-foreground">{row.resolution ?? "unresolved"}</td>
                        <td className="px-3 py-2">
                          {data.mutationsEnabled && !row.resolvedAt ? (
                            <OperatorActionButton
                              path={`/api/v1/operations/athena-dead-letters/${row.id}/replay`}
                              label="Replay"
                              confirmLabel="Confirm replay"
                            />
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.mutationsEnabled ? (
              <div className="px-3 py-3">
                <OperatorActionButton path="/api/v1/operations/athena-deliveries/dispatch-now" label="Dispatch due Athena deliveries" />
              </div>
            ) : null}
          </TableSection>

          <TableSection title="Athena deliveries" description="Most recent event deliveries for your organization.">
            {data.deliveries.rows.length === 0 ? (
              <EmptyState title="No deliveries" description="No Athena event deliveries exist yet." />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-[640px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border/70 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                      <th scope="col" className="px-3 py-2">Event</th>
                      <th scope="col" className="px-3 py-2">Subscriber</th>
                      <th scope="col" className="px-3 py-2">Status</th>
                      <th scope="col" className="px-3 py-2">Attempts</th>
                      <th scope="col" className="px-3 py-2">Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.deliveries.rows.map((row) => (
                      <tr key={row.id} className="border-b border-border/50">
                        <td className="px-3 py-2 font-medium text-foreground">{row.eventType ?? row.eventId}{row.isReplay ? " (replay)" : ""}</td>
                        <td className="px-3 py-2 text-foreground">{row.subscriberId}</td>
                        <td className="px-3 py-2 text-foreground">{row.status}</td>
                        <td className="px-3 py-2 text-foreground">{row.attemptCount}</td>
                        <td className="px-3 py-2 text-foreground">{formatWhen(row.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TableSection>

          <TableSection title="Scheduled job runs" description="Supplier price sync and Davis-Bacon sync run history.">
            {data.jobRuns.rows.length === 0 ? (
              <EmptyState title="No job runs recorded" description="Runs appear here after the next scheduled or operator-triggered sync." />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border/70 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                      <th scope="col" className="px-3 py-2">Job</th>
                      <th scope="col" className="px-3 py-2">Status</th>
                      <th scope="col" className="px-3 py-2">Trigger</th>
                      <th scope="col" className="px-3 py-2">Failure</th>
                      <th scope="col" className="px-3 py-2">Started</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.jobRuns.rows.map((row) => (
                      <tr key={row.id} className="border-b border-border/50">
                        <td className="px-3 py-2 font-medium text-foreground">{row.jobName}</td>
                        <td className="px-3 py-2 text-foreground">{row.status}</td>
                        <td className="px-3 py-2 text-foreground">{row.triggerSource}</td>
                        <td className="px-3 py-2 text-foreground">{row.failureCode ?? "—"}</td>
                        <td className="px-3 py-2 text-foreground">{formatWhen(row.startedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.mutationsEnabled ? (
              <div className="px-3 py-3">
                <OperatorActionButton
                  path="/api/v1/operations/supplier-sync/rerun"
                  label="Re-run supplier sync"
                  confirmLabel="Confirm re-run"
                />
              </div>
            ) : null}
          </TableSection>
        </>
      )}
    </>
  );
}

async function loadOperations(token: string) {
  const [status, email, deliveries, deadLetters, jobRuns] = await Promise.all([
    getOperatorStatus(token),
    listOperatorEmailOutbox(token),
    listOperatorAthenaDeliveries(token),
    listOperatorAthenaDeadLetters(token),
    listOperatorJobRuns(token),
  ]);
  return { mutationsEnabled: status.mutationsEnabled, email, deliveries, deadLetters, jobRuns };
}
