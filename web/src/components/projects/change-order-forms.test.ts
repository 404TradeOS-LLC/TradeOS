import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const formsUrl = new URL("./change-order-forms.tsx", import.meta.url);

async function readForms() {
  return readFile(formsUrl, "utf8");
}

test("change-order create form has an Amount field so an order can be priced at creation", async () => {
  const source = await readForms();

  assert.match(source, /<Label htmlFor="amount">Amount<\/Label>/);
  assert.match(source, /<Input id="amount" name="amount" type="number" step="0\.01" placeholder="65\.00" \/>/);
  assert.match(source, /negative amount for a credit change order/);
  assert.match(source, /Creates one line item priced at this amount/);
});

test("change-order line-item editing is unchanged", async () => {
  const source = await readForms();

  // The separate line-item form keeps its own description/quantity/unit-cost
  // inputs; the priced create must not replace or rename them.
  assert.match(source, /export function ChangeOrderLineItemForm/);
  assert.match(source, /<Input name="description" aria-label="Line item description" placeholder="Line item description" \/>/);
  assert.match(source, /<Input name="quantity" type="number" min="0" step="0\.01" aria-label="Line item quantity" placeholder="Qty" \/>/);
  assert.match(source, /<Input name="unitCost" type="number" step="0\.01" aria-label="Line item unit cost \(negative = credit\)" placeholder="Unit cost \(negative = credit\)" \/>/);
});
