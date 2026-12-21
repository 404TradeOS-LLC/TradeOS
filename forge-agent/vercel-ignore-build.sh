#!/bin/sh

# Production from main always builds: VERCEL_GIT_PREVIOUS_SHA may identify an
# equivalent Preview, which cannot safely suppress the Production deployment
# (build-time environment differs). Previews are path-filtered below, and
# git.deploymentEnabled in vercel.json limits automatic deployments to main
# and feat/forge-* branches.
if [ "$VERCEL_ENV" = "production" ] && [ "$VERCEL_GIT_COMMIT_REF" = "main" ]; then
  exit 1
fi

git cat-file -e "$VERCEL_GIT_PREVIOUS_SHA^{commit}" 2>/dev/null || exit 1
# Explicit redeploy after env-var change: both SHAs equal, let the build run.
if [ "$VERCEL_GIT_PREVIOUS_SHA" = "$VERCEL_GIT_COMMIT_SHA" ]; then
  exit 1
fi
# agent/instructions.md is the runtime system prompt, not documentation, so
# it stays a build input despite the markdown exclusion below (an exclude
# pathspec cannot be re-included, hence this pre-check).
git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" "$VERCEL_GIT_COMMIT_SHA" -- \
  ':(top)forge-agent/agent/instructions.md' || exit 1
git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" "$VERCEL_GIT_COMMIT_SHA" -- \
  ':(top)forge-agent/**' \
  ':(top,exclude)forge-agent/test/**' \
  ':(top,exclude)forge-agent/*.md' \
  ':(top,exclude)forge-agent/**/*.md'
