#!/bin/sh

# Production from main is path-filtered like Previews. Per Vercel docs,
# VERCEL_GIT_PREVIOUS_SHA is the last successful deployment for the project
# AND branch, so on main it identifies the previous Production deployment,
# never a feat/forge-* Preview. If forge-agent runtime inputs are unchanged
# since that deployment, Production already serves identical code and the
# build is skipped; any runtime change makes the diff below non-empty and
# the build runs. git.deploymentEnabled in vercel.json limits automatic
# deployments to main and feat/forge-* branches.
# Fail open (build) when the previous SHA is empty or unknown locally --
# e.g. after enough skipped merges that it falls outside Vercel's shallow
# clone -- so a skip can never strand a runtime change undeployed. The
# sole exception is a Preview first push, which falls back to the
# merge-base with main below (parity with app/web, #1579).
# Staging coherence parity with app/web: never skip a staging-ref build, even
# though git.deploymentEnabled currently creates no staging deployment here.
if [ "$VERCEL_GIT_COMMIT_REF" = "staging" ]; then
  exit 1
fi

# First push of a branch: VERCEL_GIT_PREVIOUS_SHA is empty (no prior
# successful deployment to diff against). For Preview only, fall back to the
# merge-base with main when that ref exists in the clone: if the branch's
# entire diff vs main touches no build inputs below (evidence/docs/workflow
# branches), a Preview would rebuild main's inputs, so skip it. Staging
# already exited above and production-from-main is path-filtered against
# the previous Production deployment (never this fallback); every other
# case (no main ref, shallow clone, unresolvable commit) fails open.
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
  if [ "$fallback_base" = "$(git rev-parse "$VERCEL_GIT_COMMIT_SHA^{commit}" 2>/dev/null)" ]; then
    exit 0
  fi
  VERCEL_GIT_PREVIOUS_SHA="$fallback_base"
fi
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
