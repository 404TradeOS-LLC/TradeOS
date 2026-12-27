-- STAGED, NOT APPLIED (2026-12-26, field offline v1 dark slice).
-- Additive only. To apply when Billy approves enablement: move this
-- folder to app/prisma/migrations/, add it to migration-manifest.json
-- per repo process, run prisma generate, deploy to staging first,
-- prove duplicate-flush lands once, then production with Billy's
-- production-environment approval. Never apply by hand to production.
ALTER TABLE "comments" ADD COLUMN "client_mutation_id" TEXT;
CREATE UNIQUE INDEX "comments_org_id_client_mutation_id_key"
  ON "comments" ("org_id", "client_mutation_id");
