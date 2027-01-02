import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { resolvePgTls } from "./supabaseTls";

/**
 * Prisma 7 pool contract — READ BEFORE CHANGING.
 *
 * Prisma 7 ignores the `connection_limit` / `pool_timeout` /
 * `connect_timeout` URL parameters that Prisma 6 honored. Pool sizing now
 * lives entirely in the `pg` pool handed to the driver adapter, whose
 * defaults are `max: 10`, `connectionTimeoutMillis: 0` (wait forever) and
 * `idleTimeoutMillis: 10_000`. TradeOS deliberately runs seven separate
 * single-connection pools (base, ABC token rotation, auth, auth fan-out,
 * fan-out x2, document importer — see db/client.ts) so request-scoped RLS
 * transactions, auth transactions and fan-out reads pipeline instead of
 * queueing behind one connection, without raising the per-instance
 * connection count against the Supabase transaction pooler (S094 design).
 * Letting the adapter defaults through would silently turn those seven
 * 1-connection pools into up to 70 connections per instance.
 *
 * Every client in the app — production, scripts and integration tests —
 * must be built through this factory so each pool stays:
 *   max: 1                          (preserves the v6 connection_limit=1)
 *   connectionTimeoutMillis: 5_000  (fail fast instead of waiting forever;
 *                                    transaction acquisition waits are
 *                                    configured separately per call site)
 *   idleTimeoutMillis: 300_000      (preserves the v6 300 s idle behavior
 *                                    the S094 fan-out design was tuned on;
 *                                    revisit deliberately, not by default)
 *
 * Host/port rewriting for the Supabase pooler stays in
 * db/runtimeDatabaseUrl.ts. TLS is resolved here via db/supabaseTls.ts:
 * Supabase hosts get verified TLS against the Supabase root CA
 * (`ssl: { ca, rejectUnauthorized: true }`) with the URL's ssl*
 * parameters stripped — node-pg treats `sslmode=require` as verify-full
 * against Node's CAs (which lack Supabase's private root, hence
 * "self-signed certificate in certificate chain") and silently discards
 * an `ssl` option when the URL still carries sslmode. Never downgrade
 * this to no-verify / rejectUnauthorized: false.
 * Note `pgbouncer=true` / `connection_limit=1` in a rewritten URL are now
 * inert for Prisma itself; they are retained there only as documentation
 * of intent for any other consumer of the URL.
 */
export const PRISMA_POOL_OPTIONS = {
  max: 1,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 300_000,
} as const;

export function createPrismaClient(
  connectionString: string | undefined,
  options?: { max?: number },
): PrismaClient {
  if (!connectionString) {
    // Prisma 6 fell back to the schema datasource env var when constructed
    // with no options; Prisma 7 has no schema URL, so the fallback is
    // spelled out here. Callers that must fail closed (document importer)
    // check before calling and never reach this branch.
    connectionString = process.env.DATABASE_URL;
  }
  if (!connectionString) {
    // Preserve Prisma 6's lazy construction: importing db/client without
    // DATABASE_URL must not throw (135 unit suites and the costbook seed
    // dry-run import service modules with no database configured; CI
    // proved the throw breaks them). The placeholder pool never connects
    // until a query runs, and then fails fast against a dead local port.
    // /ready and every real query still fail closed in a misconfigured
    // deployment; only import-time behavior is lazy, as it was under v6.
    if (process.env.NODE_ENV === "production") {
      console.error("DATABASE_URL is not set: database queries will fail");
    }
    connectionString =
      "postgresql://prisma7-placeholder:prisma7-placeholder@127.0.0.1:1/prisma7_placeholder";
  }
  const tls = resolvePgTls(connectionString);
  const adapter = new PrismaPg({
    connectionString: tls.connectionString,
    ...(tls.ssl ? { ssl: tls.ssl } : {}),
    ...PRISMA_POOL_OPTIONS,
    // Test-only escape hatch: concurrency-subject integration tests (lock
    // races, competing creates) need a second connection to reach the
    // database lock at all; with max: 1 the second transaction queues in
    // the pool and the race under test never happens. Production callers
    // must never pass this — the seven production pools stay max: 1.
    ...(options?.max ? { max: options.max } : {}),
  });
  return new PrismaClient({ adapter });
}
