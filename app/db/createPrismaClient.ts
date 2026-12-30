import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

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
 * The connection string is passed through untouched: host/port/SSL
 * rewriting for the Supabase pooler stays in db/runtimeDatabaseUrl.ts.
 * Note `pgbouncer=true` / `connection_limit=1` in a rewritten URL are now
 * inert for Prisma itself; they are retained there only as documentation
 * of intent for any other consumer of the URL.
 */
export const PRISMA_POOL_OPTIONS = {
  max: 1,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 300_000,
} as const;

export function createPrismaClient(connectionString: string | undefined): PrismaClient {
  if (!connectionString) {
    // Prisma 6 fell back to the schema datasource env var when constructed
    // with no options; Prisma 7 has no schema URL, so the fallback is
    // spelled out here. Callers that must fail closed (document importer)
    // check before calling and never reach this branch.
    connectionString = process.env.DATABASE_URL;
  }
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set: Prisma 7 requires an explicit driver-adapter connection string",
    );
  }
  const adapter = new PrismaPg({
    connectionString,
    ...PRISMA_POOL_OPTIONS,
  });
  return new PrismaClient({ adapter });
}
