#!/bin/sh

# Staging coherence: a push to the staging branch must build this app even
# when only the other app changed, so both staging deployments come from one
# SHA. Ordinary PR previews keep the path-filtered behavior below.
if [ "$VERCEL_GIT_COMMIT_REF" = "staging" ]; then
  exit 1
fi

if [ "$VERCEL_ENV" = "production" ] && [ "$VERCEL_GIT_COMMIT_REF" = "main" ]; then
  exit 1
fi

# First push of a branch: VERCEL_GIT_PREVIOUS_SHA is empty (no prior
# successful deployment to diff against). For Preview only, fall back to the
# merge-base with main when that ref exists in the clone: if the branch's
# entire diff vs main touches no build inputs below, a Preview would rebuild
# main's inputs, so skip it. Staging and production-from-main already exited
# above; every other case (no main ref, shallow clone, unresolvable commit)
# still fails open to a build.
if ! git cat-file -e "$VERCEL_GIT_PREVIOUS_SHA^{commit}" 2>/dev/null; then
  # A non-empty previous SHA that does not resolve means a previous
  # deployment exists but sits outside the shallow clone: fail open to a
  # build, never skip against the merge-base (the existing deployment may
  # predate runtime changes already on main). Only an empty previous SHA
  # confirms a first deployment and may use the fallback below.
  if [ -n "$VERCEL_GIT_PREVIOUS_SHA" ]; then
    exit 1
  fi
  if [ "$VERCEL_ENV" != "preview" ] || [ "$VERCEL_GIT_COMMIT_REF" = "main" ]; then
    exit 1
  fi
  fallback_base=""
  for main_ref in refs/remotes/origin/main refs/heads/main; do
    if git cat-file -e "$main_ref^{commit}" 2>/dev/null; then
      fallback_base=$(git merge-base "$main_ref" "$VERCEL_GIT_COMMIT_SHA" 2>/dev/null) && break
      fallback_base=""
    fi
  done
  if [ -z "$fallback_base" ]; then
    exit 1
  fi
  # Branch tip is the merge-base itself: zero diff vs main, nothing to build.
  # (The same-SHA redeploy signal below cannot occur here: an explicit
  # redeploy sets VERCEL_GIT_PREVIOUS_SHA to the commit, which resolves.)
  if [ "$fallback_base" = "$(git rev-parse "$VERCEL_GIT_COMMIT_SHA^{commit}" 2>/dev/null)" ]; then
    exit 0
  fi
  VERCEL_GIT_PREVIOUS_SHA="$fallback_base"
fi
# An explicit redeploy can be needed after Preview environment variables change.
# Vercel sets both SHAs to the same commit in that case, so let the build run.
if [ "$VERCEL_GIT_PREVIOUS_SHA" = "$VERCEL_GIT_COMMIT_SHA" ]; then
  exit 1
fi
# The knowledge-vendoring script runs during every app build, so it stays a
# build input even though the rest of app/scripts/** is excluded below
# (an exclude pathspec cannot be re-included, hence this pre-check).
git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" "$VERCEL_GIT_COMMIT_SHA" -- \
  ':(top)app/scripts/vendor-knowledge-engine.js' || exit 1
# Non-runtime paths never trigger a Preview build on their own; staging and
# production-from-main above still always build, so SHA coherence for
# evidence correlation is unaffected. Excluded, with no runtime importers
# (verified by import search): evidence/operator scripts, tests, markdown,
# agent-skill files (.claude), jest configs, .env.example/.gitignore, Prisma
# migrations + manifest (applied by CI, not the Vercel build; schema.prisma
# stays a build input), the prisma seed entry, and the athena eval/perf
# harnesses (imported only by app/tests).
# Only the three knowledge-engine subdirectories the vendor script copies
# and the runtime loader reads (exports, knowledge, schemas) are build
# inputs; agent-skills/pipelines/docs/etc. under packages/knowledge-engine
# are never vendored or read at runtime.
# Root-level patterns are listed separately: '**' does not match files
# directly under the project root.
git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" "$VERCEL_GIT_COMMIT_SHA" -- \
  ':(top)app/**' \
  ':(top)packages/knowledge-engine/exports/**' \
  ':(top)packages/knowledge-engine/knowledge/**' \
  ':(top)packages/knowledge-engine/schemas/**' \
  ':(top,exclude)app/scripts/**' \
  ':(top,exclude)app/tests/**' \
  ':(top,exclude)app/.claude/**' \
  ':(top,exclude)app/db/seed/**' \
  ':(top,exclude)app/modules/athena-eval/**' \
  ':(top,exclude)app/modules/athena-perf/**' \
  ':(top,exclude)app/prisma/migrations/**' \
  ':(top,exclude)app/prisma/migration-manifest.json' \
  ':(top,exclude)app/jest.config.js' \
  ':(top,exclude)app/jest.integration.config.js' \
  ':(top,exclude)app/.env.example' \
  ':(top,exclude)app/.gitignore' \
  ':(top,exclude)app/*.test.ts' \
  ':(top,exclude)app/*.test.tsx' \
  ':(top,exclude)app/**/*.test.ts' \
  ':(top,exclude)app/**/*.test.tsx' \
  ':(top,exclude)app/*.md' \
  ':(top,exclude)app/**/*.md'
