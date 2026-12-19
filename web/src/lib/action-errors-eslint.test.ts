import test from "node:test";
import { RuleTester } from "eslint";

// @ts-expect-error -- plain .mjs rule module, no type declarations
import rule from "../../eslint-rules/no-silent-action-error.mjs";

// Audit Step 2a enforcement: the silent-failure shapes must fail lint on
// migrated surfaces. RuleTester throws on any mismatch, so a passing run
// is the assertion.
const wrap = (code: string) => `async function action() { ${code} }`;

test("tradeos/no-silent-action-error bans silent catches and allows logged ones", () => {
  const tester = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: "module" } });
  tester.run("no-silent-action-error", rule, {
    valid: [
      { code: wrap(`try { await go(); } catch (err) { return { error: actionErrorMessage(err, { action: "xAction" }) }; }`) },
      { code: wrap(`try { await go(); } catch (err) { logActionError(err, { action: "xAction" }); return { error: "Something went wrong." }; }`) },
      { code: wrap(`try { await go(); } catch (err) { console.error("xAction failed", err); return { error: "Something went wrong." }; }`) },
      // Domain passthrough with no generic message: backend owns the record.
      { code: wrap(`try { await go(); } catch (err) { return { error: err.message }; }`) },
      { code: wrap(`await go().catch((err) => { logActionError(err, { action: "xAction" }); return null; });`) },
      { code: wrap(`await go().catch(() => fallbackValue);`) },
      { code: `const message = actionErrorMessage(err, { action: "xAction" }, { fallbackMessage: "Something went wrong." });` },
    ],
    invalid: [
      {
        code: wrap(`try { await go(); } catch { return { error: "Nope." }; }`),
        errors: [{ messageId: "bareCatch" }],
      },
      {
        code: wrap(`try { await go(); } catch (err) { return { error: err instanceof ApiClientError ? err.message : "Something went wrong." }; }`),
        errors: [{ messageId: "genericWithoutLog" }],
      },
      {
        code: `function actionError(err) { return { error: err instanceof ApiClientError ? err.message : "Something went wrong." }; }`,
        errors: [{ messageId: "genericWithoutLog" }],
      },
      {
        code: wrap(`await go().catch(() => null);`),
        errors: [{ messageId: "swallowCatch" }],
      },
      {
        code: wrap(`await go().catch(() => {});`),
        errors: [{ messageId: "swallowCatch" }],
      },
    ],
  });
});
