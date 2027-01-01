import { Prisma } from "../../generated/prisma/client";
import { prisma, basePrisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";

// Daily Gemini spend cap for Athena drafts (founder-approved 2026-11-26).
//
// Why this exists: every real draft call spends Billy's Gemini API key
// (~$0.002/call on gemini-3.5-flash-lite). The provider already caps output
// tokens and tracks per-call cost, but nothing ever *stopped* calls when
// spend crossed a line - a runaway loop or a classifier bug (like the
// 2026-11-25 "schedule" over-match) would burn silently until someone
// noticed the cost alert. This cap is the circuit breaker.
//
// How it works:
// - The cap is per organization per UTC calendar day, default $1.00
//   (~500 drafts), overridable via ATHENA_DAILY_SPEND_CAP_USD. 0 blocks
//   all real drafts (kill switch); an unset/invalid/negative value falls
//   back to the default.
// - Spend is read from the Athena generation-run ledger
//   (athena_generation_runs): every chargeable model call persists a run
//   with estimatedUsd, unconditionally - unlike the telemetry cost rows,
//   which are only written when ATHENA_TELEMETRY_ENABLED and
//   ATHENA_COST_TRACKING_ENABLED are both on. Successful drafts persist a
//   'succeeded' run; safety-blocked/empty responses persist a 'failed' run
//   with their input-token usage, so blocked attempts count instead of
//   burning spend invisibly. Fake-provider runs carry no estimatedUsd and
//   never count.
// - The read goes through public.athena_org_daily_spend_usd (migration
//   20261127050000_add_athena_org_daily_spend), a read-only STABLE
//   SECURITY DEFINER function — NOT a plain generation-runs query. The
//   generation-runs SELECT policy is actor-scoped (admins see all rows,
//   other members see only their own), so a plain read would give every
//   non-admin actor a separate budget. The function sums the whole org
//   from the caller's session org and raises 42501 unless the requested
//   org equals the session org, so a technician's cap check sees the
//   org-wide total and no caller can read another org's spend. Cap-check
//   DB errors (including that 42501) propagate — the draft fails rather
//   than calling the provider uncapped.
// - The kernel (service.ts produceDraftResponse) reserves before EVERY
//   real provider attempt (reserveDailySpend, migration
//   20261228120000): the check and the reservation insert are one
//   advisory-locked step, so concurrent attempts see each other's
//   reservations instead of all reading the pre-spend total
//   (check-then-act overshoot, audit Dec 27 A3). Settlement replaces
//   the $0.01 estimate with actuals; a non-chargeable failure releases
//   it; an abandoned reservation stops counting after 15 minutes.
// - The cap is per org because the spend ledger is org-scoped; with one
//   real org per environment the per-org cap is the effective global cap.

export {
  ATHENA_DAILY_SPEND_CAP_ENV_VAR,
  ATHENA_DEFAULT_DAILY_SPEND_CAP_USD,
  parseDailySpendCapUsd,
} from "./configuration";

/** UTC calendar-day window containing `now` ([start, end)). */
export function getUtcDayWindow(now: Date = new Date()): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

export interface AthenaDailySpendStatus {
  spentUsd: number;
  capUsd: number;
  reached: boolean;
  dayStartUtc: Date;
}

export async function getDailySpendStatus(input: { orgId: string; capUsd: number; now?: Date }): Promise<AthenaDailySpendStatus> {
  const { start, end } = getUtcDayWindow(input.now);
  const spentUsd = await readSpendWindow(input.orgId, start, end);
  return { spentUsd, capUsd: input.capUsd, reached: spentUsd >= input.capUsd, dayStartUtc: start };
}

export function getUtcMonthWindow(now: Date): { start: Date; end: Date } {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return { start: new Date(Date.UTC(year, month, 1)), end: new Date(Date.UTC(year, month + 1, 1)) };
}

export async function getMonthlySpendStatus(input: { orgId: string; capUsd: number; now: Date }) {
  const { start, end } = getUtcMonthWindow(input.now);
  const spentUsd = await readSpendWindow(input.orgId, start, end);
  return { spentUsd, capUsd: input.capUsd, reached: spentUsd >= input.capUsd };
}

async function readSpendWindow(orgId: string, start: Date, end: Date): Promise<number> {
  // Fluid PR-4: the SECURITY DEFINER spend function raises 42501 unless the
  // requested org equals the session org, so this read needs the short RLS
  // session runInDatabaseTransaction opens from the chat controller's actor
  // when no request transaction is active.
  return runInDatabaseTransaction(basePrisma, async () => {
    // Org-wide sum via the SECURITY DEFINER function (see the header comment):
    // a plain findMany would be actor-scoped for non-admins. The function
    // raises 42501 unless the requested org equals the session org; that
    // error propagates so the draft fails closed instead of spending uncapped.
    const rows = await prisma.$queryRaw<{ spend_usd: Prisma.Decimal | number }[]>(
      Prisma.sql`select public.athena_org_daily_spend_usd(${orgId}::uuid, ${start}, ${end}) as spend_usd`
    );
    const raw = rows[0]?.spend_usd;
    return raw == null ? 0 : typeof raw === "number" ? raw : raw.toNumber();
  });
}

/**
 * Conservative per-call reservation estimate. A draft call costs ~$0.002
 * (1024 max output tokens at $2.50/1M = $0.00256 plus input); reserving
 * $0.01 bounds in-flight overshoot to actuals while never letting
 * parallelism multiply past the cap. Settlement replaces the estimate
 * with the actual estimatedUsd, so the reserve amount never inflates
 * settled spend.
 */
export const ATHENA_SPEND_RESERVATION_USD = 0.01;

export interface AthenaSpendReservationInput {
  orgId: string;
  executionId?: string;
  requestId: string;
  traceId: string;
  provider: string;
  model: string;
  capUsd: number;
  retentionExpiresAt: Date;
  now?: Date;
}

/**
 * Reserve-before-call (audit Dec 27 A3): atomically checks settled +
 * active reserved spend against the cap and inserts the reservation
 * row in one locked step. Returns the reservation id, or null when the
 * cap is already reached. DB errors propagate — fail closed, never
 * call the provider uncapped.
 */
export async function reserveDailySpend(input: AthenaSpendReservationInput): Promise<string | null> {
  const { start, end } = getUtcDayWindow(input.now);
  return runInDatabaseTransaction(basePrisma, async () => {
    const rows = await prisma.$queryRaw<{ reservation_id: string | null }[]>(
      Prisma.sql`select public.athena_reserve_daily_spend(
        ${input.orgId}::uuid, ${input.executionId ?? null}::uuid, ${input.requestId}, ${input.traceId},
        ${input.provider}, ${input.model}, ${ATHENA_SPEND_RESERVATION_USD}, ${input.capUsd},
        ${start}, ${end}, ${input.retentionExpiresAt}
      ) as reservation_id`
    );
    return rows[0]?.reservation_id ?? null;
  });
}

export interface AthenaSpendSettlementInput {
  reservationId: string;
  status: "succeeded" | "failed" | "cancelled";
  model?: string;
  failureCode?: string;
  providerVersion?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedUsd?: number;
  latencyMs: number;
  provenance?: Record<string, unknown>;
  completedAt: Date;
}

/**
 * Settle-after: replaces the reservation estimate with actuals
 * (succeeded/failed) or releases it (cancelled, nothing chargeable).
 * Returns false when the row was no longer reserved (already settled
 * or expired) — callers treat that as already-accounted, not an error.
 */
export async function settleSpendReservation(input: AthenaSpendSettlementInput): Promise<boolean> {
  return runInDatabaseTransaction(basePrisma, async () => {
    const rows = await prisma.$queryRaw<{ settled: boolean }[]>(
      // Explicit casts: Prisma binds JS numbers as bigint, which does not
      // match the function's integer/numeric parameters (42883 on staging).
      Prisma.sql`select public.athena_settle_spend_reservation(
        ${input.reservationId}::uuid, ${input.status}::text, ${input.model ?? null}::text, ${input.failureCode ?? null}::text,
        ${input.providerVersion ?? null}::text, ${input.inputTokens ?? null}::integer, ${input.outputTokens ?? null}::integer,
        ${input.estimatedUsd ?? null}::numeric, ${Math.round(input.latencyMs)}::integer,
        ${input.provenance ? JSON.stringify(input.provenance) : null}::jsonb, ${input.completedAt}::timestamptz
      ) as settled`
    );
    return rows[0]?.settled === true;
  });
}
