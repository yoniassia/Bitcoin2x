/* BTCX local modification (see src/pqc/README.md): upstream selects the
 * parameter set with -DPARAMS=<name> and a stringizing #include. BTCX only
 * ships SLH-DSA-SHA2-128s, so the parameter file is included directly, and
 * btcx_namespace.h prefixes the symbols that upstream leaves un-namespaced. */
#include "params/params-sphincs-sha2-128s.h"
#include "btcx_namespace.h"
