"use client";

import { useEffect } from "react";
import {
  FIELD_SERVICE_WORKER_PATH,
  FIELD_SERVICE_WORKER_SCOPE,
} from "@/lib/field-service-worker";

/**
 * Registers the field shell service worker. Rendered only when the
 * dark offline gate is on outside production (resolved server-side
 * in the field page); with the gate off this never mounts and no
 * worker is ever registered. Registration failure (unsupported
 * browser, private mode) degrades to the shipped online behavior —
 * the outbox and banner do not depend on the worker.
 */
export function FieldServiceWorkerRegistration() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register(FIELD_SERVICE_WORKER_PATH, {
        scope: FIELD_SERVICE_WORKER_SCOPE,
        updateViaCache: "none",
      })
      .catch(() => {
        // Offline shell is an enhancement; a failed registration must
        // never break the field workspace.
      });
  }, []);

  return null;
}
