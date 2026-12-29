import assert from "node:assert/strict";
import test from "node:test";
import { toZonedInputValue, zonedInputToIso } from "./schedule-timezone.ts";

const ORG_ZONE = "America/Indiana/Indianapolis";

test("entry is interpreted in the org zone, not the device zone", () => {
  // 9:00 AM wall clock in Indianapolis (EST, UTC-5 in January) is 14:00Z,
  // regardless of the timezone of the machine running this test.
  assert.equal(zonedInputToIso("2026-01-15T09:00", ORG_ZONE), "2026-01-15T14:00:00.000Z");
  // Summer (EDT, UTC-4).
  assert.equal(zonedInputToIso("2026-07-15T09:00", ORG_ZONE), "2026-07-15T13:00:00.000Z");
  // A different org zone gives a different instant for the same input:
  // the zone argument, not the host, decides.
  assert.equal(zonedInputToIso("2026-01-15T09:00", "America/Los_Angeles"), "2026-01-15T17:00:00.000Z");
  assert.equal(zonedInputToIso("2026-01-15T09:00", "UTC"), "2026-01-15T09:00:00.000Z");
});

test("display renders the instant in the org zone", () => {
  assert.equal(toZonedInputValue("2026-01-15T14:00:00.000Z", ORG_ZONE), "2026-01-15T09:00");
  assert.equal(toZonedInputValue("2026-07-15T13:00:00.000Z", ORG_ZONE), "2026-07-15T09:00");
  // Evening job stays on the same org-local date even though UTC has
  // already rolled to the next day.
  assert.equal(toZonedInputValue("2026-01-16T01:30:00.000Z", ORG_ZONE), "2026-01-15T20:30");
  assert.equal(toZonedInputValue(null, ORG_ZONE), "");
  assert.equal(toZonedInputValue("not-a-date", ORG_ZONE), "");
});

test("entry/display round-trip is stable across zones and seasons", () => {
  for (const zone of [ORG_ZONE, "America/Chicago", "Pacific/Auckland", "Asia/Kathmandu", "UTC"]) {
    for (const wall of ["2026-01-15T09:00", "2026-07-15T17:45", "2026-12-31T23:59", "2026-06-01T00:00"]) {
      const iso = zonedInputToIso(wall, zone);
      assert.ok(iso, `${wall} in ${zone} should parse`);
      assert.equal(toZonedInputValue(iso, zone), wall, `${wall} in ${zone} should round-trip`);
    }
  }
});

test("DST fall-back ambiguous wall clock resolves to the first occurrence", () => {
  // 2026-11-01 01:30 happens twice in Indianapolis: EDT (UTC-4) then
  // EST (UTC-5). First occurrence is 05:30Z.
  assert.equal(zonedInputToIso("2026-11-01T01:30", ORG_ZONE), "2026-11-01T05:30:00.000Z");
});

test("DST spring-forward nonexistent wall clock shifts forward past the gap", () => {
  // 2026-03-08 02:30 does not exist in Indianapolis (clocks jump
  // 02:00 -> 03:00 EDT). Result displays as 03:30 EDT = 07:30Z.
  const iso = zonedInputToIso("2026-03-08T02:30", ORG_ZONE);
  assert.equal(iso, "2026-03-08T07:30:00.000Z");
  assert.equal(toZonedInputValue(iso, ORG_ZONE), "2026-03-08T03:30");
});

test("invalid input and invalid zone fail safe", () => {
  assert.equal(zonedInputToIso("", ORG_ZONE), null);
  assert.equal(zonedInputToIso("2026-13-01T09:00", ORG_ZONE), null);
  assert.equal(zonedInputToIso("15/01/2026 09:00", ORG_ZONE), null);
  // Unknown zone falls back to UTC instead of throwing or using local time.
  assert.equal(zonedInputToIso("2026-01-15T09:00", "Not/AZone"), "2026-01-15T09:00:00.000Z");
  assert.equal(toZonedInputValue("2026-01-15T09:00:00.000Z", "Not/AZone"), "2026-01-15T09:00");
});
