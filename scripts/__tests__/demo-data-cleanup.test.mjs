import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildPlan,
  classifyCustomer,
  classifyProject,
} from "../demo-data-cleanup-lib.mjs";

const demoCustomer = (id, name) => ({
  id,
  name: `Demo — ${name}`,
  email: `${name.toLowerCase()}@example.com`,
  phone: "812-555-0101",
});

// Mirrors the Dec 11 inventory shape (names/statuses from operations record).
function dec11Snapshot() {
  const customers = ["Thompson", "Mitchell", "Carter", "Gonzalez", "Chen"].map((n, i) =>
    demoCustomer(`c${i + 1}`, n),
  );
  const projects = [
    { id: "p1", customerId: "c1", name: "Demo — Thompson paint", status: "lead" },
    { id: "p2", customerId: "c2", name: "Demo — Mitchell kitchen", status: "estimating" },
    { id: "p3", customerId: "c3", name: "Demo — Carter bathroom", status: "proposal_sent" },
    { id: "p4", customerId: "c4", name: "Demo — Gonzalez deck", status: "scheduled" },
    { id: "p5", customerId: "c5", name: "Demo — Chen basement", status: "in_progress" },
    { id: "p6", customerId: "c2", name: "Demo — Mitchell pantry", status: "invoiced" },
    { id: "p7", customerId: "c4", name: "Demo — Gonzalez porch", status: "completed" },
  ];
  // Real records that must never be eligible (Crowell-shaped, no PII values).
  customers.push({ id: "real1", name: "John Crowell", email: "crowell@realmail.test", phone: "812-236-0000" });
  projects.push({ id: "realp1", customerId: "real1", name: "Condo #3", status: "invoiced" });
  projects.push({ id: "realp2", customerId: "real1", name: "Condo Two", status: "invoiced" });
  for (const p of projects) { p.childCounts = { estimates: 0, invoices: 0 }; p.children = { estimates: [], invoices: [] }; }
  return { customers, projects };
}

test("Dec 11 inventory: exactly 5 customers + 7 projects eligible, real kept", () => {
  const plan = buildPlan(dec11Snapshot());
  assert.equal(plan.ok, true, plan.blockers.join("; "));
  assert.equal(plan.eligible.customers.length, 5);
  assert.equal(plan.eligible.projects.length, 7);
  assert.deepEqual(plan.kept.customers.map((c) => c.id), ["real1"]);
  assert.deepEqual(plan.kept.projects.map((p) => p.id), ["realp1", "realp2"]);
  assert.equal(plan.logLines.length, 12);
  assert.ok(plan.logLines.every((l) => !l.includes("Crowell") && !l.includes("Condo")));
});

test("customer eligibility requires all three markers", () => {
  assert.equal(classifyCustomer(demoCustomer("x", "A")).verdict, "demo");
  // Each single missing marker -> ambiguous, never demo.
  assert.equal(classifyCustomer({ ...demoCustomer("x", "A"), email: "a@real.com" }).verdict, "ambiguous");
  assert.equal(classifyCustomer({ ...demoCustomer("x", "A"), phone: "812-236-7128" }).verdict, "ambiguous");
  assert.equal(classifyCustomer({ ...demoCustomer("x", "A"), name: "A" }).verdict, "ambiguous");
  // Hyphen instead of em dash is not the exact prefix.
  assert.equal(classifyCustomer({ ...demoCustomer("x", "A"), name: "Demo - A" }).verdict, "ambiguous");
  assert.equal(classifyCustomer({ ...demoCustomer("x", "A"), name: "demo — A" }).verdict, "ambiguous");
});

test("phone/email marker variants", () => {
  for (const phone of ["(812) 555-0199", "+1 812.555.0100", "8125550123"]) {
    assert.equal(classifyCustomer({ ...demoCustomer("x", "A"), phone }).verdict, "demo", phone);
  }
  // 555 but wrong area code / exchange range is not the Dec 11 marker.
  assert.equal(classifyCustomer({ ...demoCustomer("x", "A"), phone: "317-555-0100" }).verdict, "ambiguous");
  assert.equal(classifyCustomer({ ...demoCustomer("x", "A"), phone: "812-555-0200" }).verdict, "ambiguous");
  assert.equal(
    classifyCustomer({ ...demoCustomer("x", "A"), email: "a@mail.example.com" }).verdict,
    "demo",
  );
  assert.equal(
    classifyCustomer({ ...demoCustomer("x", "A"), email: "a@example.com.evil.com" }).verdict,
    "ambiguous",
  );
});

test("project eligibility requires prefix AND demo customer", () => {
  assert.equal(classifyProject({ name: "Demo — X" }, "demo").verdict, "demo");
  assert.equal(classifyProject({ name: "Demo — X" }, "real").verdict, "ambiguous");
  assert.equal(classifyProject({ name: "Real job" }, "demo").verdict, "ambiguous");
  assert.equal(classifyProject({ name: "Condo Two" }, "real").verdict, "real");
});

test("any ambiguous record refuses the whole plan", () => {
  const snap = dec11Snapshot();
  snap.customers[0] = { ...snap.customers[0], email: "thompson@real.com" };
  const plan = buildPlan(snap);
  assert.equal(plan.ok, false);
  assert.ok(plan.blockers.length >= 1);
});

test("counts beyond known inventory refuse the plan", () => {
  const snap = dec11Snapshot();
  snap.customers.push(demoCustomer("c6", "Extra"));
  snap.projects.push({ id: "p8", customerId: "c6", name: "Demo — Extra job", status: "lead" });
  const plan = buildPlan(snap);
  assert.equal(plan.ok, false);
  assert.ok(plan.blockers.some((b) => b.includes("exceed known demo inventory")));
});

test("orphan project refuses the plan; empty snapshot is a clean no-op", () => {
  const orphan = buildPlan({ customers: [], projects: [{ id: "p", customerId: "ghost", name: "Demo — X" }] });
  assert.equal(orphan.ok, false);
  const empty = buildPlan({ customers: [], projects: [] });
  assert.equal(empty.ok, true);
  assert.equal(empty.logLines.length, 0);
});

test("CLI is dry-run only: --apply refused, default run deletes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "demo-cleanup-"));
  const input = join(dir, "snapshot.json");
  writeFileSync(input, JSON.stringify(dec11Snapshot()));
  const script = new URL("../demo-data-cleanup.mjs", import.meta.url).pathname;

  const out = execFileSync("node", [script, "--input", input], { encoding: "utf8" });
  assert.match(out, /DRY RUN — nothing deleted/);
  assert.match(out, /Eligible: 5\/5 customers, 7\/7 projects/);

  assert.throws(
    () => execFileSync("node", [script, "--input", input, "--apply"], { encoding: "utf8" }),
    (err) => err.status === 2 && /REFUSED/.test(err.stderr),
  );
});

test("counts-only archive refuses the plan; mismatched child records refuse", () => {
  const snap = dec11Snapshot();
  delete snap.projects[0].children;
  assert.equal(buildPlan(snap).ok, false);
  const snap2 = dec11Snapshot();
  snap2.projects[0].childCounts = { estimates: 1, invoices: 0 };
  const plan2 = buildPlan(snap2);
  assert.equal(plan2.ok, false);
  assert.ok(plan2.blockers.some((b) => b.includes("do not match")));
});
