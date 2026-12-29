import { NextRequest, NextResponse } from "next/server";
import {
  CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE,
  CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE_PATH,
  isValidCustomerPortalAccessToken,
  parseCustomerPortalRedemption,
} from "@/lib/customer-portal-access";
import { CUSTOMER_PORTAL_SESSION_COOKIE } from "@/lib/customer-portal-session";
import { resolvePublicRedirectOrigin, shouldRejectProxyMutation } from "@/lib/proxy-origin";

const BACKEND_API_URL = process.env.BACKEND_API_URL ?? "http://localhost:4000";

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (
    shouldRejectProxyMutation(
      request.method,
      request.url,
      request.headers.get("origin"),
      request.headers.get("sec-fetch-site"),
      isValidCustomerPortalAccessToken(
        request.cookies.get(CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE)?.value,
      ),
      { forwardedHost: request.headers.get("x-forwarded-host"), forwardedProto: request.headers.get("x-forwarded-proto") },
    )
  ) {
    return NextResponse.json({ error: "Cross-origin portal redemption is not allowed" }, { status: 403 });
  }

  // Resolve the public redirect origin before consuming the single-use
  // token: behind Render's edge request.url is https://localhost:<port>,
  // and a redirect built from it sends the customer to their own machine.
  // No configured/trusted public origin fails closed (500, token intact)
  // instead of emitting a localhost redirect.
  const publicOrigin = resolvePublicRedirectOrigin(request.url, {
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
  if (!publicOrigin) {
    console.error("customer-portal redeem: no trusted public redirect origin configured");
    return buildPortalRedirectFailure();
  }

  const token = request.cookies.get(CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE)?.value;
  if (!isValidCustomerPortalAccessToken(token)) {
    return buildPortalRedirect(publicOrigin, "/customer-portal/access-error");
  }

  let session: { token: string; maxAge: number } | undefined;
  try {
    const response = await fetch(`${BACKEND_API_URL}/api/v1/customer-portal/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      cache: "no-store",
    });
    if (response.ok) {
      session = parseCustomerPortalRedemption(await response.json()) ?? undefined;
    } else if (response.status >= 500) {
      // A backend 5xx is not a bad token; log the status so the two are
      // distinguishable server-side. Never log the token or response body.
      console.error("customer-portal redeem: backend exchange failed", { status: response.status });
    }
  } catch (error) {
    // A failed exchange never creates a customer session or reports bearer
    // material. Log the underlying error (never the token) so a backend
    // outage is distinguishable from a bad token. JSON parse errors can
    // embed response-body excerpts in their message/stack, so for those log
    // only the name and a fixed description.
    if (error instanceof SyntaxError) {
      console.error("customer-portal redeem: backend exchange failed", {
        errorName: error.name,
        errorMessage: "Malformed backend redemption response",
      });
    } else {
      console.error("customer-portal redeem: backend exchange failed", {
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
        errorStack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
  const result = buildPortalRedirect(publicOrigin, session ? "/customer-portal" : "/customer-portal/access-error");

  if (session) {
    result.cookies.set(CUSTOMER_PORTAL_SESSION_COOKIE, session.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: session.maxAge,
    });
  }

  return result;
}

function buildPortalRedirectFailure(): NextResponse {
  const result = NextResponse.json(
    { error: "Customer portal is temporarily unavailable" },
    { status: 500 },
  );
  result.headers.set("Cache-Control", "private, no-store, max-age=0");
  result.headers.set("Referrer-Policy", "no-referrer");
  result.headers.set("X-Content-Type-Options", "nosniff");
  return result;
}

function buildPortalRedirect(publicOrigin: string, path: string): NextResponse {
  const result = NextResponse.redirect(new URL(path, publicOrigin), 303);
  result.headers.set("Cache-Control", "private, no-store, max-age=0");
  result.headers.set("Referrer-Policy", "no-referrer");
  result.headers.set("X-Content-Type-Options", "nosniff");
  result.cookies.set(CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE_PATH,
    maxAge: 0,
  });
  return result;
}
