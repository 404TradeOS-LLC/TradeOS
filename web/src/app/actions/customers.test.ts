import test from "node:test";
import assert from "node:assert/strict";
import { runCreateCustomerWorkflow } from "./create-customer-workflow.ts";
import { buildCustomerUpdatePayload } from "./customer-update-payload.ts";
import type { Customer } from "../../lib/api";

const matchingCustomer: Customer = {
  id: "customer-1", name: "Smith Family", email: "hello@example.com", phone: null,
  address: null, billingAddress: null, notes: null, createdAt: "2026-01-01",
};

function form(intent: string): FormData {
  const data = new FormData();
  data.set("name", "Smith Family");
  data.set("email", "hello@example.com");
  data.set("intent", intent);
  return data;
}

function dependencies(overrides: Partial<Parameters<typeof runCreateCustomerWorkflow>[1]> = {}) {
  const creates: unknown[] = [];
  const deps = {
    getSessionToken: async () => "session-token",
    listCustomers: async () => [] as Customer[],
    createCustomer: async (_token: string, input: unknown) => {
      creates.push(input);
      return { ...matchingCustomer, id: "created-customer" };
    },
    onCreated: () => undefined,
    onError: () => "Could not create customer.",
    ...overrides,
  };
  return { deps, creates };
}

test("an incomplete advisory lookup blocks customer creation", async () => {
  const { deps, creates } = dependencies({
    listCustomers: async () => { throw new Error("lookup unavailable"); },
  });

  const result = await runCreateCustomerWorkflow(form("create"), deps);

  assert.equal(result?.customerMatchLookupFailed, true);
  assert.match(result?.error ?? "", /search is incomplete/i);
  assert.deepEqual(creates, []);
});

test("a capped lookup is treated as incomplete because an exact match may be beyond the result limit", async () => {
  const { deps, creates } = dependencies({
    listCustomers: async () => Array.from({ length: 250 }, (_, i) => ({ ...matchingCustomer, id: `candidate-${i}`, name: `Other ${i}` })),
  });

  const result = await runCreateCustomerWorkflow(form("create"), deps);

  assert.equal(result?.customerMatchLookupFailed, true);
  assert.deepEqual(creates, []);
});

test("successful creation passes the persisted customer to the continuation", async () => {
  const createdCustomer = { ...matchingCustomer, id: "created-customer" };
  let continuedCustomer: Customer | undefined;
  const { deps, creates } = dependencies({
    createCustomer: async (_token, input) => {
      creates.push(input);
      return createdCustomer;
    },
    onCreated: (customer) => {
      continuedCustomer = customer;
    },
  });

  const result = await runCreateCustomerWorkflow(form("create"), deps);

  assert.equal(result, undefined);
  assert.equal(creates.length, 1);
  assert.equal(continuedCustomer?.id, "created-customer");
});

test("possible matches require explicit create-separate intent", async () => {
  const { deps, creates } = dependencies({ listCustomers: async () => [matchingCustomer] });

  const review = await runCreateCustomerWorkflow(form("create"), deps);
  assert.deepEqual(review?.customerMatches?.map((match) => match.id), ["customer-1"]);
  assert.deepEqual(creates, []);

  const confirmed = await runCreateCustomerWorkflow(form("create-separate"), deps);
  assert.equal(confirmed, undefined);
  assert.equal(creates.length, 1);
});


function editForm(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

test("edit payload sends blank phone/address/billing so they actually clear", () => {
  const built = buildCustomerUpdatePayload(editForm({
    name: "Smith Family", email: "hello@example.com", hadEmail: "1",
    phone: "", address: "  ", billingAddress: "",
  }));
  assert.deepEqual(built, {
    payload: { name: "Smith Family", email: "hello@example.com", phone: "", address: "", billingAddress: "" },
  });
});

test("edit payload omits notes when the form has no notes field, preserving stored notes", () => {
  const built = buildCustomerUpdatePayload(editForm({ name: "Smith Family", phone: "812-555-0100" }));
  assert.deepEqual(built, { payload: { name: "Smith Family", phone: "812-555-0100" } });
});

test("clearing a saved email is an explicit error, not a silent no-op", () => {
  const built = buildCustomerUpdatePayload(editForm({ name: "Smith Family", email: "", hadEmail: "1" }));
  assert.match("error" in built ? built.error : "", /Email can't be cleared yet/);
});

test("blank email saves fine when no email was saved", () => {
  const built = buildCustomerUpdatePayload(editForm({ name: "Smith Family", email: "", hadEmail: "0", phone: "" }));
  assert.deepEqual(built, { payload: { name: "Smith Family", phone: "" } });
});

test("edit payload requires a name", () => {
  const built = buildCustomerUpdatePayload(editForm({ name: "  " }));
  assert.deepEqual(built, { error: "Name is required." });
});
