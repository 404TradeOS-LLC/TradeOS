// Crew GPS sample ages are measured in the Edge server's clock domain.
// `seenAt` is stamped by the server, so the viewer's wall clock must never
// be subtracted from it: a fast browser clock would otherwise expire points
// that were just received. The panel keeps the server time from the last
// `location_list` response and advances it with the monotonic local clock.
//
// The reference is anchored at request-send time, not receipt: `serverNow`
// is stamped when the server constructs the response, which is after the
// request was sent, so anchoring at send can only overstate a point's age
// (it expires early), never understate it across a slow response.
//
// `performance.now()` does not advance while a device sleeps (except on
// Windows), so after a resume the perf-clock advance understates the real
// elapsed time. The reference also records the wall clock at send; if the
// wall clock has advanced far more than the perf clock, the device slept
// and the reference is untrusted until a fresh response re-anchors it.

export type ServerTimeReference = {
  serverNowMs: number;
  sentPerfMs: number;
  sentWallMs: number;
};

export const CREW_GPS_RECENT_MS = 600_000;
export const CREW_GPS_STALE_MS = 120_000;
// A wall/perf divergence larger than this means the device slept (or the
// clocks jumped); the server-time reference must be re-anchored.
export const CREW_GPS_SLEEP_TOLERANCE_MS = 5_000;

export function parseServerNow(value: unknown, fallbackMs: number): number {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallbackMs;
}

export function serverNowEstimate(
  reference: ServerTimeReference | null,
  perfNowMs: number,
  wallNowMs: number,
): number | null {
  if (!reference) return wallNowMs;
  const wallElapsedMs = wallNowMs - reference.sentWallMs;
  const perfElapsedMs = perfNowMs - reference.sentPerfMs;
  if (wallElapsedMs - perfElapsedMs > CREW_GPS_SLEEP_TOLERANCE_MS) return null;
  return reference.serverNowMs + perfElapsedMs;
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
