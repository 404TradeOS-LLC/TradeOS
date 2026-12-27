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
 * Round 3 deliberately does NOT extend this allowlist: a write
 * response finishes before its request transaction commits, so a
 * redirected read on another pool could miss the new row
 * (read-after-write). New paths stay on the shared pool until
 * commit-before-response ordering exists.
 *
 * One post-round-3 addition (2026-12-27 audit): S102 (#1604, merged
 * after round 3) added the due-billing-milestones queue read to
 * Today's fan-out, but its path was never allowlisted, so that one
 * queue transaction always queued on the shared pool alone — behind
 * the third of fan-out traffic that also lands there and the hero
 * project read — while every sibling queue list (proposals,
 * estimates, invoices) cycles three-wide. It is the same queue-list
 * class as those siblings (read-only visibility list, never a
 * redirect target after a write; the bill/mark-due/waive writes are
 * distinct POST paths and stay on the shared pool), so it joins the
 * allowlist. The read-after-write exclusions above (projects,
 * assigned-job-tasks, onboarding state, hero project) are unchanged.
 */
const FANOUT_GET_PATHS = new Set([
  "/api/v1/settings",
  "/api/v1/jobs",
  "/api/v1/jobs/dispatch-summary",
  "/api/v1/schedule/conflicts",
  "/api/v1/projects/tasks",
  "/api/v1/proposals",
  "/api/v1/estimates",
  "/api/v1/invoices",
  "/api/v1/billing-milestones/due",
  "/api/v1/athena/approvals",
]);

export function isFanoutGet(method: string, originalUrl: string): boolean {
  if (method !== "GET") return false;
  const path = originalUrl.split("?")[0];
  return FANOUT_GET_PATHS.has(path);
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
