#!/usr/bin/env bash
# Fork an upstream project into your GitHub account, push the BTCX patch branch
# and open a pull request *inside your fork* (base: the fork's default branch).
#
#   integrations/tools/open-fork-pr.sh <integration dir>            # PR in your fork only
#   integrations/tools/open-fork-pr.sh <integration dir> --upstream # PR to the upstream project
#
# Needs the GitHub CLI (gh auth login) and runs as *you*: forks, branches and
# PRs appear under your account. --upstream publishes to a third-party project,
# so read PR.md first. The PR body is PR.md from the integration folder.
# Projects not hosted on GitHub (ckpool is on Bitbucket) print manual steps.
set -euo pipefail

dir=$(cd "${1:?usage: open-fork-pr.sh <integration dir> [--upstream]}" && pwd)
mode=${2:-fork}
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=/dev/null
. "$dir/upstream.env"
title=$(sed -n '1s/^# //p' "$dir/PR.md")
work=${WORK:-${TMPDIR:-/tmp}/btcx-integrations}

if ! compgen -G "$dir/patches/*.patch" >/dev/null; then
  echo "$NAME has no patches in this folder: it is a proposal, not a code PR."
  echo "Open an issue or discussion on $REPO_URL using $dir/PR.md as the text."
  exit 0
fi

if [[ "$REPO_URL" != https://github.com/* ]]; then
  echo "$NAME is not on GitHub ($REPO_URL)."
  echo "Apply the patches with tools/apply.sh, push the branch to your own fork there and"
  echo "submit it the way that project asks for (see $dir/README.md)."
  exit 0
fi

"$here/apply.sh" "$dir" "$work"
me=$(gh api user --jq .login)
repo=$(basename "$UPSTREAM")
gh api -X POST "repos/$UPSTREAM/forks" >/dev/null
for _ in $(seq 1 30); do gh api "repos/$me/$repo" >/dev/null 2>&1 && break; sleep 2; done
default=$(gh api "repos/$UPSTREAM" --jq .default_branch)
cd "$work/$(basename "$REPO_URL" .git)"
git push --force-with-lease "https://github.com/$me/$repo.git" "$BRANCH:$BRANCH"
body=$(sed '1d' "$dir/PR.md")
if [ "$mode" = "--upstream" ]; then
  gh api -X POST "repos/$UPSTREAM/pulls" -f title="$title" -f head="$me:$BRANCH" -f base="$default" -f body="$body" -F draft=true --jq .html_url
else
  # Keep the fork's default branch at the upstream base so the PR shows only the BTCX commits.
  gh api -X POST "repos/$me/$repo/merge-upstream" -f branch="$default" >/dev/null 2>&1 || true
  gh api -X POST "repos/$me/$repo/pulls" -f title="$title" -f head="$BRANCH" -f base="$default" -f body="$body" --jq .html_url
fi
