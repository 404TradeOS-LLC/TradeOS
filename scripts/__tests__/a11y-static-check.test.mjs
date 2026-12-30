import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { scanLayout, scanSource } from "../a11y-static-check.mjs";

test("img requires alt; empty alt (decorative) passes", () => {
  assert.equal(scanSource('<img src="/x.png" />').length, 1);
  assert.equal(scanSource('<img src="/x.png" alt="" />').length, 0);
  assert.equal(scanSource('<img\n  src={url}\n  alt="Job photo"\n/>').length, 0);
});

test("div/span onClick requires a role or the backdrop opt-out", () => {
  assert.equal(scanSource("<div onClick={go}>Open</div>").length, 1);
  assert.equal(scanSource('<span onClick={go} role="button" tabIndex={0}>Open</span>').length, 0);
  assert.equal(
    scanSource('<div className="backdrop" onClick={close} data-a11y-backdrop />').length,
    0,
  );
  assert.equal(scanSource("<div>No handler</div>").length, 0);
  assert.equal(scanSource("<button onClick={go}>Open</button>").length, 0);
});

test("anchor requires href", () => {
  assert.equal(scanSource("<a onClick={go}>Open</a>").length, 1);
  assert.equal(scanSource('<a href="/jobs">Jobs</a>').length, 0);
});

test("root layout must declare html lang", () => {
  assert.equal(scanLayout('<html lang="en">').length, 0);
  assert.equal(scanLayout("<html>").length, 1);
});

test("current web tree is clean (S095 baseline pinned)", () => {
  const out = execFileSync("node", ["scripts/a11y-static-check.mjs"], {
    encoding: "utf8",
  });
  assert.match(out, /clean/);
});

test("placeholder-only control requires an accessible name source", () => {
  assert.equal(scanSource('<Input placeholder="Code" value={v} onChange={(e) => set(e)} />').length, 1);
  assert.equal(scanSource('<Input aria-label="Code" placeholder="Code" />').length, 0);
  assert.equal(scanSource('<Input id="code" placeholder="Code" />').length, 0);
  assert.equal(scanSource('<label>Code<Input placeholder="EA" /></label>').length, 0);
  assert.equal(scanSource('<Field label="Unit"><Input placeholder="EA" /></Field>').length, 0);
  // Tightened 2026-12-30 (S095 remainder): the name rule no longer
  // requires a placeholder — an unnamed control is unnamed either way.
  assert.equal(scanSource("<Input value={v} />").length, 1);
  assert.equal(scanSource('<input type="hidden" name="id" value={v} />').length, 0);
  assert.equal(scanSource('<input type="file" aria-label="Add a photo" className="hidden" />').length, 0);
  assert.equal(scanSource("<textarea {...props} />").length, 0); // primitive spread
  assert.equal(scanSource('<select value={v}><option value="a">A</option></select>').length, 1);
  assert.equal(scanSource('<label>Status<select value={v} /></label>').length, 0);
});

test("icon-only button requires aria-label", () => {
  assert.equal(scanSource('<Button onClick={go}><Search className="size-4" /></Button>').length, 1);
  assert.equal(
    scanSource('<Button aria-label="Search" onClick={go}><Search className="size-4" /></Button>').length,
    0,
  );
  assert.equal(
    scanSource('<Button onClick={go}>{pending ? <Loader2 /> : <Search />}</Button>').length,
    1,
  );
  assert.equal(scanSource('<Button onClick={go}><Search /> Search</Button>').length, 0);
  assert.equal(scanSource('<button onClick={go}><X /><span className="sr-only">Close</span></button>').length, 0);
});

test("error paragraph requires role=alert unless it is a describedby target", () => {
  assert.equal(scanSource('<p className="text-sm text-destructive">{error}</p>').length, 1);
  assert.equal(scanSource('<p role="alert" className="text-sm text-destructive">{error}</p>').length, 0);
  assert.equal(scanSource('<p id="quantity-error" className="text-xs text-destructive">Bad qty</p>').length, 0);
  // Conditional cn() emphasis (overdue amount) is not an error message.
  assert.equal(
    scanSource('<p className={cn("font-semibold", overdue ? "text-destructive" : "text-foreground")}>$5</p>').length,
    0,
  );
});

test("nav landmark and iframe require names", () => {
  assert.equal(scanSource('<nav className="flex"><a href="/a">A</a></nav>').length, 1);
  assert.equal(scanSource('<nav aria-label="Sections"><a href="/a">A</a></nav>').length, 0);
  assert.equal(scanSource('<nav aria-label={label}><a href="/a">A</a></nav>').length, 0);
  assert.equal(scanSource('<iframe src={url} className="w-full" />').length, 1);
  assert.equal(scanSource('<iframe src={url} title="Proposal PDF Preview" />').length, 0);
  // Prose mentions in full-line comments are not markup.
  assert.equal(scanSource("// the <nav> below and an <iframe> embed\n<div />").length, 0);
});

test("dialog role requires an accessible name", () => {
  assert.equal(scanSource('<div role="dialog" aria-modal="true">Hi</div>').length, 1);
  assert.equal(scanSource('<div role="dialog" aria-label="What\'s new">Hi</div>').length, 0);
  assert.equal(
    scanSource('<div role="alertdialog" aria-labelledby="t"><h2 id="t">Sure?</h2></div>').length,
    0,
  );
});

test("icon-only link requires aria-label", () => {
  assert.equal(scanSource('<Link href="/settings"><Settings className="size-4" /></Link>').length, 1);
  assert.equal(
    scanSource('<Link href="/settings" aria-label="Settings"><Settings className="size-4" /></Link>').length,
    0,
  );
  assert.equal(scanSource('<a href="/jobs"><Briefcase /> Jobs</a>').length, 0);
});

test("positive tabIndex and disabled zoom are refused", () => {
  assert.equal(scanSource("<div tabIndex={2}>x</div>").length, 1);
  assert.equal(scanSource('<div tabIndex="1">x</div>').length, 1);
  assert.equal(scanSource("<div tabIndex={0}>x</div>").length, 0);
  assert.equal(scanSource("<main tabIndex={-1}>x</main>").length, 0);
  assert.equal(scanSource("export const viewport = { maximumScale: 1 };").length, 1);
  assert.equal(scanSource("export const viewport = { userScalable: false };").length, 1);
  assert.equal(scanSource("export const viewport = { width: 'device-width' };").length, 0);
});

test("component-level main nests inside the layout landmark", () => {
  assert.equal(
    scanSource("<main><h1>Notes</h1></main>", "web/src/components/athena/athena-review-notes.tsx").length,
    1,
  );
  assert.equal(
    scanSource("<main>{children}</main>", "web/src/components/customer-portal/portal-access-shell.tsx").length,
    0,
  );
  assert.equal(scanSource("<main><h1>Page</h1></main>", "web/src/app/login/page.tsx").length, 0);
});
