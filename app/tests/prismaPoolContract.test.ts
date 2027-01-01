import { PRISMA_POOL_OPTIONS } from "../db/createPrismaClient";

/**
 * Prisma 7 ignores `connection_limit` in the database URL; the pg adapter
 * pool options in db/createPrismaClient.ts are the only thing keeping each
 * of the seven production pools at a single connection (S094 design).
 * If these values drift, per-instance connections against the Supabase
 * transaction pooler silently multiply. Pin them.
 */
describe("Prisma 7 adapter pool contract", () => {
  it("keeps every pool at a single connection", () => {
    expect(PRISMA_POOL_OPTIONS.max).toBe(1);
  });

  it("fails fast instead of waiting forever for a connection", () => {
    expect(PRISMA_POOL_OPTIONS.connectionTimeoutMillis).toBe(5_000);
  });

  it("preserves the v6 300s idle timeout the fan-out design was tuned on", () => {
    expect(PRISMA_POOL_OPTIONS.idleTimeoutMillis).toBe(300_000);
  });
});
