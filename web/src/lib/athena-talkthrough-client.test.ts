import assert from "node:assert/strict";
import test from "node:test";
import {
  sendTalkthroughTurns,
  TalkthroughClientError,
  type TalkthroughResponse,
} from "./athena-talkthrough-client.ts";

const originalFetch = globalThis.fetch;

function stubFetch(response: Response, inspect?: (input: RequestInfo | URL, init?: RequestInit) => void) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    inspect?.(input, init);
    return response;
  }) as typeof fetch;
}

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

const RESPONSE: TalkthroughResponse = {
  review: {
    state: "confirmed", turnCount: 3, blockers: [],
    customerName: "Synthetic Customer", address: "1 Example St",
    lines: [], exclusions: [], removedTerms: ["wallpaper"],
    totalHours: 27, grossTotal: 810, discountAmount: 10,
    manualStatedTotal: 800, total: 800, statedVariance: 0,
    warnings: [], customerText: "Total — $800.00", sent: false,
  },
  writePlan: null,
  flags: { talkthroughEnabled: true, manualDiscountEnabled: true },
};

test("sendTalkthroughTurns posts turns to the proxy talkthrough route", async () => {
  let postedBody: Record<string, unknown> | null = null;
  stubFetch(
    new Response(JSON.stringify(RESPONSE), { status: 200, headers: { "Content-Type": "application/json" } }),
    (input, init) => {
      assert.equal(String(input), "/api/proxy/athena/talkthrough/turns");
      assert.equal(init?.method, "POST");
      postedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    },
  );
  const turns = [
    { kind: "scope", text: "Demo only" },
    { kind: "adjust", text: "Remove wallpaper entirely and make it 800" },
    { kind: "confirm" },
  ] as const;
  const returned = await sendTalkthroughTurns([...turns]);
  assert.deepEqual(returned, RESPONSE);
  assert.deepEqual(postedBody, { turns });
});

test("sendTalkthroughTurns surfaces the dark-gate 404 honestly", async () => {
  stubFetch(new Response(JSON.stringify({ error: "Route not found" }), { status: 404 }));
  await assert.rejects(
    () => sendTalkthroughTurns([{ kind: "scope", text: "Demo only" }]),
    (error: unknown) => error instanceof TalkthroughClientError && error.status === 404,
  );
});
