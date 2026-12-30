import { IBM_Plex_Mono, Inter, Space_Grotesk } from "next/font/google";

// Canonical typefaces from the Figma Foundations board (Space Grotesk
// headings, Inter UI, IBM Plex Mono money/IDs), loaded with next/font so
// they actually render instead of falling back to Avenir Next / Segoe UI /
// system faces on machines without the fonts installed (Figma gap lane C,
// 2026-12-29).
//
// License: all three families are SIL Open Font License 1.1 — Inter and
// Space Grotesk license texts already ship in the repo
// (web/public/entry/fonts/*-LICENSE.txt, app/modules/documents/fonts/OFL-*),
// and IBM Plex Mono's OFL text ships at
// packages/knowledge-engine/agent-skills/skills/canvas-design/canvas-fonts/IBMPlexMono-OFL.txt.
//
// Perf / privacy shape: next/font/google downloads the files at BUILD time
// and self-hosts them from our own origin — no runtime request to Google
// (CSP font-src 'self' in src/lib/csp.ts stays satisfied), no layout-shift
// webfont CSS round-trip. The trade-off, stated plainly: a build now needs
// network access to Google Fonts once; the previous globals.css comment
// deliberately avoided that dependency. Latin subset only, matching the
// entry-page fonts; display: swap so text never blocks on the font.
// Inter and Space Grotesk are variable fonts (one file covers every
// weight the UI uses, incl. font-semibold headings). IBM Plex Mono has no
// variable cut on Google Fonts, so it ships the three weights the UI
// actually uses (400/500/600 — font-mono + font-medium/semibold) and is
// NOT preloaded: mono is money/IDs, secondary to body/heading text, and
// three preloads would compete with the two critical faces. The browser
// still downloads each mono weight only when a page renders it.
//
// The loaders expose CSS variables consumed by the font stacks in
// globals.css (--font-inter / --font-space-grotesk / --font-ibm-plex-mono
// prepend var(--font-*-loaded, "<Family>")), so every existing
// font-sans / font-heading / font-mono consumer picks the loaded face up
// with no call-site change, and a surface rendered without the root
// layout classes still falls back to the named family, then system faces.
export const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter-loaded",
});

export const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-space-grotesk-loaded",
});

export const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  display: "swap",
  weight: ["400", "500", "600"],
  preload: false,
  variable: "--font-ibm-plex-mono-loaded",
});
