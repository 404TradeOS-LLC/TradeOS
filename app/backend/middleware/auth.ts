import { timingSafeEqual } from "node:crypto";
import { STAGING_AUTH, evaluateStagingAuth } from "../../domain";
import { NextFunction, Request, Response } from "express";
import { verifyAnyAuthToken } from "../auth/jwt";
import { extractBearerToken } from "../auth/bearer";
import { ApiError } from "./errorHandler";
import { AuthContext } from "../auth/context";
import { resolveAuthContext } from "../auth/session";
import { logError } from "../logging";

// Verifies identity and resolves the active database-backed organization
// membership before request-scoped RLS session variables are established.
export interface AuthedRequest extends Request {
  orgId?: string;
  auth?: AuthContext;
}

function matchesStagingFixtureSecret(token?: string): boolean {
  const secret = process.env.TRADEOS_STAGING_FIXTURE_SECRET?.trim();
  if (!token || !secret || secret.length < 32) return false;
  const candidate = Buffer.from(token);
  const expected = Buffer.from(secret);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const bearer = req.header("authorization");
  const token = extractBearerToken(bearer);

  const bypass = evaluateStagingAuth(process.env, "api");
  if (bypass.blocked) {
    logError("auth.bypass_blocked", { reasonCode: bypass.reason });
    return next(new ApiError(503, "Staging authentication bypass is blocked"));
  }
  if (matchesStagingFixtureSecret(token)) {
    if (!bypass.enabled) return next(new ApiError(401, "Invalid bearer token"));
    void resolveAuthContext({ sub: STAGING_AUTH.subject, orgId: STAGING_AUTH.orgId }, { mfaGateExempt: true })
      .then((auth) => {
        if (auth.userId !== STAGING_AUTH.userId || auth.orgId !== STAGING_AUTH.orgId ||
            auth.email !== STAGING_AUTH.email || auth.canonicalRole !== "owner") {
          throw new ApiError(403, "Staging fixture identity mismatch");
        }
        req.auth = auth;
        req.orgId = auth.orgId;
        next();
      })
      .catch((error) => next(error));
    return;
  }

  if (token) {
    void verifyAnyAuthToken(token)
      .then((claims) =>
        resolveAuthContext(claims, {
          pathname: (req.originalUrl ?? req.url ?? "").split("?")[0],
          method: req.method,
        }),
      )
      .then((auth) => {
        req.auth = auth;
        req.orgId = auth.orgId;
      })
      .then(() => next())
      .catch((error) => {
        // No trustworthy organization exists for malformed/invalid tokens;
        // emit only a fixed reason code and never log the bearer or error.
        // Session resolution records tenant-scoped failures when a verified
        // user and membership are available.
        logError("auth.authentication_failed", {
          reasonCode: error instanceof ApiError && error.statusCode === 403 ? "organization_membership_denied" : "invalid_bearer_token",
        });
        next(error);
      });
    return;
  }

  logError("auth.authentication_failed", { reasonCode: "missing_bearer_token" });
  throw new ApiError(401, "Missing bearer token");
}
