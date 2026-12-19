import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import noSilentActionError from "./eslint-rules/no-silent-action-error.mjs";

const tradeosPlugin = { rules: { "no-silent-action-error": noSilentActionError } };

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  // Bug-class audit Dec 19, 2026, finding 1 (fix-order Step 2a): server
  // actions/routes must not swallow errors or return "Something went
  // wrong" without a server log (shared helper:
  // web/src/lib/action-errors.ts).
  //
  // Shrinking-exemption mechanism: the rule is warn-level across all
  // server actions/routes, and error-level only on surfaces already
  // migrated to the helper. TODO(Step 2b): migrate the remaining surfaces
  // (contracts, closeout, customers, auth, field, portal, job-expenses,
  // projects, onboarding, and route handlers), move each file into the
  // error-level list below as it migrates, then delete the warn block.
  {
    files: ["src/app/actions/**/*.ts", "src/app/**/route.ts"],
    ignores: ["**/*.test.ts"],
    plugins: { tradeos: tradeosPlugin },
    rules: {
      "tradeos/no-silent-action-error": "warn",
    },
  },
  {
    // Migrated in Step 2a — silent failures here are CI errors.
    files: ["src/app/actions/invoices.ts", "src/app/actions/proposals.ts"],
    plugins: { tradeos: tradeosPlugin },
    rules: {
      "tradeos/no-silent-action-error": "error",
    },
  },
]);

export default eslintConfig;
