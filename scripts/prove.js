/**
 * Veil — withdrawal proof generator.
 *
 * Usage:
 *   node scripts/prove.js --note <note-file.json> \
 *                         --pool-db <pool-db.json> \
 *                         --asp-db <asp-db.json> \
 *                         --recipient <G...stellar-address> \
 *                         --out <proof-output.json>
 */
"use strict";

const path = require("path");
const fs = require("fs");
const snarkjs = require("snarkjs");
const { poseidon1, poseidon3 } = require("./poseidon");
const { MerkleTree } = require("./merkle");

const BUILD = path.join(__dirname, "../build");
const ZKEY = path.join(BUILD, "shielded_transfer.zkey");
const WASM = path.join(BUILD, "shielded_transfer_js/shielded_transfer.wasm");

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const note = JSON.parse(fs.readFileSync(args["note"]));
  const poolDb = JSON.parse(fs.readFileSync(args["pool-db"]));
  const aspDb = JSON.parse(fs.readFileSync(args["asp-db"]));
  const recipient = args["recipient"];
  const outPath = args["out"] || "proof.json";

  // Reconstruct trees from stored commitments.
  console.log("[1/5] Building pool Merkle tree...");
  const poolTree = new MerkleTree();
  for (const c of poolDb.commitments) poolTree.leaves.push(BigInt(c));
  if (poolTree.leaves.length > 0) await poolTree._init().then(() => poolTree._rebuild());
  else await poolTree._init();
  const poolRoot = await poolTree.root();

  console.log("[2/5] Building ASP Merkle tree...");
  const aspTree = new MerkleTree();
  for (const c of aspDb.commitments) aspTree.leaves.push(BigInt(c));
  if (aspTree.leaves.length > 0) await aspTree._init().then(() => aspTree._rebuild());
  else await aspTree._init();
  const aspRoot = await aspTree.root();

  const nullifier = BigInt(note.nullifier);
  const secret = BigInt(note.secret);
  const amount = BigInt(note.amount);

  // Guard: amount in note must be a positive field element.
  if (amount <= 0n) throw new Error(`Invalid amount in note: ${amount}`);

  console.log("[3/5] Computing commitment and nullifier hash...");
  const commitment = await poseidon3(nullifier, secret, amount);
  const nullifierHash = await poseidon1(nullifier);

  // Find leaf index in pool tree.
  const leafIdx = poolTree.leaves.findIndex(l => l === commitment);
  if (leafIdx === -1) throw new Error("Commitment not found in pool tree — has it been deposited?");
  const aspIdx = aspTree.leaves.findIndex(l => l === commitment);
  if (aspIdx === -1) throw new Error("Commitment not in ASP set — not cleared as compliant.");

  const poolProof = await poolTree.proof(leafIdx);
  const aspProof = await aspTree.proof(aspIdx);

  // Encode recipient as a field element: SHA-256(strkey) mod BLS12-381_r
  // This must match the pool contract's address_to_fr logic.
  // We replicate the sha256 step in JS using node's crypto.
  const crypto = require("crypto");
  const recipientHash = BigInt("0x" + crypto.createHash("sha256").update(recipient).digest("hex"));
  const BLS_r = BigInt("0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001");
  const recipientFr = recipientHash % BLS_r;

  console.log("[4/5] Generating Groth16 proof (this takes ~30s)...");
  const circuitInputs = {
    // public
    poolRoot: poolRoot.toString(),
    aspRoot: aspRoot.toString(),
    nullifierHash: nullifierHash.toString(),
    recipient: recipientFr.toString(),
    amount: amount.toString(),
    // private
    nullifier: nullifier.toString(),
    secret: secret.toString(),
    poolPathElements: poolProof.pathElements.map(x => x.toString()),
    poolPathIndices: poolProof.pathIndices.map(x => x.toString()),
    aspPathElements: aspProof.pathElements.map(x => x.toString()),
    aspPathIndices: aspProof.pathIndices.map(x => x.toString()),
  };

  const { proof, publicSignals } = await snarkjs.groth16.fullProve(circuitInputs, WASM, ZKEY);

  console.log("[5/5] Writing output...");
  const output = {
    proof,
    publicSignals,
    // Human-readable metadata for the contract call script
    meta: {
      poolRoot: poolRoot.toString(),
      aspRoot: aspRoot.toString(),
      nullifierHash: nullifierHash.toString(),
      recipient,
      amount: amount.toString(),
    },
  };
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2));
  console.log(`Proof written to ${outPath}`);
  console.log("Public signals:", publicSignals);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      out[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return out;
}

main().catch(e => { console.error(e); process.exit(1); });
