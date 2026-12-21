#!/bin/sh

# Staging coherence: a push to the staging branch must build this app even
# when only the other app changed, so both staging deployments come from one
# SHA. Ordinary PR previews keep the path-filtered behavior below.
if [ "$VERCEL_GIT_COMMIT_REF" = "staging" ]; then
  exit 1
fi

git cat-file -e "$VERCEL_GIT_PREVIOUS_SHA^{commit}" 2>/dev/null || exit 1

# An explicit redeploy can be needed after Preview environment variables change.
# Vercel sets both SHAs to the same commit in that case, so let the build run.
if [ "$VERCEL_GIT_PREVIOUS_SHA" = "$VERCEL_GIT_COMMIT_SHA" ]; then
  exit 1
fi

# Non-runtime paths (scripts, tests, markdown) never trigger a Preview build
# on their own; staging above still always builds for SHA coherence.
git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" "$VERCEL_GIT_COMMIT_SHA" -- \
  ':(top)web/**' \
  ':(top)app/domain/**' \
  ':(top,exclude)web/scripts/**' \
  ':(top,exclude)web/*.test.ts' \
  ':(top,exclude)web/*.test.tsx' \
  ':(top,exclude)web/**/*.test.ts' \
  ':(top,exclude)web/**/*.test.tsx' \
  ':(top,exclude)web/*.md' \
  ':(top,exclude)web/**/*.md'
