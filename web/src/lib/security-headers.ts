// Security headers for every web response (pages + route handlers).
// The Express API already sets its own set (productionHardening.ts), but
// the Next.js web origin — the one browsers actually render, including
// the customer portal — previously sent none, leaving it frameable and
// without MIME-sniffing / referrer protections.
//
// Deliberately NOT a full Content-Security-Policy: that lives in
// src/lib/csp.ts, nonce-based and dark behind TRADEOS_CSP_MODE until
// report-only is clean on staging. This static `frame-ancestors 'self'`
// stays enforcing in every mode (browsers intersect it with the nonce
// policy when that enforces; both say 'self' — same-origin framing must
// keep working for the inline proposal PDF preview iframe) and pairs with
// X-Frame-Options for older browsers. Permissions-Policy keeps
// camera/microphone/geolocation available to our own origin (Athena
// voice/photo, team-time shift location) while denying embeds.
export const SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=(self)",
  },
  // Browsers ignore HSTS received over plain HTTP, so this is inert in
  // local development and active on the HTTPS production/staging hosts.
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
];
