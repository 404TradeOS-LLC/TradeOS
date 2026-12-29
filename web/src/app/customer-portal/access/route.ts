import { NextRequest, NextResponse } from "next/server";
import {
  CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE,
  CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE_PATH,
  CUSTOMER_PORTAL_PENDING_ACCESS_MAX_AGE_SECONDS,
  isValidCustomerPortalAccessToken,
} from "@/lib/customer-portal-access";
import { resolvePublicRedirectOrigin } from "@/lib/proxy-origin";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const hasValidToken = isValidCustomerPortalAccessToken(token);
  // Behind Render's edge request.url is https://localhost:<port>; a
  // redirect built from it sends the customer to their own machine and
  // the confirm/redeem flow never starts. Use the configured/trusted
  // public origin and fail closed when none is available.
  const publicOrigin = resolvePublicRedirectOrigin(request.url, {
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
  if (!publicOrigin) {
    console.error("customer-portal access: no trusted public redirect origin configured");
    const failure = NextResponse.json(
      { error: "Customer portal is temporarily unavailable" },
      { status: 500 },
    );
    failure.headers.set("Cache-Control", "private, no-store, max-age=0");
    failure.headers.set("Referrer-Policy", "no-referrer");
    failure.headers.set("X-Content-Type-Options", "nosniff");
    return failure;
  }
  const destination = new URL(hasValidToken ? "/customer-portal/access/confirm" : "/customer-portal/access-error", publicOrigin);
  const result = NextResponse.redirect(destination, 303);
  result.headers.set("Cache-Control", "private, no-store, max-age=0");
  result.headers.set("Referrer-Policy", "no-referrer");
  result.headers.set("X-Content-Type-Options", "nosniff");

  if (hasValidToken) {
    result.cookies.set(CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE_PATH,
      maxAge: CUSTOMER_PORTAL_PENDING_ACCESS_MAX_AGE_SECONDS,
    });
  } else {
    result.cookies.set(CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: CUSTOMER_PORTAL_PENDING_ACCESS_COOKIE_PATH,
      maxAge: 0,
    });
  }

  return result;
}
