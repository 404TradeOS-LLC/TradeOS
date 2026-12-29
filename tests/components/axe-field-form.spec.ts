import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, join, basename } from "node:path";
import { tmpdir } from "node:os";

// Axe gate (2026-12-27 observability/a11y audit): no automated accessibility
// check ran anywhere in CI, so contrast/label/target regressions shipped
// silently (input border at 1.33:1, sub-44px field links). Authenticated
// pages cannot render in this isolated harness, so this bundles the real
// production form primitives (Input, SelectField, Textarea, Button,
// Checkbox, Label) with the real compiled globals.css — the same webpack
// harness precedent as mobile-bottom-nav-overlap.spec.ts — plus the field
// page's two link class strings extracted from its source, so the gate
// tracks production classes instead of a copy. The input-border 3:1 ratio
// itself is pinned numerically in web/src/app/globals-tokens.test.ts
// (axe's color-contrast rule checks text, not control boundaries).
const webRequire = createRequire(resolve("web/package.json"));
let directory: string, css: string;

function fieldLinkClass(source: string, marker: string): string {
  const index = source.indexOf(marker);
  if (index === -1) throw new Error(`field page: marker not found: ${marker}`);
  const before = source.slice(Math.max(0, index - 600), index);
  const matches = [...before.matchAll(/className="([^"]+)"/g)];
  const last = matches[matches.length - 1];
  if (!last?.[1]) throw new Error(`field page: no className before ${marker}`);
  if (!/^[A-Za-z0-9 _\-/:.[\]#%()+]+$/.test(last[1])) {
    throw new Error(`field page: className before ${marker} outside Tailwind alphabet`);
  }
  return last[1];
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const fieldSource = readFileSync(resolve("web/src/app/(app)/field/page.tsx"), "utf8");
  const directionsClass = fieldLinkClass(fieldSource, "Open directions");
  const athenaClass = fieldLinkClass(fieldSource, "Ask Athena");

  directory = mkdtempSync(join(tmpdir(), "tradeos-axe-"));
  writeFileSync(
    join(directory, "entry.tsx"),
    `import React from 'react';import {createRoot} from 'react-dom/client';` +
      `import {Button} from '@/components/ui/button';import {Input} from '@/components/ui/input';` +
      `import {SelectField} from '@/components/ui/select-field';import {Textarea} from '@/components/ui/textarea';` +
      `import {Label} from '@/components/ui/label';import {Checkbox} from '@/components/ui/checkbox';` +
      `function Form(){return <main className="mx-auto grid max-w-md gap-4 p-4">` +
      `<h1 className="text-xl font-semibold">Field job</h1>` +
      `<a href="https://maps.example.test/" data-field-target className=${JSON.stringify(directionsClass)}>Open directions</a>` +
      `<a href="/athena" data-field-target className=${JSON.stringify(athenaClass)}>Ask Athena</a>` +
      `<div className="grid gap-2"><Label htmlFor="amount">Expense amount</Label>` +
      `<Input id="amount" name="amount" inputMode="decimal" className="min-h-11" /></div>` +
      `<SelectField label="Category" name="category" className="min-h-11">` +
      `<option value="materials">Materials</option><option value="fuel">Fuel</option></SelectField>` +
      `<div className="grid gap-2"><Label htmlFor="note">Job note</Label>` +
      `<Textarea id="note" name="note" rows={3} /></div>` +
      `<label className="flex min-h-11 items-center gap-3 text-sm"><Checkbox name="done" /> Mark task complete</label>` +
      `<Button type="submit" className="min-h-11 w-full">Save</Button>` +
      `</main>;}createRoot(document.getElementById('root')).render(<Form/>);`,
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
        output: { path: directory, filename: "bundle.js", chunkFilename: "[name].js", publicPath: "/" },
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
      (error: Error | null, stats: { hasErrors(): boolean; toString(): string }) =>
        error ? fail(error) : stats.hasErrors() ? fail(Error(stats.toString())) : done(),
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
  await page.route("http://axe.test/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") {
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>TradeOS field form axe gate</title><style>${css}</style><body><div id="root"></div><script src="/bundle.js"></script></body></html>`,
      });
      return;
    }
    const file = join(directory, basename(pathname));
    if (pathname === "/bundle.js" && existsSync(file)) {
      await route.fulfill({ contentType: "text/javascript", body: readFileSync(file) });
      return;
    }
    await route.fulfill({ status: 404, body: "{}" });
  });
  await page.goto("http://axe.test/");
  await page.getByRole("heading", { name: "Field job" }).waitFor();
}

test("field form primitives pass axe WCAG 2.1 AA with 44px field targets", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
  ).toEqual([]);

  const heights = await page.$$eval("[data-field-target]", (elements) =>
    elements.map((element) => element.getBoundingClientRect().height),
  );
  expect(heights).toHaveLength(2);
  for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
});
