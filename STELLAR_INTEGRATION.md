# Stellar Integration Notes

## Protocol 26 host functions used

| Call | Approx CPU (instructions) |
|---|---|
| `g1_mul` × 5 (one per public signal) | ~30 M |
| `g1_add` × 5 | ~2 M |
| `pairing_check` (4 pairs) | ~9 M |
| **Total per `withdraw`** | **≈ 41 M / 100 M limit** |

## BLS12-381 byte encoding

Soroban's `G1Affine::from_array` expects **96-byte ark-uncompressed** format:
- 48 bytes x-coordinate, big-endian
- 48 bytes y-coordinate, big-endian

`G2Affine::from_array` expects **192 bytes**:
- x.c1 (48 BE) || x.c0 (48 BE) || y.c1 (48 BE) || y.c0 (48 BE)

The snarkjs `vk_beta_2` / `vk_gamma_2` / `vk_delta_2` fields use `[c0, c1]` order — Veil's
`init_pool.js` swaps them to match ark's `c1||c0` convention.

## SAC token flow

```
deposit:   user ──approve──► pool         token.transfer(user, pool, denom)
withdraw:  pool ──────────► recipient    token.transfer(pool, recipient, denom)
```

The pool never holds anything outside the SAC — no wrapped tokens, no internal accounting ledger.

## Testnet RPC

`https://soroban-testnet.stellar.org` (Stellar Foundation public endpoint, no key required).
