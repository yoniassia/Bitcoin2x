#!/usr/bin/env bash
# Copyright (c) 2026 The BTCX developers
# Distributed under the MIT software license, see the accompanying
# file core/COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Applies the scheduled-fork alternative (alternatives/scheduled-fork/) to core/.
#   alternatives/scheduled-fork/apply.sh          apply it to the working tree
#   alternatives/scheduled-fork/apply.sh --check  only check that it applies cleanly
export LC_ALL=C
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
patch=alternatives/scheduled-fork/btcx-scheduled-fork.patch
case "${1:-}" in
  "") git apply --whitespace=nowarn "$patch"; echo "Applied $patch to core/" ;;
  --check) git apply --check --whitespace=nowarn "$patch"; echo "$patch applies cleanly to core/" ;;
  *) echo "usage: $0 [--check]" >&2; exit 2 ;;
esac
