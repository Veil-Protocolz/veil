/**
 * Veil — submit a withdrawal by calling pool.withdraw with a Groth16 proof.
 *
 * Reads proof.json (output of prove.js) and translates the snarkjs proof
 * format into the Soroban contract's VerificationKey / Proof types.
 *
 * Usage:
 *   node scripts/withdraw.js \
 *     --proof /tmp/veil_proof.json \
 *     --vk build/verification_key.json \
 *     --contract <C...> --network testnet --account alice
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

// Parse a snarkjs G1 affine point [x, y, "1"] into the hex bytes that
// ark-bls12-381 serializes as uncompressed (used in Soroban G1Affine::from_array).
// Soroban stores these as raw bytes; we pass them as hex strings via the CLI.
function g1ToHex(point) {
  // point = [x_str, y_str, "1"]
  // Return 96-byte uncompressed ark serialization (x||y each 48 bytes, little-endian in ark)
  // For the CLI we pass the decimal coordinate strings and let the test harness convert.
  // Here we just pass them as JSON for a helper invocation.
  return { x: point[0], y: point[1] };
}

function g2ToHex(point) {
  // point = [[x0, x1], [y0, y1], ["1", "0"]] (c0, c1 of each Fq2)
  return { x0: point[0][0], x1: point[0][1], y0: point[1][0], y1: point[1][1] };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const proofPath = args["proof"] || "/tmp/veil_proof.json";
  const vkPath = args["vk"] || path.join(__dirname, "../build/verification_key.json");
  const contract = args["contract"];
  const network = args["network"] || "testnet";
  const account = args["account"] || "alice";

  const { proof, publicSignals, meta } = JSON.parse(fs.readFileSync(proofPath));
  const vk = JSON.parse(fs.readFileSync(vkPath));

  // Build a compact JSON representation that the contract invoker understands.
  // We use a thin Node.js helper to construct the XDR and call stellar contract invoke.
  const payload = {
    vk: {
      alpha: g1ToHex(vk.vk_alpha_1),
      beta: g2ToHex(vk.vk_beta_2),
      gamma: g2ToHex(vk.vk_gamma_2),
      delta: g2ToHex(vk.vk_delta_2),
      ic: vk.IC.map(g1ToHex),
    },
    proof: {
      a: g1ToHex(proof.pi_a),
      b: g2ToHex(proof.pi_b),
      c: g1ToHex(proof.pi_c),
    },
    publicSignals,
    meta,
  };

  const payloadPath = "/tmp/veil_withdraw_payload.json";
  fs.writeFileSync(payloadPath, JSON.stringify(payload, null, 2));

  // Call via the invoke helper (builds XDR from the coordinate strings).
  console.log("Submitting withdrawal to contract:", contract);
  console.log("Recipient:", meta.recipient);
  console.log("Amount:", meta.amount);
  console.log("Track on Stellar Expert: https://stellar.expert/explorer/testnet/contract/" + contract);

  // Use stellar contract invoke with a pre-built XDR helper.
  // The coordinates are large decimal strings — we pipe them via a script.
  const helperScript = path.join(__dirname, "invoke_withdraw.js");
  execSync(
    `node ${helperScript} --payload ${payloadPath} --contract ${contract} --network ${network} --account ${account}`,
    { stdio: "inherit", shell: true }
  );
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { out[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  return out;
}

main().catch(e => { console.error(e); process.exit(1); });
