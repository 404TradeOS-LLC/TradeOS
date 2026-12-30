const SUPABASE_POOLER_SUFFIX = ".pooler.supabase.com";

/**
 * Keep serverless Prisma instances on Supabase's transaction pooler.
 *
 * This is intentionally limited to Vercel and Supabase pooler hosts. Local,
 * self-hosted, direct Supabase, and test database URLs retain their configured
 * behavior. The URL is never logged or included in an error.
 *
 * Prisma 7 note: `connection_limit` and `pgbouncer` below are inert for the
 * v7 driver adapter (pool sizing is the adapter's `max: 1`, see
 * db/createPrismaClient.ts; node-pg ignores both parameters). They are
 * retained deliberately: they document the single-connection /
 * transaction-pooler intent at the URL, and they keep a rollback to
 * Prisma 6 a pure dependency revert. `sslmode=require` is NOT inert:
 * node-pg treats it as verify-full, so the pooler certificate must verify
 * — that is a staging-proof item for the Prisma 7 lane, not an assumption.
 */
export function resolveRuntimeDatabaseUrl(
  rawUrl: string | undefined,
  isVercel = process.env.VERCEL === "1",
): string | undefined {
  if (!rawUrl || !isVercel) return rawUrl;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    // Preserve Prisma's existing configuration error for malformed URLs.
    return rawUrl;
  }

  if (!url.hostname.endsWith(SUPABASE_POOLER_SUFFIX)) return rawUrl;

  if (url.port === "5432") url.port = "6543";
  if (url.port !== "6543") return rawUrl;

  url.searchParams.set("pgbouncer", "true");
  url.searchParams.set("connection_limit", "1");
  url.searchParams.set("sslmode", "require");
  url.searchParams.delete("sslaccept");
  return url.toString();
}
