import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as jobExpenses from "../../lib/job-expenses.ts";
import * as receipts from "../../lib/job-expense-receipts.ts";
import * as actionErrors from "../../lib/action-errors.ts";

// Bug-class audit Dec 19, 2026, finding 2: receipt upload and confirmation
// failures were discarded by bare catches, so a saved expense could lose its
// receipt invisibly. These tests pin the server-side log for both failures
// while the user-facing messages stay unchanged.

const ORG = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const EXPENSE = "33333333-3333-4333-8333-333333333333";
const IDEMPOTENCY = "44444444-4444-4444-8444-444444444444";

const compiled = ts.transpileModule(readFileSync(new URL("./job-expenses.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function loadAction(input: { uploadError?: Error; confirmError?: Error }) {
  const loggedErrors: unknown[][] = [];
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(compiled, {
    exports,
    crypto,
    File,
    FormData,
    Error,
    console: { error: (...args: unknown[]) => loggedErrors.push(args), warn: (...args: unknown[]) => loggedErrors.push(args) },
    require(specifier: string) {
      if (specifier === "next/cache") return { revalidatePath: () => undefined };
      if (specifier === "next/navigation") {
        return { redirect: (destination: string) => { throw new Error("redirect:" + destination); } };
      }
      if (specifier === "@/lib/job-expenses") return jobExpenses;
      if (specifier === "@/lib/job-expense-receipts") return receipts;
      if (specifier === "@/lib/session") return { getSessionToken: async () => "session-fixture" };
      if (specifier === "@/lib/action-errors") return actionErrors;
      if (specifier === "@/lib/api") return {
        ApiClientError: class extends Error {},
        apiFetch: async (url: string) => {
          if (url.endsWith("/receipt")) {
            if (input.confirmError) throw input.confirmError;
            return {};
          }
          return { id: EXPENSE, orgId: ORG, jobId: JOB, receiptStoragePath: null };
        },
      };
      if (specifier === "@/lib/supabase/admin") return {
        createSupabaseAdminClient: () => ({
          storage: { from: () => ({
            upload: async () => ({ error: input.uploadError ?? null }),
          }) },
        }),
      };
      throw new Error("Unexpected job-expenses dependency: " + specifier);
    },
  });
  const action = exports.addJobExpenseAction as (
    previous: undefined, form: FormData,
  ) => Promise<{ error?: string } | undefined>;
  const form = new FormData();
  form.set("jobId", JOB);
  form.set("amount", "12.50");
  form.set("category", "material");
  form.set("paymentResponsibility", "contractor");
  form.set("incurredOn", "2026-12-19");
  form.set("idempotencyKey", IDEMPOTENCY);
  form.set("receipt", new File([new Uint8Array([37, 80, 68, 70, 45, 49])], "receipt.pdf", {
    type: "application/pdf",
  }));
  return { loggedErrors, submit: () => action(undefined, form) };
}

test("receipt Storage upload failure keeps its message and logs org/job/expense context", async () => {
  const { loggedErrors, submit } = loadAction({ uploadError: new Error("synthetic storage outage") });
  const result = await submit();
  assert.match(result?.error ?? "", /receipt upload failed/);
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0][0], "addJobExpenseAction: receipt Storage upload failed");
  const context = loggedErrors[0][1] as Record<string, unknown>;
  assert.equal(context.orgId, ORG);
  assert.equal(context.jobId, JOB);
  assert.equal(context.expenseId, EXPENSE);
  assert.equal(context.errorMessage, "synthetic storage outage");
});

test("receipt confirmation failure keeps its message and logs org/job/expense context", async () => {
  const { loggedErrors, submit } = loadAction({ confirmError: new Error("synthetic confirmation outage") });
  const result = await submit();
  assert.match(result?.error ?? "", /receipt confirmation is uncertain/);
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0][0], "addJobExpenseAction: receipt confirmation failed");
  const context = loggedErrors[0][1] as Record<string, unknown>;
  assert.equal(context.orgId, ORG);
  assert.equal(context.jobId, JOB);
  assert.equal(context.expenseId, EXPENSE);
  assert.equal(context.errorMessage, "synthetic confirmation outage");
});
