// Standalone check of DATUM's addr_2_output_script() with the BTCX patch applied.
// Built by run.sh, which extracts the function from src/datum_utils.c (the rest
// of that file needs libsodium, libcurl, jansson and libmicrohttpd).
#include <limits.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <strings.h>
#include "thirdparty_segwit_addr.h"

size_t blkmk_address_to_script(void *out, size_t outsz, const char *addr) { (void)out; (void)outsz; (void)addr; return 0; }
#include "extracted.c"

static int check(const char *addr, const char *hex) {
	unsigned char s[64]; char got[129] = "";
	int n = addr_2_output_script(addr, s, 64);
	for (int i = 0; i < n; i++) sprintf(got + 2 * i, "%02x", s[i]);
	if (strcmp(got, hex)) { printf("FAIL %s -> '%s', expected '%s'\n", addr, got, hex); return 1; }
	printf("ok   %s\n", addr);
	return 0;
}

int main(void) {
	int f = 0;
	// P2MR on btcxtest and regtest-style prefixes (vectors from integrations/vectors)
	f |= check("tbtcx1znm729pcrghvsmutvhpzx7yqxgurlmfp2t2hdv27ljp3msq07avasksegsc", "52209efca2870345d90df16cb8446f10064707fda42a5aaed62bdf9063b801feeb3b");
	f |= check("tbtcx1q2fdawk0lgak6hn5p5mm274qdqs3jx73qd43qv9", "0014525bd759ff476dabce81a6f6af540d0423237a20");
	f |= check("bcrt1znm729pcrghvsmutvhpzx7yqxgurlmfp2t2hdv27ljp3msq07avasu5zzyt", "52209efca2870345d90df16cb8446f10064707fda42a5aaed62bdf9063b801feeb3b");
	// regtest v0 (BIP 173 test vector program, bcrt prefix)
	f |= check("bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080", "0014751e76e8199196d454941c45d1b3a323f1433bd6");
	// unchanged behaviour
	f |= check("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx", "0014751e76e8199196d454941c45d1b3a323f1433bd6");
	f |= check("bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0", "512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798");
	// witness v2 is only accepted with a 32-byte program
	f |= check("tbtcx1zqqqsyqcyq5rqwzqfpg9scrgwpugpzysnrqrywj", "");
	return f;
}
