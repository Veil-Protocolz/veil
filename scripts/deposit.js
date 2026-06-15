/**
 * Veil — generate a note (nullifier + secret) and compute its commitment.
 *
 * Usage:
 *   node scripts/deposit.js --amount 100 --out note.json
 *
 * Prints the commitment (what goes on-chain) and saves the note (kept private).
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const { poseidon3 } = require("./poseidon");

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const amount = BigInt(args["amount"] || "100");
  const outPath = args["out"] || "note.json";

  // Generate cryptographically random nullifier and secret in BLS12-381's field.
  const BLS_r = BigInt("0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001");
  const nullifier = (BigInt("0x" + crypto.randomBytes(32).toString("hex"))) % BLS_r;
  const secret = (BigInt("0x" + crypto.randomBytes(32).toString("hex"))) % BLS_r;

  const commitment = await poseidon3(nullifier, secret, amount);

  const note = {
    nullifier: nullifier.toString(),
    secret: secret.toString(),
    amount: amount.toString(),
    commitment: commitment.toString(),
  };

  fs.writeFileSync(outPath, JSON.stringify(note, null, 2));
  console.log("=== VEIL DEPOSIT ===");
  console.log("Note saved to:", outPath);
  console.log("COMMITMENT (submit on-chain):", commitment.toString());
  console.log("\nKeep the note file private — it contains your spending key.");
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { out[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  return out;
}

main().catch(e => { console.error(e); process.exit(1); });
