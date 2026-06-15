pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";

// Outputs Poseidon(a, b) — used purely for off-chain Merkle hashing over BLS12-381.
template PoseidonPair() {
    signal input a;
    signal input b;
    signal output out;
    component h = Poseidon(2);
    h.inputs[0] <== a;
    h.inputs[1] <== b;
    out <== h.out;
}

// Outputs Poseidon(a, b, c) — for commitment = Poseidon(nullifier, secret, amount)
template PoseidonTriple() {
    signal input a;
    signal input b;
    signal input c;
    signal output out;
    component h = Poseidon(3);
    h.inputs[0] <== a;
    h.inputs[1] <== b;
    h.inputs[2] <== c;
    out <== h.out;
}

// Outputs Poseidon(a) — for nullifierHash = Poseidon(nullifier)
template PoseidonSingle() {
    signal input a;
    signal output out;
    component h = Poseidon(1);
    h.inputs[0] <== a;
    out <== h.out;
}

component main = PoseidonPair();
