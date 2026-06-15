#!/usr/bin/env bash
# Veil — circuit setup pipeline (BLS12-381 / Groth16) so proofs verify in the
# Stellar Groth16 verifier contract, which uses the native bls12_381 host fns.
#
# Produces: build/shielded_transfer.r1cs, .wasm, final zkey, verification_key.json
# NOTE: the powers-of-tau here is a throwaway local ceremony — fine for a
#       hackathon demo, NOT for production. This is stated in the README.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
BUILD=build
POWER=16
CURVE=bls12381

echo "==> [1/6] Compiling circuit (-p $CURVE)"
circom circuits/shielded_transfer.circom -p $CURVE --r1cs --wasm --sym -o $BUILD

echo "==> [2/6] Powers of Tau (new, $CURVE, 2^$POWER)"
snarkjs powersoftau new $CURVE $POWER $BUILD/pot_0000.ptau -v

echo "==> [3/6] Contribute to Phase 1"
snarkjs powersoftau contribute $BUILD/pot_0000.ptau $BUILD/pot_0001.ptau \
  --name="veil-hackathon" -v -e="$(head -c 64 /dev/urandom | base64)"

echo "==> [4/6] Prepare Phase 2"
snarkjs powersoftau prepare phase2 $BUILD/pot_0001.ptau $BUILD/pot_final.ptau -v

echo "==> [5/6] Groth16 setup + contribute"
snarkjs groth16 setup $BUILD/shielded_transfer.r1cs $BUILD/pot_final.ptau $BUILD/st_0000.zkey
snarkjs zkey contribute $BUILD/st_0000.zkey $BUILD/shielded_transfer.zkey \
  --name="veil-key-1" -v -e="$(head -c 64 /dev/urandom | base64)"

echo "==> [6/6] Export verification key"
snarkjs zkey export verificationkey $BUILD/shielded_transfer.zkey $BUILD/verification_key.json

echo "==> Done. Artifacts in $BUILD/"
ls -lh $BUILD/shielded_transfer.zkey $BUILD/verification_key.json $BUILD/shielded_transfer_js/shielded_transfer.wasm
