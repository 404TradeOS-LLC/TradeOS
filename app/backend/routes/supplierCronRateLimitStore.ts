import { createHash } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import type { IncrementResponse, Options, Store } from "express-rate-limit";
import { basePrisma, getSupplierTokenRotationClient } from "../../db/client";

export type SupplierCronRateLimitNamespace = "authorized" | "unauthorized" | "abc-selected-quote" | "abc-catalog";

/**
 * A shared rate-limit store for horizontally scaled Vercel functions.
 *
 * No IP or bearer token is stored in PostgreSQL: only a SHA-256 digest of
 * the namespace and key. The private SQL wrapper atomically increments counts
 * and resets expired windows across every function instance. Database errors
 * reject the request (express-rate-limit's default fail-closed behavior).
 */
export class SharedSupplierCronRateLimitStore implements Store {
  private windowMs = 15 * 60_000;

  constructor(private readonly namespace: SupplierCronRateLimitNamespace) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  // express-rate-limit v8 requires these hooks, but this route never enables
  // skipSuccessfulRequests/skipFailedRequests and never resets keys manually.
  // Reject unexpected calls rather than silently desynchronizing shared counts.
  async decrement(_key: string): Promise<void> {
    throw new Error("Supplier Cron shared rate limiter does not refund hits");
  }

  async resetKey(_key: string): Promise<void> {
    throw new Error("Supplier Cron shared rate limiter cannot reset keys from an instance");
  }

  async increment(key: string): Promise<IncrementResponse> {
    const keyHash = createHash("sha256")
      .update(`supplier-sync-cron:${this.namespace}:${key}`)
      .digest("hex");
    // Authenticated request sessions may hold the only basePrisma connection
    // on Vercel. Use the independent bounded restricted pool for this
    // user-initiated limiter to avoid acquiring basePrisma recursively.
    const client = this.namespace === "abc-selected-quote" || this.namespace === "abc-catalog"
      ? getSupplierTokenRotationClient() : basePrisma;
    const rows = await client.$queryRaw<Array<{
      total_hits: number;
      window_resets_at: Date;
    }>>(Prisma.sql`
      select total_hits, window_resets_at
      from tradeos_private.consume_supplier_cron_rate_limit(
        ${keyHash},
        ${this.windowMs}::integer
      )
    `);
    if (rows.length !== 1) {
      throw new Error("Shared supplier cron rate limiter returned no budget");
    }
    return {
      totalHits: Number(rows[0].total_hits),
      resetTime: new Date(rows[0].window_resets_at),
    };
  }
}
