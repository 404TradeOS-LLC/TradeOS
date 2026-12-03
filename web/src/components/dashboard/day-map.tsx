"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import { getStatusLabel } from "../../../../app/domain/contracts";
import { dayMapBounds, groupDayMapPins, type DayMapPin } from "@/lib/today-map";

/** Pins use the jobsite coordinates and the job's recorded status and assignments. */
export function DayMap({ pins, timeZone }: { pins: DayMapPin[]; timeZone: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [failedPinsKey, setFailedPinsKey] = useState<string | null>(null);
  const [tilesFailedKey, setTilesFailedKey] = useState<string | null>(null);
  // Content equality keeps the map viewport steady across Today’s normal refreshes.
  const pinsKey = JSON.stringify(pins);
  const groups = useMemo(() => groupDayMapPins(pins), [pins]);
  const loadFailed = failedPinsKey === pinsKey;
  const formatTime = useMemo(
    () => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }),
    [timeZone]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || groups.length === 0) return;
    let cancelled = false;
    let map: import("leaflet").Map | null = null;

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
        let tileLoaded = false;
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        })
          .on("tileload", () => {
            tileLoaded = true;
            if (!cancelled) setTilesFailedKey((key) => key === pinsKey ? null : key);
          })
          .on("tileerror", () => {
            if (!cancelled && !tileLoaded) setTilesFailedKey(pinsKey);
          })
          .addTo(map);

        for (const group of groups) {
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
          const popup = document.createElement("div");
          for (const pin of group) {
            const row = document.createElement("p");
            const title = document.createElement("strong");
            title.textContent = pin.title;
            row.append(title, document.createElement("br"),
              pin.address, document.createElement("br"),
              `${formatTime.format(new Date(pin.start))} · ${getStatusLabel(pin.status)}`,
              document.createElement("br"), pin.assignee || "Unassigned");
            popup.append(row);
          }
          marker.bindPopup(popup).addTo(map);
        }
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
        setFailedPinsKey(pinsKey);
      });

    return () => {
      cancelled = true;
      map?.remove();
    };
    // Pin content is captured above. A refresh with equivalent pins must not reset the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinsKey, formatTime]);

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
        {pins.map((pin) => (
          <li key={pin.id}>
            <Link href={pin.href} className="block min-h-11 break-words py-2 text-xs leading-relaxed">
              <span className="block font-semibold text-accent-foreground">{pin.title}</span>
              <span className="block">{pin.address}</span>
              <span className="block text-muted-foreground">
                {formatTime.format(new Date(pin.start))} · {getStatusLabel(pin.status)} · {pin.assignee || "Unassigned"}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
