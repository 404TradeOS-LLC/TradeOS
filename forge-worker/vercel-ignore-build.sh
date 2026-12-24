#!/bin/sh

# Production from main is path-filtered like Previews. Per Vercel docs,
# VERCEL_GIT_PREVIOUS_SHA is the last successful deployment for the project
# AND branch, so on main it identifies the previous Production deployment,
# never a feat/forge-* Preview. If forge-worker runtime inputs are unchanged
# since that deployment, Production already serves identical code (including
# the vercel.json cron) and the build is skipped; any runtime change makes
# the diff below non-empty and the build runs. git.deploymentEnabled in
# vercel.json limits automatic deployments to main and feat/forge-* branches.
# Fail open (build) when the previous SHA is empty or unknown locally --
# e.g. after enough skipped merges that it falls outside Vercel's shallow
# clone -- so a skip can never strand a runtime change undeployed.
git cat-file -e "$VERCEL_GIT_PREVIOUS_SHA^{commit}" 2>/dev/null || exit 1
# Explicit redeploy after env-var change: both SHAs equal, let the build run.
if [ "$VERCEL_GIT_PREVIOUS_SHA" = "$VERCEL_GIT_COMMIT_SHA" ]; then
  exit 1
fi
git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" "$VERCEL_GIT_COMMIT_SHA" -- \
  ':(top)forge-worker/**' \
  ':(top,exclude)forge-worker/test/**' \
  ':(top,exclude)forge-worker/*.md' \
  ':(top,exclude)forge-worker/**/*.md'
