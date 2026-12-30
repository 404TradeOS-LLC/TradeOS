import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { Providers } from "./providers";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { cspMode } from "@/lib/csp";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { ibmPlexMono, inter, spaceGrotesk } from "./fonts";
import { resolveConfiguredPublicOrigin } from "@/lib/proxy-origin";

const publicOrigin = resolveConfiguredPublicOrigin();

export const metadata: Metadata = {
  // Absolute og/twitter image URLs resolve against the configured public
  // origin; without metadataBase Next emits https://localhost:<port>
  // behind Render's edge.
  ...(publicOrigin ? { metadataBase: new URL(publicOrigin) } : {}),
  title: "TradeOS",
  description: "TradeOS helps contractors manage projects, estimating, documents, and field operations in one workflow.",
  // Tab / shortcut / install icons come from the master logo package
  // (docs/brand/tradeos-master-logo-package, served from /brand).
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/brand/apple-touch-icon-180.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: { title: "TradeOS", description: "Built for what you build.", type: "website", images: [{ url: "/brand/social-share.png", width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image", title: "TradeOS", description: "Built for what you build.", images: ["/brand/social-share.png"] },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // CSP nonce for the theme script below, minted per request by the proxy
  // (src/lib/csp.ts). headers() is only touched when CSP is enabled:
  // reading it opts every page into dynamic rendering, and while the
  // policy ships dark (mode off) pages must keep static rendering.
  // Enabling a mode therefore requires a redeploy so the build itself
  // renders dynamically — see docs/architecture/CSP_NONCE_ROLLOUT.md.
  const nonce =
    cspMode() === "off"
      ? undefined
      : ((await headers()).get("x-nonce") ?? undefined);
  return (
    <html
      lang="en"
      className={`h-full antialiased ${inter.variable} ${spaceGrotesk.variable} ${ibmPlexMono.variable}`}
    >
      <head>
        {/* Sets .dark before first paint from the stored preference, so
            switching themes never flashes the wrong one on load. */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <Providers>{children}</Providers>
        <SpeedInsights />
      </body>
    </html>
  );
}
