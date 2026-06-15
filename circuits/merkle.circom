pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";

// Selects (left, right) for a Merkle level based on a path index bit.
// pathIndex == 0  -> current node is the LEFT  child  (sibling on the right)
// pathIndex == 1  -> current node is the RIGHT child  (sibling on the left)
template DualMux() {
    signal input in[2];      // in[0] = current hash, in[1] = sibling
    signal input s;          // path index bit (must be boolean)
    signal output out[2];    // out[0] = left, out[1] = right

    s * (1 - s) === 0;       // enforce s is boolean

    out[0] <== (in[1] - in[0]) * s + in[0];
    out[1] <== (in[0] - in[1]) * s + in[1];
}

// Verifies a Merkle inclusion proof for `leaf` against `root` using Poseidon(2).
// `pathElements` are the siblings bottom -> top; `pathIndices` are the bits.
template MerkleProof(levels) {
    signal input leaf;
    signal input root;
    signal input pathElements[levels];
    signal input pathIndices[levels];

    component selectors[levels];
    component hashers[levels];

    signal cur[levels + 1];
    cur[0] <== leaf;

    for (var i = 0; i < levels; i++) {
        selectors[i] = DualMux();
        selectors[i].in[0] <== cur[i];
        selectors[i].in[1] <== pathElements[i];
        selectors[i].s <== pathIndices[i];

        hashers[i] = Poseidon(2);
        hashers[i].inputs[0] <== selectors[i].out[0];
        hashers[i].inputs[1] <== selectors[i].out[1];

        cur[i + 1] <== hashers[i].out;
    }

    // Computed root must equal the supplied (public) root.
    root === cur[levels];
}
