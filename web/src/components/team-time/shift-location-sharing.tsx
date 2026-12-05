"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { teamTimeRequest } from "@/lib/team-time-api";

const LOCATION_REFRESH_MS = 60_000;

function rememberStop(key: string, shareId: string) {
  try { sessionStorage.setItem(key, shareId); } catch { /* Keep the in-memory retry. */ }
}

function forgetStop(key: string, shareId: string) {
  try {
    if (sessionStorage.getItem(key) === shareId) sessionStorage.removeItem(key);
  } catch { /* Storage may be blocked. */ }
}

export function ShiftLocationSharing({ orgId, shiftId }: { orgId: string; shiftId: string }) {
  const currentShare = useRef<string | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const [pendingStop, setPendingStop] = useState<string | null>(null);
  const pendingStopId = useRef<string | null>(null);
  const stopKey = `team-time-stop:${orgId}:${shiftId}`;
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const pointRequest = useRef<Promise<unknown> | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let current = true;
    pendingStopId.current = null;
    try { pendingStopId.current = sessionStorage.getItem(stopKey); } catch { /* Storage may be blocked. */ }
    queueMicrotask(() => { if (current) setPendingStop(pendingStopId.current); });
    return () => {
      current = false;
      const shareId = currentShare.current ?? pendingStopId.current;
      currentShare.current = null;
      window.clearTimeout(timer.current);
      if (!shareId) return;
      rememberStop(stopKey, shareId);
      void teamTimeRequest("location_stop", { orgId, shiftId, shareId }).then(() =>
        forgetStop(stopKey, shareId)
      ).catch(() => undefined);
    };
  }, [orgId, shiftId, stopKey]);

  async function stop(shareId: string) {
    currentShare.current = null;
    window.clearTimeout(timer.current);
    setShare(null);
    pendingStopId.current = shareId;
    setPendingStop(shareId);
    rememberStop(stopKey, shareId);
    await teamTimeRequest("location_stop", { orgId, shiftId, shareId });
    forgetStop(stopKey, shareId);
    pendingStopId.current = null;
    setPendingStop(null);
  }

  async function sendPoint(shareId: string, first = false) {
    if (currentShare.current !== shareId) return;
    if (!first && document.visibilityState !== "visible") return;
    if (!first && pointRequest.current) return;

    let attemptedStart = false;
    const pending = new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { maximumAge: 0, timeout: 12_000, enableHighAccuracy: true });
    }).then(async ({ coords }) => {
      if (currentShare.current !== shareId) return;
      if (document.visibilityState !== "visible") {
        if (first) throw new Error("Location sharing needs a foreground page.");
        return;
      }
      attemptedStart = first;
      await teamTimeRequest(first ? "location_start" : "location_update", {
        orgId, shiftId, shareId, latitude: coords.latitude, longitude: coords.longitude, accuracyMeters: coords.accuracy,
      });
      if (currentShare.current === shareId) setNotice("Location updated. Keep My day open to continue sharing.");
    });
    pointRequest.current = pending;
    try {
      await pending;
    } catch (error) {
      if (currentShare.current !== shareId) return;
      if (first) {
        // A failed response may follow a successful server write.
        if (attemptedStart) {
          await stop(shareId).catch(() => undefined);
        } else {
          currentShare.current = null;
          setShare(null);
        }
      }
      const denied = typeof error === "object" && error !== null && "code" in error && error.code === 1;
      setNotice(denied ? "Location permission was denied. Your shift is still running." : "Location update unavailable. Your shift is still running.");
    } finally {
      if (pointRequest.current === pending) pointRequest.current = null;
    }
  }

  function schedule(shareId: string) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      if (currentShare.current !== shareId) return;
      await sendPoint(shareId);
      if (currentShare.current === shareId) schedule(shareId);
    }, LOCATION_REFRESH_MS);
  }

  async function toggle() {
    setBusy(true);
    try {
      const shareId = pendingStopId.current ?? currentShare.current;
      if (shareId) {
        await stop(shareId);
        setNotice("Location sharing stopped.");
        return;
      }
      if (!navigator.geolocation) {
        setNotice("Location is unavailable on this device. Your shift is still running.");
        return;
      }
      const nextShareId = crypto.randomUUID();
      currentShare.current = nextShareId;
      setShare(nextShareId);
      setNotice("Getting your device location…");
      await sendPoint(nextShareId, true);
      if (currentShare.current === nextShareId) schedule(nextShareId);
    } catch {
      setNotice("This device stopped sending. The last point may remain visible until it expires or you clock out.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <h3 className="text-sm font-semibold">Crew location</h3>
      <p className="text-xs text-muted-foreground">
        Share with team supervisors during this shift. Updates require My day to stay open in the foreground.
      </p>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void toggle()}>
        {pendingStop ? "Retry stopping location" : share ? "Stop sharing location" : "Share my location"}
      </Button>
      {notice ? <p role="status" className="text-xs text-muted-foreground">{notice}</p> : null}
    </div>
  );
}
