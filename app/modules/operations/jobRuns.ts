import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { basePrisma, prisma } from "../../db/client";
import { runWithBackgroundDatabaseSession } from "../../db/requestSession";
import { logWarn } from "../../backend/logging";

/**
 * S077 background_job_runs recording. Recording is best-effort relative to
 * the job itself: a ledger write failure is logged (bounded code only) and
 * never converts a succeeded sync into a failure or masks the real outcome.
 * Writes run inside a background database session for the spec identity so
 * forced RLS sees the row's org.
 */

export type BackgroundJobName = "supplier-price-sync" | "davis-bacon-sync";
export type BackgroundJobRunStatus =
  | "running"
  | "succeeded"
  | "retryable_failure"
  | "terminal_failure"
  | "skipped_unconfigured";

export interface RecordBackgroundJobRunInput {
  orgId: string;
  /** Identity whose background session writes the row (spec user). */
  sessionUserId: string;
  jobName: BackgroundJobName;
  status: Exclude<BackgroundJobRunStatus, "running">;
  attempt: number;
  correlationId: string;
  failureCode?: string | null;
  counts?: Record<string, number>;
  triggeredByUserId?: string | null;
  triggerSource: "cron" | "operator";
  startedAt: Date;
}

const SAFE_FAILURE_CODE = /^[a-z][a-z0-9_:-]{0,63}$/;

export async function recordBackgroundJobRun(input: RecordBackgroundJobRunInput): Promise<void> {
  try {
    await runWithBackgroundDatabaseSession(
      basePrisma,
      { jobName: input.jobName, orgId: input.orgId, userId: input.sessionUserId },
      async () => {
        await prisma.backgroundJobRun.create({
          data: {
            id: randomUUID(),
            orgId: input.orgId,
            jobName: input.jobName,
            status: input.status,
            attempt: Math.min(Math.max(Math.floor(input.attempt) || 1, 1), 5),
            correlationId: input.correlationId.slice(0, 128),
            failureCode:
              input.failureCode && SAFE_FAILURE_CODE.test(input.failureCode) ? input.failureCode : null,
            countsJson: (input.counts ?? {}) as Prisma.InputJsonValue,
            triggeredByUserId: input.triggeredByUserId ?? null,
            triggerSource: input.triggerSource,
            startedAt: input.startedAt,
            finishedAt: new Date(),
          },
        });
      },
    );
  } catch {
    logWarn("background_job_run.record_failed", { jobName: input.jobName, status: input.status });
  }
}
