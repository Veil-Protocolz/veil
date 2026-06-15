#!/usr/bin/env bash
# Veil — end-to-end demo script (local proof generation + testnet contract calls).
#
# Prerequisites:
#   - stellar CLI logged in: `stellar keys generate --global alice && stellar keys fund alice --network testnet`
#   - POOL_CONTRACT_ID set (export POOL_CONTRACT_ID=C...)
#   - TOKEN_CONTRACT_ID set (export TOKEN_CONTRACT_ID=C...)
#
# What this does:
#   1. Generate a private note (nullifier + secret + commitment).
#   2. (Simulated) deposit: call pool.deposit with the commitment.
#   3. ASP "approves" deposit by updating asp_root to include it.
#   4. Generate ZK proof off-chain (~30s).
#   5. Submit withdrawal: proof verifies on-chain, USDC releases to recipient.
set -euo pipefail

NETWORK="--network testnet"
ACCOUNT="alice"
POOL="${POOL_CONTRACT_ID:-CXXXXXXX}"
AMOUNT=100

echo "========================================"
echo "   VEIL — Compliant Private Payment"
echo "========================================"

# -------------------------------------------------------
# Step 1: Generate note
# -------------------------------------------------------
echo ""
echo "[Step 1] Generating note..."
node scripts/deposit.js --amount $AMOUNT --out /tmp/veil_note.json
COMMITMENT=$(node -e "console.log(require('/tmp/veil_note.json').commitment)")
echo "Commitment: $COMMITMENT"

# -------------------------------------------------------
# Step 2: Deposit (submit commitment on-chain)
# -------------------------------------------------------
echo ""
echo "[Step 2] Depositing $AMOUNT tokens on testnet..."
stellar contract invoke $NETWORK \
  --id "$POOL" --source "$ACCOUNT" -- \
  deposit \
  --from "$(stellar keys address $ACCOUNT)" \
  --commitment "$COMMITMENT"

# -------------------------------------------------------
# Step 3: Build pool Merkle tree off-chain + update root
# -------------------------------------------------------
echo ""
echo "[Step 3] Updating pool Merkle root..."
node scripts/update_root.js --pool-db /tmp/pool_db.json --contract "$POOL" --network testnet --account "$ACCOUNT" --commitment "$COMMITMENT"

# -------------------------------------------------------
# Step 4: ASP approves — updates asp_root (in demo, admin == ASP)
# -------------------------------------------------------
echo ""
echo "[Step 4] ASP publishing compliance set root..."
node scripts/update_root.js --pool-db /tmp/pool_db.json --asp --contract "$POOL" --network testnet --account "$ACCOUNT" --commitment "$COMMITMENT"

# -------------------------------------------------------
# Step 5: Generate ZK proof
# -------------------------------------------------------
echo ""
echo "[Step 5] Generating ZK proof (may take ~30s)..."
RECIPIENT="$(stellar keys address alice)"
node scripts/prove.js \
  --note /tmp/veil_note.json \
  --pool-db /tmp/pool_db.json \
  --asp-db /tmp/pool_db.json \
  --recipient "$RECIPIENT" \
  --out /tmp/veil_proof.json
echo "Proof generated."

# -------------------------------------------------------
# Step 6: Submit withdrawal
# -------------------------------------------------------
echo ""
echo "[Step 6] Submitting withdrawal (ZK verify on-chain)..."
node scripts/withdraw.js \
  --proof /tmp/veil_proof.json \
  --contract "$POOL" \
  --network testnet \
  --account "$ACCOUNT"

echo ""
echo "========================================"
echo "   Done! Private compliant payment complete."
echo "========================================"
