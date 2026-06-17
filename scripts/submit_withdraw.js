/**
 * Veil — submit a withdrawal transaction using the Stellar JS SDK.
 *
 * Reads /tmp/veil_proof.json (from prove.js) and calls pool.withdraw
 * with the flattened proof bytes (same pattern as init_pool.js).
 *
 * Usage:
 *   node scripts/submit_withdraw.js \
 *     --proof /tmp/veil_proof.json \
 *     --contract CB3UJET7... \
 *     --network testnet \
 *     --account alice
 */
"use strict";

const fs = require("fs");
const path = require("path");
const {
  Keypair, Contract, Networks, TransactionBuilder, rpc: SorobanRpc, xdr, nativeToScVal,
} = require("@stellar/stellar-sdk");

// Fq element -> 48-byte big-endian Buffer (ark BLS12-381 / ZCash encoding).
function fqBE(n) {
  return Buffer.from(BigInt(n).toString(16).padStart(96, "0"), "hex");
}

function g1ToBytes(point) {
  // snarkjs G1: [x, y, "1"] — ark uncompressed = x_BE || y_BE
  return Buffer.concat([fqBE(point[0]), fqBE(point[1])]);
}

function g2ToBytes(point) {
  // snarkjs G2: [[x.c0, x.c1], [y.c0, y.c1], ...]
  // ark ZCash Fq2 encoding = c1_BE || c0_BE (coefficient of u FIRST)
  return Buffer.concat([
    fqBE(point[0][1]), fqBE(point[0][0]),  // x: c1 then c0
    fqBE(point[1][1]), fqBE(point[1][0]),  // y: c1 then c0
  ]);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const proofPath = args["proof"] || "/tmp/veil_proof.json";
  const contractId = args["contract"] || process.env.POOL_CONTRACT_ID;
  const network = args["network"] || "testnet";
  const accountAlias = args["account"] || "alice";

  const { proof, meta } = JSON.parse(fs.readFileSync(proofPath));

  const proofABytes = g1ToBytes(proof.pi_a);
  const proofBBytes = g2ToBytes(proof.pi_b);
  const proofCBytes = g1ToBytes(proof.pi_c);

  // Roots and nullifier hash: BigInt field elements → 32-byte big-endian
  const fieldToBytes32 = (s) => Buffer.from(BigInt(s).toString(16).padStart(64, "0"), "hex");

  const rpcUrl = "https://soroban-testnet.stellar.org";
  const networkPassphrase = Networks.TESTNET;
  const server = new SorobanRpc.Server(rpcUrl);

  const keyFile = path.join(process.env.HOME, ".config/stellar/identity", `${accountAlias}.toml`);
  const toml = fs.readFileSync(keyFile, "utf8");
  const phraseMatch = toml.match(/seed_phrase\s*=\s*"([^"]+)"/);
  const secretMatch = toml.match(/secret_key\s*=\s*"([^"]+)"/);
  let keypair;
  if (secretMatch) {
    keypair = Keypair.fromSecret(secretMatch[1]);
  } else {
    const { execSync } = require("child_process");
    keypair = Keypair.fromSecret(execSync(`stellar keys show ${accountAlias}`, { encoding: "utf8" }).trim());
  }

  const account = await server.getAccount(keypair.publicKey());

  const scBytes = (buf) => xdr.ScVal.scvBytes(buf);

  const contractObj = new Contract(contractId);
  const tx = new TransactionBuilder(account, { fee: "10000000", networkPassphrase })
    .addOperation(contractObj.call(
      "withdraw",
      scBytes(proofABytes),                                 // proof_a BytesN<96>
      scBytes(proofBBytes),                                 // proof_b BytesN<192>
      scBytes(proofCBytes),                                 // proof_c BytesN<96>
      scBytes(fieldToBytes32(meta.poolRoot)),               // pool_root BytesN<32>
      scBytes(fieldToBytes32(meta.aspRoot)),                // asp_root BytesN<32>
      scBytes(fieldToBytes32(meta.nullifierHash)),          // nullifier_hash BytesN<32>
      nativeToScVal(meta.recipient, { type: "address" }),  // recipient Address
      nativeToScVal(BigInt(meta.amount), { type: "i128" }), // amount i128
    ))
    .setTimeout(30)
    .build();

  console.log("Simulating withdrawal...");
  const sim = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    console.error("Simulation failed:\n", JSON.stringify(sim.error ?? sim, null, 2));
    process.exit(1);
  }
  console.log("Simulation passed. Submitting...");

  const prepared = SorobanRpc.assembleTransaction(tx, sim).build();
  prepared.sign(keypair);

  const send = await server.sendTransaction(prepared);
  console.log("TX hash:", send.hash);
  console.log("Explorer:", `https://stellar.expert/explorer/testnet/tx/${send.hash}`);

  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const poll = await server.getTransaction(send.hash);
    if (poll.status === "SUCCESS") {
      console.log("✅ Withdrawal successful! Funds released to", meta.recipient);
      return;
    }
    if (poll.status === "FAILED") {
      console.error("❌ Transaction failed. Result XDR:", poll.resultXdr);
      return;
    }
  }
  console.error("Timeout waiting for confirmation.");
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { out[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  return out;
}

main().catch(e => { console.error(e); process.exit(1); });
