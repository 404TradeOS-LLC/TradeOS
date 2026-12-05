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

function referenceAt(serverNowMs: number, receivedPerfMs = 1000): ServerTimeReference {
  return { serverNowMs, receivedPerfMs };
}

test("a just-received point stays recent when the viewer clock is eleven minutes fast", () => {
  // The CodeRabbit case: `seenAt` is server time, so the viewer's wall clock
  // must not enter the age. With the old Date.now() display clock, an
  // 11-minute-fast browser computed an 11-minute age and filtered the point.
  const viewerNowMs = SERVER_NOW + 11 * 60_000;
  assert.equal(isRecentCrewPoint(viewerNowMs, SEEN_AT), false);
  const estimate = serverNowEstimate(referenceAt(SERVER_NOW), 1000);
  assert.equal(crewPointAgeMs(estimate, SEEN_AT), 0);
  assert.equal(isRecentCrewPoint(estimate, SEEN_AT), true);
  assert.equal(isStaleCrewPoint(estimate, SEEN_AT), false);
});

test("the server estimate advances with locally measured elapsed time", () => {
  const ref = referenceAt(SERVER_NOW, 1000);
  assert.equal(serverNowEstimate(ref, 1000), SERVER_NOW);
  assert.equal(serverNowEstimate(ref, 61_000), SERVER_NOW + 60_000);
  assert.equal(isRecentCrewPoint(serverNowEstimate(ref, 61_000), SEEN_AT), true);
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
  assert.equal(serverNowEstimate(null, 5000), Date.now());
});
