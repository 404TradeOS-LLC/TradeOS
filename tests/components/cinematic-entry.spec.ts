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
const webRequire = createRequire(resolve("web/package.json"));
let directory: string, css: string;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  directory = mkdtempSync(join(tmpdir(), "tradeos-entry-"));
  writeFileSync(
    join(directory, "entry.tsx"),
    `import React from 'react';import {createRoot} from 'react-dom/client';import {LoginEntry} from '@/components/entry/login-entry';createRoot(document.getElementById('root')).render(<LoginEntry/>);`,
  );
  // Only Next navigation/image adapters and the server transport are synthetic.
  // Production React, entry components, controls, CSS and renderer are bundled.
  writeFileSync(
    join(directory, "next-link.tsx"),
    `import React from 'react';export default function Link(props){return <a {...props}/>}`,
  );
  writeFileSync(
    join(directory, "next-image.tsx"),
    `import React from 'react';export default function Image({priority,...props}){return <img {...props}/>}`,
  );
  writeFileSync(
    join(directory, "auth.ts"),
    `export async function loginAction(_previous,form){window.loginCalls=(window.loginCalls||0)+1;return new Promise(resolve=>{window.failLogin=()=>resolve({error:'Email or password is incorrect.'})})}`,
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
  // CSS modules' only export is root; unwrap :global for this standalone harness.
  css =
    globalCss.css +
    "\n" +
    readFileSync("web/src/components/entry/entry.module.css", "utf8").replace(
      /:global\(([^)]+)\)/g,
      "$1",
    );
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});
async function open(page: Page) {
  await page.route("http://entry.test/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") {
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>TradeOS isolated entry test</title><style>${css}</style><body><div id="root"></div><script src="/bundle.js"></script></body></html>`,
      });
      return;
    }
    const file = pathname.startsWith("/entry/")
      ? resolve("web/public" + pathname)
      : join(directory, basename(pathname));
    if (!existsSync(file)) {
      await route.fulfill({ status: 404, body: "Not found" });
      return;
    }
    await route.fulfill({
      contentType: file.endsWith(".js")
        ? "text/javascript"
        : file.endsWith(".svg")
          ? "image/svg+xml"
          : "font/woff2",
      body: readFileSync(file),
    });
  });
  await page.goto("http://entry.test/");
}
for (const width of [390, 768, 1024, 1440]) {
  test(`entry validation, recovery and pending failure at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page);
    await expect(
      page.getByRole("dialog", { name: "TradeOS introduction" }),
    ).toHaveCount(0);
    const email = page.getByLabel("Email", { exact: true }),
      password = page.getByLabel("Password", { exact: true }),
      submit = page.getByRole("button", { name: "Sign in", exact: true });
    for (const field of [email, password, submit])
      expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await submit.click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    expect(
      await page.evaluate(
        () => (window as unknown as { loginCalls?: number }).loginCalls || 0,
      ),
    ).toBe(0);
    await email.fill("synthetic@example.test");
    await password.fill("synthetic-test-password");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(password).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await submit.click();
    await expect(
      page.getByRole("button", { name: "Signing in…" }),
    ).toBeDisabled();
    expect(
      await page.evaluate(
        () => (window as unknown as { loginCalls: number }).loginCalls,
      ),
    ).toBe(1);
    await page.evaluate(() =>
      (window as unknown as { failLogin(): void }).failLogin(),
    );
    await expect(page.getByRole("alert")).toHaveText(
      "Email or password is incorrect.",
    );
    await expect(email).toHaveValue("synthetic@example.test");
    await expect(password).toHaveValue("synthetic-test-password");
    await expect(submit).toBeEnabled();
    await expect(
      page.getByRole("link", { name: "Forgot password?" }),
    ).toHaveAttribute("href", "/forgot-password");
    await expect(
      page.getByRole("link", { name: "Create one" }),
    ).toHaveAttribute("href", "/signup");
    await page.screenshot({
      path: test.info().outputPath(`entry-failure-${width}.png`),
      fullPage: true,
    });
  });
}
test("first and returning intro complete on schedule and support keyboard skip", async ({
  page,
}) => {
  // Two full intro cycles plus a reload under a software renderer: the
  // 30s default budget is tight on loaded/shared machines (this test
  // has been observed at 34s under load 26 with every assertion otherwise
  // passing), so allow 120s of wall clock. No assertion is relaxed.
  test.setTimeout(120_000);
  // Deterministic timing: install Playwright's virtual clock before the
  // page loads, so both intro exit timers run on fake time. Advancing the
  // clock replaces the wall-clock race this test used to have (a real 4s
  // timer against a 6s assertion window) and the init script that stretched
  // the returning timer to 60s so Escape could be exercised. No assertion
  // is weakened: the 4s/2.5s durations are still read from the rendered
  // styles, and Tab, Escape, and Skip semantics are still exercised.
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  const intro = page.getByRole("dialog", { name: "TradeOS introduction" });
  // The exit animation lives on the `.intro-film` layer inside the dialog
  // wrapper (the skip control was lifted out of it so no animation runs
  // on any of its ancestors); assert the duration there, not on the
  // dialog itself.
  const film = intro.locator(".intro-film");
  await expect(film).toHaveCSS("animation-duration", "4s");
  await expect(page.getByRole("button", { name: "Skip intro" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Skip intro" })).toBeFocused();
  await page.clock.runFor(4000);
  await expect(intro).toBeHidden();
  await expect(page.getByLabel("Email", { exact: true })).toBeEnabled();
  // Resume the clock before the reload so the returning leg runs on real
  // time. The virtual clock does NOT freeze the exit timer across a
  // reload: it advances during Playwright's own waits, and the reload
  // wait alone can advance it past the 2.5s returning timer — the intro
  // then dismisses during the reload, before any post-reload assertion
  // observes it (proven by probe: mount, load 3.4s later, removal 112ms
  // after that). Freezing with pauseAt is not an alternative: the intro
  // only opens inside a requestAnimationFrame callback and a paused clock
  // never fires rAF, so it never mounts at all. With the clock resumed,
  // the returning timer runs 2.5s of real time from mount and the
  // post-reload expects — which resolve in well under a second —
  // comfortably beat it. Never add a waitForTimeout here: it advances
  // the fake clock and would fire the returning timer.
  await page.clock.resume();
  // Resolve the reload on DOMContentLoaded, not on `load`: the intro
  // mounts (via rAF) seconds BEFORE the load event fires — the dynamic
  // cinema chunk delays `load` — so by the time a default reload
  // resolves, the 2.5s returning timer has already fired and the intro
  // is gone before any post-reload assertion observes it (proven by
  // probe: mount, load 3.4s later, removal 112ms after that). Returning
  // on DOMContentLoaded lets the expects poll for the dialog as it
  // mounts, inside its 2.5s window, instead of racing a timer that
  // started before the wait ended.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(film).toHaveCSS("animation-duration", "2.5s");
  await expect(page.getByRole("button", { name: "Skip intro" })).toBeFocused();
  await expect(intro).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(intro).toBeHidden();
  // Flush the focus-restore rAF deterministically.
  await page.clock.runFor(100);
  await expect(
    page.getByRole("heading", { name: "Welcome back." }),
  ).toBeFocused();
});
test("intro dismisses on the wall-clock schedule in a real browser", async ({
  page,
}) => {
  // Real-browser regression for the login intro overstay: no virtual clock
  // is installed, so the exit timer runs on wall-clock time and any
  // main-thread block that delays it shows up as a failure instead of being
  // masked by fake time.
  //
  // The film's lifetime is measured in-page with a MutationObserver, not
  // with Playwright's visibility polling: the very main-thread blocks this
  // test guards against delay Playwright's observation of the dialog by
  // seconds (on one run the dialog was reported visible only 202ms before
  // it detached, although its timer had run for the full 2.5s), so polled
  // timings are meaningless here. The observer records performance.now()
  // as a microtask right after the mutating commit, which is accurate to
  // milliseconds. Bounds are the intended durations plus 1.5s of
  // scheduling slack, measured from the moment the film mounts (the exit
  // timer's own start): 4s + 1.5s first visit, 2.5s + 1.5s returning.
  // Measuring from navigation instead would conflate bundle/mount overhead
  // (~2s on software renderers, highly variable) with the timer and make
  // the test flaky. The empty-submit click after each dismissal proves the
  // film no longer intercepts pointer events on the sign-in form.
  await page.addInitScript(() => {
    const w = window as unknown as {
      __introTiming: { added?: number; removed?: number };
    };
    w.__introTiming = {};
    const record = () => {
      const present = !!document.querySelector(
        '[aria-label="TradeOS introduction"]',
      );
      const now = performance.now();
      if (present && w.__introTiming.added === undefined)
        w.__introTiming.added = now;
      if (
        !present &&
        w.__introTiming.added !== undefined &&
        w.__introTiming.removed === undefined
      )
        w.__introTiming.removed = now;
    };
    new MutationObserver(record).observe(document, {
      childList: true,
      subtree: true,
    });
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const readTiming = () =>
    page.evaluate(() => {
      const w = window as unknown as {
        __introTiming: { added?: number; removed?: number };
      };
      return w.__introTiming;
    });
  // Wait for the in-page observer to record both the mount and the
  // dismissal. This deliberately does not gate on Playwright's visibility
  // polling: the observer runs as a microtask in the page, so it records
  // the true mount/dismissal moments even while the main thread is busy.
  const waitTiming = async (label: string) => {
    const deadline = Date.now() + 15000;
    for (;;) {
      const t = await readTiming();
      if (t.added !== undefined && t.removed !== undefined) return t;
      if (Date.now() > deadline)
        throw new Error(
          `${label}: intro timing incomplete after 15s (added=${t.added}, removed=${t.removed})`,
        );
      await page.waitForTimeout(100);
    }
  };
  const dismissAndProveReachable = async () => {
    const email = page.getByLabel("Email", { exact: true });
    await expect(email).toBeEnabled();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
  };
  await open(page);
  const first = await waitTiming("first-visit intro");
  const firstMs = first.removed! - first.added!;
  console.log(`first-visit intro visible for ${Math.round(firstMs)}ms`);
  expect(firstMs).toBeLessThanOrEqual(5500);
  await dismissAndProveReachable();
  await page.reload();
  const returning = await waitTiming("returning intro");
  const returningMs = returning.removed! - returning.added!;
  console.log(
    `returning intro visible for ${Math.round(returningMs)}ms`,
  );
  expect(returningMs).toBeLessThanOrEqual(4000);
  await dismissAndProveReachable();
});
test("GPU failure and blocked storage retain a skippable vector fallback", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw Error("Storage unavailable");
      },
    });
    const native = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: Parameters<typeof native>
    ) {
      if (String(args[0]).startsWith("webgl")) return null;
      return Reflect.apply(native, this, args);
    } as typeof native;
  });
  await open(page);
  const intro = page.getByRole("dialog", { name: "TradeOS introduction" });
  await expect(intro).toBeVisible();
  await expect(intro.locator(".film-fallback")).toBeVisible();
  await page.getByRole("button", { name: "Skip intro" }).click();
  await expect(intro).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Welcome back." }),
  ).toBeFocused();
});

test("skip intro is tappable at 390px with the live film running", async ({
  browser,
}) => {
  // Same headroom as the keyboard test above: the 30s default budget is
  // tight on loaded/shared machines (tap dispatch alone took 3.5s under
  // load). No assertion is relaxed — the timer is neutralized, so extra
  // wall clock cannot let the timer pass the test.
  test.setTimeout(120_000);
  // Beta Dec 1 (Billy's iPhone, staging): the "Skip intro" button was
  // unclickable and the intro had to finish on its own — a forced wait on
  // every login. Reproduction, pre-fix, at 390px with WebGL live:
  // elementFromPoint at the button centre WAS the button and a raw pointer
  // click dismissed the intro, so no film layer overlays it and the
  // handler works — but a plain locator click failed intermittently (1 in
  // 3 immediate clicks lost the race): its multi-round-trip actionability
  // sequence — "visible, enabled and stable", then "scrolling into view"
  // — ran against the 4s auto-dismiss fuse, and the intro detached before
  // the click dispatched. The button also sat a flat 20px from the
  // viewport bottom with no safe-area clearance, inside the
  // home-indicator / gesture-navigation zone on notched phones.
  //
  // The fix lifts the skip control out of the `film-exit`-animated
  // `.intro-film` section into its own non-animated top layer of the same
  // dialog (no animated ancestor, no film layer above it), marks the film
  // canvas and timeline `pointer-events: none`, gives the button
  // `touch-action: manipulation`, and clears the safe area on phones.
  //
  // This test drives the control the way a finger does: a real touch tap
  // at the button's centre in a touch-capable 390px viewport, with WebGL
  // live. A locator click is deliberately NOT used: under the live 4s
  // fuse its actionability round-trips race the auto-dismiss and the test
  // would flake on a slow renderer even when the button is fine (proven
  // pre-fix). The virtual clock is deliberately NOT used either: it does
  // not deterministically freeze the exit timer in this harness
  // (Playwright's own waits advance it), so the test instead spends as
  // little of the 4s fuse as possible before the tap — one evaluate for
  // the hit-target probe, the animated-ancestor guard, and the button
  // rect, then a single tap dispatch. The tap and the 4s timer call the
  // same onComplete, so the timer is NEUTRALIZED for this test (see the
  // init script below): a default-timeout toBeHidden() (5s) would pass
  // on the timer at ~4s and prove nothing about the tap (Codex P2,
  // #1223). In-page timing bounds were tried first and rejected: under
  // load this harness cannot beat the 4s fuse — tap dispatch alone took
  // 3.5s and the main thread blocked for 4s+ — so any bound measured
  // against the fuse is flaky for harness reasons, not button reasons.
  // With the timer deferred, the tap is the only dismissal path left,
  // so a pass proves the tap. The 4s duration itself is covered by the
  // wall-clock test above and the keyboard test (animation-duration 4s).
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const mob = await context.newPage();
  try {
    // Neutralize the intro's auto-dismiss timer for this test only:
    // the exactly-4000ms setTimeout is deferred to 60s, so the timer
    // cannot fire while the test runs and the tap becomes the ONLY
    // dismissal path. The only setTimeout in the entry path is the exit
    // timer (cinematic-intro.tsx, ENTRY_TIMING.first = 4000), so the
    // override touches nothing else; clearTimeout is untouched and the
    // component's cleanup still works (the wrapper returns the native
    // timeout id). The interception is counted and asserted after the
    // tap, so a product change to the duration fails loudly instead of
    // silently reopening the hole Codex flagged.
    await mob.addInitScript(() => {
      const w = window as unknown as { __neutralizedExitTimers: number };
      w.__neutralizedExitTimers = 0;
      const nativeSetTimeout = window.setTimeout.bind(window);
      window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
        if (timeout === 4000) {
          w.__neutralizedExitTimers += 1;
          timeout = 60000;
        }
        return nativeSetTimeout(handler, timeout, ...args);
      }) as typeof window.setTimeout;
    });
    await mob.emulateMedia({ reducedMotion: "no-preference" });
    await open(mob);
    const intro = mob.getByRole("dialog", { name: "TradeOS introduction" });
    await expect(intro).toBeVisible();
    const probe = await mob.evaluate(() => {
      const button = document.querySelector(
        ".skip-film",
      ) as HTMLElement | null;
      if (!button)
        return { hit: "no .skip-film in DOM", animated: ["missing"], rect: null };
      const r = button.getBoundingClientRect();
      const el = document.elementFromPoint(
        r.x + r.width / 2,
        r.y + r.height / 2,
      );
      const hit =
        !el
          ? "elementFromPoint returned null"
          : el === button || button.contains(el)
            ? "skip button"
            : `${el.tagName.toLowerCase()}.${String(el.className).split(" ").join(".")}`;
      const animated: string[] = [];
      for (
        let node: HTMLElement | null = button;
        node;
        node = node.parentElement as HTMLElement | null
      ) {
        for (const a of node.getAnimations()) {
          if (a.playState === "running")
            animated.push(
              `${node.tagName.toLowerCase()}.${String(node.className).split(" ").join(".")}:${(a as CSSAnimation).animationName}`,
            );
        }
      }
      return {
        hit,
        animated,
        rect: { x: r.x, y: r.y, width: r.width, height: r.height },
      };
    });
    expect(probe.hit).toBe("skip button");
    expect(probe.animated).toEqual([]);
    expect(probe.rect, "skip button box").not.toBeNull();
    const { x, y, width, height } = probe.rect!;
    await mob.touchscreen.tap(x + width / 2, y + height / 2);
    // With the exit timer deferred to 60s, the ONLY way the dialog hides
    // within the default 5s wait is the tap's onComplete. If the tap
    // misses, the dialog stays and this times out instead of passing on
    // the timer.
    await expect(intro).toBeHidden();
    await expect(
      mob.getByRole("heading", { name: "Welcome back." }),
    ).toBeFocused();
    // Self-check: the exit timer really was neutralized — otherwise the
    // toBeHidden() above could have passed on the 4s timer.
    const neutralized = await mob.evaluate(() => {
      const w = window as unknown as { __neutralizedExitTimers: number };
      return w.__neutralizedExitTimers;
    });
    expect(
      neutralized,
      "no 4000ms exit timer was intercepted — the neutralization did not apply (did the intro duration change?)",
    ).toBeGreaterThan(0);
  } finally {
    await context.close();
  }
});


test("narrow viewport keeps the fallback logo inside the frame through the exit beat", async ({
  page,
}) => {
  // Beta Dec 1: on a 390px phone the intro's exit beat blew the logo to
  // 1.7x its fitted size — the wordmark was cut off on both sides while
  // the film faded over the sign-in form ("cut off or jumbled"). The
  // narrow-viewport keyframes hold the logo at its fitted size, so seek
  // the film animations to the exit beat (92.5% of 4s) with a negative
  // delay and assert both logo parts stay inside the viewport. WebGL is
  // blocked so the vector fallback is the visible path.
  await page.addInitScript(() => {
    const native = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: Parameters<typeof native>
    ) {
      if (String(args[0]).startsWith("webgl")) return null;
      return Reflect.apply(native, this, args);
    } as typeof native;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  const intro = page.getByRole("dialog", { name: "TradeOS introduction" });
  await expect(intro).toBeVisible();
  await page.evaluate(() => {
    for (const el of document.querySelectorAll(
      ".film-logo, .film-emblem, .film-word",
    )) {
      (el as HTMLElement).style.animationDelay = "-3700ms";
    }
  });
  await page.waitForTimeout(100);
  const boxes = await page.evaluate(() => {
    const box = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    return { emblem: box(".film-emblem"), word: box(".film-word") };
  });
  for (const [name, b] of Object.entries(boxes)) {
    expect(b, `${name} box`).not.toBeNull();
    expect(b!.x, `${name} left edge`).toBeGreaterThanOrEqual(-1);
    expect(b!.x + b!.w, `${name} right edge`).toBeLessThanOrEqual(391);
    expect(b!.y, `${name} top edge`).toBeGreaterThanOrEqual(-1);
    expect(b!.y + b!.h, `${name} bottom edge`).toBeLessThanOrEqual(845);
  }
});

