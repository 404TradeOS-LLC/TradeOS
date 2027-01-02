import Link from "next/link";
import { notFound } from "next/navigation";
import { getMoneyReport, listJobsForDispatch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import {
  isMoneyCsvCommitUiEnabled,
  isMoneyCsvImportUiEnabled,
  isMoneyReportsUiEnabled,
  isReceiptOcrUiEnabled,
} from "@/lib/money-config";
import {
  bucketBarPercent,
  formatCents,
  moneyRange,
  receiptCoveragePercent,
  type MoneyBucket,
  type MoneyReport,
} from "@/lib/money-model";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { MoneyCsvImportTool, ReceiptOcrTool } from "@/components/money/money-tools";
import { cn } from "@/lib/utils";
import { Receipt } from "lucide-react";

export const metadata = {
  title: "Money | TradeOS",
  description: "Expenses, payments received, bank CSV preview, and receipt drafts.",
};

/**
 * Money reports UI (dark, Dec 30 2026). Renders only when
 * MONEY_REPORTS_ENABLED=true outside production; otherwise the route
 * 404s like the backend. Read-only over existing org-scoped expenses
 * and recorded payments — it never claims profit (expenses + payment
 * timing do not establish it), sends nothing, and moves no money.
 * CSV preview / receipt draft sections have their own gates.
 */

const PRESETS = [
  { id: "30d", label: "30 days" },
  { id: "90d", label: "90 days" },
  { id: "ytd", label: "Year to date" },
] as const;

function BucketList({ title, buckets }: { title: string; buckets: MoneyBucket[] }) {
  return (
    <section aria-label={title} className="border border-border/70 bg-card px-4 py-4">
      <h2 className="font-semibold text-foreground">
        {buckets.length > 12 ? `Top 12 — ${title.toLowerCase()}` : title}
      </h2>
      {buckets.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">Nothing in this range.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2.5">
          {buckets.slice(0, 12).map((bucket) => (
            <li key={bucket.key}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{bucket.key}
                  <span className="text-muted-foreground"> · {bucket.count}</span>
                </span>
                <span className="font-mono font-medium whitespace-nowrap">
                  {formatCents(bucket.totalCents)}
                </span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-copper"
                  style={{ width: `${bucketBarPercent(bucket, buckets)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {buckets.length > 12 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {buckets.length - 12} more not shown; totals above include them.
        </p>
      ) : null}
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="border border-border/70 bg-card px-4 py-4">
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
      <p className="mt-1 font-mono text-xl font-semibold text-foreground">{value}</p>
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

export default async function MoneyPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  if (!isMoneyReportsUiEnabled()) notFound();
  const { range: rangeParam } = await searchParams;
  const range = moneyRange(rangeParam);
  const token = await getSessionToken();

  let report: MoneyReport | null = null;
  let loadError: string | null = null;
  if (!token) {
    loadError = "Money could not be loaded. Sign in again and retry.";
  } else {
    try {
      report = await getMoneyReport(token, range.from, range.to);
    } catch {
      loadError =
        "Money reports could not be loaded. If your role does not include billing, ask an owner or admin.";
    }
  }
  const coverage = report ? receiptCoveragePercent(report) : null;
  const csvCommitEnabled = isMoneyCsvCommitUiEnabled();
  let csvJobs: Array<{ id: string; label: string }> = [];
  if (csvCommitEnabled && token) {
    try {
      const jobs = await listJobsForDispatch(token, { page: 1, pageSize: 100 });
      csvJobs = jobs.items.filter((job) => !job.archivedAt).map((job) => ({
        id: job.id,
        label: `${job.jobNumber} — ${job.title}${job.customer ? ` (${job.customer.name})` : ""}`,
      }));
    } catch { csvJobs = []; }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Money"
        description="What went out on jobs, what customers have paid, and tools to bring bank and receipt records in for review."
        backHref="/invoices"
        backLabel="Invoices"
      />

      <nav aria-label="Report range" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {PRESETS.map((preset) => (
          <Link
            key={preset.id}
            href={preset.id === "90d" ? "/money" : `/money?range=${preset.id}`}
            aria-current={range.preset === preset.id ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center rounded-lg border px-3.5 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring",
              range.preset === preset.id
                ? "border-primary/30 bg-primary/10 text-foreground"
                : "border-transparent text-muted-foreground hover:border-border/80 hover:text-foreground",
            )}
          >
            {preset.label}
          </Link>
        ))}
        <span className="inline-flex items-center px-2 text-sm text-muted-foreground">
          {range.from} to {range.to}
        </span>
      </nav>

      {loadError ? (
        <div role="alert" className="border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          {loadError}
        </div>
      ) : report && report.expenses.count === 0 && report.paymentsReceived.count === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No money records in this range"
          description="Job expenses and recorded customer payments in the selected range will appear here."
        />
      ) : report ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Job expenses" value={formatCents(report.expenses.totalCents)}
              note={`${report.expenses.count} expenses · ${formatCents(report.expenses.contractorPaidCents)} contractor-paid`} />
            <Stat label="Payments received" value={formatCents(report.paymentsReceived.totalCents)}
              note={`${report.paymentsReceived.count} recorded payments`} />
            <Stat label="Customer-paid expenses" value={formatCents(report.expenses.customerPaidCents)}
              note="Paid directly by customers, not out of pocket" />
            <Stat label="Receipt coverage"
              value={coverage === null ? "—" : `${coverage}%`}
              note={`${report.expenses.withReceiptCount} with receipt · ${report.expenses.withoutReceiptCount} without`} />
          </div>
          <p className="text-sm text-muted-foreground">
            Expenses and payments in a window do not by themselves establish
            profit — revenue is not attributed to jobs here and payment timing
            differs from when costs were incurred.
          </p>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <BucketList title="Expenses by category" buckets={report.expenses.byCategory} />
            <BucketList title="Expenses by vendor" buckets={report.expenses.byVendor} />
            <BucketList title="Expenses by month" buckets={report.expenses.byMonth} />
            <BucketList title="Payments by method" buckets={report.paymentsReceived.byMethod} />
          </div>
        </>
      ) : null}

      {isMoneyCsvImportUiEnabled() ? <MoneyCsvImportTool commitEnabled={csvCommitEnabled} jobs={csvJobs} /> : null}
      {isReceiptOcrUiEnabled() ? <ReceiptOcrTool /> : null}
    </div>
  );
}
