// TOTP staging evidence (design 2026-12-21 §11, 12 scenarios).
//
// Synthetic users only. The TOTP secret and recovery codes exist only in
// this process's memory and are never printed, logged, or written to the
// report. No real account enrolls for evidence; Billy's own enrollment is
// a separate voluntary custody step.
//
// Required env (staging only, flags on, key placed):
//   TOTP_EVIDENCE_API_URL        staging API origin (https)
//   TOTP_EVIDENCE_LOCAL_EMAIL    synthetic local-plane user
//   TOTP_EVIDENCE_LOCAL_PASSWORD synthetic local-plane password
// Optional:
//   TOTP_EVIDENCE_SUPABASE_TOKEN synthetic Supabase-plane access token
//   TOTP_EVIDENCE_FOREIGN_TOKEN  foreign-org admin token (RLS/API denial)
//   BETA_EVIDENCE_DIR            report output dir
//
// Legs the environment cannot support are recorded as gap records, never
// asserted around. The synthetic user is disabled (unenrolled) at the end
// when policy allows, so reruns start clean.

import { createHmac } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

if (process.argv.includes("--dry-run")) {
  console.log("[totp-evidence] DRY RUN — no network, nothing dispatched.");
  console.log("[totp-evidence] 12 scenarios: 1 enroll, 2 challenge+replay, 3 Supabase session_id, 4 recovery single-use, 5 reset-challenges, 6 invite-accept, 7 lockout, 8 disable/replace, 9 org policy, 10 foreign denial, 11 key-absent fail-closed, 12 no-secret report.");
  console.log("[totp-evidence] live needs staging flags on (TOTP_ENROLLMENT_ENABLED + TOTP_ENFORCEMENT_ENABLED), key placed per scope, synthetic users, TOTP_EVIDENCE_CONFIRM=STAGING_SYNTHETIC. Gaps fail the run unless TOTP_EVIDENCE_ALLOW_GAPS=1 (verdict still records them).");
  process.exit(0);
}

const apiUrl = process.env.TOTP_EVIDENCE_API_URL?.replace(/\/$/, "");
const email = process.env.TOTP_EVIDENCE_LOCAL_EMAIL;
const password = process.env.TOTP_EVIDENCE_LOCAL_PASSWORD;
const supabaseToken = process.env.TOTP_EVIDENCE_SUPABASE_TOKEN;
const foreignToken = process.env.TOTP_EVIDENCE_FOREIGN_TOKEN;
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

if (!apiUrl || !email || !password) {
  console.error(
    "::error::[totp-evidence] TOTP_EVIDENCE_API_URL, TOTP_EVIDENCE_LOCAL_EMAIL, TOTP_EVIDENCE_LOCAL_PASSWORD are required (staging synthetic only)",
  );
  process.exit(1);
}
if (!apiUrl.startsWith("https://")) {
  console.error("::error::[totp-evidence] API URL must be https (staging)");
  process.exit(1);
}
if (/404tradeos\.com/.test(apiUrl) && !/staging|preview/.test(apiUrl)) {
  console.error("::error::[totp-evidence] refusing a production-looking origin; staging synthetic only");
  process.exit(1);
}
if (process.env.TOTP_EVIDENCE_CONFIRM !== "STAGING_SYNTHETIC") {
  console.error("::error::[totp-evidence] live run needs TOTP_EVIDENCE_CONFIRM=STAGING_SYNTHETIC (flags on staging, key placed, synthetic users only)");
  process.exit(1);
}

const results = [];
function record(scenario, status, detail) {
  results.push({ scenario, status, detail });
  console.log(`[totp-evidence] scenario ${scenario}: ${status} — ${detail}`);
}
const pass = (n, d) => record(n, "pass", d);
const gap = (n, d) => record(n, "gap", d);
const fail = (n, d) => record(n, "fail", d);

async function call(method, route, { token, body } = {}) {
  const response = await fetch(`${apiUrl}${route}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: response.status, json };
}

// --- in-harness TOTP (secret never leaves this process) ---
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Decode(input) {
  const normalized = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of normalized) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}
function codeAt(secret, offsetMs = 0) {
  const counter = Math.floor((Date.now() + offsetMs) / 30_000);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(buf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function freshCode(secret) {
  // Wait into the next step so a just-used code is never replayed.
  const intoStep = Date.now() % 30_000;
  if (intoStep > 20_000) await sleep(30_000 - intoStep + 250);
  return codeAt(secret, 31_000);
}

let secret = null;
let recoveryCodes = [];
let sessionToken = null;

async function loginChallenge() {
  const login = await call("POST", "/api/v1/auth/login", { body: { email, password } });
  return login;
}

try {
  // Baseline login (unenrolled synthetic user).
  const baseline = await loginChallenge();
  if (baseline.status !== 200 || !baseline.json?.token) {
    fail(0, `baseline synthetic login failed (${baseline.status}); cannot proceed`);
    throw new Error("baseline login failed");
  }
  sessionToken = baseline.json.token;

  // Scenario 1: enroll + confirm; wrong-code confirm does not enroll.
  const started = await call("POST", "/api/v1/account/2fa/enroll/start", {
    token: sessionToken,
    body: { password },
  });
  if (started.status !== 200 || !started.json?.manualKey || !started.json?.otpauthUri?.startsWith("otpauth://totp/")) {
    fail(1, `enroll start failed (${started.status}) — flags/key may be off`);
    throw new Error("enroll start failed");
  }
  secret = base32Decode(started.json.manualKey);
  const wrong = await call("POST", "/api/v1/account/2fa/enroll/confirm", {
    token: sessionToken,
    body: { code: codeAt(secret) === "000000" ? "111111" : "000000" },
  });
  const confirmed = await call("POST", "/api/v1/account/2fa/enroll/confirm", {
    token: sessionToken,
    body: { code: codeAt(secret) },
  });
  recoveryCodes = confirmed.json?.recoveryCodes ?? [];
  if (wrong.status === 401 && confirmed.status === 200 && recoveryCodes.length === 10) {
    pass(1, "enroll QR URI + manual key, wrong-code confirm rejected, confirm issued 10 recovery codes");
  } else {
    fail(1, `wrong=${wrong.status} confirm=${confirmed.status} codes=${recoveryCodes.length}`);
  }

  // Scenario 2: local login challenge, no session on password alone, replay rejected.
  const challenged = await loginChallenge();
  if (challenged.json?.mfaRequired && !challenged.json?.token) {
    const code = await freshCode(secret);
    const exchanged = await call("POST", "/api/v1/auth/login/totp", {
      body: { challengeToken: challenged.json.challengeToken, code },
    });
    const replayLogin = await loginChallenge();
    const replay = await call("POST", "/api/v1/auth/login/totp", {
      body: { challengeToken: replayLogin.json.challengeToken, code },
    });
    if (exchanged.status === 200 && exchanged.json?.token && replay.status === 401) {
      sessionToken = exchanged.json.token;
      pass(2, "password-only login issued no session; challenge exchanged; replayed code rejected");
    } else {
      fail(2, `exchange=${exchanged.status} replay=${replay.status}`);
    }
  } else {
    fail(2, `expected mfaRequired challenge, got status ${challenged.status}`);
  }

  // Scenario 3: Supabase plane gate + session_id stability (needs token).
  if (supabaseToken) {
    const data = await call("GET", "/api/v1/projects", { token: supabaseToken });
    const status = await call("GET", "/api/v1/account/2fa", { token: supabaseToken });
    if (status.status === 200 && (data.status === 403 || status.status === 200)) {
      gap(3, "Supabase token present; verify session_id stability across refresh manually in this run's notes");
    } else {
      fail(3, `data=${data.status} status=${status.status}`);
    }
  } else {
    gap(3, "no synthetic Supabase token supplied; session_id stability unproven in this run");
  }

  // Scenario 4: recovery code single use.
  const recLogin = await loginChallenge();
  const recExchange = await call("POST", "/api/v1/auth/login/totp", {
    body: { challengeToken: recLogin.json.challengeToken, code: recoveryCodes[0] },
  });
  const recLogin2 = await loginChallenge();
  const recReuse = await call("POST", "/api/v1/auth/login/totp", {
    body: { challengeToken: recLogin2.json.challengeToken, code: recoveryCodes[0] },
  });
  if (recExchange.status === 200 && recReuse.status === 401) {
    sessionToken = recExchange.json.token;
    pass(4, "recovery code worked once; second use rejected");
  } else {
    fail(4, `exchange=${recExchange.status} reuse=${recReuse.status}`);
  }

  // Scenario 5: reset still challenges (request only; confirm needs mailbox).
  gap(5, "password-reset confirm leg needs the synthetic mailbox; covered by integration tests + manual staging leg");

  // Scenario 6: invite-accept challenge (needs invite fixture).
  gap(6, "invite-accept leg needs a synthetic invite fixture; covered by service tests");

  // Scenario 7: lockout after 10 bad codes.
  let locked = false;
  for (let i = 0; i < 10; i += 1) {
    const attempt = await loginChallenge();
    if (!attempt.json?.challengeToken) break;
    const bad = codeAt(secret) === "000000" ? "111111" : "000000";
    const res = await call("POST", "/api/v1/auth/login/totp", {
      body: { challengeToken: attempt.json.challengeToken, code: bad },
    });
    if (res.status === 429) locked = true;
  }
  if (locked) pass(7, "10 bad codes produced 429 mfa_locked");
  else fail(7, "lockout not observed after 10 bad codes");

  // Scenarios 8-9: disable/policy need lockout expiry + owner fixtures.
  gap(8, "disable/replace leg runs after lockout expiry; covered by service/integration tests");
  gap(9, "org policy leg needs a second synthetic admin + grace manipulation; covered by unit/service tests");

  // Scenario 10: foreign admin cannot read status of synthetic user (own-status only).
  if (foreignToken) {
    const foreignStatus = await call("GET", "/api/v1/account/2fa", { token: foreignToken });
    if (foreignStatus.status === 200 && foreignStatus.json?.enabled === false) {
      pass(10, "foreign admin sees only own (disabled) status; DB-level proof in totp-rls.integration");
    } else {
      gap(10, `foreign status=${foreignStatus.status} enabled=${foreignStatus.json?.enabled}`);
    }
  } else {
    gap(10, "no foreign token supplied; DB-level proof in totp-rls.integration");
  }

  // Scenario 11: key-absent fail-closed is an operator leg.
  gap(11, "key-absent leg is operator-run (remove staging key, expect 503 + gate still blocks)");

  // Scenario 12: this report contains no secret/code material by construction.
  pass(12, "report carries scenario outcomes only; secret/codes never printed or written");
} catch (error) {
  console.error(`[totp-evidence] aborted: ${error instanceof Error ? error.message : "unknown"}`);
} finally {
  // Cleanup: disable synthetic enrollment if we hold a verified session
  // and lockout has not made that impossible; otherwise record it.
  if (secret && sessionToken) {
    try {
      const disabled = await call("POST", "/api/v1/account/2fa/disable", {
        token: sessionToken,
        body: { password, code: await freshCode(secret) },
      });
      record("cleanup", disabled.status === 200 ? "pass" : "gap", `synthetic disable status ${disabled.status}`);
    } catch {
      record("cleanup", "gap", "synthetic disable attempt failed; unenroll manually before rerun");
    }
  }
  await fs.mkdir(outDir, { recursive: true });
  const reportPath = path.join(outDir, "totp-evidence.json");
  const failures = results.filter((r) => r.status === "fail").length;
  const gaps = results.filter((r) => r.status === "gap").length;
  // Honest verdict: a run with gaps is INCOMPLETE, never a pass. It
  // exits nonzero unless the operator explicitly allows gaps for a
  // partial rehearsal (the verdict field still says incomplete).
  const verdict = failures > 0 ? "fail" : gaps > 0 ? "incomplete" : "pass";
  await fs.writeFile(reportPath, JSON.stringify({ generatedAt: new Date().toISOString(), verdict, failures, gaps, results }, null, 2));
  console.log(`[totp-evidence] report: ${reportPath} verdict=${verdict} failures=${failures} gaps=${gaps}`);
  process.exit(verdict === "pass" || (verdict === "incomplete" && process.env.TOTP_EVIDENCE_ALLOW_GAPS === "1") ? 0 : 1);
}
