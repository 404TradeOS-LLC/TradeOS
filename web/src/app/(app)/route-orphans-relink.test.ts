import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Route-orphans re-link (Billy, 2026-12-27): both pages stay, each gains one
// inbound link from its operator surface. Knowledge coverage is diagnostics,
// so it links from Settings — never from the dashboard (the dashboard
// resilience test pins that side). Permit tasks link from the Permits topic
// in Codes & Permits. Davis-Bacon sync stays manual-only: no cron entry.

function readSource(relativePath: string): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return fs.readFileSync(path.join(here, relativePath), "utf8");
}

test("Settings links to the knowledge-coverage operator page", () => {
  const source = readSource("settings/page.tsx");
  assert.match(source, /href="\/dashboard\/knowledge-coverage"/);
  assert.match(source, /Knowledge coverage/);
});

test("Codes & Permits links to permit tasks when the Permits topic is selected", () => {
  const source = readSource("costbook/codes/page.tsx");
  assert.match(source, /topic === "permits"/);
  assert.match(source, /href="\/costbook\/codes\/permits"/);
  assert.match(source, /Permit tasks &amp; fee reviews/);
});

test("Davis-Bacon sync has no scheduled cron invocation (manual-only)", () => {
  const vercel = JSON.parse(readSource("../../../../app/vercel.json")) as {
    crons?: { path: string }[];
  };
  const paths = (vercel.crons ?? []).map((cron) => cron.path);
  assert.ok(!paths.includes("/api/cron/davis-bacon-sync"));
});
