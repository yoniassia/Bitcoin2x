#!/usr/bin/env bash
# usage: integrations/datum/test/run.sh <patched datum_gateway checkout>
set -euo pipefail
src=$(cd "$1" && pwd)/src
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
awk '/^int addr_2_output_script\(/,/^}/' "$src/datum_utils.c" > "$tmp/extracted.c"
cc -std=gnu11 -Wall -I"$src" -I"$tmp" -o "$tmp/test_addr" "$here/test_addr.c" "$src/thirdparty_segwit_addr.c"
"$tmp/test_addr"
