#!/usr/bin/env bash
# Merges an official release into the current checkout.
# Usage: overlay/merge-upstream.sh v1.0.105
set -euo pipefail

tag="$1"
git fetch --force "${UPSTREAM_URL:-https://github.com/Kvan7/Exiled-Exchange-2.git}" "refs/tags/$tag:refs/tags/$tag"
if ! git -c user.name="PoE2 Overlay" -c user.email="poe2-overlay@localhost.invalid" \
  merge --no-edit "refs/tags/$tag"; then
  echo "::error::Conflict between $tag and the overlay changes. Files:"
  git diff --name-only --diff-filter=U
  exit 1
fi
