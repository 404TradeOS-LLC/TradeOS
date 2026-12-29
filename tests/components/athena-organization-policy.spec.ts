import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const webRequire = createRequire(resolve("web/package.json"));
let directory: string;
let css: string;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  directory = mkdtempSync(join(tmpdir(), "tradeos-athena-policy-components-"));
  writeFileSync(join(directory, "entry.tsx"), `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { AthenaOrganizationPolicy } from "@/components/settings/athena-organization-policy";
    createRoot(document.getElementById("root")).render(<AthenaOrganizationPolicy />);
  `);
  writeFileSync(join(directory, "loader.cjs"), `
    const ts = require(${JSON.stringify(webRequire.resolve("typescript"))});
    module.exports = source => ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 }
    }).outputText;
  `);
  const webpack = webRequire("next/dist/compiled/webpack/webpack").webpack;
  await new Promise<void>((done, fail) => webpack({
    mode: "development",
    devtool: false,
    entry: join(directory, "entry.tsx"),
    output: { path: directory, filename: "bundle.js", publicPath: "/" },
    resolve: {
      extensions: [".tsx", ".ts", ".js"],
      alias: { "@": resolve("web/src") },
      modules: [resolve("web/node_modules"), "node_modules"],
    },
    module: { rules: [{ test: /\.tsx?$/, use: join(directory, "loader.cjs") }] },
  }, (error: Error | null, stats: { hasErrors(): boolean; toString(): string }) => {
    if (error) fail(error);
    else if (stats.hasErrors()) fail(new Error(stats.toString()));
    else done();
  }));
  const result = await webRequire("postcss")([
    webRequire("@tailwindcss/postcss")({ base: resolve("web") }),
  ]).process(readFileSync("web/src/app/globals.css", "utf8"), { from: resolve("web/src/app/globals.css") });
  css = result.css;
});

test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

interface PolicyFixture {
  version: 1;
  revision: number;
  allowModelDrafts: boolean;
  allowWebResearch?: boolean;
}

async function openPolicy(page: Page, dark: boolean, initial: PolicyFixture, conflict = false) {
  const writes: unknown[] = [];
  let current = initial;
  await page.route("http://athena-policy.test/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en" class="${dark ? "dark" : ""}"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main id="root" class="p-4"></main><script src="/bundle.js"></script></body></html>`,
      });
    }
    if (pathname === "/bundle.js") {
      return route.fulfill({ contentType: "application/javascript", path: join(directory, "bundle.js") });
    }
    if (pathname === "/api/proxy/athena/organization-policy") {
      if (request.method() === "PATCH") {
        const update = request.postDataJSON();
        writes.push(update);
        if (conflict) {
          current = { version: 1, revision: 2, allowModelDrafts: false, allowWebResearch: false };
          return route.fulfill({ status: 409, json: { error: "Stale revision" } });
        }
        current = { version: 1, revision: current.revision + 1, allowModelDrafts: update.allowModelDrafts, allowWebResearch: update.allowWebResearch };
      }
      return route.fulfill({ json: current });
    }
    return route.fulfill({ status: 404 });
  });

  await page.goto("http://athena-policy.test/");
  return writes;
}

test("operator can pause drafts using the keyboard on a narrow dark layout", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const writes = await openPolicy(page, true, { version: 1, revision: 0, allowModelDrafts: true, allowWebResearch: true });
  const pause = page.getByRole("button", { name: "Pause model drafts" });
  await expect(pause).toBeVisible();

  await page.keyboard.press("Tab");
  await expect(pause).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Drafts are paused for this organization.");
  await expect(page.getByRole("button", { name: "Allow model drafts" })).toBeEnabled();
  expect(writes).toEqual([{ version: 1, expectedRevision: 0, allowModelDrafts: false, allowWebResearch: true }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("stale save keeps the desktop control unavailable until the latest policy is loaded", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const writes = await openPolicy(page, false, { version: 1, revision: 1, allowModelDrafts: true }, true);
  await page.getByRole("button", { name: "Pause model drafts" }).click();

  await expect(page.getByRole("alert")).toContainText("Another administrator changed this policy.");
  await expect(page.getByRole("button", { name: "Pause model drafts" })).toHaveCount(0);
  await page.getByRole("button", { name: "Reload policy" }).click();

  await expect(page.getByRole("status")).toHaveText("Drafts are paused for this organization.");
  await expect(page.getByRole("button", { name: "Allow model drafts" })).toBeEnabled();
  expect(writes).toEqual([{ version: 1, expectedRevision: 1, allowModelDrafts: false, allowWebResearch: false }]);
});
