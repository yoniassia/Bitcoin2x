#!/usr/bin/env bash
# Apply a BTCX integration patch set to a fresh clone of the upstream project.
#
#   integrations/tools/apply.sh <integration dir> [work dir]
#
# Example: integrations/tools/apply.sh integrations/electrum /tmp/work
# Leaves the upstream project in <work dir>/<repo name> on branch $BRANCH, with
# one commit per file in <integration dir>/patches/, applied with `git am`.
set -euo pipefail

dir=$(cd "${1:?usage: apply.sh <integration dir> [work dir]}" && pwd)
work=${2:-${TMPDIR:-/tmp}/btcx-integrations}
# shellcheck source=/dev/null
. "$dir/upstream.env"
name=$(basename "$REPO_URL" .git)
mkdir -p "$work"
cd "$work"
if [ ! -d "$name/.git" ]; then
  git clone --quiet --filter=blob:none "$REPO_URL" "$name"
fi
cd "$name"
git fetch --quiet origin "$BASE_COMMIT" 2>/dev/null || true
git checkout --quiet -B "$BRANCH" "$BASE_COMMIT"
shopt -s nullglob
patches=("$dir"/patches/*.patch)
if [ ${#patches[@]} -eq 0 ]; then
  echo "$NAME: no patches (scaffold only), checked out $BASE_COMMIT"; exit 0
fi
git -c user.name="${GIT_AUTHOR_NAME:-btcx}" -c user.email="${GIT_AUTHOR_EMAIL:-btcx@localhost}" am --quiet --3way --keep-cr "${patches[@]}"
echo "$NAME: applied ${#patches[@]} patch(es) on $BASE_COMMIT in $work/$name (branch $BRANCH)"
