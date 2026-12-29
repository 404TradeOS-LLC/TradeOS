-- Field offline v1 dark slice (2026-12-26): client-mutation dedupe for
-- queued job notes. Additive only: nullable column + unique index on
-- (org_id, client_mutation_id); NULLs (every online comment) unaffected.
-- In-branch migration on a draft do-not-merge PR: NOT applied anywhere by
-- this commit. Apply only via the normal migration process (staging first,
-- prove duplicate-flush lands once, then production with Billy's
-- production-environment approval). Never apply by hand to production.
-- The offline queue gate stays OFF and hard-off in production regardless.
ALTER TABLE "comments" ADD COLUMN "client_mutation_id" TEXT;
CREATE UNIQUE INDEX "comments_org_id_client_mutation_id_key"
  ON "comments" ("org_id", "client_mutation_id");
