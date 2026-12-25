#!/usr/bin/env bash
# Decides if a new release is needed, and which version it gets.
#
# Version is the official one with the patch multiplied by 100, plus our own
# revision: official 1.0.104 -> 1.0.10401, 1.0.10402... (Windows limits each
# part to 65535). It always grows, which the updater relies on.
set -euo pipefail

upstream="${UPSTREAM_TAG:-$(gh api repos/Kvan7/Exiled-Exchange-2/releases/latest --jq .tag_name)}"
if [[ ! "$upstream" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
  echo "Unexpected tag of the official release: $upstream" >&2
  exit 1
fi
prefix="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}"
patch=$((10#${BASH_REMATCH[3]}))

revision=1
previous=""
while git rev-parse -q --verify "refs/tags/v$prefix.$((patch * 100 + revision))" > /dev/null; do
  previous="v$prefix.$((patch * 100 + revision))"
  revision=$((revision + 1))
done
if ((revision > 99 || patch * 100 + revision > 65535)); then
  echo "Out of version numbers for $upstream" >&2
  exit 1
fi

build=true
if [[ -n "$previous" && "${FORCE:-false}" != "true" ]] &&
  git diff --quiet "$previous" HEAD -- . ':!*.md' ':!.github' ':!overlay'; then
  build=false
fi

{
  echo "upstream=$upstream"
  echo "version=$prefix.$((patch * 100 + revision))"
  echo "build=$build"
} | tee -a "${GITHUB_OUTPUT:-/dev/null}"
