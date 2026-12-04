#!/usr/bin/env bash
# Copyright (c) 2026 The BTCX developers
# Distributed under the MIT software license, see the accompanying
# file core/COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Writes patches/: the whole difference between core/ and Bitcoin Core v32.1, as one patch per
# area, so that a reviewer can read the consensus change on its own.
#
#   0001-btcx-post-quantum-library.patch  adds src/pqc/ (new files only)
#   0002-btcx-consensus.patch             P2MR and the 0xc2 leaf: script interpreter, policy, deployment
#   0003-btcx-chain.patch                 the btcxtest signet: chain parameters, chain name, signet miner
#   0004-btcx-rpc-wallet.patch            output type, the btcx RPCs, wallet switch cases
#   0005-btcx-build-tests.patch           everything else: build files, unit, functional and bench tests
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

# Areas, in order: patch file, title, pathspecs. The last area takes every file the others do not.
AREA_FILES=(
  0001-btcx-post-quantum-library.patch
  0002-btcx-consensus.patch
  0003-btcx-chain.patch
  0004-btcx-rpc-wallet.patch
  0005-btcx-build-tests.patch
)
AREA_TITLES=(
  "BTCX 1/5: post-quantum signature library (src/pqc/, new files only)"
  "BTCX 2/5: consensus, BIP 360 P2MR and the post-quantum leaf 0xc2"
  "BTCX 3/5: the btcxtest signet"
  "BTCX 4/5: P2MR output type, btcx RPCs and wallet"
  "BTCX 5/5: build files and tests"
)
AREA_PATHS=(
  "$PQC_DIR"
  "src/script/interpreter.* src/script/script.* src/script/script_error.* src/consensus src/deploymentinfo.cpp src/validation.cpp src/policy"
  "src/kernel/chainparams.* src/chainparams.* src/chainparamsbase.* src/util/chaintype.* src/common/args.cpp src/bitcoin-cli.cpp src/qt src/rpc/mining.cpp contrib/signet"
  "src/script/solver.* src/addresstype.* src/script/sign.* src/rpc src/wallet"
  ""
)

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
    echo "Apply all patches in order: git apply patches/0*.patch"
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

# A file belongs to the first area that names it; the last area takes the rest.
earlier=()
for i in "${!AREA_FILES[@]}"; do
  specs=()
  if [ -n "${AREA_PATHS[$i]}" ]; then
    read -r -a paths <<< "${AREA_PATHS[$i]}"
    for p in "${paths[@]}"; do specs+=(":(glob)$p" ":(glob)$p/**"); done
  else
    paths=()
    specs=(.)
  fi
  specs+=("${earlier[@]}")
  for p in "${paths[@]}"; do earlier+=(":(exclude,glob)$p" ":(exclude,glob)$p/**"); done
  write_patch "$out/${AREA_FILES[$i]}" "${AREA_TITLES[$i]}" "${specs[@]}"
done

if [ "$check" = 0 ]; then
  for f in patches/0*.patch; do
    case " ${AREA_FILES[*]} " in *" ${f#patches/} "*) ;; *) git rm -q --cached --ignore-unmatch "$f"; rm -f "$f" ;; esac
  done
  echo "Wrote ${AREA_FILES[*]} in patches/"
  exit 0
fi

status=0
for f in patches/0*.patch; do
  case " ${AREA_FILES[*]} " in *" ${f#patches/} "*) ;; *) echo "error: $f is not one of the patches; run contrib/make-core-patch.sh" >&2; status=1 ;; esac
done
for f in "${AREA_FILES[@]}"; do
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
for f in "${AREA_FILES[@]}"; do
  GIT_INDEX_FILE=$tmp_index git apply --cached --whitespace=nowarn "patches/$f"
done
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
