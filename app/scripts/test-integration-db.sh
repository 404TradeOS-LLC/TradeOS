#!/usr/bin/env bash
set -euo pipefail

CONTAINER_NAME="${TRADEOS_TEST_DB_CONTAINER:-tradeos-costbook-test}"
PORT="${TRADEOS_TEST_DB_PORT:-55432}"
PASSWORD="tradeos_test"
APP_PASSWORD="tradeos_app_test"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
docker run \
  --name "$CONTAINER_NAME" \
  -e POSTGRES_PASSWORD="$PASSWORD" \
  -e POSTGRES_DB=tradeos_test \
  -p "127.0.0.1:${PORT}:5432" \
  -d postgres:16-alpine >/dev/null

for _ in $(seq 1 30); do
  if docker exec "$CONTAINER_NAME" pg_isready -U postgres -d tradeos_test >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

export TEST_DATABASE_ADMIN_URL="postgresql://postgres:${PASSWORD}@127.0.0.1:${PORT}/tradeos_test?schema=public"
export TEST_DATABASE_URL="postgresql://tradeos_app:${APP_PASSWORD}@127.0.0.1:${PORT}/tradeos_test?schema=public"

# Same path production deploys use (scripts/deploy-migrations.sh): tracked
# Prisma migrations + idempotent app-role provisioning. Running it here too
# means every test:integration run is also a live rehearsal of the real
# rollout automation, not a separate hand-rolled path that could drift from it.
DATABASE_ADMIN_URL="$TEST_DATABASE_ADMIN_URL" APP_DB_ROLE_PASSWORD="$APP_PASSWORD" bash "$SCRIPT_DIR/deploy-migrations.sh"

# AIE-011 live privilege rehearsal: provision the document importer
# role once (passage-table grants + ingestion SELECT policy binding),
# then re-run the runtime-only provisioning exactly as a normal
# deployment does. The RLS tests prove the runtime write restriction
# and the pending-row read boundary survive that re-run, and that the
# separate importer can still publish.
IMPORTER_PASSWORD="tradeos_importer_test"
DATABASE_ADMIN_URL="$TEST_DATABASE_ADMIN_URL" APP_DB_ROLE_PASSWORD="$APP_PASSWORD" \
  KNOWLEDGE_IMPORTER_ROLE_NAME="tradeos_importer" KNOWLEDGE_IMPORTER_ROLE_PASSWORD="$IMPORTER_PASSWORD" \
  bash "$SCRIPT_DIR/provision-app-role.sh"
DATABASE_ADMIN_URL="$TEST_DATABASE_ADMIN_URL" APP_DB_ROLE_PASSWORD="$APP_PASSWORD" \
  bash "$SCRIPT_DIR/provision-app-role.sh"
export TEST_IMPORTER_DATABASE_URL="postgresql://tradeos_importer:${IMPORTER_PASSWORD}@127.0.0.1:${PORT}/tradeos_test?schema=public"

# S074: issuance enqueues sealed outbox rows and fails closed without a
# sealing key; integration evidence uses a clearly test-only key.
export EMAIL_OUTBOX_SEALING_KEY="$(node -e 'console.log(Buffer.alloc(32, 11).toString("base64"))')"
export DATABASE_URL="$TEST_DATABASE_URL"
# Prisma 7's generated client is in-repo TypeScript that ts-jest transforms
# per suite; the runInBand integration process OOMed at 4096 MB after ~47
# suites in CI (2026-12-30). 8192 fits the 16 GB runner with headroom.
node --max-old-space-size=8192 ./node_modules/jest/bin/jest.js --config jest.integration.config.js --runInBand
