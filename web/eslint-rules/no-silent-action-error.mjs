// tradeos/no-silent-action-error (bug-class audit Dec 19, 2026, finding 1;
// fix-order Step 2a).
//
// Bans the silent-failure shapes in web server actions/routes:
//   1. bare `catch {}` with no log/helper call in the block;
//   2. the generic "Something went wrong" message produced with no
//      log/helper call — inside a catch block, or anywhere else in the
//      action file (error-mapping helper functions, onError callbacks);
//   3. a promise `.catch(...)` that swallows to empty/null/undefined/false
//      with no log/helper call.
// A block satisfies the rule by calling the shared helper
// (actionErrorMessage / logActionError from web/src/lib/action-errors.ts)
// or logging directly (console.error/warn, logError). Parse fallbacks on
// customer input are exempt per the audit logging standard — mark those
// with an eslint-disable-next-line comment stating the reason.

const LOGGING_CALLS = new Set(["actionErrorMessage", "logActionError", "logError"]);

function isLoggingCall(node) {
  if (node.type !== "CallExpression") return false;
  const callee = node.callee;
  if (callee.type === "Identifier") return LOGGING_CALLS.has(callee.name);
  if (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "console" &&
    callee.property.type === "Identifier" &&
    ["error", "warn", "log"].includes(callee.property.name)
  ) {
    return true;
  }
  return false;
}

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) walk(child, visit);
    } else if (value && typeof value === "object") {
      walk(value, visit);
    }
  }
}

function blockHasLogging(block) {
  let found = false;
  walk(block, (node) => {
    if (isLoggingCall(node)) found = true;
  });
  return found;
}

function blockHasGenericMessage(block) {
  let found = false;
  walk(block, (node) => {
    if (
      (node.type === "Literal" && typeof node.value === "string" && node.value.includes("Something went wrong")) ||
      (node.type === "TemplateLiteral" &&
        node.quasis.some((quasi) => quasi.value.cooked?.includes("Something went wrong")))
    ) {
      found = true;
    }
  });
  return found;
}

function isSwallowCallback(node) {
  if (node.type !== "ArrowFunctionExpression" && node.type !== "FunctionExpression") return false;
  if (blockHasLogging(node.body)) return false;
  const body = node.body;
  if (body.type === "BlockStatement") {
    if (body.body.length === 0) return true;
    return body.body.every(
      (statement) =>
        statement.type === "ReturnStatement" &&
        (statement.argument === null ||
          (statement.argument.type === "Literal" &&
            (statement.argument.value === null || statement.argument.value === false)) ||
          (statement.argument.type === "Identifier" && statement.argument.name === "undefined")),
    );
  }
  return (
    (body.type === "Literal" && (body.value === null || body.value === false)) ||
    (body.type === "Identifier" && body.name === "undefined")
  );
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require a server log (shared action-error helper or console) when a server action/route catch swallows an error or returns a generic message",
    },
    schema: [],
    messages: {
      bareCatch:
        "Bare catch swallows the error silently. Bind the error and log it via logActionError/actionErrorMessage (web/src/lib/action-errors.ts), or mark a parse fallback exempt with a reasoned eslint-disable comment.",
      genericWithoutLog:
        'Catch returns "Something went wrong" with no server log. Route it through actionErrorMessage/logActionError (web/src/lib/action-errors.ts) so unexpected errors are recorded.',
      swallowCatch:
        "Promise .catch swallows the error silently. Log it via logActionError (web/src/lib/action-errors.ts) before returning a fallback.",
    },
  },
  create(context) {
    return {
      CatchClause(node) {
        if (blockHasLogging(node.body)) return;
        if (!node.param) {
          context.report({ node, messageId: "bareCatch" });
        } else if (blockHasGenericMessage(node.body)) {
          context.report({ node, messageId: "genericWithoutLog" });
        }
      },
      Literal(node) {
        if (typeof node.value !== "string" || !node.value.includes("Something went wrong")) return;
        const ancestors = context.sourceCode.getAncestors(node);
        // Inside a catch: the CatchClause check owns it (logging in the
        // block satisfies it). Inside a helper call: the helper logs.
        if (ancestors.some((ancestor) => ancestor.type === "CatchClause")) return;
        if (ancestors.some((ancestor) => isLoggingCall(ancestor))) return;
        context.report({ node, messageId: "genericWithoutLog" });
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          callee.property.type === "Identifier" &&
          callee.property.name === "catch" &&
          node.arguments.length > 0 &&
          isSwallowCallback(node.arguments[0])
        ) {
          context.report({ node, messageId: "swallowCatch" });
        }
      },
    };
  },
};

export default rule;
