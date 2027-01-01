import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma 7: the datasource URL lives here, not in schema.prisma, and the
// CLI no longer auto-loads .env (hence the explicit dotenv import above;
// CI/Render/Vercel inject real env vars and are unaffected).
//
// Which URL the CLI uses is load-bearing: migrations must run through the
// elevated admin connection (forced-RLS DDL), while the runtime client
// uses the restricted pooled DATABASE_URL. scripts/deploy-migrations.sh
// already overrides DATABASE_URL with DATABASE_ADMIN_URL before invoking
// `prisma migrate deploy`, so reading DATABASE_URL here preserves that
// contract exactly. Do not switch this to DATABASE_ADMIN_URL directly:
// local `prisma migrate dev` / `db seed` / `validate` runs have no admin
// variable set and must keep working against DATABASE_URL.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "ts-node db/seed/seed.ts",
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
