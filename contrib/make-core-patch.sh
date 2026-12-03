#!/usr/bin/env bash
# Copyright (c) 2026 The BTCX developers
# Distributed under the MIT software license, see the accompanying
# file core/COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Writes patches/: the whole difference between core/ and Bitcoin Core v32.1, as two patches.
#
#   0001-btcx-post-quantum-library.patch  adds src/pqc/ (new files only)
#   0002-btcx-bitcoin-core-changes.patch  everything else: P2MR, the 0xc2 leaf, btcxtest, RPCs, tests
#
# Usage, from anywhere in the repository:
#   contrib/make-core-patch.sh          rewrite patches/ from core/ as staged in the index
#   contrib/make-core-patch.sh --check  fail if patches/ is out of date, if the patches do not
#                                       turn upstream v32.1 into core/ exactly, or if a changed
#                                       file is missing from patches/README.md (used by CI)
#
# To apply the patches to Bitcoin Core yourself:
#   git clone --depth 1 --branch v32.1 https://github.com/bitcoin/bitcoin && cd bitcoin
#   git apply /path/to/Bitcoin2x/patches/*.patch
export LC_ALL=C
set -euo pipefail

UPSTREAM_URL=https://github.com/bitcoin/bitcoin
UPSTREAM_TAG=v32.1
UPSTREAM_COMMIT=f0de87f040621468b956f01f526a43a010310501
PQC_DIR=src/pqc
PATCH_1=0001-btcx-post-quantum-library.patch
PATCH_2=0002-btcx-bitcoin-core-changes.patch

check=0
case "${1:-}" in
  "") ;;
  --check) check=1 ;;
  *) echo "usage: $0 [--check]" >&2; exit 2 ;;
esac

cd "$(git rev-parse --show-toplevel)"

if ! git cat-file -e "${UPSTREAM_COMMIT}^{commit}" 2>/dev/null; then
  echo "Fetching Bitcoin Core ${UPSTREAM_TAG} from ${UPSTREAM_URL}" >&2
  git fetch --quiet --depth 1 --no-tags "$UPSTREAM_URL" "refs/tags/${UPSTREAM_TAG}"
fi
if [ "$(git rev-parse "${UPSTREAM_COMMIT}^{commit}")" != "$UPSTREAM_COMMIT" ]; then
  echo "error: could not find upstream commit ${UPSTREAM_COMMIT}" >&2
  exit 1
fi

# core/ as staged (in CI, the same as the checked-out commit).
core_tree=$(git write-tree --prefix=core/)

gitdiff() {
  git -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.renames=false \
      -c core.quotePath=true \
      diff --no-color --no-ext-diff --no-textconv --diff-algorithm=myers --full-index \
      --src-prefix=a/ --dst-prefix=b/ "$@"
}

write_patch() { # <file> <title> <pathspec...>
  local file=$1 title=$2
  shift 2
  {
    echo "$title"
    echo
    echo "Applies to Bitcoin Core ${UPSTREAM_TAG} (commit ${UPSTREAM_COMMIT})."
    echo "Generated from core/ by contrib/make-core-patch.sh in the Bitcoin2x repository."
    echo "Apply both patches in order: git apply ${PATCH_1} ${PATCH_2}"
    echo "Every changed file is described in patches/README.md."
    echo
    gitdiff --stat=100,70 --stat-graph-width=20 "$UPSTREAM_COMMIT" "$core_tree" -- "$@"
    echo
    gitdiff "$UPSTREAM_COMMIT" "$core_tree" -- "$@"
  } > "$file"
}

out=patches
if [ "$check" = 1 ]; then
  out=$(mktemp -d)
  trap 'rm -rf "$out"' EXIT
fi
mkdir -p "$out"

write_patch "$out/$PATCH_1" "BTCX: post-quantum signature library (src/pqc/, new files only)" "$PQC_DIR"
write_patch "$out/$PATCH_2" "BTCX: BIP 360 P2MR, post-quantum leaf 0xc2, btcxtest chain, RPCs and tests" . ":(exclude)$PQC_DIR"

if [ "$check" = 0 ]; then
  echo "Wrote patches/${PATCH_1} and patches/${PATCH_2}"
  exit 0
fi

status=0
for f in "$PATCH_1" "$PATCH_2"; do
  if ! cmp -s "$out/$f" "patches/$f"; then
    echo "error: patches/$f is out of date; run contrib/make-core-patch.sh and commit the result" >&2
    diff -u "patches/$f" "$out/$f" | head -40 >&2 || true
    status=1
  fi
done

# The committed patches must turn upstream into core/ exactly.
tmp_index=$(mktemp)
rm -f "$tmp_index"
GIT_INDEX_FILE=$tmp_index git read-tree "$UPSTREAM_COMMIT"
GIT_INDEX_FILE=$tmp_index git apply --cached --whitespace=nowarn "patches/$PATCH_1" "patches/$PATCH_2"
applied_tree=$(GIT_INDEX_FILE=$tmp_index git write-tree)
rm -f "$tmp_index"
if [ "$applied_tree" != "$core_tree" ]; then
  echo "error: upstream ${UPSTREAM_TAG} plus patches/ is not identical to core/" >&2
  status=1
fi

# Every changed file outside src/pqc/ must be described in patches/README.md.
while IFS= read -r path; do
  if ! grep -qF -- "\`$path\`" patches/README.md; then
    echo "error: $path is changed but not listed in patches/README.md" >&2
    status=1
  fi
done < <(gitdiff --name-only "$UPSTREAM_COMMIT" "$core_tree" -- . ":(exclude)$PQC_DIR")

if [ "$status" = 0 ]; then
  echo "patches/ is up to date and turns Bitcoin Core ${UPSTREAM_TAG} into core/ exactly"
fi
exit "$status"
