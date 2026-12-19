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
  // Bug-class audit Dec 19, 2026, finding 1 (fix-order Steps 2a/2b): server
  // actions/routes must not swallow errors or return "Something went
  // wrong" without a server log (shared helper:
  // web/src/lib/action-errors.ts). Step 2a migrated invoices/proposals at
  // error level with a warn-level shrinking exemption elsewhere; Step 2b
  // migrated the remaining surfaces (projects, onboarding, auth, contracts,
  // customers, closeout, field, customer-portal, job-expenses,
  // invoice-payment-reconciliation, composite-import route), so the rule
  // is now error-level across all server actions/routes with no exemption
  // list. Parse/validation fallbacks on client input stay exempt via a
  // reasoned eslint-disable-next-line at the site.
  {
    files: ["src/app/actions/**/*.ts", "src/app/**/route.ts"],
    ignores: ["**/*.test.ts"],
    plugins: { tradeos: tradeosPlugin },
    rules: {
      "tradeos/no-silent-action-error": "error",
    },
  },
]);

export default eslintConfig;
