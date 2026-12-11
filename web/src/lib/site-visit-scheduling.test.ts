import assert from "node:assert/strict";
import test from "node:test";
import type { SiteVisit } from "./api.ts";
import {
  isCapturedSiteVisit,
  latestCapturedSiteVisit,
  nextScheduledSiteVisit,
  parseZonedDateTimeLocal,
  toZonedDateTimeLocalValue,
} from "./site-visit-scheduling.ts";

const zone = "America/Indiana/Indianapolis";

test("typed datetime preserves the exact year and converts org wall time to UTC", () => {
  assert.equal(parseZonedDateTimeLocal("2026-12-15T10:00", zone), "2026-12-15T15:00:00.000Z");
  assert.equal(parseZonedDateTimeLocal("2027-07-15T10:00", zone), "2027-07-15T14:00:00.000Z");
  assert.equal(toZonedDateTimeLocalValue("2026-12-15T15:00:00.000Z", zone), "2026-12-15T10:00");
});

test("typed datetime rejects corrupted or impossible components instead of mutating them", () => {
  assert.equal(parseZonedDateTimeLocal("20266-12-15T10:00", zone), null);
  assert.equal(parseZonedDateTimeLocal("2026-02-30T10:00", zone), null);
  assert.equal(parseZonedDateTimeLocal("2026-12-15T25:00", zone), null);
  assert.equal(parseZonedDateTimeLocal("12/15/2026 10:00", zone), null);
  // 2:30 AM does not exist on the 2026 spring-forward day in Indianapolis.
  assert.equal(parseZonedDateTimeLocal("2026-03-08T02:30", zone), null);
});

function visit(overrides: Partial<SiteVisit>): SiteVisit {
  return {
    id: "visit",
    jobId: null,
    scheduledAt: null,
    capturedAt: null,
    transcript: null,
    notes: null,
    detailsJson: null,
    measurementsJson: null,
    aiQuestionsJson: null,
    missingInfoJson: null,
    confidenceScore: null,
    intakeResultJson: null,
    createdAt: "2026-12-11T12:00:00.000Z",
    ...overrides,
  };
}

test("future scheduled visit is not captured evidence and is selected as next", () => {
  const scheduled = visit({
    id: "scheduled",
    scheduledAt: "2026-12-15T15:00:00.000Z",
    notes: "Prep notes",
  });
  const captured = visit({
    id: "captured",
    capturedAt: "2026-12-10T13:00:00.000Z",
    notes: "Measured the kitchen",
    confidenceScore: 80,
    createdAt: "2026-12-10T12:00:00.000Z",
  });

  assert.equal(isCapturedSiteVisit(scheduled), false);
  assert.equal(latestCapturedSiteVisit([scheduled, captured])?.id, "captured");
  assert.equal(nextScheduledSiteVisit([captured, scheduled])?.id, "scheduled");
});

test("overdue unfinished visit stays selectable for capture and is not captured evidence", () => {
  // Appointment time has passed (relative to the fixture's createdAt era and
  // to any later clock): completion comes from capturedAt, not the clock.
  const overdue = visit({
    id: "overdue",
    scheduledAt: "2026-12-10T15:00:00.000Z",
    notes: "Prep notes: gate code confirmed.",
  });
  const later = visit({ id: "later", scheduledAt: "2026-12-20T15:00:00.000Z" });
  const captured = visit({
    id: "captured",
    capturedAt: "2026-12-09T13:00:00.000Z",
    notes: "Measured the kitchen",
    confidenceScore: 80,
  });

  assert.equal(isCapturedSiteVisit(overdue), false);
  assert.equal(latestCapturedSiteVisit([overdue, captured])?.id, "captured");
  assert.equal(nextScheduledSiteVisit([later, captured, overdue])?.id, "overdue");
});

test("notes-only Finish Visit completion is captured via persisted capturedAt", () => {
  const finishedEarly = visit({
    id: "finished-early",
    scheduledAt: "2027-01-15T15:00:00.000Z",
    capturedAt: "2026-12-11T13:00:00.000Z",
    notes: "Field notes only, no arrival/transcript/measurements.",
  });

  assert.equal(isCapturedSiteVisit(finishedEarly), true);
  assert.equal(nextScheduledSiteVisit([finishedEarly]), null);
});
