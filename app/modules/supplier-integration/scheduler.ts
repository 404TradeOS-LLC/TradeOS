import cron, { ScheduledTask } from "node-cron";
import { z } from "zod";
import { runSupplierPriceSyncJob } from "./worker";
import { SupplierPriceSyncJobOutcome, SupplierPriceSyncJobSpec } from "./types";
import { executeBackgroundAttempt } from "../background/retry";
import { recordBackgroundJobRun } from "../operations/jobRuns";
import { isSupplierFeedConfigured } from "./feed";

const jobSpecSchema = z.object({
  orgId: z.guid(),
  userId: z.guid(),
  supplierId: z.guid(),
  label: z.string().min(1).optional(),
});

export function parseSupplierPriceSyncJobSpecs(raw: string | undefined): SupplierPriceSyncJobSpec[] {
  if (!raw || raw.trim().length === 0) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("SUPPLIER_PRICE_SYNC_JOBS must be valid JSON");
  }

  const result = z.array(jobSpecSchema).safeParse(parsed);
  if (!result.success) {
    throw new Error(`SUPPLIER_PRICE_SYNC_JOBS is malformed: ${result.error.message}`);
  }
  return result.data;
}

// Runs every configured sync target once, in sequence. One job spec failing
// (a bad userId, a revoked membership, a transient DB error) does not stop
// the rest from running — each outcome is reported individually so a
// caller (the cron tick, or the one-shot CLI script) can log/alert per spec.
export interface RunSupplierPriceSyncJobsOptions {
  triggerSource?: "cron" | "operator";
  triggeredByUserId?: string;
  /** Test seam; production records into background_job_runs. */
  recordRun?: typeof recordBackgroundJobRun;
  feedConfigured?: (supplierId: string) => boolean;
}

export async function runSupplierPriceSyncJobs(
  jobSpecs: SupplierPriceSyncJobSpec[],
  options: RunSupplierPriceSyncJobsOptions = {}
): Promise<SupplierPriceSyncJobOutcome[]> {
  const outcomes: SupplierPriceSyncJobOutcome[] = [];
  for (const spec of jobSpecs) {
    const startedAt = new Date();
    const outcome = await executeBackgroundAttempt(
      { orgId: spec.orgId, jobName: "supplier-price-sync", workerId: spec.userId },
      () => runSupplierPriceSyncJob(spec)
    );
    if (outcome.status === "succeeded") {
      outcomes.push({ spec, status: outcome.status, attempt: outcome.context.attempt, correlationId: outcome.context.correlationId, result: outcome.value });
    } else {
      outcomes.push({
        spec,
        status: outcome.status,
        attempt: outcome.failure.attempt,
        correlationId: outcome.failure.correlationId,
        failureCode: outcome.failure.code,
        nextAttemptAt: outcome.failure.nextAttemptAt,
        error: outcome.failure.code,
      });
    }
    // S077 run ledger: a configured target with no feed endpoint is a
    // distinct skipped_unconfigured outcome, never a silent no-op success.
    const recorded = outcomes[outcomes.length - 1];
    const unconfigured =
      recorded.status === "succeeded" &&
      !(options.feedConfigured ?? isSupplierFeedConfigured)(spec.supplierId);
    await (options.recordRun ?? recordBackgroundJobRun)({
      orgId: spec.orgId,
      sessionUserId: spec.userId,
      jobName: "supplier-price-sync",
      status: unconfigured ? "skipped_unconfigured" : recorded.status,
      attempt: recorded.attempt,
      correlationId: recorded.correlationId,
      failureCode: recorded.failureCode ?? (unconfigured ? "feed_unconfigured" : null),
      counts: {
        proposed: recorded.result?.proposed ?? 0,
        skipped: recorded.result?.skipped ?? 0,
      },
      triggeredByUserId: options.triggeredByUserId ?? null,
      triggerSource: options.triggerSource ?? "cron",
      startedAt,
    });
  }
  return outcomes;
}

export interface StartSupplierPriceSyncSchedulerOptions {
  schedule?: string;
  jobSpecs?: SupplierPriceSyncJobSpec[];
  onTick?: (outcomes: SupplierPriceSyncJobOutcome[]) => void;
}

// Wires runSupplierPriceSyncJobs to an in-process cron schedule. No-ops
// (returns undefined) if not configured, so booting the API without setting
// these env vars is silent and safe rather than throwing — the same
// fail-quiet-when-unconfigured shape as the platform provisioning IP
// allowlist. An operator who prefers external cron/k8s CronJob instead of
// an in-process timer can ignore this and invoke
// scripts/run-supplier-price-sync.ts directly on their own schedule.
export function startSupplierPriceSyncScheduler(
  options: StartSupplierPriceSyncSchedulerOptions = {}
): ScheduledTask | undefined {
  const schedule = options.schedule ?? process.env.SUPPLIER_PRICE_SYNC_CRON_SCHEDULE;
  const jobSpecs = options.jobSpecs ?? parseSupplierPriceSyncJobSpecs(process.env.SUPPLIER_PRICE_SYNC_JOBS);

  if (!schedule || jobSpecs.length === 0) {
    return undefined;
  }
  if (!cron.validate(schedule)) {
    throw new Error(`SUPPLIER_PRICE_SYNC_CRON_SCHEDULE is not a valid cron expression: ${schedule}`);
  }

  return cron.schedule(schedule, () => {
    runSupplierPriceSyncJobs(jobSpecs)
      .then((outcomes) => options.onTick?.(outcomes))
      .catch((error) => {
        // eslint-disable-next-line no-console
        console.error("[supplier-price-sync] scheduler tick failed unexpectedly", error);
      });
  });
}
