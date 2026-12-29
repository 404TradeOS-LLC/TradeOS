// Demo-data cleanup planner — DRY-RUN ONLY.
//
// Classifies an exported snapshot of customers/projects and builds a
// deletion plan for the intentional Dec 11, 2026 production demo records
// (5 customers + 7 projects, "Demo — " prefixed, example.com emails,
// 812-555-01xx phones). This module never connects to a database and
// never deletes anything; it only decides what WOULD be eligible under
// the standing synthetic-record rule (governance delegation (g), expanded
// 2026-12-20: clearly synthetic records may be deleted with the deletion
// list logged; real customer records remain founder-gated).
//
// Fail-closed design: eligibility requires ALL markers to agree. Any
// partial/ambiguous marker aborts the whole plan instead of guessing.

export const DEMO_PREFIX = "Demo — "; // exact: capital D, em dash U+2014, space
export const EXPECTED = { customers: 5, projects: 7 };

const EXAMPLE_EMAIL = /@(?:[a-z0-9-]+\.)*example\.com$/i;
// 812-555-01xx in any common formatting, optional +1.
const DEMO_PHONE = /^(?:\+?1[\s.-]?)?\(?812\)?[\s.-]?555[\s.-]?01\d\d$/;
// Looks demo-ish but is not the exact prefix (hyphen, lowercase, missing space…).
const DEMOISH = /^\s*demo\b/i;

export function hasExactDemoPrefix(name) {
  return typeof name === "string" && name.startsWith(DEMO_PREFIX);
}

export function isExampleEmail(email) {
  return typeof email === "string" && EXAMPLE_EMAIL.test(email.trim());
}

export function isDemoPhone(phone) {
  return typeof phone === "string" && DEMO_PHONE.test(phone.trim());
}

/**
 * Classify one customer record.
 * Returns { verdict: "demo" | "real" | "ambiguous", reasons: string[] }.
 * "demo" requires exact prefix AND example.com email AND 812-555-01xx phone.
 * Any single synthetic marker without the others is "ambiguous" — a human
 * must look; the planner refuses to proceed while any exist.
 */
export function classifyCustomer(customer) {
  const markers = {
    prefix: hasExactDemoPrefix(customer?.name),
    email: isExampleEmail(customer?.email),
    phone: isDemoPhone(customer?.phone),
  };
  const hits = Object.values(markers).filter(Boolean).length;
  if (hits === 3) {
    return { verdict: "demo", reasons: ["exact Demo prefix + example.com email + 812-555-01xx phone"] };
  }
  if (hits === 0 && !DEMOISH.test(customer?.name ?? "")) {
    return { verdict: "real", reasons: ["no synthetic markers"] };
  }
  const present = Object.entries(markers).filter(([, v]) => v).map(([k]) => k);
  return {
    verdict: "ambiguous",
    reasons: [
      `partial synthetic markers (${present.join(", ") || "demo-like name only"}); ` +
        "all three (exact prefix, example.com, 812-555-01xx) are required",
    ],
  };
}

/**
 * Classify one project given its customer's verdict.
 * "demo" requires exact prefix AND a demo customer. A prefixed project on a
 * real customer (or an unprefixed project on a demo customer) is ambiguous.
 */
export function classifyProject(project, customerVerdict) {
  const prefix = hasExactDemoPrefix(project?.name);
  if (prefix && customerVerdict === "demo") {
    return { verdict: "demo", reasons: ["exact Demo prefix + demo customer"] };
  }
  if (!prefix && customerVerdict !== "demo" && !DEMOISH.test(project?.name ?? "")) {
    return { verdict: "real", reasons: ["no synthetic markers"] };
  }
  return {
    verdict: "ambiguous",
    reasons: [
      prefix
        ? "Demo-prefixed project whose customer is not a verified demo customer"
        : "project on a demo customer without the exact Demo prefix (or demo-like name)",
    ],
  };
}

/**
 * Build the deletion plan from a snapshot:
 *   { customers: [{id,name,email,phone,...}],
 *     projects:  [{id,customerId,name,status, childCounts, children: {estimates:[...records],...}}] }
 *
 * Returns { ok, blockers, eligible: {customers, projects}, kept, logLines }.
 * ok=false (plan refused) when: any ambiguous record exists, counts exceed
 * the known Dec 11 inventory (5/7), or a project references a missing
 * customer. Real records are listed under `kept` and never eligible.
 */
export function buildPlan(snapshot) {
  const customers = snapshot?.customers ?? [];
  const projects = snapshot?.projects ?? [];
  const blockers = [];

  const customerVerdicts = new Map();
  const eligibleCustomers = [];
  const keptCustomers = [];
  for (const customer of customers) {
    const { verdict, reasons } = classifyCustomer(customer);
    customerVerdicts.set(customer.id, verdict);
    if (verdict === "demo") eligibleCustomers.push({ ...customer, reasons });
    else if (verdict === "real") keptCustomers.push({ ...customer, reasons });
    else blockers.push(`customer ${customer.id} (${customer.name ?? "?"}): ${reasons.join("; ")}`);
  }

  const eligibleProjects = [];
  const keptProjects = [];
  for (const project of projects) {
    if (!customerVerdicts.has(project.customerId)) {
      blockers.push(`project ${project.id} (${project.name ?? "?"}): customer ${project.customerId} not in snapshot`);
      continue;
    }
    const { verdict, reasons } = classifyProject(project, customerVerdicts.get(project.customerId));
    if (verdict === "demo") eligibleProjects.push({ ...project, reasons });
    else if (verdict === "real") keptProjects.push({ ...project, reasons });
    else blockers.push(`project ${project.id} (${project.name ?? "?"}): ${reasons.join("; ")}`);
  }

  for (const p of eligibleProjects) {
    const children = p.children;
    if (!children || typeof children !== "object" || Array.isArray(children)) {
      blockers.push(`project ${p.id} (${p.name ?? "?"}): archive must include full child records (children), not counts only`);
      continue;
    }
    for (const [kind, count] of Object.entries(p.childCounts ?? {})) {
      if (!Array.isArray(children[kind]) || children[kind].length !== count) {
        blockers.push(`project ${p.id} (${p.name ?? "?"}): archived ${kind} records do not match childCounts.${kind}=${count}`);
      }
    }
    for (const [kind, records] of Object.entries(children)) {
      if (!Array.isArray(records)) blockers.push(`project ${p.id} (${p.name ?? "?"}): children.${kind} is not a record array`);
    }
  }
  if (eligibleCustomers.length > EXPECTED.customers) {
    blockers.push(
      `eligible customers ${eligibleCustomers.length} exceed known demo inventory ${EXPECTED.customers} — re-audit before deleting`,
    );
  }
  if (eligibleProjects.length > EXPECTED.projects) {
    blockers.push(
      `eligible projects ${eligibleProjects.length} exceed known demo inventory ${EXPECTED.projects} — re-audit before deleting`,
    );
  }

  const logLines = [
    ...eligibleProjects.map(
      (p) =>
        `DELETE project ${p.id} "${p.name}" status=${p.status ?? "?"} ` +
        `children=${JSON.stringify(p.childCounts ?? {})} (FK cascade)`,
    ),
    ...eligibleCustomers.map(
      (c) => `DELETE customer ${c.id} "${c.name}" <${c.email}> ${c.phone}`,
    ),
  ];

  return {
    ok: blockers.length === 0,
    blockers,
    eligible: { customers: eligibleCustomers, projects: eligibleProjects },
    kept: { customers: keptCustomers, projects: keptProjects },
    logLines,
  };
}
