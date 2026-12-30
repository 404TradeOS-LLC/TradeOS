import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";
import {
  buildContentSecurityPolicy,
  cspMode,
  cspResponseHeaderName,
  generateNonce,
} from "@/lib/csp";

// Auth-session refresh runs only on these prefixes (unchanged from the
// original matcher). The matcher below additionally covers every other
// page route so the CSP nonce (when enabled) also reaches public pages —
// login, signup, customer portal — but those routes must NOT go through
// updateSession, which redirects unauthenticated requests to /login.
const PROTECTED_PREFIXES = [
  "/athena",
  "/beta-readiness",
  "/brand-studio",
  "/costbook",
  "/customers",
  "/crm",
  "/dashboard",
  "/dispatch",
  "/estimates",
  "/finish-setup",
  "/field",
  "/onboarding",
  "/invoices",
  "/money",
  "/projects",
  "/settings",
  "/team-time",
];

function isProtectedPath(pathname: string): boolean {
  // "/api/team-time" was an exact entry in the original matcher.
  if (pathname === "/api/team-time") return true;
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export async function proxy(request: NextRequest) {
  const mode = cspMode();

  // Never trust a client-supplied nonce or CSP request header: Next.js
  // parses the request CSP header to stamp nonces during rendering, so a
  // forged one must not survive into the render. Ours replaces it below
  // when CSP is enabled.
  request.headers.delete("x-nonce");
  request.headers.delete("content-security-policy");

  let policy: string | null = null;
  if (mode !== "off") {
    const nonce = generateNonce();
    policy = buildContentSecurityPolicy({
      nonce,
      mode,
      isDev: process.env.NODE_ENV === "development",
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    });
    request.headers.set("x-nonce", nonce);
    // The request header always uses the enforcing name, even in
    // report-only mode: that is the header Next.js reads to attach the
    // nonce to its framework scripts/styles while rendering. Only the
    // response header name (set below) decides report vs enforce in the
    // browser. updateSession forwards request.headers via
    // NextResponse.next({ request }), so protected pages get the nonce
    // without changing the auth flow.
    request.headers.set("Content-Security-Policy", policy);
  }

  const response = isProtectedPath(request.nextUrl.pathname)
    ? await updateSession(request)
    : NextResponse.next({ request: { headers: request.headers } });

  const responseHeaderName = cspResponseHeaderName(mode);
  if (policy && responseHeaderName) {
    response.headers.set(responseHeaderName, policy);
  }
  return response;
}

export const config = {
  matcher: [
    "/athena/:path*",
    "/beta-readiness/:path*",
    "/brand-studio/:path*",
    "/costbook/:path*",
    "/customers/:path*",
    "/crm/:path*",
    "/dashboard/:path*",
    "/dispatch/:path*",
    "/estimates/:path*",
    "/finish-setup/:path*",
    "/field/:path*",
    "/invoices/:path*",
    "/money/:path*",
    "/onboarding/:path*",
    "/projects/:path*",
    "/settings/:path*",
    "/team-time/:path*",
    "/api/team-time",
    // Every other page route (public pages need the nonce too), excluding
    // API handlers (own auth, JSON/PDF responses need no page policy),
    // Next static/image assets, and public files by extension.
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest|woff|woff2)$).*)",
  ],
};
