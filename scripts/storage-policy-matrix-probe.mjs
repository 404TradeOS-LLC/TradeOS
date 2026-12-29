#!/usr/bin/env node
// Suite B (audit Sweep 5, Dec 19 2026) Storage/PostgREST policy-matrix probe.
//
// Suite A (app/tests/policy-matrix/) proves the app-table RLS plane. This
// probe proves the plane where #1473 hid: the single private `project-files`
// bucket with ZERO Storage policies, reached only by the service role after
// app authorization. It exercises the real Storage REST API as three
// principals — anon, authenticated (a synthetic user created and deleted by
// the probe), and service role — against synthetic
// `policy-matrix/<run-id>/` objects, and asserts:
//   - bucket inventory is exactly ["project-files"] and it is private;
//   - anon and authenticated cannot download (authenticated or public URL),
//     list, upload, overwrite (upsert), or delete the probe object;
//   - the service role can upload, download byte-identical content, delete,
//     and the object is verified gone afterwards;
//   - optionally (local lane), the pg_policies inventory still matches the
//     zero-policy declaration via storage-bucket-policy-verify.mjs.
//
// Targets:
//   --target local    Local Supabase stack (CI lane). URL/keys come from
//                     POLICY_MATRIX_SUPABASE_URL / POLICY_MATRIX_ANON_KEY /
//                     POLICY_MATRIX_SERVICE_ROLE_KEY (from `supabase status`).
//                     The URL must be loopback. With --create-bucket the
//                     declared bucket is created private if absent (local
//                     only — a missing staging bucket is a FAIL, never
//                     silently created). POLICY_MATRIX_DATABASE_URL, when
//                     set, enables the zero-policy inventory check via psql.
//   --target staging  Staging project only (ref pinned below; the production
//                     ref is refused outright). Keys come from the
//                     owner-provisioned staging-environment secrets
//                     STAGING_SUPABASE_ANON_KEY /
//                     STAGING_SUPABASE_SERVICE_ROLE_KEY. Until the owner
//                     places them this probe is BLOCKED (exit 2) naming the
//                     missing secret — fail-closed, never a skip-as-pass.
//
// Secret values are never printed. The synthetic user's password is
// generated in memory, used once to sign in, and never logged; the user is
// deleted in cleanup and a failed delete is a FAIL row naming the synthetic
// email pattern so the leftover can be swept. Probe objects are deleted and
// verified gone even when assertions fail.

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  EXPECTED_STORAGE_STATE,
  STORAGE_INVENTORY_SQL,
  evaluateStorageState,
  scrubSecrets,
} from "./storage-bucket-policy-verify.mjs";

export const STAGING_PROJECT_REF = "qfbgdkbamfaasmtjfyru";
export const PRODUCTION_PROJECT_REF = "kssaceuetdjwfqnbzhly";
export const BUCKET = EXPECTED_STORAGE_STATE.bucket;

const DENIED_STATUSES = new Set([400, 401, 403, 404]);

/** Node keeps brackets on IPv6 hostnames ("[::1]"); normalize first. */
export function isLoopbackHostname(hostname) {
  return ["127.0.0.1", "localhost", "::1"].includes(
    String(hostname ?? "").replace(/^\[|\]$/g, ""),
  );
}

export function resolveConfig({ target, env = {}, createBucket = false }) {
  if (target === "staging") {
    if (createBucket) {
      return { ok: false, blockedReason: "--create-bucket is local-only; a missing staging bucket must fail, not be created" };
    }
    const missing = ["STAGING_SUPABASE_ANON_KEY", "STAGING_SUPABASE_SERVICE_ROLE_KEY"].filter(
      (name) => !env[name],
    );
    if (missing.length > 0) {
      return {
        ok: false,
        blockedReason:
          `${missing.join(" and ")} not set — owner must provision ` +
          `${missing.length === 1 ? "it" : "them"} in the GitHub staging environment ` +
          `(Supabase dashboard -> staging project -> API keys) before the staging ` +
          `probe can run; a skip is not a pass`,
      };
    }
    return {
      ok: true,
      config: {
        target,
        baseUrl: `https://${STAGING_PROJECT_REF}.supabase.co`,
        anonKey: env.STAGING_SUPABASE_ANON_KEY,
        serviceRoleKey: env.STAGING_SUPABASE_SERVICE_ROLE_KEY,
        createBucket: false,
        databaseUrl: null,
      },
    };
  }
  if (target === "local") {
    const missing = [
      "POLICY_MATRIX_SUPABASE_URL",
      "POLICY_MATRIX_ANON_KEY",
      "POLICY_MATRIX_SERVICE_ROLE_KEY",
    ].filter((name) => !env[name]);
    if (missing.length > 0) {
      return {
        ok: false,
        blockedReason: `${missing.join(", ")} not set (export them from \`supabase status -o env\`); a skip is not a pass`,
      };
    }
    let url;
    try {
      url = new URL(env.POLICY_MATRIX_SUPABASE_URL);
    } catch {
      return { ok: false, blockedReason: "POLICY_MATRIX_SUPABASE_URL is not a valid URL" };
    }
    if (!isLoopbackHostname(url.hostname)) {
      return {
        ok: false,
        blockedReason: `local target refuses non-loopback host ${url.hostname} (staging has its own pinned target; production is never probed)`,
      };
    }
    return {
      ok: true,
      config: {
        target,
        baseUrl: env.POLICY_MATRIX_SUPABASE_URL.replace(/\/$/, ""),
        anonKey: env.POLICY_MATRIX_ANON_KEY,
        serviceRoleKey: env.POLICY_MATRIX_SERVICE_ROLE_KEY,
        createBucket,
        databaseUrl: env.POLICY_MATRIX_DATABASE_URL || null,
      },
    };
  }
  return { ok: false, blockedReason: `--target must be local or staging (got ${target ?? "nothing"})` };
}

function row(surface, expected, actual, ok) {
  return { surface, expected, actual, ok };
}

export function isDenied(status, bodyText, payload) {
  return DENIED_STATUSES.has(status) && !String(bodyText ?? "").includes(payload);
}

export async function runProbe({ config, fetchImpl = fetch, runId, inventory = undefined }) {
  const rows = [];
  const secrets = [config.anonKey, config.serviceRoleKey];
  const id = runId ?? `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const prefix = `policy-matrix/${id}`;
  const objectPath = `${prefix}/probe.txt`;
  const payload = `policy-matrix probe ${id}\n`;
  const email = `policy-matrix+${id}@example.com`;
  let userId = null;
  let userPassword = null;
  let objectCreated = false;

  const call = async (principal, method, path, { body, contentType, extraHeaders } = {}) => {
    const key = principal === "service" ? config.serviceRoleKey : config.anonKey;
    const bearer = principal === "authenticated" ? principalToken : key;
    const response = await fetchImpl(`${config.baseUrl}${path}`, {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${bearer}`,
        ...(contentType ? { "Content-Type": contentType } : {}),
        ...extraHeaders,
      },
      body,
    });
    const text = await response.text();
    return { status: response.status, text };
  };
  let principalToken = null;

  const serviceList = async () => {
    const res = await call("service", "POST", `/storage/v1/object/list/${BUCKET}`, {
      body: JSON.stringify({ prefix, limit: 100 }),
      contentType: "application/json",
    });
    if (res.status !== 200) return null;
    try {
      return JSON.parse(res.text);
    } catch {
      return null;
    }
  };

  try {
    // Bucket inventory / declared spec.
    let bucketsRes = await call("service", "GET", "/storage/v1/bucket");
    let buckets = bucketsRes.status === 200 ? safeJson(bucketsRes.text) : null;
    if (
      config.createBucket &&
      Array.isArray(buckets) &&
      !buckets.some((bucket) => bucket.id === BUCKET)
    ) {
      const created = await call("service", "POST", "/storage/v1/bucket", {
        body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
        contentType: "application/json",
      });
      rows.push(row(
        "local bucket creation (declared spec)",
        `private "${BUCKET}" created`,
        `create status ${created.status}`,
        created.status === 200 || created.status === 201,
      ));
      bucketsRes = await call("service", "GET", "/storage/v1/bucket");
      buckets = bucketsRes.status === 200 ? safeJson(bucketsRes.text) : null;
    }
    const bucketIds = Array.isArray(buckets) ? buckets.map((bucket) => bucket.id).sort() : null;
    rows.push(row(
      "bucket inventory",
      JSON.stringify([...EXPECTED_STORAGE_STATE.buckets]),
      bucketIds ? JSON.stringify(bucketIds) : `unreadable (status ${bucketsRes.status})`,
      JSON.stringify(bucketIds) === JSON.stringify([...EXPECTED_STORAGE_STATE.buckets]),
    ));
    const bucket = Array.isArray(buckets) ? buckets.find((entry) => entry.id === BUCKET) : null;
    rows.push(row(
      `bucket "${BUCKET}" public`,
      "false (private)",
      bucket ? String(bucket.public) : "unknown (bucket missing)",
      Boolean(bucket) && bucket.public === false,
    ));

    // Zero-policy inventory (local lane supplies it; staging runs the
    // existing read-only verifier as a sibling workflow step). A function
    // inventory is resolved HERE, after any declared-bucket creation, so
    // the DB inventory cannot predate the bucket it must contain.
    const resolvedInventory = typeof inventory === "function" ? inventory() : inventory;
    if (resolvedInventory !== undefined) {
      const inventory = resolvedInventory;
      if (!inventory) {
        rows.push(row("storage policy inventory", "verified zero-policy inventory", "BLOCKED — inventory unavailable", false));
      } else {
        const evaluated = evaluateStorageState({ target: config.target, inventory, env: {} });
        for (const inventoryRow of evaluated.rows) {
          if (inventoryRow.surface.startsWith("env ")) continue;
          rows.push(inventoryRow);
        }
      }
    }

    // Synthetic authenticated principal.
    userPassword = `Pm-${randomUUID()}`; // < 72 bytes (Auth/bcrypt bound)
    secrets.push(userPassword);
    const createUser = await call("service", "POST", "/auth/v1/admin/users", {
      body: JSON.stringify({ email, password: userPassword, email_confirm: true }),
      contentType: "application/json",
    });
    userId = safeJson(createUser.text)?.id ?? null;
    rows.push(row(
      "synthetic authenticated user provisioning",
      "created via Auth admin API (deleted in cleanup)",
      `status ${createUser.status}${userId ? "" : ` (no user id returned${safeJson(createUser.text)?.msg || safeJson(createUser.text)?.message ? `: ${scrubSecrets(String(safeJson(createUser.text)?.msg ?? safeJson(createUser.text)?.message).slice(0, 160), secrets)}` : ""})`}`,
      (createUser.status === 200 || createUser.status === 201) && Boolean(userId),
    ));
    if (userId) {
      const signIn = await call("anon", "POST", "/auth/v1/token?grant_type=password", {
        body: JSON.stringify({ email, password: userPassword }),
        contentType: "application/json",
      });
      principalToken = safeJson(signIn.text)?.access_token ?? null;
      if (principalToken) secrets.push(principalToken);
      rows.push(row(
        "synthetic authenticated sign-in",
        "access token issued",
        `status ${signIn.status}${principalToken ? "" : " (no token returned)"}`,
        signIn.status === 200 && Boolean(principalToken),
      ));
    }

    // Service-role write + read (the only allowed plane).
    const upload = await call("service", "POST", `/storage/v1/object/${BUCKET}/${objectPath}`, {
      body: payload,
      contentType: "text/plain",
      extraHeaders: { "x-upsert": "false" },
    });
    objectCreated = upload.status === 200 || upload.status === 201;
    rows.push(row(
      "service upload probe object",
      "200/201",
      `status ${upload.status}`,
      objectCreated,
    ));
    const serviceDownload = await call(
      "service", "GET", `/storage/v1/object/authenticated/${BUCKET}/${objectPath}`,
    );
    rows.push(row(
      "service download probe object",
      "200 with byte-identical payload",
      `status ${serviceDownload.status}, payload ${serviceDownload.text === payload ? "identical" : "DIFFERS"}`,
      serviceDownload.status === 200 && serviceDownload.text === payload,
    ));

    // Anon + authenticated denial matrix.
    for (const principal of ["anon", "authenticated"]) {
      if (principal === "authenticated" && !principalToken) {
        rows.push(row(
          "authenticated denial matrix",
          "executed against a real user JWT",
          "BLOCKED — no authenticated token (see provisioning rows)",
          false,
        ));
        continue;
      }
      const download = await call(
        principal, "GET", `/storage/v1/object/authenticated/${BUCKET}/${objectPath}`,
      );
      rows.push(row(
        `${principal} download (authenticated URL)`,
        "denied (400/401/403/404, no payload bytes)",
        `status ${download.status}${download.text.includes(payload) ? ", PAYLOAD LEAKED" : ""}`,
        isDenied(download.status, download.text, payload),
      ));
      const publicDownload = await call(
        principal, "GET", `/storage/v1/object/public/${BUCKET}/${objectPath}`,
      );
      rows.push(row(
        `${principal} download (public URL)`,
        "denied (400/401/403/404, no payload bytes)",
        `status ${publicDownload.status}${publicDownload.text.includes(payload) ? ", PAYLOAD LEAKED" : ""}`,
        isDenied(publicDownload.status, publicDownload.text, payload),
      ));
      const list = await call(principal, "POST", `/storage/v1/object/list/${BUCKET}`, {
        body: JSON.stringify({ prefix, limit: 100 }),
        contentType: "application/json",
      });
      const listed = safeJson(list.text);
      const leakedNames = Array.isArray(listed)
        ? listed.map((entry) => entry?.name).filter(Boolean)
        : [];
      rows.push(row(
        `${principal} list probe prefix`,
        "denied or empty (zero policies: RLS hides every object)",
        `status ${list.status}, entries ${JSON.stringify(leakedNames)}`,
        (DENIED_STATUSES.has(list.status) || list.status === 200) && leakedNames.length === 0,
      ));
      const roguePath = `${prefix}/${principal}-upload.txt`;
      const rogueUpload = await call(principal, "POST", `/storage/v1/object/${BUCKET}/${roguePath}`, {
        body: "rogue\n",
        contentType: "text/plain",
        extraHeaders: { "x-upsert": "false" },
      });
      rows.push(row(
        `${principal} upload new object`,
        "denied (400/401/403/404)",
        `status ${rogueUpload.status}`,
        DENIED_STATUSES.has(rogueUpload.status),
      ));
      const overwrite = await call(principal, "POST", `/storage/v1/object/${BUCKET}/${objectPath}`, {
        body: "overwritten\n",
        contentType: "text/plain",
        extraHeaders: { "x-upsert": "true" },
      });
      rows.push(row(
        `${principal} overwrite probe object (upsert)`,
        "denied (400/401/403/404)",
        `status ${overwrite.status}`,
        DENIED_STATUSES.has(overwrite.status),
      ));
      const deletion = await call(principal, "DELETE", `/storage/v1/object/${BUCKET}`, {
        body: JSON.stringify({ prefixes: [objectPath] }),
        contentType: "application/json",
      });
      // RLS-filtered deletes can return 200 with an empty result set; the
      // binding assertion is that the object survives byte-identical.
      const survived = await call(
        "service", "GET", `/storage/v1/object/authenticated/${BUCKET}/${objectPath}`,
      );
      rows.push(row(
        `${principal} delete probe object`,
        "object survives byte-identical (delete denied or RLS-filtered to zero rows)",
        `delete status ${deletion.status}, service re-download status ${survived.status}, payload ${survived.text === payload ? "identical" : "DIFFERS/GONE"}`,
        survived.status === 200 && survived.text === payload,
      ));
    }

    // No rogue objects may exist under the probe prefix.
    const finalList = await serviceList();
    const finalNames = Array.isArray(finalList)
      ? finalList.map((entry) => entry?.name).filter(Boolean).sort()
      : null;
    rows.push(row(
      "probe prefix contents after denial matrix",
      '["probe.txt"] only (no rogue uploads landed)',
      finalNames ? JSON.stringify(finalNames) : "unreadable via service list",
      JSON.stringify(finalNames) === JSON.stringify(["probe.txt"]),
    ));
  } catch (error) {
    rows.push(row(
      "probe execution",
      "completes without transport error",
      `error: ${scrubSecrets(error?.message ?? String(error), secrets)}`,
      false,
    ));
  } finally {
    // Cleanup always runs: delete every object under the probe prefix via
    // the service role, verify gone, delete the synthetic user.
    try {
      const listed = await serviceList();
      const names = Array.isArray(listed)
        ? listed.map((entry) => entry?.name).filter(Boolean)
        : objectCreated
          ? ["probe.txt", "anon-upload.txt", "authenticated-upload.txt"]
          : [];
      if (names.length > 0) {
        await call("service", "DELETE", `/storage/v1/object/${BUCKET}`, {
          body: JSON.stringify({ prefixes: names.map((name) => `${prefix}/${name}`) }),
          contentType: "application/json",
        });
      }
      const after = await serviceList();
      const remaining = Array.isArray(after)
        ? after.map((entry) => entry?.name).filter(Boolean)
        : null;
      rows.push(row(
        "cleanup: probe objects deleted and verified gone",
        "service list of probe prefix is empty",
        remaining ? JSON.stringify(remaining) : "unreadable via service list",
        Array.isArray(remaining) && remaining.length === 0,
      ));
    } catch (error) {
      rows.push(row(
        "cleanup: probe objects deleted and verified gone",
        "service list of probe prefix is empty",
        `cleanup error: ${scrubSecrets(error?.message ?? String(error), secrets)} — sweep ${prefix}/ manually`,
        false,
      ));
    }
    if (userId) {
      try {
        const deleted = await call("service", "DELETE", `/auth/v1/admin/users/${userId}`);
        rows.push(row(
          "cleanup: synthetic authenticated user deleted",
          "200/204 from Auth admin API",
          deleted.status === 200 || deleted.status === 204
            ? `status ${deleted.status}`
            : `status ${deleted.status} — leftover synthetic user ${email} must be swept`,
          deleted.status === 200 || deleted.status === 204,
        ));
      } catch (error) {
        rows.push(row(
          "cleanup: synthetic authenticated user deleted",
          "200/204 from Auth admin API",
          `cleanup error: ${scrubSecrets(error?.message ?? String(error), secrets)} — leftover synthetic user ${email} must be swept`,
          false,
        ));
      }
    }
  }

  return { target: config.target, runId: id, status: rows.every((entry) => entry.ok) ? "pass" : "fail", rows };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function renderProbeReport(result) {
  const verdict =
    result.status === "pass"
      ? "PASS"
      : result.status === "blocked"
        ? "BLOCKED (fail-closed — not verified, not a pass)"
        : "FAIL (declared Storage policy matrix does not match actual)";
  const lines = [
    `## Storage policy-matrix probe (Suite B) — ${result.target}: ${verdict}`,
    "",
    ...(result.runId ? [`Synthetic prefix: \`policy-matrix/${result.runId}/\``, ""] : []),
    "| surface | expected | actual | ok |",
    "|---|---|---|---|",
    ...result.rows.map(
      (entry) =>
        `| ${entry.surface} | ${entry.expected} | ${entry.actual} | ${entry.ok ? "yes" : "**NO**"} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

// Local-lane zero-policy inventory via psql (loopback database only).
export function fetchLocalInventory(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    return null;
  }
  if (!isLoopbackHostname(url.hostname)) return null;
  const childEnv = {
    ...process.env,
    PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.replace(/^\//, "") || "postgres",
    PGSSLMODE: "disable",
    PGCONNECT_TIMEOUT: "15",
    PGOPTIONS: "-c default_transaction_read_only=on -c statement_timeout=15000",
  };
  delete childEnv.POLICY_MATRIX_DATABASE_URL;
  const run = spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", STORAGE_INVENTORY_SQL], {
    env: childEnv,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (run.error || run.status !== 0) return null;
  return safeJson(run.stdout.trim());
}

function parseArgs(argv) {
  const args = { createBucket: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--create-bucket") args.createBucket = true;
    else if (argv[i].startsWith("--")) {
      args[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  const resolved = resolveConfig({ target: args.target, env, createBucket: args.createBucket });
  let result;
  if (!resolved.ok) {
    result = {
      target: args.target ?? "unknown",
      status: "blocked",
      rows: [row("probe configuration", "declared target with provisioned keys", `BLOCKED — ${resolved.blockedReason}`, false)],
    };
  } else {
    const inventory = resolved.config.databaseUrl
      ? () => fetchLocalInventory(resolved.config.databaseUrl)
      : undefined;
    result = await runProbe({
      config: resolved.config,
      runId: env.POLICY_MATRIX_RUN_ID || undefined,
      inventory,
    });
  }
  const report = renderProbeReport(result);
  console.log(report);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${report}\n`);
  if (result.status === "pass") return 0;
  if (result.status === "blocked") return 2;
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(await main());
}
