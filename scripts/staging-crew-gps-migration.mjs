import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hash, projectRef, stagingConnection } from "./staging-job-handoff-migration.mjs";

export const migrationName = "20261204183000_add_team_time_live_locations";
export const migrationHash = "637dc63aaa065d64d01a8e1a55360ff4bc6a07699c217750282782e87de8452c";
const migrationRoot = "app/prisma/migrations";

export function validateRequest({ sourceSha, currentHead, approvedSha, mode, confirmation, ref }) {
  if (ref !== "refs/heads/main") throw Error("Run the trusted workflow from main");
  if (!/^[0-9a-f]{40}$/.test(sourceSha ?? "") || currentHead !== sourceSha) throw Error("GPS source must match the reviewed current #1294 head");
  if (!["preflight", "apply"].includes(mode)) throw Error("Unknown GPS migration mode");
  if (mode === "apply" && (approvedSha !== sourceSha || confirmation !== "APPLY_STAGING_CREW_GPS")) {
    throw Error("Apply requires the protected approved SHA and typed confirmation");
  }
}

export function validateEvidence(inventory, evidence, requireApplied = false) {
  if (!Array.isArray(evidence.ledger) || evidence.shiftsForced !== true ||
      evidence.appRolePresent !== true || evidence.serviceBypassesRls !== true) {
    throw Error("Expected staging Team & Time schema and roles were not verified");
  }
  const applied = new Set();
  for (const row of evidence.ledger) {
    if (row.rolledBack) continue;
    if (!row.finished || applied.has(row.name) || !Object.hasOwn(inventory, row.name) ||
        inventory[row.name] !== row.checksum) throw Error("Unfinished, duplicate or drifted staging migration");
    applied.add(row.name);
  }
  const missing = Object.keys(inventory).filter(name => !applied.has(name));
  if (missing.some(name => name !== migrationName)) throw Error("Unrelated pending staging migration");
  const targetApplied = applied.has(migrationName);
  if (!targetApplied && (requireApplied || evidence.location !== null || evidence.stopFence !== null || evidence.stopRpc !== null)) {
    throw Error("GPS migration missing from the ledger or untracked GPS schema exists");
  }
  if (targetApplied) {
    const { location, stopFence, stopRpc } = evidence;
    if (!location || location.rls !== true || location.forced !== true ||
        location.exposed !== false || location.serviceAccess !== true ||
        location.openShiftGuard !== true || location.closeShiftCleanup !== true ||
        stopFence?.private !== true || stopRpc?.restricted !== true) {
      throw Error("GPS RLS, table privileges or shift triggers failed verification");
    }
  }
  return { targetApplied, completed: applied.size, missing };
}

export function evidenceSql(appRole) {
  // The staging workflow passes the role variable through as optional; an
  // unset variable renders as an empty string. Default to the role the
  // staging deployment provisions (provision-app-role.sh) so preflight and
  // apply work on that otherwise supported configuration.
  const role = appRole || "tradeos_app";
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) throw Error("Invalid staging app role");
  return `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT json_build_object(
  'ledger', (SELECT coalesce(json_agg(json_build_object('name', migration_name, 'checksum', checksum,
    'finished', finished_at IS NOT NULL, 'rolledBack', rolled_back_at IS NOT NULL)), '[]'::json)
    FROM public._prisma_migrations),
  'shiftsForced', (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
    WHERE oid=to_regclass('public.team_time_shifts')),
  'appRolePresent', EXISTS (SELECT FROM pg_roles WHERE rolname='${role}'),
  'serviceBypassesRls', EXISTS (SELECT FROM pg_roles WHERE rolname='service_role' AND rolbypassrls),
  'location', (SELECT json_build_object(
    'rls', c.relrowsecurity, 'forced', c.relforcerowsecurity,
    'exposed', EXISTS (SELECT FROM aclexplode(coalesce(c.relacl, acldefault('r',c.relowner))) WHERE grantee=0)
      OR EXISTS (SELECT FROM pg_roles AS r WHERE r.rolname IN ('anon','authenticated','tradeos_app','${role}')
        AND has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
    'serviceAccess', (SELECT bool_and(has_table_privilege('service_role', c.oid, privilege))
      FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS t(privilege)),
    'openShiftGuard', EXISTS (SELECT FROM pg_trigger WHERE tgrelid=c.oid
      AND tgname='team_time_live_location_open_shift' AND tgenabled IN ('O','A')),
    'closeShiftCleanup', EXISTS (SELECT FROM pg_trigger WHERE tgrelid=to_regclass('public.team_time_shifts')
      AND tgname='team_time_live_location_clock_out' AND tgenabled IN ('O','A')))
    FROM pg_class AS c WHERE c.oid=to_regclass('public.team_time_live_locations')),
  'stopFence', (SELECT json_build_object('private',
    c.relrowsecurity AND c.relforcerowsecurity
    AND NOT EXISTS (SELECT FROM aclexplode(coalesce(c.relacl, acldefault('r',c.relowner))) WHERE grantee=0)
    AND NOT EXISTS (SELECT FROM pg_roles AS r WHERE r.rolname IN ('anon','authenticated','tradeos_app','${role}','service_role')
      AND has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
    FROM pg_class AS c WHERE c.oid=to_regclass('public.team_time_location_stops')),
  'stopRpc', (SELECT json_build_object('restricted',
    p.prosecdef AND has_function_privilege('service_role', p.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) WHERE grantee=0)
    AND NOT EXISTS (SELECT FROM pg_roles AS r WHERE r.rolname IN ('anon','authenticated','tradeos_app','${role}')
      AND has_function_privilege(r.oid, p.oid, 'EXECUTE')))
    FROM pg_proc AS p WHERE p.oid=to_regprocedure('public.stop_team_time_location(uuid,uuid)'))
);
COMMIT;`;
}

const SANITIZED_STDERR_LIMIT = 500;

// Bound and sanitize command stderr before it reaches a thrown error, so a
// failed migration command reports its cause without leaking credentials or
// emitting GitHub Actions workflow commands.
export function sanitizeStderr(text, env = {}) {
  const secrets = new Set();
  for (const key of ["STAGING_DATABASE_ADMIN_URL", "DATABASE_URL"]) {
    for (const source of [process.env, env]) {
      const value = source?.[key];
      if (!value) continue;
      secrets.add(value);
      try {
        const password = new URL(value).password;
        if (password) secrets.add(decodeURIComponent(password));
      } catch { /* Not a URL; the raw value is still redacted below. */ }
    }
  }
  if (env.PGPASSWORD) secrets.add(env.PGPASSWORD);
  let clean = String(text ?? "");
  for (const secret of secrets) {
    if (secret) clean = clean.split(secret).join("[redacted]");
  }
  clean = clean.replace(/^::/gm, "..").replace(/##\[/g, "# #[");
  clean = clean.replace(/[\r\n]+/g, " ").trim();
  return clean.slice(0, SANITIZED_STDERR_LIMIT);
}

function run(program, args, options) {
  const result = spawnSync(program, args, { encoding: "utf8", timeout: 120_000, maxBuffer: 4 * 1024 * 1024, ...options });
  if (result.error || result.status !== 0) {
    const detail = sanitizeStderr(result.stderr, options?.env);
    throw Error(`GPS migration command failed: ${path.basename(program)}${detail ? `: ${detail}` : ""}`);
  }
  return result.stdout;
}

function main(env) {
  validateRequest({ sourceSha: env.SOURCE_SHA, currentHead: env.CURRENT_HEAD, approvedSha: env.APPROVED_SOURCE_SHA,
    mode: env.MIGRATION_MODE, confirmation: env.CONFIRMATION, ref: env.GITHUB_REF });
  const root = fileURLToPath(new URL("../", import.meta.url));
  const trustedEnv = { PATH: env.PATH, HOME: env.HOME, CI: "true" };
  const candidateSha = env.SOURCE_SHA;
  const sql = run("git", ["show", `${candidateSha}:${migrationRoot}/${migrationName}/migration.sql`], { cwd: root, env: trustedEnv });
  if (hash(sql) !== migrationHash) throw Error("The GPS SQL does not match the reviewed checksum");

  const rootDir = path.join(root, migrationRoot);
  const inventory = Object.fromEntries(readdirSync(rootDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(({ name }) => [name, hash(readFileSync(path.join(rootDir, name, "migration.sql")))]));
  if (Object.hasOwn(inventory, migrationName) && inventory[migrationName] !== migrationHash) {
    throw Error("Trusted main and the reviewed GPS SQL disagree");
  }
  inventory[migrationName] = migrationHash;

  const url = stagingConnection(env.STAGING_DATABASE_ADMIN_URL);
  const pgEnv = { ...trustedEnv, PGHOST: url.hostname, PGPORT: url.port, PGDATABASE: "postgres",
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: "require", PGCONNECT_TIMEOUT: "15" };
  const query = evidenceSql(env.STAGING_APP_DB_ROLE_NAME);
  const capture = () => JSON.parse(run("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1"], { env: pgEnv, input: query }));
  const before = validateEvidence(inventory, capture());
  console.log(JSON.stringify({ mode: env.MIGRATION_MODE, candidateSha, projectRef, migrationName, migrationHash, ...before }));
  if (env.MIGRATION_MODE !== "apply" || before.targetApplied) return;

  // Materialize only the pinned SQL. The candidate's code, dependencies and workflow never receive database credentials.
  const target = path.join(rootDir, migrationName);
  mkdirSync(target, { recursive: true });
  writeFileSync(path.join(target, "migration.sql"), sql);
  run(path.join(root, "app/node_modules/.bin/prisma"), ["migrate", "deploy", "--schema", "app/prisma/schema.prisma"],
    { cwd: root, env: { ...trustedEnv, DATABASE_URL: url.toString(), DATABASE_ADMIN_URL: url.toString() } });
  const after = validateEvidence(inventory, capture(), true);
  console.log(JSON.stringify({ candidateSha, projectRef, migrationName, migrationHash, ...after }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.env); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
