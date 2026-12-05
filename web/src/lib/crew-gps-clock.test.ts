import assert from "node:assert/strict";
import test from "node:test";
import {
  CREW_GPS_RECENT_MS,
  CREW_GPS_STALE_MS,
  crewPointAgeMs,
  isRecentCrewPoint,
  isStaleCrewPoint,
  parseServerNow,
  serverNowEstimate,
  type ServerTimeReference,
} from "./crew-gps-clock.ts";

const SERVER_NOW = Date.parse("2026-12-05T10:50:09.000Z");
const SEEN_AT = new Date(SERVER_NOW).toISOString();
// Wall and perf clocks anchored together at send time; the perf value is
// arbitrary here because the tests pass both clocks explicitly.
const WALL_NOW = 1_700_000_000_000;

function referenceAt(serverNowMs: number, sentPerfMs = 1000, sentWallMs = WALL_NOW): ServerTimeReference {
  return { serverNowMs, sentPerfMs, sentWallMs };
}

function estimateAt(ref: ServerTimeReference, perfNowMs: number, wallNowMs = WALL_NOW + (perfNowMs - ref.sentPerfMs)): number | null {
  return serverNowEstimate(ref, perfNowMs, wallNowMs);
}

test("a just-received point stays recent when the viewer clock is eleven minutes fast", () => {
  // The CodeRabbit case: `seenAt` is server time, so the viewer's wall clock
  // must not enter the age. With the old Date.now() display clock, an
  // 11-minute-fast browser computed an 11-minute age and filtered the point.
  const viewerNowMs = SERVER_NOW + 11 * 60_000;
  assert.equal(isRecentCrewPoint(viewerNowMs, SEEN_AT), false);
  const estimate = estimateAt(referenceAt(SERVER_NOW), 1000);
  assert.equal(crewPointAgeMs(estimate as number, SEEN_AT), 0);
  assert.equal(isRecentCrewPoint(estimate as number, SEEN_AT), true);
  assert.equal(isStaleCrewPoint(estimate as number, SEEN_AT), false);
});

test("the server estimate advances with locally measured elapsed time", () => {
  const ref = referenceAt(SERVER_NOW, 1000);
  assert.equal(estimateAt(ref, 1000), SERVER_NOW);
  assert.equal(estimateAt(ref, 61_000), SERVER_NOW + 60_000);
  assert.equal(isRecentCrewPoint(estimateAt(ref, 61_000) as number, SEEN_AT), true);
});

test("stale and expiry boundaries are measured in the server clock domain", () => {
  assert.equal(isStaleCrewPoint(SERVER_NOW + CREW_GPS_STALE_MS - 1, SEEN_AT), false);
  assert.equal(isStaleCrewPoint(SERVER_NOW + CREW_GPS_STALE_MS, SEEN_AT), true);
  assert.equal(isRecentCrewPoint(SERVER_NOW + CREW_GPS_RECENT_MS - 1, SEEN_AT), true);
  assert.equal(isRecentCrewPoint(SERVER_NOW + CREW_GPS_RECENT_MS, SEEN_AT), false);
});

test("parseServerNow falls back to the viewer clock when the reference is missing", () => {
  assert.equal(parseServerNow(new Date(SERVER_NOW).toISOString(), 0), SERVER_NOW);
  assert.equal(parseServerNow(undefined, 123), 123);
  assert.equal(parseServerNow("not-a-date", 123), 123);
  // The fallback takes the wall clock as an argument, so no live clock read
  // happens inside the assertion and it cannot flake on a ms boundary.
  assert.equal(serverNowEstimate(null, 5000, WALL_NOW), WALL_NOW);
});

test("a slow response cannot understate a point's age past expiry", () => {
  // The CodeRabbit case: a nine-minute-old point on a response that took
  // two minutes to arrive must read eleven minutes old, not nine. The
  // reference is anchored at send time, so the transit is inside the age.
  const ref = referenceAt(SERVER_NOW, 1000);
  const seenNineMinutesOld = new Date(SERVER_NOW - 9 * 60_000).toISOString();
  const estimate = estimateAt(ref, 1000 + 120_000, WALL_NOW + 120_000);
  assert.equal(estimate, SERVER_NOW + 120_000);
  assert.equal(isRecentCrewPoint(estimate as number, seenNineMinutesOld), false);
});

test("a device sleep un-anchors the reference until a fresh response", () => {
  const ref = referenceAt(SERVER_NOW, 1000);
  // Wall clock advanced ten minutes while the perf clock advanced one
  // second: the device slept, so the estimate is untrusted.
  assert.equal(serverNowEstimate(ref, 2000, WALL_NOW + 600_000), null);
  // A small wall/perf divergence (ordinary clock drift) stays trusted.
  assert.equal(estimateAt(ref, 2000, WALL_NOW + 2000), SERVER_NOW + 1000);
  // With no trusted estimate the panel hides cached points as not recent.
  assert.equal(isRecentCrewPoint(Number.POSITIVE_INFINITY, SEEN_AT), false);
});
