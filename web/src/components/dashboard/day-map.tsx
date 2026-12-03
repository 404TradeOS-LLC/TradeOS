"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import { getStatusLabel } from "../../../../app/domain/contracts";
import {
  createTileFailureTracker,
  dayMapBounds,
  dayMapIdentityKey,
  formatDayMapPinRow,
  groupDayMapPins,
  tileFailureNoticeVisible,
  trackTileEvent,
  type DayMapPin,
  type TileFailureTracker,
} from "@/lib/today-map";

/** Pins use the jobsite coordinates and the job's recorded status and assignments. */
export function DayMap({ pins, timeZone }: { pins: DayMapPin[]; timeZone: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const markersRef = useRef<import("leaflet").Marker[]>([]);
  const [failedPinsKey, setFailedPinsKey] = useState<string | null>(null);
  const [tilesFailedKey, setTilesFailedKey] = useState<string | null>(null);
  // Content equality keeps the map viewport steady across Today’s normal refreshes.
  const pinsKey = JSON.stringify(pins);
  // The map itself is keyed on coordinates only: a refresh that changes just
  // assignee or status refreshes popup contents in place, never the viewport.
  const coordsKey = dayMapIdentityKey(pins);
  const groups = useMemo(() => groupDayMapPins(pins), [pins]);
  // Tile handlers close over the map effect, which runs only on coordinate
  // changes, so they read the current content key through a ref.
  const pinsKeyRef = useRef(pinsKey);
  useEffect(() => {
    pinsKeyRef.current = pinsKey;
  });
  const loadFailed = failedPinsKey === pinsKey;
  const formatTime = useMemo(
    () => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }),
    [timeZone]
  );

  // Create the map, tiles, and markers when the coordinates change, and fit
  // the viewport once for the new geometry.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || groups.length === 0) return;
    let cancelled = false;
    let map: import("leaflet").Map | null = null;
    let tracker: TileFailureTracker = createTileFailureTracker();

    void import("leaflet")
      .then((L) => {
        if (cancelled) return;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        map = L.map(container, {
          scrollWheelZoom: false,
          zoomAnimation: !reducedMotion,
          fadeAnimation: !reducedMotion,
          attributionControl: true,
        });
        mapRef.current = map;
        // Narrowed once: the marker callback below is a closure, where the
        // outer `let` reads as `Map | null` again.
        const leafletMap = map;
        const syncTilesFailed = () => {
          const key = pinsKeyRef.current;
          if (tileFailureNoticeVisible(tracker)) setTilesFailedKey(key);
          else setTilesFailedKey((current) => (current === key ? null : current));
        };
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        })
          .on("tileloadstart", (event) => {
            tracker = trackTileEvent(tracker, { type: "tileloadstart", key: event.tile.src });
          })
          .on("tileload", (event) => {
            tracker = trackTileEvent(tracker, { type: "tileload", key: event.tile.src });
            if (!cancelled) syncTilesFailed();
          })
          .on("tileerror", (event) => {
            tracker = trackTileEvent(tracker, { type: "tileerror", key: event.tile.src });
            if (!cancelled) syncTilesFailed();
          })
          .addTo(map);

        markersRef.current = groups.map((group) => {
          const [site] = group;
          const markerLabel = group.map((pin) => pin.title).join(", ");
          const marker = L.marker([site.lat, site.lon], {
            icon: L.divIcon({
              className: "day-map-pin",
              html: `<span>${group.length > 1 ? group.length : ""}</span>`,
              iconSize: [22, 22],
              iconAnchor: [11, 11],
            }),
            title: markerLabel,
            alt: markerLabel,
          });
          marker.bindPopup(buildDayMapPopup(group, formatTime)).addTo(leafletMap);
          return marker;
        });
        const bounds = dayMapBounds(pins);
        if (bounds && groups.length === 1) {
          map.setView([bounds.minLat, bounds.minLon], 13);
        } else if (bounds) {
          map.fitBounds([[bounds.minLat, bounds.minLon], [bounds.maxLat, bounds.maxLon]], { padding: [24, 24], maxZoom: 16 });
        }
      })
      .catch(() => {
        if (cancelled) return;
        map?.remove();
        map = null;
        setFailedPinsKey(pinsKeyRef.current);
      });

    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
      markersRef.current = [];
    };
    // Pin content is captured above. A refresh with equivalent pins must not reset the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordsKey]);

  // Refresh popup contents in place when job details change. Marker order
  // follows the coordinate groups, so a detail-only refresh keeps the same
  // markers and the viewport is untouched.
  useEffect(() => {
    if (!mapRef.current || markersRef.current.length !== groups.length) return;
    groups.forEach((group, index) => {
      markersRef.current[index].setPopupContent(buildDayMapPopup(group, formatTime));
    });
  }, [pinsKey, formatTime, groups]);

  if (!pins.length) return null;
  return (
    <section aria-label="Jobsites and crew assignments" className="border-b border-border">
      <div className="px-4 py-3">
        <h3 className="text-sm font-semibold">Jobsites &amp; crew assignments</h3>
        <p className="mt-1 text-xs text-muted-foreground">Pins mark scheduled jobsites. Crew details come from job assignments.</p>
      </div>
      {!loadFailed ? (
        <div ref={containerRef} className="today-day-map" role="region" aria-label="Map of today’s scheduled jobsites" />
      ) : null}
      {loadFailed || tilesFailedKey === pinsKey ? (
        <p role="status" className="px-4 pt-3 text-xs text-muted-foreground">Basemap unavailable. Jobsite details are below.</p>
      ) : null}
      <ul className="max-h-44 overflow-auto divide-y divide-border px-4 py-1">
        {pins.map((pin) => {
          const row = formatDayMapPinRow(pin, formatTime.format(new Date(pin.start)), getStatusLabel(pin.status));
          return (
            <li key={pin.id}>
              <Link href={pin.href} className="block min-h-11 break-words py-2 text-xs leading-relaxed">
                <span className="block font-semibold text-accent-foreground">{row.title}</span>
                <span className="block">{row.address}</span>
                <span className="block text-muted-foreground">
                  {row.meta} · {row.assignee}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function buildDayMapPopup(group: DayMapPin[], formatTime: Intl.DateTimeFormat): HTMLDivElement {
  const popup = document.createElement("div");
  for (const pin of group) {
    const row = formatDayMapPinRow(pin, formatTime.format(new Date(pin.start)), getStatusLabel(pin.status));
    const paragraph = document.createElement("p");
    const title = document.createElement("strong");
    title.textContent = row.title;
    paragraph.append(
      title,
      document.createElement("br"),
      row.address,
      document.createElement("br"),
      row.meta,
      document.createElement("br"),
      row.assignee
    );
    popup.append(paragraph);
  }
  return popup;
}
