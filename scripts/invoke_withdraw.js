/**
 * Builds and submits the pool.withdraw transaction using the Stellar JS SDK.
 *
 * This is the glue layer between the snarkjs proof coordinates (decimal strings)
 * and the Soroban contract's G1Affine / G2Affine byte-array types.
 *
 * G1Affine in Soroban = BytesN<96>  (ark-bls12-381 uncompressed: x||y, 48 bytes each, LE)
 * G2Affine in Soroban = BytesN<192> (ark-bls12-381 uncompressed: x.c0||x.c1||y.c0||y.c1)
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

// ark-bls12-381 serializes Fq elements as 48-byte little-endian.
function bigintToFqBytes(n) {
  const hex = n.toString(16).padStart(96, "0"); // 48 bytes = 96 hex
  const bytes = Buffer.from(hex, "hex");
  // ark uses little-endian
  return Buffer.from(bytes.reverse());
}

function g1Bytes(point) {
  const x = BigInt(point.x);
  const y = BigInt(point.y);
  return Buffer.concat([bigintToFqBytes(x), bigintToFqBytes(y)]);
}

// Fq2 element: c0 + c1*u, serialized as c0_bytes || c1_bytes (each 48 bytes LE)
function fq2Bytes(c0, c1) {
  return Buffer.concat([bigintToFqBytes(BigInt(c0)), bigintToFqBytes(BigInt(c1))]);
}

function g2Bytes(point) {
  // x = x.c0 + x.c1*u, y = y.c0 + y.c1*u
  return Buffer.concat([
    fq2Bytes(point.x0, point.x1),
    fq2Bytes(point.y0, point.y1),
  ]);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const payload = JSON.parse(fs.readFileSync(args["payload"]));
  const contract = args["contract"];
  const network = args["network"] || "testnet";
  const account = args["account"] || "alice";

  const { vk, proof, meta } = payload;

  // Encode all curve points as hex strings.
  const proofA = g1Bytes(proof.a).toString("hex");
  const proofB = g2Bytes(proof.b).toString("hex");
  const proofC = g1Bytes(proof.c).toString("hex");

  const alpha = g1Bytes(vk.alpha).toString("hex");
  const beta = g2Bytes(vk.beta).toString("hex");
  const gamma = g2Bytes(vk.gamma).toString("hex");
  const delta = g2Bytes(vk.delta).toString("hex");
  const icHex = vk.ic.map(p => g1Bytes(p).toString("hex"));

  // Convert public signals (field elements) to 32-byte big-endian BytesN<32>
  // for the pool_root, asp_root, nullifier_hash fields.
  function fieldToBytes32Hex(s) {
    return BigInt(s).toString(16).padStart(64, "0");
  }

  const poolRoot = fieldToBytes32Hex(meta.poolRoot);
  const aspRoot = fieldToBytes32Hex(meta.aspRoot);
  const nullifierHash = fieldToBytes32Hex(meta.nullifierHash);

  // Build the XDR for the withdraw call.
  // stellar contract invoke uses the --arg-file flag with JSON for complex args.
  // We build a Rust-XDR compatible JSON structure (contractval / map / bytes).
  // For simplicity we use `stellar contract invoke` with individual flags.

  // Write the XDR-friendly args file (Soroban JSON format for complex types).
  const invokeArgs = buildInvokeArgs({
    proof: { a: proofA, b: proofB, c: proofC },
    poolRoot,
    aspRoot,
    nullifierHash,
    recipient: meta.recipient,
    amount: meta.amount,
    vk: { alpha, beta, gamma, delta, ic: icHex },
  });

  const argsPath = "/tmp/veil_invoke_args.json";
  fs.writeFileSync(argsPath, JSON.stringify(invokeArgs, null, 2));
  console.log("Invoke args written to:", argsPath);

  // stellar contract invoke with the Soroban JSON XDR format.
  // Use --arg-file for the complex Proof struct.
  const cmd = `stellar contract invoke \
    --network ${network} \
    --id ${contract} \
    --source ${account} \
    -- withdraw \
    --proof '${JSON.stringify(buildProofArg(proofA, proofB, proofC))}' \
    --pool_root '${poolRoot}' \
    --asp_root '${aspRoot}' \
    --nullifier_hash '${nullifierHash}' \
    --recipient '${meta.recipient}' \
    --amount '${meta.amount}'`;

  console.log("\n[Calling pool.withdraw on Stellar testnet...]");
  execSync(cmd, { stdio: "inherit", shell: true });
}

function buildProofArg(a, b, c) {
  // Soroban CLI accepts contracttype structs as JSON maps with hex byte fields.
  return { a, b, c };
}

function buildInvokeArgs(args) {
  return args;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { out[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  return out;
}

main().catch(e => { console.error(e); process.exit(1); });
