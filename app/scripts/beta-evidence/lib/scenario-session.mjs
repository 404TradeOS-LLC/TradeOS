// Shared session/API/capture helpers for the bounded S061/S062/S063/
// S064/S066/S067 certification scenarios. Extracted so the scenario modules do
// not triplicate the s056/s057 sign-in, same-origin API, and screenshot
// logic (one defect surface instead of three). Behavior mirrors
// s056-dispatch-evidence.mjs / s057-field-evidence.mjs exactly:
// - real login through the shipped form, waiting out the login film;
// - mutations carry an explicit same-origin Origin header (S059 lesson);
// - screenshots are full-page with truth + responsive gates;
// - no storage state is persisted and no credential is logged.
//
// Text assertions are case-insensitive by construction: CSS `uppercase`
// labels surface in innerText already uppercased (S069 lesson), so a
// title-case expectation must never be compared case-sensitively.

import fs from "node:fs/promises";
import path from "node:path";
import { assessResponsiveQuality, assessScreenshotTruth, screenshotFileName } from "./evidence-artifacts.mjs";

export const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function masked(email) {
  return String(email).replace(/^(.).*(@.*)$/, "$1***$2");
}

export const denied = (status) => status === 403 || status === 404;

/**
 * Case-insensitive innerText containment (CSS-uppercased labels safe).
 * A RegExp expectation is evaluated as a pattern (complete-amount checks
 * like /\$7,105\.07(?![0-9])/ must reject "$7,105.070"), never stringified
 * into a literal that can never match rendered text.
 */
export function innerTextIncludes(bodyText, expected) {
  const text = String(bodyText ?? "");
  if (expected instanceof RegExp) {
    const flags = expected.flags.includes("i") ? expected.flags : `${expected.flags}i`;
    return new RegExp(expected.source, flags).test(text);
  }
  return text.toLowerCase().includes(String(expected).toLowerCase());
}

/** Builder/portal currency: Intl USD, cent-exact (builder formatCurrency). */
export function formatUsdCentExact(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

/** CRM/Today money surfaces: whole dollars (maximumFractionDigits: 0). */
export function formatUsdWholeDollar(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

/**
 * Repeated `job` query parameters normalize to the first value
 * (field-workspace resolveRequestedFieldJobId). Pure mirror for contract
 * tests; the scenario itself asserts the rendered selection.
 */
export function firstJobParam(search) {
  const values = new URLSearchParams(search).getAll("job");
  return values[0]?.trim() || null;
}

export function createApi(parsedBaseUrl) {
  // The shipped proxy rejects mutations with a missing or foreign Origin
  // (S059 lesson); Playwright API requests carry no Origin by default.
  const sameOriginHeaders = { origin: parsedBaseUrl.origin };
  return async function api(context, method, route, data) {
    const response = await context.request.fetch(new URL(route, parsedBaseUrl).toString(), {
      method,
      ...(data !== undefined ? { data } : {}),
      ...(method === "GET" ? {} : { headers: sameOriginHeaders }),
      timeout: 60_000,
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { status: response.status(), body };
  };
}

export async function signIn(page, parsedBaseUrl, email, password, label) {
  try {
    // Watch the login-film intro from the start of navigation (same
    // readiness handling as auth-setup.mjs): the default-motion film holds
    // .entry-content inert for four seconds, and filling during that
    // interval does not populate React credential state.
    await page.addInitScript(() => {
      const noteIntroState = () => {
        const entry = document.querySelector(".entry-content");
        if (!entry) return;
        if (entry.hasAttribute("inert")) {
          window.__tradeosLoginFilmSeen = true;
        } else if (window.__tradeosLoginFilmSeen === true) {
          window.__tradeosLoginFilmFinished = true;
        }
      };
      new MutationObserver(noteIntroState).observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["inert"],
      });
      noteIntroState();
    });
    await page.goto(new URL("/login", parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForFunction(
      () => {
        const el = document.querySelector(".entry-content");
        if (!el || el.hasAttribute("inert")) return false;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
        return window.__tradeosLoginFilmFinished === true;
      },
      undefined,
      { timeout: 30_000 },
    );
    await page.locator('[name="email"]').fill(email);
    await page.locator('[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/(dashboard|finish-setup)(?:\?|$)/, { timeout: 60_000 });
  } catch {
    // Playwright locator errors can include fill arguments. Never publish a
    // login failure that could contain the fixture password.
    throw new Error(`${label} sign-in failed; verify the dedicated nonproduction identity.`);
  }
  if (new URL(page.url()).pathname !== "/dashboard") {
    throw new Error(`${label} identity did not reach dashboard; landed on ${new URL(page.url()).pathname}`);
  }
}

export async function bodyText(page) {
  return (await page.locator("body").innerText()).trim();
}

/**
 * Assert a locator resolves to exactly `expected` elements before any
 * click, so repeated labels fail with a named count instead of a strict
 * mode violation deep inside Playwright.
 */
export async function expectCount(locator, expected, label) {
  const count = await locator.count();
  if (count !== expected) {
    throw new Error(`${label}: expected ${expected} matching element(s), found ${count}`);
  }
  return locator;
}

export async function captureSurface({ page, viewport, sequence, checkpointName, expectedTexts, outDir, report }) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.waitForLoadState("networkidle");
  const text = await bodyText(page);
  for (const expectedText of expectedTexts) {
    if (!innerTextIncludes(text, expectedText)) {
      throw new Error(`${checkpointName} at ${viewport.name}px does not contain "${expectedText}"`);
    }
  }
  const truth = assessScreenshotTruth({
    pathname: new URL(page.url()).pathname,
    title: await page.title(),
    bodyText: text,
    checkpoint: checkpointName,
  });
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  const quality = assessResponsiveQuality({ viewport: viewport.name, ...dimensions });
  if (!truth.ok) throw new Error(`${checkpointName} screenshot truth failed: ${truth.problems.join("; ")}`);
  if (!quality.ok) throw new Error(`${checkpointName} responsive gate failed: ${quality.problems.join("; ")}`);
  const screenshotDir = path.join(outDir, viewport.name, "screenshots");
  await fs.mkdir(screenshotDir, { recursive: true });
  const file = screenshotFileName(viewport.name, sequence, checkpointName);
  // Full-page capture so the retained image itself contains the context
  // the check claims, not only the DOM text behind it.
  await page.screenshot({ path: path.join(screenshotDir, file), fullPage: true });
  report.screenshots.push({ viewport: viewport.name, checkpoint: checkpointName, file });
}

/**
 * Resolve the dedicated S056 technician fixture: it must already be an
 * active, assignable technician member of the smoke organization.
 * Absence is NOT READY, never a substitution.
 */
export async function resolveTechnician(api, ownerContext, technicianEmail) {
  const assignable = await api(ownerContext, "GET", "/api/proxy/crew-groups/assignable-members");
  const member = (Array.isArray(assignable.body) ? assignable.body : []).find(
    (entry) => String(entry?.email ?? "").toLowerCase() === technicianEmail.toLowerCase(),
  );
  if (assignable.status !== 200 || !member || member.role !== "technician" || !uuidPattern.test(member.userId ?? "")) {
    throw new Error(
      "dedicated S056 technician fixture is not an active assignable technician member of the smoke organization",
    );
  }
  return member.userId;
}

/**
 * Pick a conflict-free span for the technician inside the organization's
 * today (preferred) or tomorrow, probing the shipped conflicts endpoint
 * at 30-minute steps so reruns stay deterministic even when earlier
 * evidence runs left jobs on this technician. Returns epoch ms start
 * plus whether the span falls inside the org's today range.
 */
export async function findConflictFreeWindow(api, ownerContext, technicianUserId, { durationHours = 2, spanHours = 2 } = {}) {
  const summary = await api(ownerContext, "GET", "/api/proxy/jobs/dispatch-summary");
  const todayStart = Date.parse(summary.body?.todayRangeUtc?.start ?? "");
  const todayEnd = Date.parse(summary.body?.todayRangeUtc?.end ?? "");
  if (summary.status !== 200 || !Number.isFinite(todayStart) || !Number.isFinite(todayEnd)) {
    throw new Error(`dispatch summary assertion failed: HTTP ${summary.status}`);
  }
  const hourMs = 60 * 60 * 1000;
  const stepMs = 30 * 60 * 1000;
  // Bound candidates to the ACTUAL org day range: a spring-forward day
  // is 23 hours, so assuming 24 can place the span past midnight while
  // claiming withinToday. Tomorrow starts at today's actual end.
  const todayLengthMs = todayEnd - todayStart;
  for (const [dayStart, dayLengthMs] of [
    [todayStart, todayLengthMs],
    [todayEnd, 24 * hourMs],
  ]) {
    for (let offset = 0; offset + spanHours * hourMs <= dayLengthMs; offset += stepMs) {
      const candidate = dayStart + offset;
      const probe = await api(
        ownerContext,
        "GET",
        `/api/proxy/schedule/conflicts?technicianId=${technicianUserId}` +
          `&scheduledFrom=${encodeURIComponent(new Date(candidate).toISOString())}` +
          `&scheduledTo=${encodeURIComponent(new Date(candidate + spanHours * hourMs).toISOString())}`,
      );
      if (probe.status === 200 && Array.isArray(probe.body?.conflicts) && probe.body.conflicts.length === 0) {
        return {
          start: candidate,
          durationHours,
          spanHours,
          withinToday: candidate >= todayStart && candidate + spanHours * hourMs <= todayEnd,
          todayStart,
          todayEnd,
          timezone: summary.body?.timezone ?? null,
        };
      }
    }
  }
  throw new Error("no conflict-free window found for the technician fixture today or tomorrow");
}

/** Case-insensitive occurrence count in rendered innerText. */
export function countOccurrences(text, needle) {
  const haystack = String(text ?? "").toLowerCase();
  const target = String(needle).toLowerCase();
  if (!target) return 0;
  let count = 0;
  let index = haystack.indexOf(target);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(target, index + target.length);
  }
  return count;
}

/**
 * Calendar date key (YYYY-MM-DD) of an instant in the organization
 * timezone. Project Task due dates are stored calendar dates (UTC
 * midnight of the due day), so Today/CRM seeding must derive the due
 * day from the org day boundary, never from the runner's local date —
 * a UTC runner near midnight would otherwise seed "today" a day off.
 */
export function orgDateKey(instantMs, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instantMs));
  const part = (type) => parts.find((entry) => entry.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Stored task dueDate instant for a calendar date key (UTC midnight). */
export function taskDueDateIso(dateKey) {
  return `${dateKey}T00:00:00.000Z`;
}

export const cents = (value) => Math.round(Number(value) * 100);

/** Seed customer + service address + project through shipped proxy contracts. */
export async function seedCustomerProject(api, ownerContext, { suffix, label, addressLine, scope, customerName, projectName, emailTag }) {
  const customer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: customerName ?? `${label} Customer ${suffix}`,
    email: `${label.toLowerCase()}-${emailTag ?? suffix}@example.invalid`,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`${label} customer creation failed: HTTP ${customer.status}`);
  }
  const customerId = customer.body.id;
  const address = await api(ownerContext, "POST", `/api/proxy/customers/${customerId}/service-addresses`, {
    label: `${label} jobsite`,
    addressLine1: addressLine,
    city: "Terre Haute",
    state: "IN",
    postalCode: "47802",
    isPrimary: true,
  });
  if (address.status !== 201 || !uuidPattern.test(address.body?.id ?? "")) {
    throw new Error(`${label} service address creation failed: HTTP ${address.status}`);
  }
  const project = await api(ownerContext, "POST", "/api/proxy/projects", {
    customerId,
    name: projectName ?? `${label} Project ${suffix}`,
    jobType: `${label} certification`,
    siteAddress: addressLine,
    simpleScope: scope,
  });
  if (project.status !== 201 || !uuidPattern.test(project.body?.id ?? "") || project.body?.customerId !== customerId) {
    throw new Error(`${label} project creation failed: HTTP ${project.status}`);
  }
  return { customerId, serviceAddressId: address.body.id, projectId: project.body.id };
}

export async function seedJob(api, ownerContext, { label, projectId, customerId, serviceAddressId, title, description }) {
  const job = await api(ownerContext, "POST", "/api/proxy/jobs", {
    projectId,
    customerId,
    serviceAddressId,
    title,
    ...(description ? { description } : {}),
    jobType: `${label} certification`,
  });
  if (job.status !== 201 || !uuidPattern.test(job.body?.id ?? "")) {
    throw new Error(`${label} job "${title}" creation failed: HTTP ${job.status}`);
  }
  return job.body;
}

/** Seed an open Project Task (Today attention / CRM follow-up source). */
export async function seedProjectTask(api, ownerContext, { label, projectId, title, assignedTo, dueDate, priority = "high" }) {
  const task = await api(ownerContext, "POST", `/api/proxy/projects/${projectId}/tasks`, {
    title,
    ...(assignedTo ? { assignedTo } : {}),
    ...(dueDate ? { dueDate } : {}),
    priority,
  });
  if (task.status !== 201 || !uuidPattern.test(task.body?.id ?? "")) {
    throw new Error(`${label} task "${title}" creation failed: HTTP ${task.status}`);
  }
  return task.body;
}

/**
 * Seed a draft proposal from a finalized, cent-exact estimate, mirroring
 * the S054 chain (checklist attestation before finalize; the proposal
 * send gate refuses anything less). Overhead/tax/markup are pinned to
 * zero so the proposal final price is exactly the seeded line total —
 * callers assert that transfer at the API in cents and assert only the
 * whole-dollar rendering in CRM/Today text (S054 defect class).
 */
export async function seedProposalFromFinalizedEstimate(api, ownerContext, { label, projectId, scope, lineDescription, unitCost }) {
  const estimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`${label} estimate creation failed: HTTP ${estimate.status}`);
  }
  const estimateId = estimate.body.id;
  const line = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/line-items`, {
    description: lineDescription,
    quantity: 1,
    unitCost,
    unitOfMeasure: "SF",
    section: "Reconstruction / Finish",
    costType: "labor",
  });
  if (line.status !== 201 || !uuidPattern.test(line.body?.id ?? "")) {
    throw new Error(`${label} estimate line creation failed: HTTP ${line.status}`);
  }
  const overheadTax = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    overheadPct: 0,
    taxPct: 0,
  });
  if (overheadTax.status !== 200) {
    throw new Error(`${label} overhead/tax save failed: HTTP ${overheadTax.status}`);
  }
  const markup = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/pricing-mode`, {
    mode: "markup",
    markupPct: 0,
  });
  if (markup.status !== 200) {
    throw new Error(`${label} markup save failed: HTTP ${markup.status}`);
  }
  const checklist = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    exclusionsReviewed: true,
    priceSourcesReviewed: true,
  });
  if (checklist.status !== 200) {
    throw new Error(`${label} readiness checklist save failed: HTTP ${checklist.status}`);
  }
  const finalized = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/finalize`, {});
  const finalizedEstimate = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  if (
    finalized.status !== 200 ||
    finalizedEstimate.status !== 200 ||
    finalizedEstimate.body?.status !== "ready" ||
    cents(finalizedEstimate.body?.totalPrice) !== cents(unitCost)
  ) {
    throw new Error(
      `${label} estimate finalization assertion failed: finalize HTTP ${finalized.status}, ` +
        `status=${finalizedEstimate.body?.status ?? "missing"}, totalCents=${cents(finalizedEstimate.body?.totalPrice)}`,
    );
  }
  const proposal = await api(ownerContext, "POST", "/api/proxy/proposals", {
    estimateId,
    scopeOfWork: scope,
  });
  if (
    proposal.status !== 201 ||
    !uuidPattern.test(proposal.body?.id ?? "") ||
    proposal.body?.projectId !== projectId ||
    proposal.body?.status !== "draft" ||
    cents(proposal.body?.finalPrice) !== cents(unitCost)
  ) {
    throw new Error(`${label} proposal creation failed: HTTP ${proposal.status}`);
  }
  return { estimateId, proposal: proposal.body };
}
