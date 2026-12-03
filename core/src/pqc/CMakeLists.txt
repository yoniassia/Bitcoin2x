# Copyright (c) 2026 The Bitcoin2x developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or https://opensource.org/license/mit/.

# Post-quantum signatures (ML-DSA-44, ML-DSA-87, SLH-DSA-SHA2-128s).
# See README.md in this directory for provenance of the vendored C code.
#
# The vendored C reference code is built the way the secp256k1 subtree is
# (see cmake/secp256k1.cmake) rather than with core_interface, whose warning
# flags are C++-only and break C compilation under -Werror with GCC:
#  - the RelWithDebInfo C flags for every configuration, so that Debug
#    builds do not make signature checks an order of magnitude slower;
#  - hidden symbol visibility;
#  - the sanitizer flags of sanitize_interface (MSan needs all code
#    instrumented), plus APPEND_CPPFLAGS and APPEND_CFLAGS.
# pqc.cpp is ordinary C++ built with core_interface.

foreach(config IN LISTS CMAKE_BUILD_TYPE CMAKE_CONFIGURATION_TYPES)
  if(config STREQUAL "")
    continue()
  endif()
  string(TOUPPER "${config}" config)
  set(CMAKE_C_FLAGS_${config} "${CMAKE_C_FLAGS_RELWITHDEBINFO}")
endforeach()

separate_arguments(pqc_append_cflags NATIVE_COMMAND "${APPEND_CPPFLAGS} ${APPEND_CFLAGS}")

set(pqc_mldsa_sources
  mldsa/ntt.c
  mldsa/packing.c
  mldsa/poly.c
  mldsa/polyvec.c
  mldsa/reduce.c
  mldsa/rounding.c
  mldsa/sign.c
  mldsa/symmetric-shake.c
)

# The ML-DSA reference code is compiled once per parameter set. Every
# external symbol it defines is prefixed per DILITHIUM_MODE
# (pqcrystals_dilithium2_ref_*, pqcrystals_dilithium5_ref_*), except FIPS 202,
# which is shared and compiled once (pqcrystals_dilithium_fips202_ref_*).
add_library(bitcoin_pqc_mldsa44 OBJECT EXCLUDE_FROM_ALL ${pqc_mldsa_sources})
target_compile_definitions(bitcoin_pqc_mldsa44 PRIVATE DILITHIUM_MODE=2)

add_library(bitcoin_pqc_mldsa87 OBJECT EXCLUDE_FROM_ALL ${pqc_mldsa_sources})
target_compile_definitions(bitcoin_pqc_mldsa87 PRIVATE DILITHIUM_MODE=5)

# SLH-DSA-SHA2-128s (symbols prefixed btcx_slhdsa_sha2_128s_*) and FIPS 202.
add_library(bitcoin_pqc_ref OBJECT EXCLUDE_FROM_ALL
  mldsa/fips202.c
  slhdsa/address.c
  slhdsa/fors.c
  slhdsa/hash_sha2.c
  slhdsa/merkle.c
  slhdsa/sha2.c
  slhdsa/sign.c
  slhdsa/thash_sha2_simple.c
  slhdsa/utils.c
  slhdsa/utilsx1.c
  slhdsa/wots.c
  slhdsa/wotsx1.c
)

foreach(target IN ITEMS bitcoin_pqc_mldsa44 bitcoin_pqc_mldsa87 bitcoin_pqc_ref)
  # Removes every vendored function that would call randombytes(); the
  # library never reads OS randomness.
  target_compile_definitions(${target} PRIVATE LIBBITCOINPQC_EXPLICIT_ENTROPY=1)
  target_compile_options(${target} PRIVATE ${pqc_append_cflags})
  target_link_libraries(${target} PRIVATE sanitize_interface)
  set_target_properties(${target} PROPERTIES
    C_VISIBILITY_PRESET hidden
    EXPORT_COMPILE_COMMANDS OFF
  )
endforeach()

add_library(bitcoin_pqc STATIC EXCLUDE_FROM_ALL
  pqc.cpp
  $<TARGET_OBJECTS:bitcoin_pqc_mldsa44>
  $<TARGET_OBJECTS:bitcoin_pqc_mldsa87>
  $<TARGET_OBJECTS:bitcoin_pqc_ref>
)
target_link_libraries(bitcoin_pqc
  PRIVATE
    core_interface
)
