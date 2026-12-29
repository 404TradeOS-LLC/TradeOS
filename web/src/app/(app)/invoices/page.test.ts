import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Contract pins for the org-wide Invoices list (pages audit Dec 27, 2026
// §8). The page is a read-only view over the existing queue backend:
// these pins keep a future edit from quietly turning the chase list
// into a money-action surface, and keep it file-disjoint from the
// invoice detail traps lane (draft #1676).
const pageUrl = new URL("./page.tsx", import.meta.url);
const proxyUrl = new URL("../../../proxy.ts", import.meta.url);
const navUrl = new URL("../../../components/shared/app-nav.tsx", import.meta.url);

test("invoices list reads the queue backend and fetches payment history on demand", async () => {
  const source = await readFile(pageUrl, "utf8");
  assert.match(source, /listInvoiceQueue\(token/);
  assert.match(source, /paymentsId \? getInvoice\(token, paymentsId\)/);
  // Cent-exact money, matching the detail page — not whole-dollar cards.
  assert.match(source, /formatInvoiceCurrency/);
  assert.doesNotMatch(source, /formatCurrency\(/);
});

test("invoices list performs no money action", async () => {
  const source = await readFile(pageUrl, "utf8");
  assert.doesNotMatch(source, /actions\/invoices/);
  assert.doesNotMatch(source, /sendInvoice|markPaid|voidInvoice|recordPayment|createInvoice/);
  assert.doesNotMatch(source, /<form/);
});

test("rows link to the existing per-project invoice detail page", async () => {
  const source = await readFile(pageUrl, "utf8");
  assert.match(source, /\/projects\/\$\{item\.projectId\}\/invoices\/\$\{item\.id\}/);
});

test("the /invoices route is reachable: nav entry and proxy matcher", async () => {
  const [nav, proxy] = await Promise.all([readFile(navUrl, "utf8"), readFile(proxyUrl, "utf8")]);
  assert.match(nav, /\{ href: "\/invoices", label: "Invoices"/);
  assert.match(proxy, /"\/invoices\/:path\*"/);
});
