"use client";

// Google Search Suggestions (groundingMetadata.searchEntryPoint
// .renderedContent). Google requires this HTML displayed unmodified
// alongside any grounded result, so it is never sanitized, restyled,
// or injected into our DOM (no dangerouslySetInnerHTML — the repo has
// no HTML sanitizer and modifying the markup would break Google's
// terms anyway). Instead it renders byte-for-byte inside a sandboxed
// srcDoc iframe:
// - no allow-scripts: markup can never execute in any origin;
// - no allow-same-origin: the frame gets an opaque origin, so it
//   cannot read our DOM, cookies, or storage;
// - allow-popups (+ escape-sandbox) only so a suggestion chip tap
//   opens Google Search in a normal new tab, as Google requires.
// CSP: the enforcing header today is frame-ancestors 'self' only
// (security-headers.ts); the dark nonce policy (lib/csp.ts) carries
// frame-src 'self' blob:, which permits srcDoc frames. Caveat for the
// CSP enforce rollout: a srcDoc document inherits the embedder's CSP,
// so style-src 'nonce-…' would block Google's inline <style> inside
// the frame — verify in report-only on staging before enforce (see
// lib/csp.ts frame inventory note).

export function GoogleSearchSuggestions({ html }: { html: string }) {
  return (
    <iframe
      title="Google Search Suggestions"
      srcDoc={html}
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      loading="lazy"
      // Fixed height with internal scroll: the opaque-origin frame
      // cannot be measured from the parent, and chips wrap to more
      // rows on narrow screens.
      className="h-32 w-full rounded-md border-0 bg-transparent"
    />
  );
}
