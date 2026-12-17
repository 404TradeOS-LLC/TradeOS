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

// Beta fix-list item #8 (Dec 1, 2026, phone ~390px): the sticky Control Dock
// (Today / Dispatch / Create / Work / More) overlapped page content and
// buttons on nearly every screen — "Finalize estimate", CO-1 Approve/Reject,
// proposal totals, PDF text. Root cause: the shell carries two different
// dock-height assumptions and the smaller one is wrong. The (app) `<main>`
// clears the dock with 5.5rem of bottom padding, but every element that
// parks itself "just above the dock" — StickyTaskAction, the Athena
// composer, the job Athena sheet — uses 4.5rem, while the dock actually
// renders ~76.5px tall at 390px. Those parked bars ride ~4.5px too low, so
// their bottom edge slides underneath the dock pill whenever they are
// stuck/fixed. The fix puts one measured dock height in globals.css and
// derives every offset from it.
//
// This spec bundles the real production shell — AppNav (Control Dock),
// the (app) layout's real `<main>` class, and StickyTaskAction (the
// "Finalize estimate" pattern) — with the real compiled globals.css, at a
// 390px phone viewport, and asserts bottom-of-page buttons end up fully
// above the dock. It follows the tests/components/cinematic-entry.spec.ts
// isolated-webpack-harness precedent.
const webRequire = createRequire(resolve("web/package.json"));
let directory: string, css: string, mainClass: string;

const UNSAFE_JS_CHAR_MAP: Record<string, string> = {
  "<": "\\u003C",
  ">": "\\u003E",
  "/": "\\u002F",
  "\\": "\\\\",
  "\b": "\\b",
  "\f": "\\f",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\0": "\\0",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

function escapeUnsafeChars(str: string): string {
  return str.replace(/[<>\/\\\b\f\n\r\t\0\u2028\u2029]/g, (ch) => UNSAFE_JS_CHAR_MAP[ch]);
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  // The entry renders the layout's real <main> class, read from the layout
  // source so the test tracks the production shell instead of a copy.
  const layoutSource = readFileSync(
    resolve("web/src/app/(app)/layout.tsx"),
    "utf8",
  );
  const mainMatch = layoutSource.match(/<main[^>]*className="([^"]+)"/);
  if (!mainMatch) {
    throw new Error(
      "(app)/layout.tsx: could not extract the <main> className — the shell shape changed; update this spec.",
    );
  }
  mainClass = mainMatch[1];

  // CodeQL js/bad-code-sanitization: mainClass is read from the repo's own
  // layout source and embedded in the generated harness entry below. It must
  // only ever hold Tailwind class names, so reject anything outside that
  // alphabet before it reaches the generated code. (JSON.stringify already
  // emits it as an escaped string literal; this is the allowlist on top.)
  if (!/^[A-Za-z0-9 _\-/:.\[\]#%()+]+$/.test(mainClass)) {
    throw new Error(
      "(app)/layout.tsx: extracted <main> className holds characters outside the Tailwind class alphabet — refusing to embed it in the harness entry.",
    );
  }

  directory = mkdtempSync(join(tmpdir(), "tradeos-bottom-nav-"));
  writeFileSync(
    join(directory, "entry.tsx"),
    `import React from 'react';import {createRoot} from 'react-dom/client';import {QueryClient, QueryClientProvider} from '@tanstack/react-query';import {AppNav} from '@/components/shared/app-nav';import {StickyTaskAction} from '@/components/shared/sticky-task-action';import {Button} from '@/components/ui/button';import {GlobalCommandPaletteProvider} from '@/components/shared/global-command-palette';const queryClient=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});function Shell(){return <QueryClientProvider client={queryClient}><GlobalCommandPaletteProvider><div className="flex flex-1 flex-col"><AppNav email="synthetic@example.test" currentRole="owner" currentOrgId="org-synthetic" workspaceMemberships={[]} /><main id="main-content" tabIndex={-1} className=${escapeUnsafeChars(JSON.stringify(mainClass))}><div style={{height:1600}} aria-hidden="true" /><div className="flex flex-wrap gap-2"><Button type="button">Approve</Button><Button type="button" variant="outline">Reject</Button></div><StickyTaskAction label="Finalize estimate" onClick={()=>{}} /></main></div></GlobalCommandPaletteProvider></QueryClientProvider>;}createRoot(document.getElementById('root')).render(<Shell/>);`,
  );
  writeFileSync(
    join(directory, "next-link.tsx"),
    `import React from 'react';export default function Link(props){return <a {...props}/>}`,
  );
  writeFileSync(
    join(directory, "next-image.tsx"),
    `import React from 'react';export default function Image({priority,...props}){return <img {...props}/>}`,
  );
  writeFileSync(
    join(directory, "next-navigation.tsx"),
    `import React from 'react';export const usePathname=()=>'/dashboard';export const useRouter=()=>({push(){},replace(){},back(){},refresh(){},prefetch(){}});export const useSearchParams=()=>new URLSearchParams();`,
  );
  writeFileSync(
    join(directory, "auth.ts"),
    `export async function logoutAction(){return undefined;}export async function switchWorkspaceAction(){return undefined;}`,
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
          alias: {
            "@/app/actions/auth": join(directory, "auth.ts"),
            "next/link": join(directory, "next-link.tsx"),
            "next/image": join(directory, "next-image.tsx"),
            "next/navigation": join(directory, "next-navigation.tsx"),
            "@": resolve("web/src"),
          },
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
  page.on("requestfailed", (req) =>
    console.log("REQUEST FAILED:", req.url(), req.failure()?.errorText),
  );
  await page.route("http://entry.test/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") {
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>TradeOS isolated bottom-nav test</title><style>${css}</style><body><div id="root"></div><script src="/bundle.js"></script></body></html>`,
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
    // Advisory API reads (dispatch-summary badge) have no server here;
    // fail them fast so the shell settles instead of retrying.
    await route.fulfill({ status: 404, body: "{}" });
  });
  await page.goto("http://entry.test/");
}

test("390px phone: bottom-of-page buttons clear the Control Dock", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  const dock = page.locator('nav[aria-label="404TradeOS Control Dock"]');
  await expect(dock).toBeVisible();

  const measure = () =>
    page.evaluate(() => {
      const box = (el: Element | null) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height };
      };
      const main = document.querySelector("#main-content");
      const dockEl = document.querySelector(
        'nav[aria-label="404TradeOS Control Dock"]',
      );
      const buttons = [...document.querySelectorAll("button")];
      const find = (label: string) =>
        buttons.find((b) => b.textContent?.trim() === label) ?? null;
      return {
        viewportHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        mainPaddingBottom: main
          ? Number.parseFloat(getComputedStyle(main).paddingBottom)
          : null,
        dockPaddingBottom: dockEl
          ? Number.parseFloat(getComputedStyle(dockEl).paddingBottom)
          : null,
        dock: box(dockEl),
        finalize: box(find("Finalize estimate")),
        approve: box(find("Approve")),
      };
    });

  // Mid-scroll: the StickyTaskAction ("Finalize estimate") is parked in its
  // stuck position above the dock. Before the fix it parked at the old
  // 4.5rem assumption — 4.5px below the dock's real top edge — so the
  // button's bottom edge slid underneath the dock pill while scrolling.
  await page.evaluate(() => window.scrollTo(0, 800));
  await page.waitForTimeout(100);
  const stuck = await measure();
  console.log("bottom-nav geometry @390px mid-scroll:", JSON.stringify(stuck));
  expect(stuck.dock, "Control Dock box").not.toBeNull();
  expect(stuck.finalize, "Finalize estimate button box").not.toBeNull();
  expect(stuck.finalize!.bottom).toBeLessThanOrEqual(stuck.dock!.top + 0.5);
  // #1393 (Dec 11, 2026): parking at the bare dock height left only ~3.5px
  // between the sticky Continue bar and the dock pill — visually on top of
  // the dock, taps ambiguous. The clearance token must leave real space.
  expect(stuck.dock!.top - stuck.finalize!.bottom).toBeGreaterThanOrEqual(8);

  // Scrolled to the bottom: the last in-flow content (CO-1 Approve/Reject
  // pattern) and the parked action must both end up fully above the dock.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(100);
  const geometry = await measure();
  console.log("bottom-nav geometry @390px bottom:", JSON.stringify(geometry));

  expect(geometry.dock, "Control Dock box").not.toBeNull();
  expect(geometry.finalize, "Finalize estimate button box").not.toBeNull();
  expect(geometry.approve, "Approve button box").not.toBeNull();
  expect(geometry.mainPaddingBottom, "main padding-bottom").not.toBeNull();
  // The shell's content clearance must be at least the dock's own height:
  // in-flow content may never end up underneath it.
  expect(geometry.mainPaddingBottom!).toBeGreaterThanOrEqual(
    geometry.dock!.height,
  );
  // The dock itself keeps its 0.75rem safe-area bottom padding (headless
  // env(safe-area-inset-bottom) is 0, so this is exactly 12px).
  expect(geometry.dockPaddingBottom!).toBeGreaterThanOrEqual(12);
  // Neither bottom-of-page button may intersect the dock.
  expect(geometry.finalize!.bottom).toBeLessThanOrEqual(
    geometry.dock!.top + 0.5,
  );
  expect(geometry.approve!.bottom).toBeLessThanOrEqual(geometry.dock!.top + 0.5);
  // The dock stays inside the viewport.
  expect(geometry.dock!.bottom).toBeLessThanOrEqual(
    geometry.viewportHeight + 0.5,
  );
  // No horizontal overflow at phone width.
  expect(geometry.scrollWidth).toBeLessThanOrEqual(390);
});

test("1024px tablet: sticky action stays parked above the still-fixed dock", async ({
  page,
}) => {
  // #1393: StickyTaskAction used to go static at md while the Control Dock
  // stays fixed until 1900px, so at tablet widths the in-flow Continue
  // button slid underneath the dock mid-scroll and the dock (z-40)
  // intercepted its taps. It must remain sticky-parked above the dock at
  // every width where the dock is visible.
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  const dock = page.locator('nav[aria-label="404TradeOS Control Dock"]');
  await expect(dock).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 800));
  await page.waitForTimeout(100);
  const geometry = await page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height };
    };
    const buttons = [...document.querySelectorAll("button")];
    return {
      viewportHeight: window.innerHeight,
      dock: box(document.querySelector('nav[aria-label="404TradeOS Control Dock"]')),
      finalize: box(buttons.find((b) => b.textContent?.trim() === "Finalize estimate") ?? null),
    };
  });
  console.log("bottom-nav geometry @1024px mid-scroll:", JSON.stringify(geometry));
  expect(geometry.dock, "Control Dock box").not.toBeNull();
  expect(geometry.finalize, "Finalize estimate button box").not.toBeNull();
  // Parked, not scrolled away: the button is inside the viewport, fully
  // above the dock with clearance, mid-scroll.
  expect(geometry.finalize!.bottom).toBeLessThanOrEqual(geometry.dock!.top - 8);
  expect(geometry.finalize!.top).toBeGreaterThanOrEqual(0);
});
