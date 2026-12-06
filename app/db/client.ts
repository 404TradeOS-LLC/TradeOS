import { PrismaClient } from "@prisma/client";
import { getRequestDatabaseClient } from "./requestSession";
import { resolveRuntimeDatabaseUrl } from "./runtimeDatabaseUrl";

// Singleton Prisma client. Reused across modules/services to avoid exhausting
// database connections, especially under ts-node-dev/nodemon hot reloads.
const globalForPrisma = global as unknown as {
  prisma?: PrismaClient;
  abcTokenRotationPrisma?: PrismaClient;
  authPrisma?: PrismaClient;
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
