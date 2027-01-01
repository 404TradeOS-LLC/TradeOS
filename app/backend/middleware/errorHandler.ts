import { NextFunction, Request, Response } from "express";
import { Prisma } from "../../generated/prisma/client";
import { ZodError } from "zod";
import { logError } from "../logging";
import { EmailOutboxSealingError } from "../../modules/email/outbox";

export class ApiError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
}

interface MappedPrismaError {
  statusCode: number;
  message: string;
  details?: unknown;
}

type RequestWithContext = Request & {
  auth?: { orgId?: string; role?: string };
  orgId?: string;
  route?: { path?: string };
};

function logServerError(err: unknown, req: Request, requestId: string | undefined, statusCode: number): void {
  const request = req as RequestWithContext;
  const routePath = request.route?.path;
  const route = routePath
    ? `${req.baseUrl ?? ""}${routePath === "/" ? "" : routePath}` || req.path
    : req.path ?? req.originalUrl;
  const error = err instanceof Error
    ? { name: err.name, message: err.message, stack: err.stack }
    : String(err);

  logError("request.failed", {
    requestId,
    operation: `${req.method} ${route}`,
    method: req.method,
    route,
    path: req.path ?? req.originalUrl,
    orgId: request.orgId ?? request.auth?.orgId,
    role: request.auth?.role,
    statusCode,
    errorClass: err instanceof Error ? err.name : typeof err,
    error,
  });
}

// Maps the handful of Prisma error codes that represent an invalid client
// request (not a server bug) to clean 4xx responses. Every module previously
// let these bubble to the generic 500 below — e.g. deleting a supplier or
// material with price-update/audit history (P2003, RESTRICT foreign keys)
// or violating a unique constraint (P2002). Codes not handled here
// (transaction conflicts, etc.) still fall through to the generic 500,
// since guessing at the right status for codes this app hasn't actually
// hit yet is worse than just logging them.
function mapPrismaKnownRequestError(err: Prisma.PrismaClientKnownRequestError): MappedPrismaError | undefined {
  switch (err.code) {
    case "P2002":
      return {
        statusCode: 409,
        message: "A record with this value already exists",
        details: err.meta,
      };
    case "P2003":
      return {
        statusCode: 409,
        message: "This operation is blocked by a related record (foreign key constraint)",
        details: err.meta,
      };
    case "P2025":
      return {
        statusCode: 404,
        message: "Record not found",
        details: err.meta,
      };
    default:
      return undefined;
  }
}

// Centralized error handler. Keeps controllers free of repetitive try/catch
// boilerplate — controllers can throw ApiError or let Zod/Prisma errors bubble up.
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;

  if (err instanceof ApiError) {
    if (err.statusCode >= 500) logServerError(err, req, requestId, err.statusCode);
    res.status(err.statusCode).json({
      error: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
      ...(requestId ? { requestId } : {}),
    });
    return;
  }
  if (err instanceof EmailOutboxSealingError) {
    // Fail-closed by design (S074): no link is issued without a durable
    // sealed delivery record. Surface the missing configuration as an
    // actionable 503 instead of an opaque 500 (Render staging Dec 29:
    // EMAIL_OUTBOX_SEALING_KEY absent, portal link creation 500ed).
    logServerError(err, req, requestId, 503);
    res.status(503).json({
      error: "Email delivery is not configured on this environment (EMAIL_OUTBOX_SEALING_KEY missing or invalid); nothing was issued or sent",
      ...(requestId ? { requestId } : {}),
    });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: "Validation failed", details: err.issues, ...(requestId ? { requestId } : {}) });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const mapped = mapPrismaKnownRequestError(err);
    if (mapped) {
      res.status(mapped.statusCode).json({
        error: mapped.message,
        ...(mapped.details ? { details: mapped.details } : {}),
        ...(requestId ? { requestId } : {}),
      });
      return;
    }
  }

  logServerError(err, req, requestId, 500);

  res.status(500).json({ error: "Internal server error", ...(requestId ? { requestId } : {}) });
}
