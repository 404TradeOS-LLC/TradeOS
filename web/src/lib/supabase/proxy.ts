import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { resolvePublicRedirectOrigin } from "@/lib/proxy-origin";
import { decodeLocalAccessToken, LOCAL_ACCESS_TOKEN_COOKIE, LOCAL_REFRESH_TOKEN_COOKIE, isUsableLocalAccessToken } from "@/lib/local-auth";

const BACKEND_API_URL = process.env.BACKEND_API_URL ?? "http://localhost:4000";

function loginRedirectUrl(request: NextRequest): URL | string {
  // Behind Render's edge request.nextUrl is https://localhost:<port>;
  // build the login redirect on the public origin (same class as portal
  // redemption/auth-confirm). Fall back to a relative path, never localhost.
  const publicOrigin = resolvePublicRedirectOrigin(request.url, {
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
  return publicOrigin ? new URL("/login", publicOrigin) : "/login";
}

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({
    request,
  });

  const localToken = request.cookies.get(LOCAL_ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = request.cookies.get(LOCAL_REFRESH_TOKEN_COOKIE)?.value;

  if (localToken && isUsableLocalAccessToken(localToken)) {
    return response;
  }

  // The access-token cookie intentionally expires with the JWT. Once the
  // browser removes it, the refresh cookie is the only remaining local-session
  // signal, so refresh must not depend on the expired access cookie still being
  // present. Otherwise invited/local users are forced back to login at normal
  // access-token expiry despite holding a valid 30-day refresh token.
  if (localToken || refreshToken) {
    const refreshed = refreshToken ? await refreshLocalSession(refreshToken) : null;
    const refreshedClaims = refreshed ? decodeLocalAccessToken(refreshed.token) : null;
    const now = Math.floor(Date.now() / 1000);

    if (refreshed && refreshedClaims && refreshedClaims.exp && refreshedClaims.exp > now) {
      request.cookies.set(LOCAL_ACCESS_TOKEN_COOKIE, refreshed.token);
      request.cookies.set(LOCAL_REFRESH_TOKEN_COOKIE, refreshed.refreshToken);
      response = NextResponse.next({ request });
      const secure = process.env.NODE_ENV === "production";
      response.cookies.set(LOCAL_ACCESS_TOKEN_COOKIE, refreshed.token, {
        httpOnly: true,
        secure,
        sameSite: "lax",
        path: "/",
        maxAge: Math.max(1, refreshedClaims.exp - now),
      });
      response.cookies.set(LOCAL_REFRESH_TOKEN_COOKIE, refreshed.refreshToken, {
        httpOnly: true,
        secure,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
      });
      return response;
    }

    response = NextResponse.redirect(loginRedirectUrl(request));

    // When only the refresh cookie remains, a failed refresh can be the losing
    // half of two concurrent requests racing a single-use refresh-token
    // rotation. Emitting deletion cookies from that loser can overwrite a
    // successful sibling response that already installed the replacement
    // tokens. Still fail closed to login, but only clear cookies when this
    // request also carried an access token (the non-race stale-session path).
    if (localToken) {
      response.cookies.delete(LOCAL_ACCESS_TOKEN_COOKIE);
      response.cookies.delete(LOCAL_REFRESH_TOKEN_COOKIE);
    }
    return response;
  }

  // Local development may run without Supabase configured: the local-session
  // checks above are authoritative there. With no Supabase to verify against
  // and no local session, fail closed to /login.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabasePublishableKey) {
    return NextResponse.redirect(loginRedirectUrl(request));
  }

  const supabase = createServerClient(
    supabaseUrl,
    supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    }
  );

  const { data, error } = await supabase.auth.getClaims();
  // Audit finding 11: log auth failures (never tokens/claims) so an outage
  // is distinguishable from a plain logged-out redirect below.
  if (error && error.name !== "AuthSessionMissingError") {
    console.error("updateSession: supabase.auth.getClaims failed", error);
  }

  if (!data?.claims.sub) {
    return NextResponse.redirect(loginRedirectUrl(request));
  }

  return response;
}

async function refreshLocalSession(refreshToken: string): Promise<{ token: string; refreshToken: string } | null> {
  try {
    const response = await fetch(`${BACKEND_API_URL}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
      cache: "no-store",
    });
    if (!response.ok) return null;

    const body = (await response.json()) as { token?: unknown; refreshToken?: unknown };
    if (typeof body.token !== "string" || typeof body.refreshToken !== "string") return null;
    return { token: body.token, refreshToken: body.refreshToken };
  } catch {
    return null;
  }
}
