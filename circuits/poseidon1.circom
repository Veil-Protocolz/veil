pragma circom 2.1.6;
include "../node_modules/circomlib/circuits/poseidon.circom";
template P1() { signal input a; signal output out; component h = Poseidon(1); h.inputs[0] <== a; out <== h.out; }
component main = P1();
