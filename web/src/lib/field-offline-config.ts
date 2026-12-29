/**
 * Field offline queue gate (dark slice, 2026-12-26).
 *
 * The field workspace historically had no offline behavior at all: job
 * transitions, notes, and expenses are server actions that simply fail
 * without a connection, and nothing is queued. This gate enables the
 * first bounded slice — an on-device outbox for job notes plus an honest
 * connectivity banner — only where it is explicitly switched on, and
 * never in Vercel Production, following the Team & Time precedent
 * (web/src/lib/team-time-config.ts). Production enablement stays a
 * founder decision recorded in
 * docs/field-offline-decision-packet-2026-12-26.md; flipping the env var
 * in Production must not be enough on its own.
 */
export function isFieldOfflineQueueEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.FIELD_OFFLINE_QUEUE_ENABLED !== "true") return false;
  if (env.VERCEL_ENV === "production") return false;
  return true;
}
