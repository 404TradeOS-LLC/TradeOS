"use client";

// Crew GPS lives in Team & Time (moved off Today in the Dec 27
// simplification): crew location is crew management, not a Today block.
// Rendered for supervisors only, behind the team-time flag.

import { useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import { Button } from "@/components/ui/button";
import { teamTimeRequest } from "@/lib/team-time-api";
import {
  CREW_GPS_RECENT_MS,
  CREW_GPS_STALE_MS,
  isRecentCrewPoint,
  isStaleCrewPoint,
  parseServerNow,
  serverNowEstimate,
  type ServerTimeReference,
} from "@/lib/crew-gps-clock";

type CrewLocation = {
  shiftId: string;
  name: string;
  job: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  seenAt: string;
};

export function CrewGpsPanel({ orgId, timeZone }: { orgId: string; timeZone: string }) {
  const [receivedLocations, setLocations] = useState<CrewLocation[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [displayAt, setDisplayAt] = useState(0);
  const [showMap, setShowMap] = useState(false);
  const [map, setMap] = useState<import("leaflet").Map | null>(null);
  const [mapError, setMapError] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const fitted = useRef<import("leaflet").Map | null>(null);
  // `seenAt` is stamped by the Edge server, so `displayAt` tracks the
  // server's clock, advanced with the monotonic local clock — never the
  // viewer wall clock, which may be minutes off. A null estimate means the
  // device slept since the reference was anchored (or the response is too
  // stale to trust); `displayAt` then becomes Infinity so no cached point
  // renders as recent until a fresh response re-anchors the clock.
  const serverTimeRef = useRef<ServerTimeReference | null>(null);

  const locations = useMemo(() => receivedLocations.filter(
    (point) => isRecentCrewPoint(displayAt, point.seenAt)
  ), [displayAt, receivedLocations]);

  useEffect(() => {
    let current = true;
    let pending = false;
    async function refresh() {
      setDisplayAt(serverNowEstimate(serverTimeRef.current, performance.now(), Date.now()) ?? Number.POSITIVE_INFINITY);
      if (!pending && document.visibilityState === "visible") {
        pending = true;
        // Anchor the server-time reference at request-send time: `serverNow`
        // is stamped when the server builds the response, so the send-time
        // anchor can only overstate a point's age across a slow response.
        const sentPerfMs = performance.now();
        const sentWallMs = Date.now();
        try {
          const data = await teamTimeRequest<{ locations: CrewLocation[]; truncated?: boolean; serverNow?: string }>("location_list", { orgId });
          if (!current) return;
          serverTimeRef.current = {
            serverNowMs: parseServerNow(data.serverNow, Date.now()),
            sentPerfMs,
            sentWallMs,
          };
          setLocations(data.locations);
          setTruncated(data.truncated === true);
          setDisplayAt(serverNowEstimate(serverTimeRef.current, performance.now(), Date.now()) ?? Number.POSITIVE_INFINITY);
          setStatus("ready");
        } catch {
          if (!current) return;
          setLocations([]);
          setTruncated(false);
          setStatus("unavailable");
        } finally {
          pending = false;
        }
      }
    }
    const refreshVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const poll = window.setInterval(refreshVisible, 30_000);
    document.addEventListener("visibilitychange", refreshVisible);
    void refresh();
    return () => {
      current = false;
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [orgId]);

  useEffect(() => {
    const next = Math.min(...receivedLocations.flatMap(({ seenAt }) => {
      const seen = Date.parse(seenAt);
      return [seen + CREW_GPS_STALE_MS, seen + CREW_GPS_RECENT_MS].filter((at) => at > displayAt);
    }));
    if (!Number.isFinite(next)) return;
    const estimate = serverNowEstimate(serverTimeRef.current, performance.now(), Date.now());
    if (estimate === null) {
      setDisplayAt(Number.POSITIVE_INFINITY);
      return;
    }
    const clock = window.setTimeout(
      () => setDisplayAt(serverNowEstimate(serverTimeRef.current, performance.now(), Date.now()) ?? Number.POSITIVE_INFINITY),
      Math.max(0, next - estimate),
    );
    return () => window.clearTimeout(clock);
  }, [displayAt, receivedLocations]);

  useEffect(() => {
    if (!showMap || !container.current) return;
    const element = container.current;
    let current = true;
    let leafletMap: import("leaflet").Map | undefined;
    void import("leaflet").then((L) => {
      if (!current) return;
      leafletMap = L.map(element, { scrollWheelZoom: false, zoomAnimation: false });
      const failedTiles = new Set<HTMLElement>();
      const clearTileError = ({ tile }: import("leaflet").TileEvent) => {
        if (failedTiles.delete(tile) && current) setMapError(failedTiles.size > 0);
      };
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).on("tileerror", ({ tile }: import("leaflet").TileErrorEvent) => {
        failedTiles.add(tile);
        if (current) setMapError(true);
      }).on("tileload", clearTileError).on("tileunload", clearTileError).addTo(leafletMap);
      setMap(leafletMap);
    }).catch(() => { if (current) setMapError(true); });
    return () => { current = false; leafletMap?.remove(); };
  }, [showMap]);

  useEffect(() => {
    if (!showMap || !map || !locations.length) return;
    let current = true;
    let layer: import("leaflet").LayerGroup | undefined;
    void import("leaflet").then((L) => {
      if (!current) return;
      layer = L.layerGroup().addTo(map);
      const points: import("leaflet").LatLngTuple[] = [];
      for (const point of locations) {
        const popup = document.createElement("div");
        popup.textContent = `${point.name} · ${point.job} · ${new Date(point.seenAt).toLocaleTimeString([], { timeZone, hour: "numeric", minute: "2-digit" })}`;
        const position: import("leaflet").LatLngTuple = [point.latitude, point.longitude];
        const color = isStaleCrewPoint(displayAt, point.seenAt) ? "#b47831" : "#2563eb";
        L.marker(position, {
          title: point.name,
          icon: L.divIcon({
            className: "",
            html: `<span style="display:block;width:18px;height:18px;border:2px solid white;border-radius:50%;background:${color}"></span>`,
            iconSize: [18, 18],
            iconAnchor: [9, 9],
          }),
        }).bindPopup(popup).addTo(layer);
        points.push(position);
      }
      if (fitted.current !== map) {
        map.fitBounds(points, { maxZoom: 15, padding: [24, 24] });
        fitted.current = map;
      }
    }).catch(() => { if (current) setMapError(true); });
    return () => { current = false; layer?.remove(); };
  }, [displayAt, locations, map, showMap, timeZone]);

  return (
    <section aria-label="Crew GPS" className="space-y-2 rounded-xl border bg-card p-4">
      <h3 className="text-sm font-semibold">Crew GPS</h3>
      <p className="text-xs text-muted-foreground">Last received device positions from people sharing during an open shift.</p>
      {status === "loading" ? <p role="status" className="text-xs">Loading crew locations…</p> : null}
      {status === "unavailable" ? <p role="status" className="text-xs">Crew GPS is unavailable right now.</p> : null}
      {status === "ready" && !locations.length ? <p className="text-xs">No recent locations are being shared.</p> : null}
      {status === "ready" && truncated && locations.length > 0 ? <p className="text-xs">The crew location list was truncated.</p> : null}
      {locations.length > 0 ? (
        <>
          <Button type="button" size="sm" variant="outline" aria-expanded={showMap} onClick={() => {
            setMap(null);
            setMapError(false);
            setShowMap(!showMap);
          }}>{showMap ? "Hide crew map" : "Show crew map"}</Button>
          {!showMap ? <p className="text-xs text-muted-foreground">The basemap requests the viewed area from OpenStreetMap.</p> : null}
          <ul className="divide-y divide-border text-sm">
            {locations.map((point) => (
              <li key={point.shiftId} className="py-2">
                <p className="font-medium">{point.name} · {point.job}</p>
                <p className="text-xs text-muted-foreground">
                  {isStaleCrewPoint(displayAt, point.seenAt) ? "Stale · " : ""}
                  Last seen <time dateTime={point.seenAt}>{new Date(point.seenAt).toLocaleTimeString([], { timeZone, hour: "numeric", minute: "2-digit" })}</time>
                  {" · "} Accuracy about {Math.round(point.accuracyMeters)} m
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {showMap ? <div hidden={!locations.length}><div ref={container} className="relative z-0 h-[220px] overflow-hidden rounded-lg border border-border bg-muted [&_.leaflet-container]:h-full [&_.leaflet-container]:w-full" role="region" aria-label="Map of last reported crew locations" /></div> : null}
      {showMap && mapError ? <p role="status" className="text-xs">The map is unavailable. Crew details are listed above.</p> : null}
    </section>
  );
}
