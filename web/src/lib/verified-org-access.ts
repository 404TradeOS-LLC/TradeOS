import "server-only";
import { cache } from "react";
import { getWorkspaceMemberships } from "@/lib/api";
import { withSignal } from "@/lib/cached-org-reads";

// Fluid PR-6 (2.5) review repair — verify the caller before serving a
// cached org entry (Codex P1, CodeRabbit Critical on PR #1176).
//
// The Data Cache is shared across requests and users and is keyed by the
// orgId claim decoded from the session token. `decodeLocalAccessToken`
// verifies nothing: the local token is HS256-signed by the backend and the
// signing secret (`AUTH_JWT_SECRET`) lives on the backend only, so from
// the web app's point of view the token is unsigned. A forged
// `tradeos_access_token` cookie carrying another org's `orgId` and a future
// `exp` passes `getSessionToken` (decode + expiry only), the proxy
// (same check), and the (app) layout (whose backend lookups fail advisory
// and fall back to the token claims) — and a cache hit then returns that
// org's warm Brand Studio / costbook data without the backend ever seeing
// the token. Before change 2.5 every getter called the backend, which
// 401'd the forgery; the cache must not silently drop that enforcement.
//
// Fix: before any org-scoped Data Cache read, verify the token with the
// backend (GET /api/v1/auth/memberships) and confirm the token's org is
// among the caller's memberships. The check is request-scoped via React
// `cache()` — one backend call per request, shared by the layout's
// memberships lookup and every cached getter in that request — so the
// Fluid saving survives: a Brand Studio page load makes 1 verification
// call instead of 4 data calls. The memberships themselves are never
// served from any framework cache: the underlying fetch stays
// `cache: "no-store"` (see `getWorkspaceMemberships`); React `cache()`
// only memoizes within one RSC request and never returns membership data
// to a caller — `isVerifiedOrgMember` answers a boolean.
//
// Fail-closed: any verification failure (401, timeout, non-member) falls
// back to the uncached fetch, where the backend enforces JWT + membership
// exactly as before change 2.5. A forged token 401s there; a legit user
// on a flaky backend pays one uncached call instead of a cache hit.

const getMembershipsFetch = cache((token: string) => getWorkspaceMemberships(token));

// The layout's workspace-switcher lookup, routed through the same
// request-scoped fetch the cached getters verify against: one memberships
// call per request no matter how many getters run in it. The signal only
// bounds the caller's wait (see `withSignal`); the shared fetch is not
// aborted, so a layout timeout never poisons the verification the page
// is about to run.
export function getCachedWorkspaceMemberships(token: string, signal?: AbortSignal) {
  return withSignal(getMembershipsFetch(token), signal);
}

export async function isVerifiedOrgMember(token: string, orgId: string): Promise<boolean> {
  try {
    const memberships = await getMembershipsFetch(token);
    return memberships.some((membership) => membership.orgId === orgId);
  } catch {
    // Unverifiable is unverified: the caller falls back to the uncached
    // fetch and the backend decides. Never fail open to a cache hit.
    return false;
  }
}
