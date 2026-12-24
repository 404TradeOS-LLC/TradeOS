import { PrismaClient } from "@prisma/client";
import { getRequestDatabaseClient } from "./requestSession";
import { resolveRuntimeDatabaseUrl } from "./runtimeDatabaseUrl";

// Singleton Prisma client. Reused across modules/services to avoid exhausting
// database connections, especially under ts-node-dev/nodemon hot reloads.
const globalForPrisma = global as unknown as {
  prisma?: PrismaClient;
  abcTokenRotationPrisma?: PrismaClient;
  authPrisma?: PrismaClient;
  authFanoutPrisma?: PrismaClient;
  fanoutPrisma?: PrismaClient;
  secondFanoutPrisma?: PrismaClient;
  documentImporterPrisma?: PrismaClient;
};

const runtimeDatabaseUrl = resolveRuntimeDatabaseUrl(process.env.DATABASE_URL);

export const basePrisma =
  globalForPrisma.prisma ??
  new PrismaClient(
    runtimeDatabaseUrl ? { datasources: { db: { url: runtimeDatabaseUrl } } } : undefined,
  );

/**
 * A separate, lazy, bounded Prisma pool exclusively for ABC provider-driven
 * refresh-token rotation. A request can hold basePrisma's sole Vercel pool
 * connection; the rotated credential must COMMIT in another transaction.
 * Uses the same restricted DATABASE_URL and transaction-pooler configuration.
 */
export function getSupplierTokenRotationClient(): PrismaClient {
  if (!globalForPrisma.abcTokenRotationPrisma) {
    globalForPrisma.abcTokenRotationPrisma = new PrismaClient(
      runtimeDatabaseUrl ? { datasources: { db: { url: runtimeDatabaseUrl } } } : undefined,
    );
  }
  return globalForPrisma.abcTokenRotationPrisma;
}

/**
 * A separate, lazy, bounded Prisma pool exclusively for the auth
 * service's self-contained transactions (login, refresh, membership
 * listing, workspace selection, password reset, invite acceptance,
 * bootstrap, session issuance — issue #1358). Those routes run outside
 * `databaseSession` by design and open their own transactions, but
 * they shared basePrisma's sole Vercel pool connection
 * (`connection_limit=1`): while any other request held that
 * connection for its whole request-scoped transaction, the auth
 * transaction could not start within its acquisition wait (no
 * options were configured, so Prisma's 2 s default applied) and
 * Prisma threw "Unable to start a transaction in the given time"
 * (GET /api/v1/auth/memberships 500s, Nov 25 and Dec 4 2026). Giving
 * auth its own connection removes that starvation without raising the
 * shared pool limit, and the service routes its transactions through
 * `authTransaction` with the repo-standard 15 s acquisition wait.
 * Same restricted DATABASE_URL and transaction-
 * pooler configuration as basePrisma — no new credentials, no new
 * environment variable. Follows the getSupplierTokenRotationClient
 * precedent above. Callers that run inside the request transaction
 * (logout, invite creation, TOTP status) stay on basePrisma / the
 * request-scoped proxy.
 */
export function getAuthClient(): PrismaClient {
  if (!globalForPrisma.authPrisma) {
    globalForPrisma.authPrisma = new PrismaClient(
      runtimeDatabaseUrl ? { datasources: { db: { url: runtimeDatabaseUrl } } } : undefined,
    );
  }
  return globalForPrisma.authPrisma;
}

/**
 * A second lazy auth pool used only to round-robin per-request auth
 * resolution (`resolveAuthContext`) two-wide (S094 round 3, retained
 * run 51603340965: rendered Today p50 2637/2511 ms against the 2500 ms
 * budget after round 2 halved the load, every other budget green).
 *
 * Round 2 moved resolution onto the auth pool so it pipelines with
 * handler transactions, but the auth pool is still a single connection:
 * one Today load fires ~14 authenticated requests (layout settings /
 * capabilities / memberships, dispatch summary, nine queue GETs, the
 * chained hero project read), and every one of them first queues its
 * resolution transaction — BEGIN, two set_config round trips, the user
 * and membership selects, COMMIT — on that one connection before its
 * handler transaction can even start. The handler side already runs
 * two-wide (shared + fan-out); resolution is now the narrower queue.
 * Alternating resolution between the auth pool and this pool halves
 * that queue. The auth service's self-contained transactions (login,
 * refresh, membership listing, …) stay on `getAuthClient()` exactly as
 * before — only the per-request resolution fan-out spreads. Same
 * restricted `DATABASE_URL`, same transaction-pooler configuration,
 * same session variables and fail-closed outcomes per transaction;
 * the shared `connection_limit` stays at 1.
 */
export function getAuthFanoutClient(): PrismaClient {
  if (!globalForPrisma.authFanoutPrisma) {
    globalForPrisma.authFanoutPrisma = new PrismaClient(
      runtimeDatabaseUrl ? { datasources: { db: { url: runtimeDatabaseUrl } } } : undefined,
    );
  }
  return globalForPrisma.authFanoutPrisma;
}

let authRoundRobin = 0;

/**
 * Alternates per-request auth resolution between the auth pool and the
 * auth fan-out pool so a burst's resolution transactions run two-wide
 * instead of queueing on one connection. Module-level counter, same
 * reasoning as `nextFanoutPoolClient` below.
 */
export function nextAuthPoolClient(): PrismaClient {
  authRoundRobin += 1;
  return authRoundRobin % 2 === 0 ? getAuthClient() : getAuthFanoutClient();
}

/**
 * A separate, lazy Prisma pool exclusively for the document importer
 * CLI (AIE-011 §2, CodeRabbit round on PR #1280). The runtime role
 * (`DATABASE_URL`) has no effective mutation grants on
 * `knowledge_document_passage` once provisioned, so the importer
 * cannot share `basePrisma`: it needs its own database role,
 * supplied as `KNOWLEDGE_IMPORTER_DATABASE_URL`. Throws before
 * connecting when the variable is unset — a silent fallback to the
 * runtime role would defeat the separation. Provisioning is an
 * operator step (see `app/scripts/sql/provision-app-role.sql`):
 * create the importer role, grant it SELECT/INSERT/UPDATE (no
 * DELETE) on the passage table, revoke DML on that table from the
 * runtime role, and set this variable for the operator running the
 * CLI. No password is created, rotated, or stored here.
 */
/**
 * A separate, lazy, bounded Prisma pool for read fan-out (S094 rendered
 * Today / costbook-search-concurrent, retained run 51589963371).
 *
 * One dashboard load fires ~10 authenticated GETs at the API at once
 * (settings, dispatch summary, three job lists, task/proposal/estimate/
 * invoice queues, approvals, conflicts). On Vercel those concurrent
 * requests land on one Fluid instance whose shared pool is a single
 * connection (`connection_limit=1`), so every request-scoped RLS
 * transaction queues behind the previous one: rendered Today measured
 * a tight ~5.45 s cluster (budget p50 2.5 s) and 10-in-flight Costbook
 * search a ~230 ms-per-request serialization slope (p50 2293 ms,
 * budget 1500 ms), while single reads were ~360-480 ms.
 *
 * The shared `connection_limit` stays at 1 by design (see
 * getAuthClient above); instead, the allowlisted fan-out GETs in
 * `databaseSession` and the Costbook search short transaction
 * round-robin between the shared pool and this second single-
 * connection pool, halving the serialized transaction queue. Same
 * restricted `DATABASE_URL`, same transaction-pooler configuration,
 * same RLS session variables per transaction — only the connection a
 * given read transaction runs on changes. Writes never take this pool:
 * the allowlist is GET-only, and Costbook search is a read-only GET.
 * Follows the getAuthClient / getSupplierTokenRotationClient
 * dedicated-pool precedent (issue #1358).
 */
export function getFanoutClient(): PrismaClient {
  if (!globalForPrisma.fanoutPrisma) {
    globalForPrisma.fanoutPrisma = new PrismaClient(
      runtimeDatabaseUrl ? { datasources: { db: { url: runtimeDatabaseUrl } } } : undefined,
    );
  }
  return globalForPrisma.fanoutPrisma;
}

/**
 * A second lazy fan-out pool (S094 round 3, same retained run
 * 51603340965 as `getAuthFanoutClient` above). Round 2's two-wide
 * handler queue (shared + fan-out) still leaves Today's ~11 handler
 * transactions (settings, dispatch summary, nine queue GETs, plus the
 * chained hero project read now on the allowlist) queueing ~6 deep on
 * each connection; a third single-connection pool in the round-robin
 * cuts that queue depth by a third. Identical terms to
 * `getFanoutClient`: same restricted `DATABASE_URL`, same RLS session
 * variables per transaction, GET-only allowlist, writes never take
 * either fan-out pool, shared `connection_limit` unchanged.
 */
export function getSecondFanoutClient(): PrismaClient {
  if (!globalForPrisma.secondFanoutPrisma) {
    globalForPrisma.secondFanoutPrisma = new PrismaClient(
      runtimeDatabaseUrl ? { datasources: { db: { url: runtimeDatabaseUrl } } } : undefined,
    );
  }
  return globalForPrisma.secondFanoutPrisma;
}

let fanoutRoundRobin = 0;

/**
 * Cycles between the shared pool and the two fan-out pools so a burst
 * of concurrent fan-out reads splits across three single connections
 * instead of queueing on one. Module-level counter: JS increments are
 * atomic within the instance, and exact fairness across instances does
 * not matter — only that one instance's burst does not serialize.
 */
export function nextFanoutPoolClient(): PrismaClient {
  fanoutRoundRobin += 1;
  const slot = fanoutRoundRobin % 3;
  if (slot === 0) return basePrisma;
  return slot === 1 ? getFanoutClient() : getSecondFanoutClient();
}

export function getDocumentImporterClient(): PrismaClient {
  const importerDatabaseUrl = resolveRuntimeDatabaseUrl(process.env.KNOWLEDGE_IMPORTER_DATABASE_URL);
  if (!importerDatabaseUrl) {
    throw new Error(
      "KNOWLEDGE_IMPORTER_DATABASE_URL is not set: the document importer needs its own database role; provision the importer role (see app/scripts/sql/provision-app-role.sql) and set the variable",
    );
  }
  if (!globalForPrisma.documentImporterPrisma) {
    globalForPrisma.documentImporterPrisma = new PrismaClient({
      datasources: { db: { url: importerDatabaseUrl } },
    });
  }
  return globalForPrisma.documentImporterPrisma;
}

// Existing services import this object once. The proxy transparently routes
// model calls through the request transaction when RLS context is active.
export const prisma = new Proxy(basePrisma, {
  get(target, property, receiver) {
    const client = getRequestDatabaseClient() ?? target;
    const value = Reflect.get(client, property, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
}) as PrismaClient;

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = basePrisma;
}
