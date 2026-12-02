import { test, expect, type Page } from "@playwright/test";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  existsSync,
} from "node:fs";
import { createRequire } from "node:module";
import { resolve, join, basename } from "node:path";
import { tmpdir } from "node:os";

// Beta fix-list item #14 (Dec 1, 2026, phone ~390px): opening the proposal
// PDF on a phone ran the text off the right edge of the screen. Root cause:
// the PDF is a US Letter page (612pt ≈ 816 CSS px) and the preview page
// embeds it in a full-width <iframe>. A phone browser's PDF viewer does not
// fit-to-width inside an iframe — the letter page renders at native width
// inside the 390px frame, so the text runs off the right edge (and the
// wrapper's overflow-hidden clips it instead of letting the page scroll).
// The PDF bytes themselves are fine; the embed is the broken path on
// phones, so phones no longer mount the iframe at all: below the md
// breakpoint the preview renders the same proposal content as reflowable
// HTML, and the letter PDF stays untouched for print/download. Desktop
// (>=768px) keeps the iframe preview.
//
// This spec bundles the real ProposalPdfPreviewViewer with the real
// compiled globals.css, at a 390px phone viewport and at 1024px, and
// asserts the phone view fits the viewport with no iframe mounted, while
// the desktop view keeps the iframe. It follows the
// tests/components/mobile-bottom-nav-overlap.spec.ts isolated-webpack-
// harness precedent.
const webRequire = createRequire(resolve("web/package.json"));
let directory: string, css: string;

const PDF_URL =
  "/api/documents/proposals/81ace708-bf1a-43af-a924-813d8db6ffc8/pdf?disposition=inline";

test.beforeAll(async () => {
  test.setTimeout(180_000);
  directory = mkdtempSync(join(tmpdir(), "tradeos-proposal-pdf-mobile-"));
  writeFileSync(
    join(directory, "entry.tsx"),
    `import React from 'react';import {createRoot} from 'react-dom/client';import {ProposalPdfPreviewViewer} from '@/components/proposals/proposal-pdf-preview-viewer';const proposal={id:'81ace708-bf1a-43af-a924-813d8db6ffc8',projectId:'de3d1a2b-f373-4d94-8147-63356ff29e9b',estimateId:'estimate-v1',status:'accepted',companyName:'Demo Contractor Co.',showLineItemDetail:false,scopeOfWork:'Replace 11 windows, weatherstripping on two doors, entry door seal, and an 8x8 patio slab.',assumptions:'This proposal assumes currently documented site conditions and available access.',exclusions:'Exclusions will be finalized before issue.',timeline:'Scheduling to be confirmed after scope approval.',priceLow:null,priceHigh:null,finalPrice:604,paymentScheduleJson:[{label:'Deposit to schedule',amountPercent:50,notes:'Due at acceptance.'},{label:'Due on completion',amountPercent:50}],pdfUrl:null,termsAndConditions:'This proposal is valid for 30 days from the date issued.',sentAt:null,viewedAt:null,respondedAt:null,signerName:'Jamie Carter',signerEmail:'rc-evidence-local-beta_pdf-1794597604-768@example.invalid',signatureDataUrl:null,signedAt:'2026-12-01T16:27:00.000Z',declinedReason:null,createdAt:'2026-12-01T11:14:00.000Z',updatedAt:'2026-12-01T16:27:00.000Z',deliveries:[]};const project={name:'Demo Unit A — Condo Turnover',siteAddress:'100 Evidence Way, Terre Haute, IN 47802',customerName:'Demo Unit A',customerEmail:'rc-evidence-local-beta_pdf-1794597604-768@example.invalid'};createRoot(document.getElementById('root')).render(<ProposalPdfPreviewViewer proposal={proposal} project={project} pdfUrl=${JSON.stringify(PDF_URL)} />);`,
  );
  writeFileSync(
    join(directory, "loader.cjs"),
    `const ts=require(${JSON.stringify(webRequire.resolve("typescript"))});module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}}).outputText};`,
  );
  writeFileSync(
    join(directory, "css-loader.cjs"),
    `module.exports=function(){return 'export default {root:"root"}'};`,
  );
  const webpack = webRequire("next/dist/compiled/webpack/webpack").webpack;
  await new Promise<void>((done, fail) =>
    webpack(
      {
        mode: "development",
        devtool: false,
        entry: join(directory, "entry.tsx"),
        output: {
          path: directory,
          filename: "bundle.js",
          chunkFilename: "[name].js",
          publicPath: "/",
        },
        resolve: {
          extensions: [".tsx", ".ts", ".js"],
          alias: { "@": resolve("web/src") },
          modules: [resolve("web/node_modules"), "node_modules"],
        },
        module: {
          rules: [
            { test: /\.tsx?$/, use: join(directory, "loader.cjs") },
            { test: /\.css$/, use: join(directory, "css-loader.cjs") },
          ],
        },
      },
      (
        error: Error | null,
        stats: { hasErrors(): boolean; toString(): string },
      ) =>
        error
          ? fail(error)
          : stats.hasErrors()
            ? fail(Error(stats.toString()))
            : done(),
    ),
  );
  const globalCss = await webRequire("postcss")([
    webRequire("@tailwindcss/postcss")({ base: resolve("web") }),
  ]).process(readFileSync("web/src/app/globals.css", "utf8"), {
    from: resolve("web/src/app/globals.css"),
  });
  css = globalCss.css;
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

async function open(page: Page) {
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log("PAGE CONSOLE ERROR:", msg.text());
  });
  page.on("pageerror", (err) =>
    console.log("PAGE ERROR:", (err as Error).message),
  );
  await page.route("http://entry.test/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") {
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>TradeOS isolated proposal-PDF-mobile test</title><style>${css}</style><body><div id="root"></div><script src="/bundle.js"></script></body></html>`,
      });
      return;
    }
    const file = join(directory, basename(pathname));
    if (pathname === "/bundle.js" && existsSync(file)) {
      await route.fulfill({
        contentType: "text/javascript",
        body: readFileSync(file),
      });
      return;
    }
    await route.fulfill({ status: 404, body: "{}" });
  });
  await page.goto("http://entry.test/");
}

test("390px phone: proposal preview is reflowable HTML, no iframe, nothing off the right edge", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await expect(
    page.getByTestId("proposal-mobile-view"),
  ).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);

  const geometry = await page.evaluate(() => {
    const view = document.querySelector(
      '[data-testid="proposal-mobile-view"]',
    );
    const viewRect = view?.getBoundingClientRect();
    // The widest descendant decides whether anything runs off the edge.
    let maxRight = 0;
    let widest: string | null = null;
    for (const el of view?.querySelectorAll("*") ?? []) {
      const right = el.getBoundingClientRect().right;
      if (right > maxRight) {
        maxRight = right;
        widest = `${el.tagName}.${String((el as HTMLElement).className).slice(0, 80)} :: ${String(el.textContent).slice(0, 60)}`;
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      viewRight: viewRect?.right ?? null,
      maxDescendantRight: maxRight,
      widest,
    };
  });
  console.log("proposal PDF mobile geometry @390px:", JSON.stringify(geometry));

  // The whole page fits the phone width — no horizontal overflow at all.
  expect(geometry.scrollWidth).toBeLessThanOrEqual(390);
  expect(geometry.viewRight).not.toBeNull();
  expect(geometry.viewRight!).toBeLessThanOrEqual(390);
  expect(geometry.maxDescendantRight).toBeLessThanOrEqual(390);

  // The HTML view carries the same content the PDF prints: company,
  // investment, scope, timeline, payment schedule, terms, acceptance.
  await expect(page.getByText("Demo Contractor Co.")).toBeVisible();
  await expect(page.getByText("Client Proposal")).toBeVisible();
  await expect(page.getByText("$604.00", { exact: true })).toBeVisible();
  await expect(page.getByText(/Replace 11 windows/)).toBeVisible();
  await expect(page.getByText("Scheduling to be confirmed")).toBeVisible();
  await expect(page.getByText("Deposit to schedule")).toBeVisible();
  await expect(page.getByText(/valid for 30 days/)).toBeVisible();
  await expect(page.getByText(/Accepted by Jamie Carter/)).toBeVisible();
  // The long customer email wraps instead of forcing the page wide.
  await expect(
    page.getByText(/rc-evidence-local-beta_pdf-1794597604-768/),
  ).toBeVisible();
  // Escape hatch to the real PDF stays available (native viewer / download).
  const openPdf = page.getByRole("link", { name: /Open the PDF/ });
  await expect(openPdf).toBeVisible();
  expect(await openPdf.getAttribute("href")).toBe(PDF_URL);
});

test("1024px desktop: proposal preview keeps the iframe PDF", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  const iframe = page.getByTestId("proposal-pdf-iframe");
  await expect(iframe).toBeVisible();
  expect(await iframe.getAttribute("src")).toBe(PDF_URL);
  await expect(page.getByTestId("proposal-mobile-view")).toHaveCount(0);
  const geometry = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(geometry.scrollWidth).toBeLessThanOrEqual(1024);
});
