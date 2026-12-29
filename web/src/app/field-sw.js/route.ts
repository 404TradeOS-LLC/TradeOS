import { isFieldOfflineQueueEnabled } from "@/lib/field-offline-config";
import {
  FIELD_SERVICE_WORKER_SCOPE,
  buildFieldServiceWorkerKillSwitchSource,
  buildFieldServiceWorkerSource,
} from "@/lib/field-service-worker";

/**
 * Field shell service worker script (dark offline foundation).
 *
 * Gate on (FIELD_OFFLINE_QUEUE_ENABLED outside production): the shell
 * worker. Gate off — including every production request — a kill
 * switch that clears shell caches and unregisters, so disabling the
 * gate retires workers devices picked up while it was on instead of
 * leaving them stranded. Nothing tenant-specific is in either script.
 */
export function GET() {
  const source = isFieldOfflineQueueEnabled()
    ? buildFieldServiceWorkerSource()
    : buildFieldServiceWorkerKillSwitchSource();
  return new Response(source, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      // The script itself must revalidate so gate flips and worker
      // updates reach devices promptly.
      "Cache-Control": "no-cache, no-store, must-revalidate",
      // The worker may only ever control the field workspace.
      "Service-Worker-Allowed": FIELD_SERVICE_WORKER_SCOPE,
    },
  });
}
