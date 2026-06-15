pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";
include "merkle.circom";

// Veil — compliant private payment withdrawal proof.
//
// Proves, without revealing which deposit is being spent:
//   1. Knowledge of a note (nullifier, secret, amount) whose commitment
//      C = Poseidon(nullifier, secret, amount) is a leaf of the POOL tree.
//   2. The SAME commitment C is a leaf of the ASP (Association Set Provider)
//      tree  -> the deposit has been cleared as compliant.
//   3. nullifierHash = Poseidon(nullifier) is well formed -> prevents
//      double-spending without linking back to the deposit.
//   4. The proof is bound to a specific recipient and amount so a relayer
//      cannot re-target or re-price the withdrawal (front-running / malleability).
//
// Public inputs (order matters — must match the verifier contract):
//   [ poolRoot, aspRoot, nullifierHash, recipient, amount ]
template ShieldedTransfer(levels) {
    // --- public ---
    signal input poolRoot;       // root of all deposits
    signal input aspRoot;        // root of the compliant association set
    signal input nullifierHash;  // spend tag
    signal input recipient;      // withdrawal recipient (field-encoded)
    signal input amount;         // denomination being withdrawn

    // --- private ---
    signal input nullifier;
    signal input secret;
    signal input poolPathElements[levels];
    signal input poolPathIndices[levels];
    signal input aspPathElements[levels];
    signal input aspPathIndices[levels];

    // 1. Recompute the note commitment.
    component commitmentHasher = Poseidon(3);
    commitmentHasher.inputs[0] <== nullifier;
    commitmentHasher.inputs[1] <== secret;
    commitmentHasher.inputs[2] <== amount;
    signal commitment;
    commitment <== commitmentHasher.out;

    // 2. Recompute and bind the nullifier hash.
    component nullifierHasher = Poseidon(1);
    nullifierHasher.inputs[0] <== nullifier;
    nullifierHash === nullifierHasher.out;

    // 3. Commitment is in the pool tree.
    component poolProof = MerkleProof(levels);
    poolProof.leaf <== commitment;
    poolProof.root <== poolRoot;
    for (var i = 0; i < levels; i++) {
        poolProof.pathElements[i] <== poolPathElements[i];
        poolProof.pathIndices[i] <== poolPathIndices[i];
    }

    // 4. Same commitment is in the ASP (compliant) tree.
    component aspProof = MerkleProof(levels);
    aspProof.leaf <== commitment;
    aspProof.root <== aspRoot;
    for (var i = 0; i < levels; i++) {
        aspProof.pathElements[i] <== aspPathElements[i];
        aspProof.pathIndices[i] <== aspPathIndices[i];
    }

    // 5. Bind recipient & amount into the constraint system so the proof is
    //    non-malleable w.r.t. them (squares are unused outputs but force the
    //    signals to be real witnesses that cannot be tampered post-proof).
    signal recipientSq;
    signal amountSq;
    recipientSq <== recipient * recipient;
    amountSq <== amount * amount;
}

component main {public [poolRoot, aspRoot, nullifierHash, recipient, amount]} = ShieldedTransfer(20);
