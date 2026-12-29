import assert from "node:assert/strict";
import test from "node:test";

import {
  confirmProgrammaticNavigation,
  registerProgrammaticNavigationGuard,
} from "./navigation-guard.ts";

test("no registered guard: programmatic navigation proceeds", () => {
  assert.equal(confirmProgrammaticNavigation("/dashboard"), true);
});

test("a refusing guard blocks dispatch; unregistering restores it (#1736)", () => {
  const asked: string[] = [];
  const unregister = registerProgrammaticNavigationGuard((href) => {
    asked.push(href);
    return false;
  });
  try {
    assert.equal(confirmProgrammaticNavigation("/dashboard"), false);
    assert.deepEqual(asked, ["/dashboard"]);
  } finally {
    unregister();
  }
  assert.equal(confirmProgrammaticNavigation("/dashboard"), true);
});

test("first refusal wins and later guards are not asked", () => {
  let secondAsked = false;
  const unregisterFirst = registerProgrammaticNavigationGuard(() => false);
  const unregisterSecond = registerProgrammaticNavigationGuard(() => {
    secondAsked = true;
    return true;
  });
  try {
    assert.equal(confirmProgrammaticNavigation("/projects"), false);
    assert.equal(secondAsked, false);
  } finally {
    unregisterFirst();
    unregisterSecond();
  }
});
