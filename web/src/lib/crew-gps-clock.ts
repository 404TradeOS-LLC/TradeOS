// Crew GPS sample ages are measured in the Edge server's clock domain.
// `seenAt` is stamped by the server, so the viewer's wall clock must never
// be subtracted from it: a fast browser clock would otherwise expire points
// that were just received. The panel keeps the server time from the last
// `location_list` response and advances it with the monotonic local clock.

export type ServerTimeReference = { serverNowMs: number; receivedPerfMs: number };

export const CREW_GPS_RECENT_MS = 600_000;
export const CREW_GPS_STALE_MS = 120_000;

export function parseServerNow(value: unknown, fallbackMs: number): number {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallbackMs;
}

export function serverNowEstimate(reference: ServerTimeReference | null, perfNowMs: number): number {
  if (!reference) return Date.now();
  return reference.serverNowMs + (perfNowMs - reference.receivedPerfMs);
}

export function crewPointAgeMs(serverNowMs: number, seenAt: string): number {
  return serverNowMs - Date.parse(seenAt);
}

export function isRecentCrewPoint(serverNowMs: number, seenAt: string): boolean {
  return crewPointAgeMs(serverNowMs, seenAt) < CREW_GPS_RECENT_MS;
}

export function isStaleCrewPoint(serverNowMs: number, seenAt: string): boolean {
  return crewPointAgeMs(serverNowMs, seenAt) >= CREW_GPS_STALE_MS;
}
