import fs from "node:fs";
import type { ResolvedDocumentEstimator } from "./estimator";
import path from "node:path";

export interface DocumentFrameBrand {
  companyName: string;
  tagline: string;
  logoUrl: string | null;
  colors: {
    primary: string;
    secondary: string;
    accent: string;
  };
  typography: {
    style: string;
    headingFontFamily: string;
    bodyFontFamily: string;
    accentFontFamily: string;
  };
  websiteUrl: string;
  phone: string;
  email: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  licenseNumber: string;
  insuranceSummary: string;
  bondingSummary: string;
  serviceAreas: string[];
  certifications: string[];
  showPoweredByTradeOS: boolean;
  showLicenseNumber?: boolean;
  showInsuranceSummary?: boolean;
  /** Org include-cover default from Brand Studio document settings
   * (`defaultCoverMode`: "none" = off, otherwise on; default ON).
   * Per-document explicit `includeCover` still wins. */
  includeCoverDefault?: boolean;
  defaultCoverMode?: string;
  /** Organization Settings estimator default (D10 hybrid, lowest layer).
   * Per-document override and frozen-at-issue snapshot outrank it;
   * null/absent = no estimator block unless a higher layer supplies one. */
  estimatorDefault?: ResolvedDocumentEstimator | null;
}

export interface DocumentFrameContext {
  eyebrow: string;
  title: string;
  subtitle: string;
  badges: string[];
  projectMeta: Array<{ label: string; value: string }>;
  customerMeta: Array<{ label: string; value: string }>;
  heroMetric: {
    label: string;
    value: string;
    meta: string;
  };
  sections: Array<{
    title: string;
    body?: string;
    bullets?: string[];
    note?: string;
  }>;
  table?: {
    columns: Array<{ key: string; label: string; align?: "left" | "right" }>;
    rows: Array<Record<string, string>>;
  };
  footerNote?: string;
}

let cachedFrameCss: string | null = null;

export function renderDocumentFrameHtml(brand: DocumentFrameBrand, context: DocumentFrameContext): string {
  const colors = {
    primary: safeHex(brand.colors.primary, "#0f172a"),
    secondary: safeHex(brand.colors.secondary, "#f8fafc"),
    accent: safeHex(brand.colors.accent, "#f97316"),
  };
  const typography = {
    heading: safeFontFamily(brand.typography.headingFontFamily, "Arial, sans-serif"),
    body: safeFontFamily(brand.typography.bodyFontFamily, "Arial, sans-serif"),
    accent: safeFontFamily(brand.typography.accentFontFamily, "Arial, sans-serif"),
  };
  const logoUrl = safeAssetUrl(brand.logoUrl);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(context.title)} | ${escapeHtml(brand.companyName)}</title>
    <style>${getFrameCss()}</style>
    <style>
      :root {
        --frame-primary: ${colors.primary};
        --frame-secondary: ${colors.secondary};
        --frame-accent: ${colors.accent};
        --frame-ink: #0f172a;
        --frame-muted: #475569;
        --frame-heading-font: ${typography.heading};
        --frame-body-font: ${typography.body};
        --frame-accent-font: ${typography.accent};
      }
    </style>
  </head>
  <body>
    <article class="frame-page">
      <div class="frame-shell">
        <header class="frame-header">
          <div>
            <p class="frame-eyebrow">${escapeHtml(context.eyebrow)}</p>
            <h1 class="frame-title">${escapeHtml(context.title)}</h1>
            <p class="frame-subtitle">${escapeHtml(context.subtitle)}</p>
            ${context.badges.length ? `<div class="frame-badge-cluster">${context.badges.map((badge) => `<span class="frame-badge">${escapeHtml(badge)}</span>`).join("")}</div>` : ""}
          </div>
          <div class="frame-brand">
            ${logoUrl ? `<img class="frame-logo" src="${escapeHtml(logoUrl)}" alt="${escapeHtml(brand.companyName)} logo" />` : ""}
            <div class="frame-company">
              <p class="frame-company-name">${escapeHtml(brand.companyName)}</p>
              <p class="frame-company-meta">${escapeHtml(joinBrandMeta(brand))}</p>
            </div>
          </div>
        </header>
        <main class="frame-main">
          <section class="frame-grid frame-grid--two">
            <div class="frame-card">
              <h2 class="frame-card-title">Customer</h2>
              <div class="frame-kv">${context.customerMeta.map(renderKvRow).join("")}</div>
            </div>
            <div class="frame-card">
              <h2 class="frame-card-title">Project</h2>
              <div class="frame-kv">${context.projectMeta.map(renderKvRow).join("")}</div>
            </div>
          </section>

          <section class="frame-hero-metric frame-section">
            <div class="frame-hero-label">${escapeHtml(context.heroMetric.label)}</div>
            <div class="frame-hero-value">${escapeHtml(context.heroMetric.value)}</div>
            <div class="frame-hero-meta">${escapeHtml(context.heroMetric.meta)}</div>
          </section>

          ${
            context.table
              ? `<section class="frame-section">
              <h2 class="frame-section-title">Line Items</h2>
              <table class="frame-table">
                <thead>
                  <tr>${context.table.columns
                    .map((column) => `<th class="${column.align === "right" ? "is-number" : ""}">${escapeHtml(column.label)}</th>`)
                    .join("")}</tr>
                </thead>
                <tbody>
                  ${context.table.rows.length
                    ? context.table.rows
                        .map(
                          (row) => `<tr>${context.table!.columns
                            .map((column) => `<td class="${column.align === "right" ? "is-number" : ""}">${escapeHtml(row[column.key] ?? "")}</td>`)
                            .join("")}</tr>`
                        )
                        .join("")
                    : `<tr><td colspan="${context.table.columns.length}">No line items recorded.</td></tr>`}
                </tbody>
              </table>
            </section>`
              : ""
          }

          ${context.sections
            .map(
              (section) => `<section class="frame-section">
                <h2 class="frame-section-title">${escapeHtml(section.title)}</h2>
                ${section.body ? `<div class="frame-section-body">${paragraphs(section.body)}</div>` : ""}
                ${section.bullets?.length ? `<ul class="frame-list frame-section-body">${section.bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
                ${section.note ? `<div class="frame-note">${escapeHtml(section.note)}</div>` : ""}
              </section>`
            )
            .join("")}

          <footer class="frame-footer">
            <div>
              <div>${escapeHtml(formatContactLine(brand))}</div>
              <div>${escapeHtml(context.footerNote ?? defaultFooterNote(brand))}</div>
            </div>
            <div class="frame-powered">${brand.showPoweredByTradeOS ? "Powered by TradeOS" : "White-label client document"}</div>
          </footer>
        </main>
      </div>
    </article>
  </body>
</html>`;
}

function renderKvRow(item: { label: string; value: string }) {
  return `<div class="frame-kv-row"><span class="frame-kv-label">${escapeHtml(item.label)}</span><span class="frame-kv-value">${escapeHtml(item.value)}</span></div>`;
}

function paragraphs(text: string) {
  return text
    .split(/\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
    .join("");
}

function joinBrandMeta(brand: DocumentFrameBrand) {
  return [brand.phone, brand.email, brand.websiteUrl].filter(Boolean).join(" • ");
}

function formatContactLine(brand: DocumentFrameBrand) {
  return [
    brand.addressLine1,
    brand.addressLine2,
    [brand.city, brand.state].filter(Boolean).join(", "),
    brand.postalCode,
  ]
    .filter(Boolean)
    .join(" • ");
}

function defaultFooterNote(brand: DocumentFrameBrand) {
  return [
    brand.showLicenseNumber !== false ? brand.licenseNumber : "",
    brand.showInsuranceSummary !== false ? brand.insuranceSummary : "",
    brand.bondingSummary,
  ]
    .filter(Boolean)
    .join(" • ");
}

function getFrameCss() {
  if (cachedFrameCss) return cachedFrameCss;
  cachedFrameCss = fs.readFileSync(resolveFrameCssPath(), "utf8");
  return cachedFrameCss;
}

// The deployed Vercel function does not lay files out relative to the
// project Root Directory (app/): @vercel/node keys every traced/included
// file relative to the repository root, so frame.css (bundled via
// app/vercel.json includeFiles, #1529) lands at
// /var/task/app/modules/documents/frame.css while process.cwd() is
// /var/task. Resolving only cwd + "modules/documents/frame.css" therefore
// ENOENTs in deployed functions even with the includeFiles entry present
// (S069 evidence run 50917554772, staff + portal closeout document 500).
// Resolve module-relative first — that covers the source layout and the
// deployed layout — and retain the cwd and compiled dist/ candidates as
// compatibility fallbacks, mirroring vendoredKnowledgeEngineRoot() in
// modules/knowledge-runtime/loader.ts.
export function resolveFrameCssPath(cwd: string = process.cwd(), dirname: string = __dirname): string {
  const candidates = [
    path.join(dirname, "frame.css"),
    path.resolve(cwd, "app/modules/documents/frame.css"),
    path.resolve(cwd, "modules/documents/frame.css"),
    path.resolve(dirname, "../../../modules/documents/frame.css"),
  ];
  for (const candidate of candidates) {
    try {
      fs.statSync(candidate);
      return candidate;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        // Preserve real filesystem errors (permissions, I/O) instead of
        // masking them as a missing stylesheet or silently falling through
        // to a later candidate.
        throw new Error(`Unable to inspect document frame CSS candidate: ${candidate}`, { cause: error });
      }
    }
  }
  throw new Error(`Unable to locate document frame CSS. Tried: ${candidates.join(", ")}`);
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeHex(value: string, fallback: string) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function safeFontFamily(value: string, fallback: string) {
  return /^[a-z0-9 ,"'_-]+$/i.test(value) ? value : fallback;
}

function safeAssetUrl(value: string | null) {
  if (!value) return null;
  if (value.startsWith("/")) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}
