import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

// Nav contract (audit finding 22, Dec 27 2026): several held draft PRs edit
// the same navigation surfaces in parallel — app-nav (#1672 Schedule rename,
// #1682 Invoices entry, #1686 Customers merge), Settings (#1674/#1675/#1687/
// #1690), project workspace (#1671/#1683/#1691), proxy matcher (#1681/#1682) —
// and #1668 links Settings to /dashboard/knowledge-coverage, a page #1673
// deletes. Merged in the wrong order (or rebased carelessly) the train ships
// nav links to 404s or silently drops the #1684 stale badge when #1689
// rewrites the supplier-evidence page from a stack that predates it.
// This contract makes those collisions fail CI instead: every static href on
// the audited surfaces must resolve to a real page route, one href must never
// carry two labels, evidence deep links must survive, and once the stale
// label exists (#1678) the supplier-evidence page must render it (#1684).
const srcRoot = new URL("../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, srcRoot), "utf8");
const exists = (rel: string) => existsSync(new URL(rel, srcRoot));

// Collect page routes from web/src/app, stripping route groups "(app)".
function pageRoutes(): string[][] {
  const routes: string[][] = [];
  const walk = (rel: string, segments: string[]) => {
    for (const entry of readdirSync(new URL(rel, srcRoot), {
      withFileTypes: true,
    })) {
      if (entry.isDirectory()) {
        const seg =
          entry.name.startsWith("(") && entry.name.endsWith(")")
            ? segments
            : [...segments, entry.name];
        walk(`${rel}${entry.name}/`, seg);
      } else if (entry.name === "page.tsx") {
        routes.push(segments);
      }
    }
  };
  walk("app/", []);
  return routes;
}

const routes = pageRoutes();

function resolves(href: string): boolean {
  const path = href.split(/[?#]/)[0];
  const segments = path.split("/").filter(Boolean);
  return routes.some(
    (route) =>
      route.length === segments.length &&
      route.every(
        (seg, i) =>
          seg === segments[i] ||
          (seg.startsWith("[") && seg.endsWith("]")),
      ),
  );
}

function staticHrefs(source: string): string[] {
  const hrefs = new Set<string>();
  for (const match of source.matchAll(/href(?::|=)\s*["'](\/[^"']*)["']/g)) {
    hrefs.add(match[1]);
  }
  return [...hrefs];
}

const NAV = "components/shared/app-nav.tsx";
// Surfaces the Dec 27 train edits or links from: Settings (#1668 link,
// #1674 rewrite), Codes & Permits (#1668 permit link, #1689 touch), and the
// Costbook hub (#1675 tiers, #1689 evidence entry).
const LINK_SURFACES = [
  NAV,
  "app/(app)/settings/page.tsx",
  "app/(app)/costbook/codes/page.tsx",
  "app/(app)/costbook/page.tsx",
];

test("every static href on nav and audited link surfaces resolves to a page route", () => {
  for (const surface of LINK_SURFACES) {
    for (const href of staticHrefs(read(surface))) {
      assert.ok(
        resolves(href),
        `${surface} links to ${href}, which has no page.tsx route (404 after merge)`,
      );
    }
  }
});

test("one nav href never carries two different labels", () => {
  // Catches a partial merge of the #1672 Dispatch->Schedule rename or the
  // #1686 CRM/Customers merge: primary, secondary, and dock entries for the
  // same href must agree on the label.
  const labels = new Map<string, Set<string>>();
  for (const match of read(NAV).matchAll(
    /\{\s*href:\s*"([^"]+)",\s*label:\s*"([^"]+)"/g,
  )) {
    const set = labels.get(match[1]) ?? new Set<string>();
    set.add(match[2]);
    labels.set(match[1], set);
  }
  assert.ok(labels.size > 0, "app-nav.tsx must declare labelled nav links");
  // Deliberate dock alias: the mobile Control Dock calls /projects "Work".
  const KNOWN_ALIASES: Record<string, string[]> = {
    "/projects": ["Projects", "Work"],
  };
  for (const [href, set] of labels) {
    const allowed = KNOWN_ALIASES[href] ?? [set.values().next().value];
    assert.deepEqual(
      [...set].sort(),
      [...allowed].sort(),
      `nav href ${href} carries conflicting labels: ${[...set].join(", ")}`,
    );
  }
});

test("proxy matcher entries resolve to real routes", () => {
  // #1681 removes /portal, #1682 adds /invoices; a matcher entry pointing at
  // a deleted route (or missing its page) is a train-ordering mistake.
  for (const match of read("proxy.ts").matchAll(/"(\/[^"]+)"/g)) {
    const base = match[1].replace(/\/?:path\*$/, "");
    if (base.startsWith("/api/")) continue;
    // The CSP catch-all matcher (negative-lookahead, #1616) is not a route
    // prefix; it intentionally covers every page route.
    if (base.startsWith("/(")) continue;
    assert.ok(
      resolves(base) ||
        routes.some((route) => `/${route.join("/")}`.startsWith(`${base}/`)),
      `proxy matcher ${base} has no page route beneath it`,
    );
  }
});

test("costbook evidence deep links survive the merged evidence queue", () => {
  // #1689 merges five evidence surfaces behind /costbook/evidence and keeps
  // the existing routes reachable by deep link. There is no redirects()
  // config, so deleting one of these pages silently 404s bookmarks and
  // in-app links; a future lane that removes one must add a real redirect
  // mechanism and update this contract deliberately.
  for (const route of [
    "research-review",
    "supplier-evidence",
    "price-history",
    "references",
  ]) {
    assert.ok(
      exists(`app/(app)/costbook/${route}/page.tsx`),
      `/costbook/${route} deep link must keep its page (or gain a redirect)`,
    );
  }
});

test("supplier-evidence renders the stale badge once the stale label lands", () => {
  // Sequencing guard: #1678 introduces CATALOG_STALE_PRICE_LABEL, #1684
  // (stacked on #1678) renders it on supplier-evidence, and #1689 rewrites
  // that page from the #1675 stack, which predates both. If #1689 merges
  // after #1684 without a rebase that preserves the badge, aged evidence
  // reads as current again — fail here instead. Before #1678 lands neither
  // side exists and the contract is vacuous.
  const model = "components/costbook/research-review-model.ts";
  const labelLanded = exists(model) && read(model).includes("CATALOG_STALE_PRICE_LABEL");
  if (!labelLanded) return;
  const page = read("app/(app)/costbook/supplier-evidence/page.tsx");
  assert.match(
    page,
    /CATALOG_STALE_PRICE_LABEL/,
    "supplier-evidence must render the D1/D2 stale badge (#1684) once #1678 has landed; rebase #1689 onto #1684 or restore the badge",
  );
});
