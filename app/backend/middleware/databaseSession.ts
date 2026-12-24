import { NextFunction, Response } from "express";
import { basePrisma, nextFanoutPoolClient } from "../../db/client";
import { runWithDatabaseSession } from "../../db/requestSession";
import { AuthedRequest } from "./auth";
import { ApiError } from "./errorHandler";

/**
 * S094 read fan-out allowlist: the authenticated GETs one Today load
 * fires in parallel (plus the same queue lists other surfaces reuse).
 * These round-robin between the shared pool and the dedicated fan-out
 * pools (see getFanoutClient / getSecondFanoutClient) so the burst's
 * request-scoped RLS transactions run three-wide instead of queueing
 * on the shared pool's sole connection. GET-only: every write, and
 * every other read, stays on the shared pool exactly as before. The
 * transaction itself is identical on any pool — same session
 * variables, same forced RLS, same rollback-on-error-response rule.
 * (GET /settings can lazily adopt a brand profile; that write is
 * conditional per field — it only fills still-null fields — so running
 * beside a settings PATCH on another pool cannot overwrite a save.)
 *
 * Round 3 (retained run 51603340965) adds the remaining Today GETs
 * that were still queueing on the shared pool alone, each verified
 * read-only in its handler: the first-run gate's project count
 * (GET /projects, a findMany) and onboarding state (GET
 * /onboarding/state, a findUnique), the field presentation's assigned
 * tasks (GET /projects/assigned-job-tasks, a service list read), and
 * the hero-photo project read chained off the schedule
 * (GET /projects/<id>, a findFirst with includes — the single-segment
 * pattern below also covers the read-only /projects/tasks,
 * /projects/assigned-job-tasks, and /projects/site-visits lists, and
 * deliberately does not match any nested project sub-resource).
 */
const FANOUT_GET_PATHS = new Set([
  "/api/v1/settings",
  "/api/v1/jobs",
  "/api/v1/jobs/dispatch-summary",
  "/api/v1/schedule/conflicts",
  "/api/v1/projects",
  "/api/v1/projects/tasks",
  "/api/v1/projects/assigned-job-tasks",
  "/api/v1/onboarding/state",
  "/api/v1/proposals",
  "/api/v1/estimates",
  "/api/v1/invoices",
  "/api/v1/athena/approvals",
]);

const FANOUT_PROJECT_DETAIL_PATH = /^\/api\/v1\/projects\/[^/]+$/;

export function isFanoutGet(method: string, originalUrl: string): boolean {
  if (method !== "GET") return false;
  const path = originalUrl.split("?")[0];
  return FANOUT_GET_PATHS.has(path) || FANOUT_PROJECT_DETAIL_PATH.test(path);
}

export function databaseSession(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(new ApiError(500, "Authenticated database session context is missing"));
    return;
  }

  const client = isFanoutGet(req.method, req.originalUrl ?? req.url ?? "")
    ? nextFanoutPoolClient()
    : basePrisma;
  void runWithDatabaseSession(client, req.auth, () => waitForResponse(res, next)).catch((error) => {
    if (!res.headersSent && !res.destroyed) next(error);
  });
}

function waitForResponse(res: Response, next: NextFunction): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (res.statusCode >= 400) {
        settle(() => reject(new Error("Request returned an error response; rolling back database transaction")));
        return;
      }
      settle(resolve);
    };
    const close = () => {
      if (res.writableFinished) {
        finish();
        return;
      }
      settle(() => reject(new Error("Request closed before response completed; rolling back database transaction")));
    };
    const fail = (error: Error) => settle(() => reject(error));
    const settle = (complete: () => void) => {
      if (settled) return;
      settled = true;
      res.off("finish", finish);
      res.off("close", finish);
      res.off("error", fail);
      complete();
    };

    res.once("finish", finish);
    res.once("close", close);
    res.once("error", fail);

    try {
      next();
    } catch (error) {
      settle(() => reject(error));
    }
  });
}
