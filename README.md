# Veil — Compliant Private Payments on Stellar

**Veil** is a zero-knowledge shielded payment pool on Stellar that brings together privacy and regulatory compliance in a single on-chain proof.

A user deposits a fixed-denomination stablecoin into the pool and receives a private note. Later they can withdraw to any recipient address without revealing *which* deposit is being spent — the link between depositor and recipient is broken. But unlike a bare mixer, Veil enforces **compliance** by requiring that the withdrawn note was cleared by an **Association Set Provider (ASP)** — a KYC/sanctions-screening operator that publishes a Merkle root of approved deposits. A fresh ZK proof convinces the Stellar smart contract that:

1. The spent note is in the **pool** (the user really deposited).
2. The *same* note is in the **ASP's approved set** (it passed compliance screening).
3. The **nullifier** is correctly derived (prevents double-spending).
4. The proof is **bound** to a specific recipient and amount (anti-malleability).

The Soroban contract verifies a single **Groth16 proof over BLS12-381** — using Stellar's native `bls12_381` host functions introduced in Protocol 25/26 — and then releases the funds. Privacy and compliance, proven in one shot.

---

## Architecture

```
Off-chain                              On-chain (Stellar testnet)
─────────────────────────────────────  ──────────────────────────────────
                                       veil-pool contract
User generates note:                   ┌─────────────────────────────────┐
  nullifier, secret  ──commit──►       │  commitments[]                  │
  commitment = Poseidon(n,s,amt)       │  poolRoot  (Merkle of commits)  │
                                       │  aspRoot   (ASP's cleared set)  │
ASP screens deposit, publishes         │  nullifiers{} (spent tags)      │
  aspRoot (Merkle of cleared notes)    │                                 │
                                       │  deposit(commitment)            │
User builds ZK proof:                  │  update_pool_root(root)         │
  - pool inclusion proof               │  update_asp_root(root)          │
  - ASP inclusion proof        ──►     │  withdraw(proof, roots, ...)    │
  - nullifier binding                  │    → groth16_verify()           │
  Groth16 over BLS12-381               │    → nullifier check            │
                                       │    → token.transfer()           │
                                       └─────────────────────────────────┘
```

## ZK Stack

| Layer | Tool |
|-------|------|
| Circuit language | Circom 2.1.6 |
| Curve | BLS12-381 (`-p bls12381`) |
| Proof system | Groth16 |
| Hash function | Poseidon(2) / Poseidon(3) (circomlib) |
| Proving | snarkjs 0.7.6 |
| On-chain verifier | Soroban SDK 26, `env.crypto().bls12_381()` |

## Circuit

`circuits/shielded_transfer.circom` — `ShieldedTransfer(20)` (20-level Merkle tree, up to 1M deposits)

**Public inputs:** `[poolRoot, aspRoot, nullifierHash, recipient, amount]`

**Private inputs:** `nullifier, secret, poolPath[20], aspPath[20]`

Constraints: ~10,322 (compiles in seconds, proof generates in ~30–60s on a laptop).

## Repository layout

```
veil/
├── circuits/
│   ├── shielded_transfer.circom   # main circuit
│   ├── merkle.circom              # Poseidon Merkle inclusion template
│   ├── poseidon1/3.circom         # helper circuits for off-chain hashing
├── contracts/
│   ├── pool/                      # main pool contract (deposit, withdraw, verify)
│   └── verifier/                  # standalone Groth16 verifier (reusable)
├── scripts/
│   ├── deposit.js                 # generate note + commitment
│   ├── prove.js                   # generate withdrawal proof
│   ├── update_root.js             # sync Merkle roots on-chain
│   ├── withdraw.js                # submit withdrawal transaction
│   └── demo.sh                    # end-to-end demo
└── build/                         # compiled circuit artifacts
    ├── shielded_transfer.zkey
    ├── verification_key.json
    └── shielded_transfer_js/
```

## Quick start

### Prerequisites
- Rust + `wasm32v1-none` target
- Stellar CLI 26+
- Node 18+, circom 2+

```bash
# 1. Install JS deps
npm install

# 2. Circuit setup (already done — artifacts in build/)
#    Re-run only if you modify the circuit:
bash scripts/setup_circuit.sh

# 3. Build contracts
cd contracts/pool && stellar contract build
cd contracts/verifier && stellar contract build

# 4. Fund a testnet account
stellar keys generate --global alice
stellar keys fund alice --network testnet

# 5. Deploy (set TOKEN to a testnet USDC-like SAC)
stellar contract deploy --wasm contracts/pool/target/wasm32v1-none/release/veil_pool.wasm \
  --network testnet --source alice

# 6. Run end-to-end demo
export POOL_CONTRACT_ID=C...
bash scripts/demo.sh
```

## Honest caveats

- **Powers-of-tau:** the proving key (`shielded_transfer.zkey`) was generated with a single-contributor local ceremony. It is **not safe for production**. A production deployment needs a multi-party trusted setup or a transparent PLONK/STARK system.
- **ASP trust:** the demo treats the contract admin as the ASP. A production system would require a multisig or on-chain DAO to publish ASP roots.
- **Pool root updates:** currently triggered by an off-chain operator. A production system could use Stellar's native Poseidon2 host functions (Protocol 25+) to maintain the Merkle tree fully on-chain.
- **No auditor view key yet:** the stretch goal (selective disclosure) is not implemented in this version.

## Why Stellar / why now

Protocol 26 ("Yardstick") added 9 new BN254 host functions and extended BLS12-381 support, making Groth16 proof verification meaningfully affordable on-chain. One pool.withdraw call costs ≈ 41M of the 100M CPU limit — well within budget, with headroom for 3–4 additional public inputs. This is the exact window where the "interesting hackathon projects" the sponsor described live.

## License

MIT
