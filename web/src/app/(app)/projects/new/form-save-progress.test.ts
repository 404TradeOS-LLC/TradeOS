import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Walkthrough finding (Dec 9, 2026): project creation hung on a bare
// "Saving…" for ~40s with no progress detail. The form must show live
// progress while the server action runs: elapsed time plus staged copy.
// The server action is opaque to this client, so the stages are
// elapsed-time bands — the form never claims a backend step it cannot see.

const formUrl = new URL("./form.tsx", import.meta.url);

test("project creation shows live save progress while the action is pending", async () => {
  const form = await readFile(formUrl, "utf8");

  // A live region announces the progress to assistive tech.
  assert.match(form, /<p role="status"[^>]*>/);
  assert.ok(form.includes('role="status"'));
  // Elapsed seconds are shown next to the staged message.
  assert.ok(form.includes("elapsedSeconds"));
  assert.ok(form.includes("{elapsedSeconds}s"));
  // The timer runs only while pending: the progress component mounts on
  // pending and unmounts when the save settles, so the clock restarts
  // at 0 on every save.
  assert.ok(form.includes("window.setInterval"));
  assert.ok(form.includes("window.clearInterval"));
  assert.ok(form.includes("{isPending ? <SaveProgress /> : null}"));
  // Staged copy: early, long, and very-long saves each get distinct text.
  assert.ok(form.includes("Creating project…"));
  assert.ok(form.includes("Still saving…"));
  assert.ok(form.includes("taking longer than usual"));
  assert.ok(form.includes("keep waiting"));
});

test("save progress never claims a backend step the client cannot see", async () => {
  const form = await readFile(formUrl, "utf8");

  const progress = form.slice(form.indexOf("function saveProgressMessage"));
  // Stages are elapsed-time bands, not backend steps.
  assert.ok(progress.includes("elapsedSeconds >= 20"));
  assert.ok(progress.includes("elapsedSeconds >= 8"));
  assert.equal(progress.includes("estimate created"), false);
  assert.equal(progress.includes("project created"), false);
});

test("submit buttons stay disabled for the whole save", async () => {
  const form = await readFile(formUrl, "utf8");

  assert.ok(form.includes("disabled={isPending}"));
  // The progress component renders only while pending.
  assert.ok(form.includes("{isPending ? <SaveProgress /> : null}"));
});
