import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDayMapPins,
  createTileFailureTracker,
  dayMapBounds,
  dayMapIdentityKey,
  formatDayMapPinRow,
  groupDayMapPins,
  tileFailureNoticeVisible,
  tileRequestKey,
  trackTileEvent,
  MAX_DAY_MAP_PINS,
} from "./today-map.ts";
import type { TodayWorkItem } from "./today-model.ts";

function jobItem(overrides: Partial<TodayWorkItem> & { id: string }): TodayWorkItem {
  return {
    title: "Job",
    context: "JOB-1",
    kind: "job",
    start: "2026-11-25T14:00:00.000Z",
    end: "2026-11-25T16:00:00.000Z",
    assignee: null,
    status: "scheduled",
    href: "/dispatch",
    ...overrides,
  };
}

test("buildDayMapPins keeps only scheduled jobs with coordinates", () => {
  const pins = buildDayMapPins([
    jobItem({ id: "job-a", title: "Roof", siteAddress: "4050 S State Road 63, Terre Haute, IN 47802", latitude: 39.4665, longitude: -87.413 }),
    jobItem({ id: "job-b", title: "No address", siteAddress: null }),
    jobItem({ id: "job-c", title: "Not geocoded", siteAddress: "1 Main St, Terre Haute, IN 47802", latitude: null, longitude: null }),
    jobItem({ id: "task-a", kind: "task", title: "Task", start: "2026-11-25T14:00:00.000Z", siteAddress: "2 Main St, Terre Haute, IN 47802", latitude: 39.5, longitude: -87.4 }),
    jobItem({ id: "job-d", title: "Unscheduled", start: null, siteAddress: "3 Main St, Terre Haute, IN 47802", latitude: 39.5, longitude: -87.4 }),
  ]);
  assert.deepEqual(pins, [
    { id: "job-a", title: "Roof", address: "4050 S State Road 63, Terre Haute, IN 47802", lat: 39.4665, lon: -87.413, start: "2026-11-25T14:00:00.000Z", assignee: null, status: "scheduled", href: "/dispatch" },
  ]);
});

test("buildDayMapPins drops invalid coordinates", () => {
  const pins = buildDayMapPins([
    jobItem({ id: "job-nan", latitude: Number.NaN, longitude: -87.4, siteAddress: "NaN St" }),
    jobItem({ id: "job-inf", latitude: Number.POSITIVE_INFINITY, longitude: -87.4, siteAddress: "Inf St" }),
    jobItem({ id: "job-neg-inf", latitude: 39.5, longitude: Number.NEGATIVE_INFINITY, siteAddress: "Neg Inf St" }),
    jobItem({ id: "job-range", latitude: 91, longitude: -87.4, siteAddress: "Invalid St" }),
    jobItem({ id: "job-ok", latitude: 39.4665, longitude: -87.413, siteAddress: "4050 S State Road 63" }),
  ]);
  assert.deepEqual(
    pins.map((pin) => pin.id),
    ["job-ok"]
  );
});

test("buildDayMapPins caps the pin count", () => {
  const items = Array.from({ length: MAX_DAY_MAP_PINS + 3 }, (_, i) =>
    jobItem({ id: `job-${i}`, latitude: 39 + i * 0.01, longitude: -87.4, siteAddress: `${i} Main St` })
  );
  const pins = buildDayMapPins(items);
  assert.equal(pins.length, MAX_DAY_MAP_PINS);
  assert.ok(pins.every((pin) => Number.isFinite(pin.lat) && Number.isFinite(pin.lon)));
});

const basePin = { start: "2026-11-25T14:00:00.000Z", assignee: null, status: "scheduled", href: "/dispatch" };

test("dayMapBounds returns null with no pins and the pin extent otherwise", () => {
  assert.equal(dayMapBounds([]), null);
  assert.deepEqual(
    dayMapBounds([
      { ...basePin, id: "a", title: "A", address: "1 Main St", lat: 39.4, lon: -87.5 },
      { ...basePin, id: "b", title: "B", address: "2 Main St", lat: 39.5, lon: -87.3 },
    ]),
    { minLat: 39.4, maxLat: 39.5, minLon: -87.5, maxLon: -87.3 }
  );
});


test("retains recorded assignments and status and groups jobs that share a site", () => {
  const site = { latitude: 39.4665, longitude: -87.413, siteAddress: "Main St" };
  const pins = buildDayMapPins([
    jobItem({ id: "job-a", ...site, status: "on_site", assignee: "Alex, Sam", href: "/field?job=a" }),
    jobItem({ id: "job-b", ...site, status: "traveling", assignee: "Morgan" }),
    jobItem({ id: "job-c", ...site, longitude: -87.4 }),
  ]);
  assert.equal(pins[0].assignee, "Alex, Sam");
  assert.equal(pins[0].status, "on_site");
  assert.equal(pins[0].href, "/field?job=a");
  assert.deepEqual(groupDayMapPins(pins).map((group) => group.map((pin) => pin.id)), [
    ["job-a", "job-b"],
    ["job-c"],
  ]);
});

test("buildDayMapPins maps blank or whitespace assignees to null and trims addresses", () => {
  const pins = buildDayMapPins([
    jobItem({ id: "job-blank", assignee: "   ", siteAddress: "  4050 S State Road 63, Terre Haute, IN 47802  ", latitude: 39.4665, longitude: -87.413 }),
    jobItem({ id: "job-empty", assignee: "", siteAddress: "1 Main St", latitude: 39.5, longitude: -87.4 }),
  ]);
  assert.equal(pins[0].assignee, null);
  assert.equal(pins[0].address, "4050 S State Road 63, Terre Haute, IN 47802");
  assert.equal(pins[1].assignee, null);
});

test("buildDayMapPins passes the recorded status through unchanged", () => {
  const pins = buildDayMapPins([
    jobItem({ id: "job-status", status: "on_site", assignee: "Alex", siteAddress: "1 Main St", latitude: 39.5, longitude: -87.4 }),
  ]);
  assert.equal(pins[0].status, "on_site");
});

test("dayMapIdentityKey ignores assignee and status changes but moves with coordinates", () => {
  const pin = { ...basePin, id: "a", title: "A", address: "1 Main St", lat: 39.4, lon: -87.5, assignee: "Alex", status: "scheduled" };
  const detailOnly = { ...pin, assignee: "Morgan", status: "on_site" };
  const moved = { ...pin, lat: 39.41 };
  assert.equal(dayMapIdentityKey([pin]), dayMapIdentityKey([detailOnly]));
  assert.notEqual(dayMapIdentityKey([pin]), dayMapIdentityKey([moved]));
});

test("formatDayMapPinRow falls back to Unassigned and composes the time and status line", () => {
  const pin = { ...basePin, id: "a", title: "Roof", address: "1 Main St", lat: 39.4, lon: -87.5, assignee: null, status: "scheduled" };
  assert.deepEqual(formatDayMapPinRow(pin, "9:00 AM", "Scheduled"), {
    title: "Roof",
    address: "1 Main St",
    meta: "9:00 AM · Scheduled",
    assignee: "Unassigned",
  });
  assert.equal(formatDayMapPinRow({ ...pin, assignee: "Alex" }, "9:00 AM", "Scheduled").assignee, "Alex");
});

test("tile failure tracker reports failures after an earlier successful load", () => {
  let tracker = createTileFailureTracker();
  assert.equal(tileFailureNoticeVisible(tracker), false);
  // One tile loads fine.
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "https://tile/a.png" });
  tracker = trackTileEvent(tracker, { type: "tileload", key: "https://tile/a.png" });
  assert.equal(tileFailureNoticeVisible(tracker), false);
  // A later tile fails with nothing else in flight: the notice must show.
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "https://tile/b.png" });
  tracker = trackTileEvent(tracker, { type: "tileerror", key: "https://tile/b.png" });
  assert.equal(tileFailureNoticeVisible(tracker), true);
});

test("tile failure tracker waits for the current batch and clears when tiles recover", () => {
  let tracker = createTileFailureTracker();
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "https://tile/a.png" });
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "https://tile/b.png" });
  tracker = trackTileEvent(tracker, { type: "tileerror", key: "https://tile/a.png" });
  // One tile still loading: the batch has not settled, so no notice yet.
  assert.equal(tileFailureNoticeVisible(tracker), false);
  tracker = trackTileEvent(tracker, { type: "tileload", key: "https://tile/b.png" });
  assert.equal(tileFailureNoticeVisible(tracker), true);
  // The failed tile recovers on a later load: the notice clears.
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "https://tile/a.png" });
  tracker = trackTileEvent(tracker, { type: "tileload", key: "https://tile/a.png" });
  assert.equal(tileFailureNoticeVisible(tracker), false);
});

test("tile failure tracker reports a batch that all fails before any load", () => {
  let tracker = createTileFailureTracker();
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "https://tile/a.png" });
  tracker = trackTileEvent(tracker, { type: "tileerror", key: "https://tile/a.png" });
  assert.equal(tileFailureNoticeVisible(tracker), true);
});

test("tileRequestKey identifies a tile by coordinates, stable across a src rewrite", () => {
  assert.equal(tileRequestKey({ x: 3, y: 5, z: 12 }), "12/3/5");
  assert.notEqual(tileRequestKey({ x: 3, y: 5, z: 12 }), tileRequestKey({ x: 4, y: 5, z: 12 }));
});

test("tile failure tracker drops aborted requests without recording a failure", () => {
  let tracker = createTileFailureTracker();
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "12/3/5" });
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "12/4/5" });
  // A zoom aborts the first tile; it never loads or errors.
  tracker = trackTileEvent(tracker, { type: "tileabort", key: "12/3/5" });
  assert.equal(tileFailureNoticeVisible(tracker), false);
  // The remaining tile fails: the batch settles with a failure outstanding.
  tracker = trackTileEvent(tracker, { type: "tileerror", key: "12/4/5" });
  assert.equal(tileFailureNoticeVisible(tracker), true);
});

test("tile failure tracker does not treat an abort as a failure on its own", () => {
  let tracker = createTileFailureTracker();
  tracker = trackTileEvent(tracker, { type: "tileloadstart", key: "12/3/5" });
  tracker = trackTileEvent(tracker, { type: "tileabort", key: "12/3/5" });
  assert.deepEqual(tracker, { loading: [], failed: [] });
  assert.equal(tileFailureNoticeVisible(tracker), false);
});
