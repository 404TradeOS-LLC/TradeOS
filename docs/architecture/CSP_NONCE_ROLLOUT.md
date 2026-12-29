# CSP nonce policy — design and rollout

Status: implemented on branch `csp/nonce-report-only-dec25` (stacked on the
sec-audit lane, which added the baseline headers and explicitly deferred the
full policy), **dark by default, not enabled in any environment**. This doc is
the staging-proof and enablement checklist. Nothing here authorizes enabling
it in production; that remains a founder-visible decision after staging proof.

## What exists today

- `web/src/lib/security-headers.ts` (sec-audit lane): static headers on every
  web response, including an enforcing `Content-Security-Policy:
  frame-ancestors 'none'`. This stays in every mode below; browsers intersect
  it with the nonce policy, and both say `frame-ancestors 'none'`.
- `web/src/lib/csp.ts`: mode parsing, nonce generation, policy builder,
  violation-report sanitizer. Pure and unit-tested (`csp.test.ts`).
- `web/src/proxy.ts`: mints the nonce, sets `x-nonce` + the policy on the
  request, sets the mode-appropriate header on the response. Auth-session
  refresh (`updateSession`) still runs only on the original protected
  prefixes; public pages (login, signup, customer portal) get the nonce
  without being redirected to /login.
- `web/src/app/layout.tsx`: the one hand-written inline script (theme init)
  carries the nonce when CSP is enabled.
- `web/src/app/api/csp-report/route.ts`: violation sink. 404 while dark,
  16 KiB cap, one sanitized log line per report (directive + origin/path;
  query strings stripped because auth/signed URLs carry tokens), no storage.

## Modes (`TRADEOS_CSP_MODE`, server-only, web project)

| Value | Behavior |
| --- | --- |
| unset / `off` / anything else | Dark. No policy header beyond static `frame-ancestors`, report route 404s, pages keep static rendering. Default everywhere. |
| `report-only` | Full policy as `Content-Security-Policy-Report-Only`. Browsers report, block nothing. |
| `enforce` | Full policy as `Content-Security-Policy`, plus `upgrade-insecure-requests`. |

Unknown values stay dark on purpose: a typo must never flip report-only into
enforce. The cost is a typo silently staying off, so **verify the response
header after every mode change** (checklist below).

**Mode changes require a redeploy.** A per-request nonce forces dynamic
rendering; the root layout only reads `headers()` when a mode is enabled at
build/render time so dark builds keep static pages. Flipping the env var on a
build produced with the mode off sends a nonce header over cached static HTML
whose scripts carry no nonce — violation noise in report-only, a broken site
in enforce. Set the var, then redeploy, then verify.

## Policy and source inventory

Audited against `web/src` on 2026-12-25:

- `script-src 'self' 'nonce-…' 'strict-dynamic'` (`'unsafe-eval'` added only
  in development for React tooling). No `'unsafe-inline'`. SpeedInsights
  injects its script from inside a nonce-trusted bundle, so strict-dynamic
  propagates trust; Leaflet/three/framer-motion ship in the bundles.
- `style-src 'self' 'nonce-…'`; `style-src-attr 'unsafe-inline'` because
  React/framer-motion/Leaflet style attributes cannot carry a nonce. This is
  the one retained unsafe-inline, scoped to style attributes only.
- `img-src 'self' data: blob: https://tile.openstreetmap.org <supabase-origin>`
  — data: for signatures/QR/Athena photo, blob: for upload previews, OSM
  tiles for dashboard maps, Supabase Storage origin (derived from
  `NEXT_PUBLIC_SUPABASE_URL`, origin-serialized so it cannot inject sources)
  for project photos and brand assets.
- `connect-src 'self'` — there is no browser Supabase client; auth, storage,
  weather, geocode, and GitHub calls are server-side or same-origin proxied.
  If report-only surfaces a legitimate connect target, add that exact origin.
- `font-src 'self' data:`, `media-src 'self' blob: data:`,
  `worker-src 'self' blob:`, `frame-src 'self' blob:` (same-origin PDF
  preview iframe), `object-src 'none'`, `base-uri 'self'`,
  `form-action 'self'` (Stripe Checkout and Supabase OAuth are top-level
  navigations, not form posts), `frame-ancestors 'none'`,
  `manifest-src 'self'`, `report-uri /api/csp-report`.

## Mechanics that must not regress

1. **Request header name is always `Content-Security-Policy`.** Next.js
   parses the request CSP header during rendering to stamp its framework
   scripts/styles with the nonce — including when the response header is
   Report-Only. Renaming the request header to match report-only would flood
   reports with framework-script violations and prove nothing.
2. **Client-supplied `x-nonce` / CSP request headers are deleted** in the
   proxy before ours are set, so a forged nonce cannot reach the render.
3. **Protected-prefix list in `proxy.ts` must stay in sync** with the matcher
   entries and with any new authenticated route group. A protected route
   missing from the list skips session refresh (page-level session checks in
   the (app) layout still fail closed, but refresh-rotation is lost).
4. **New inline scripts/styles need the nonce** (read `x-nonce` via
   `headers()` in a server component) or they will report/block. Prefer
   external files and `next/script` with a nonce prop.

## Cost: dynamic rendering

Nonce pages cannot be statically generated or ISR-cached; every page render
becomes per-request. Most authenticated pages are already dynamic (session
reads), but public pages (login, portal entry) would lose static HTML. Before
enforce, measure against the S094 budgets on staging (Today, Costbook) with
report-only on vs off. If the cost is unacceptable, the fallback is a
hash-based policy for the theme script plus `'unsafe-inline'` for framework
scripts — materially weaker, and a founder decision, not a silent swap.

## Staging proof checklist (report-only first)

1. Set `TRADEOS_CSP_MODE=report-only` on the staging web project; redeploy.
2. `curl -sI` a public page (`/login`) and a protected page (signed in):
   exactly one `Content-Security-Policy-Report-Only` header, nonce present;
   static enforcing header still only `frame-ancestors 'none'`.
3. View source: framework scripts and the theme script carry
   `nonce="…"` matching the header value; two loads give different nonces.
4. Walk the flows that load non-self resources: dashboard map (OSM tiles),
   project photo, brand asset, PDF preview iframe, Athena photo/voice,
   signature pad, portal pages, Stripe sandbox checkout redirect.
5. Check staging logs for `csp-violation` lines; fix policy or code until a
   full walk is clean. Confirm a deliberately blocked resource (devtools
   snippet injecting an external script) produces one sanitized report with
   no query string.
6. Compare S094 page timings report-only on vs off; record the delta.
7. Only then, with founder go-ahead: `enforce` on staging, repeat 2–5
   (violations now block), soak, then production in the same order.
8. Before production enforce: rate-limit `/api/csp-report` (unauthenticated
   POST; currently only size-capped) or accept log-spam risk explicitly.

Rollback at any step: set `TRADEOS_CSP_MODE=off` (or unset) and redeploy.
The static baseline headers remain enforcing throughout.

## Known limitations

- `report-uri` only (broad browser support); `report-to` / Reporting API can
  be added later if report volume needs grouping.
- Reports are log lines, not stored/aggregated; fine for staging proof,
  revisit before long-lived production enforce.
- `style-src-attr 'unsafe-inline'` remains (see inventory). Removing it
  requires auditing every inline style attribute and Leaflet/framer output.
