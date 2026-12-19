import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { actionErrorMessage, logActionError } from "./action-errors.ts";

// Audit Step 2a (bug-class audit Dec 19, 2026, finding 1): web server
// actions converted unexpected errors to "Something went wrong." with no
// server log anywhere. These tests pin the shared helper contract:
// unexpected errors emit exactly one structured server log and keep the
// exact generic user message; domain ApiClientError 4xx messages pass
// through with no error log (backend already owns that record).

class FakeApiClientError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
  }
}

function captureConsole(run: () => void): { errors: string[]; warns: string[] } {
  const errors: string[] = [];
  const warns: string[] = [];
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = (...args: unknown[]) => errors.push(args.map(String).join(" "));
  console.warn = (...args: unknown[]) => warns.push(args.map(String).join(" "));
  try {
    run();
  } finally {
    console.error = originalError;
    console.warn = originalWarn;
  }
  return { errors, warns };
}

test("unexpected error returns the exact generic message and emits one structured log", () => {
  let message = "";
  const { errors } = captureConsole(() => {
    message = actionErrorMessage(new TypeError("fetch failed: socket hang up"), {
      action: "recordInvoicePaymentAction",
      invoiceId: "inv-1",
      projectId: "proj-1",
    });
  });
  assert.equal(message, "Something went wrong.");
  assert.equal(errors.length, 1, "exactly one server log line");
  const record = JSON.parse(errors[0]);
  assert.equal(record.event, "web_action_unexpected_error");
  assert.equal(record.action, "recordInvoicePaymentAction");
  assert.equal(record.invoiceId, "inv-1");
  assert.equal(record.projectId, "proj-1");
  assert.equal(record.errorName, "TypeError");
  assert.match(record.errorMessage, /socket hang up/);
  assert.ok(typeof record.errorStack === "string" && record.errorStack.includes("TypeError"));
});

test("domain ApiClientError 4xx passes its message through with no error log", () => {
  let message = "";
  const { errors, warns } = captureConsole(() => {
    message = actionErrorMessage(new FakeApiClientError("Invoice is already paid.", 422), {
      action: "recordInvoicePaymentAction",
      invoiceId: "inv-1",
    });
  });
  assert.equal(message, "Invoice is already paid.");
  assert.equal(errors.length, 0);
  assert.equal(warns.length, 0);
});

test("ApiClientError 5xx passes its message through and logs once with status", () => {
  let message = "";
  const { errors } = captureConsole(() => {
    message = actionErrorMessage(new FakeApiClientError("Request failed", 503), {
      action: "sendProposalAction",
      proposalId: "prop-1",
    });
  });
  assert.equal(message, "Request failed");
  assert.equal(errors.length, 1);
  const record = JSON.parse(errors[0]);
  assert.equal(record.status, 503);
  assert.equal(record.errorName, "ApiClientError");
});

test("malformed 2xx ApiClientError passes its message through and logs (not a domain rejection)", () => {
  let message = "";
  const { errors } = captureConsole(() => {
    message = actionErrorMessage(new FakeApiClientError("Invalid response from server", 201), {
      action: "recordInvoicePaymentAction",
      invoiceId: "inv-1",
    });
    assert.equal(
      logActionError(new FakeApiClientError("Invalid response from server", 200), {
        action: "createProposalAction",
      }),
      true,
    );
  });
  assert.equal(message, "Invalid response from server");
  assert.equal(errors.length, 2);
  assert.equal(JSON.parse(errors[0]).status, 201);
});

test("custom fallback message is preserved for unexpected errors", () => {
  let message = "";
  const { errors } = captureConsole(() => {
    message = actionErrorMessage(new Error("boom"), { action: "acceptOfflineProposalAction" }, {
      fallbackMessage: "Unable to record offline acceptance.",
    });
  });
  assert.equal(message, "Unable to record offline acceptance.");
  assert.equal(errors.length, 1);
});

test("passthroughErrorMessage preserves legacy Error-message behavior but still logs", () => {
  let message = "";
  const { errors } = captureConsole(() => {
    message = actionErrorMessage(new Error("Portal session expired."), { action: "acceptPortalProposalAction" }, {
      passthroughErrorMessage: true,
    });
  });
  assert.equal(message, "Portal session expired.");
  assert.equal(errors.length, 1, "unexpected errors log even when the message passes through");
});

test("non-Error throws return generic and log a sanitized record", () => {
  let message = "";
  const { errors } = captureConsole(() => {
    message = actionErrorMessage("Bearer abcdefghijklmnopqrstuvwxyz0123456789", {
      action: "updateInvoiceAction",
    });
  });
  assert.equal(message, "Something went wrong.");
  assert.equal(errors.length, 1);
  assert.ok(!errors[0].includes("abcdefghijklmnopqrstuvwxyz0123456789"), "token-like values are redacted");
});

test("logActionError skips domain 4xx by default and logs best-effort failures at warn on request", () => {
  const skipped = captureConsole(() => {
    const logged = logActionError(new FakeApiClientError("Conflict", 409), { action: "createProposalAction" });
    assert.equal(logged, false);
  });
  assert.equal(skipped.errors.length + skipped.warns.length, 0);

  const bestEffort = captureConsole(() => {
    const logged = logActionError(
      new FakeApiClientError("Payment failure record rejected", 422),
      { action: "recordInvoicePaymentAction.recordFailure", invoiceId: "inv-1" },
      { level: "warn", logDomainErrors: true },
    );
    assert.equal(logged, true);
  });
  assert.equal(bestEffort.errors.length, 0);
  assert.equal(bestEffort.warns.length, 1);
  assert.equal(JSON.parse(bestEffort.warns[0]).event, "web_action_unexpected_error");
});

test("migrated invoice and proposal actions route generic errors through the helper", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const file of ["../app/actions/invoices.ts", "../app/actions/proposals.ts"]) {
    const source = fs.readFileSync(path.join(here, file), "utf8");
    assert.ok(
      !source.includes('err instanceof ApiClientError ? err.message : "Something went wrong."'),
      `${file} must not keep the silent generic-error ternary`,
    );
    assert.ok(source.includes("actionErrorMessage("), `${file} uses the shared helper`);
  }
  const invoices = fs.readFileSync(path.join(here, "../app/actions/invoices.ts"), "utf8");
  assert.ok(
    invoices.includes("recordFailure(actionErrorMessage(err,"),
    "record payment reports through the helper so unexpected errors log",
  );
});

test("fallbackMessage preserves site-specific user messages byte-for-byte and still logs", () => {
  let message = "";
  const { errors } = captureConsole(() => {
    message = actionErrorMessage(new TypeError("fetch failed"), { action: "transitionFieldJobAction", jobId: "job-1" }, {
      fallbackMessage: "Unable to update this job.",
    });
  });
  assert.equal(message, "Unable to update this job.");
  assert.equal(errors.length, 1);
  assert.equal(JSON.parse(errors[0]).action, "transitionFieldJobAction");
});

test("Step 2b surfaces route errors through the helper with no silent ternary left", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const migrated = [
    "../app/actions/projects.ts",
    "../app/actions/onboarding.ts",
    "../app/actions/auth.ts",
    "../app/actions/contracts.ts",
    "../app/actions/customers.ts",
    "../app/actions/closeout.ts",
    "../app/actions/field.ts",
    "../app/actions/customer-portal.ts",
    "../app/actions/job-expenses.ts",
    "../app/actions/invoice-payment-reconciliation.ts",
    "../app/api/costbook/composite-import/route.ts",
  ];
  for (const file of migrated) {
    const source = fs.readFileSync(path.join(here, file), "utf8");
    assert.ok(
      !/instanceof ApiClientError \? (?:err|error)\.message :/.test(source),
      `${file} must not keep a silent ApiClientError ternary`,
    );
    assert.ok(
      source.includes("actionErrorMessage(") || source.includes("logActionError("),
      `${file} uses the shared helper`,
    );
  }
  // Enforcement is error-level everywhere now: no warn exemption block.
  const config = fs.readFileSync(path.join(here, "../../eslint.config.mjs"), "utf8");
  assert.ok(config.includes('"tradeos/no-silent-action-error": "error"'));
  assert.ok(!config.includes('"tradeos/no-silent-action-error": "warn"'), "warn exemption removed in Step 2b");
});
