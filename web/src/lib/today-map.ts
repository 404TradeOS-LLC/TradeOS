import type { TodayWorkItem } from "./today-model.ts";

/** One pin on the Day timeline map: a scheduled job at a geocoded site. */
export interface DayMapPin {
  id: string;
  title: string;
  address: string;
  lat: number;
  lon: number;
  start: string;
  assignee: string | null;
  status: string;
  href: string;
}

/**
 * A day rarely holds more than a handful of scheduled jobs, and each pin
 * costs a geocode lookup at load time. Ten bounds the lookups and keeps
 * the map readable; the timeline below it still lists every job.
 */
export const MAX_DAY_MAP_PINS = 10;

/**
 * Derives map pins from Today work items. Only scheduled jobs with a site
 * address and finite coordinates qualify — tasks have no site, visits
 * carry no address in this contract, and a failed geocode simply drops
 * that pin instead of breaking the timeline.
 */
export function buildDayMapPins(work: TodayWorkItem[]): DayMapPin[] {
  const pins: DayMapPin[] = [];
  const seen = new Set<string>();
  for (const item of work) {
    if (pins.length >= MAX_DAY_MAP_PINS) break;
    if (item.kind !== "job" || seen.has(item.id)) continue;
    if (!item.start || !Number.isFinite(Date.parse(item.start))) continue;
    if (typeof item.siteAddress !== "string" || item.siteAddress.trim().length === 0) continue;
    if (typeof item.latitude !== "number" || typeof item.longitude !== "number") continue;
    if (Math.abs(item.latitude) > 90 || Math.abs(item.longitude) > 180 || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) continue;
    seen.add(item.id);
    pins.push({
      id: item.id,
      title: item.title,
      address: item.siteAddress.trim(),
      lat: item.latitude,
      lon: item.longitude,
      start: item.start,
      assignee: item.assignee?.trim() || null,
      status: item.status,
      href: item.href,
    });
  }
  return pins;
}

/** Group jobs sharing geocoded coordinates so their markers do not cover one another. */
export function groupDayMapPins(pins: DayMapPin[]): DayMapPin[][] {
  const groups = new Map<string, DayMapPin[]>();
  for (const pin of pins) {
    const key = `${pin.lat},${pin.lon}`;
    const group = groups.get(key);
    if (group) group.push(pin);
    else groups.set(key, [pin]);
  }
  return [...groups.values()];
}

/** Bounding box of the pins, for fitting the map viewport. Null when empty. */
export function dayMapBounds(pins: DayMapPin[]): {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
} | null {
  if (pins.length === 0) return null;
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const pin of pins) {
    minLat = Math.min(minLat, pin.lat);
    maxLat = Math.max(maxLat, pin.lat);
    minLon = Math.min(minLon, pin.lon);
    maxLon = Math.max(maxLon, pin.lon);
  }
  return { minLat, maxLat, minLon, maxLon };
}

/**
 * Identity of the map itself: pin coordinates only. Assignee or status
 * changes must not recreate the map or reset the user's viewport, so the
 * map effect keys on this while popup contents refresh separately.
 */
export function dayMapIdentityKey(pins: DayMapPin[]): string {
  return JSON.stringify(pins.map((pin) => [pin.lat, pin.lon]));
}

/** Display lines for one pin row, shared by the marker popup and the list below the map. */
export interface DayMapPinRow {
  title: string;
  address: string;
  /** "{time} · {status label}". */
  meta: string;
  /** The recorded assignee, or "Unassigned" when none is recorded. */
  assignee: string;
}

export function formatDayMapPinRow(pin: DayMapPin, timeLabel: string, statusLabel: string): DayMapPinRow {
  return {
    title: pin.title,
    address: pin.address,
    meta: `${timeLabel} · ${statusLabel}`,
    assignee: pin.assignee || "Unassigned",
  };
}

/** One basemap tile event, keyed by the tile's coordinates. */
export type TileLoadEvent =
  | { type: "tileloadstart"; key: string }
  | { type: "tileload"; key: string }
  | { type: "tileerror"; key: string }
  | { type: "tileabort"; key: string };

/**
 * Stable identity for one requested tile. Leaflet rewrites a tile's `src`
 * before emitting `tileabort`, so the source URL cannot identify an aborted
 * request — the tile coordinates are stable across its whole lifetime.
 */
export function tileRequestKey(coords: { x: number; y: number; z: number }): string {
  return `${coords.z}/${coords.x}/${coords.y}`;
}

/**
 * Which tiles are still loading and which have failed and not recovered.
 * The basemap notice must reflect the current requests, not a lifetime
 * success flag: a batch that all fails after an earlier success still
 * discloses the failure, and a recovered tile clears it.
 */
export interface TileFailureTracker {
  loading: readonly string[];
  failed: readonly string[];
}

export function createTileFailureTracker(): TileFailureTracker {
  return { loading: [], failed: [] };
}

export function trackTileEvent(tracker: TileFailureTracker, event: TileLoadEvent): TileFailureTracker {
  switch (event.type) {
    case "tileloadstart":
      return tracker.loading.includes(event.key)
        ? tracker
        : { ...tracker, loading: [...tracker.loading, event.key] };
    case "tileload":
      return {
        loading: tracker.loading.filter((key) => key !== event.key),
        failed: tracker.failed.filter((key) => key !== event.key),
      };
    case "tileerror":
      return {
        loading: tracker.loading.filter((key) => key !== event.key),
        failed: tracker.failed.includes(event.key) ? tracker.failed : [...tracker.failed, event.key],
      };
    case "tileabort":
      // The tile is no longer wanted, not failed: drop it from the pending
      // set so a later failed batch can still settle and show the notice.
      return {
        ...tracker,
        loading: tracker.loading.filter((key) => key !== event.key),
      };
  }
}

/** The "Basemap unavailable" notice shows only once the current requests have settled with failures outstanding. */
export function tileFailureNoticeVisible(tracker: TileFailureTracker): boolean {
  return tracker.loading.length === 0 && tracker.failed.length > 0;
}
