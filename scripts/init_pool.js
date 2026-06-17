/**
 * Veil — initialize the pool contract with the verification key.
 *
 * Reads build/verification_key.json, converts BLS12-381 coordinates to
 * ark-uncompressed 48-byte big-endian byte arrays, and calls pool.initialize.
 *
 * Usage:
 *   node scripts/init_pool.js \
 *     --contract CALKGYYSGF... \
 *     --token CDLZFC3... \
 *     --denomination 1000000 \
 *     --network testnet \
 *     --account alice
 */
"use strict";

const fs = require("fs");
const path = require("path");
const {
  Keypair, Contract, Networks, TransactionBuilder, rpc: SorobanRpc, xdr, nativeToScVal,
} = require("@stellar/stellar-sdk");

const BUILD = path.join(__dirname, "../build");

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
  const contractId = args["contract"] || process.env.POOL_CONTRACT_ID;
  const tokenId = args["token"] || process.env.TOKEN_CONTRACT_ID;
  const denomination = BigInt(args["denomination"] || "1000000"); // 1 XLM in stroops
  const network = args["network"] || "testnet";
  const accountAlias = args["account"] || "alice";

  const vk = JSON.parse(fs.readFileSync(path.join(BUILD, "verification_key.json")));

  const alphaBytes = g1ToBytes(vk.vk_alpha_1);
  const betaBytes = g2ToBytes(vk.vk_beta_2);
  const gammaBytes = g2ToBytes(vk.vk_gamma_2);
  const deltaBytes = g2ToBytes(vk.vk_delta_2);
  const icBytesArr = vk.IC.map(pt => g1ToBytes(pt));

  // Empty 20-level Poseidon tree root (precomputed).
  const emptyRootHex = "500d7edac24935fb5738441c8f3778bcb71449c552c756383dc986dc499d6322";
  const emptyRoot = Buffer.from(emptyRootHex, "hex");

  const rpcUrl = "https://soroban-testnet.stellar.org";
  const networkPassphrase = Networks.TESTNET;
  const server = new SorobanRpc.Server(rpcUrl);

  const keyFile = path.join(process.env.HOME, ".config/stellar/identity", `${accountAlias}.toml`);
  const toml = fs.readFileSync(keyFile, "utf8");
  // Support both secret_key and seed_phrase formats.
  let keypair;
  const secretMatch = toml.match(/secret_key\s*=\s*"([^"]+)"/);
  if (secretMatch) {
    keypair = Keypair.fromSecret(secretMatch[1]);
  } else {
    const phraseMatch = toml.match(/seed_phrase\s*=\s*"([^"]+)"/);
    if (!phraseMatch) throw new Error("Cannot parse key from " + keyFile);
    // Derive from mnemonic using BIP39/SLIP-0010 (Stellar uses Ed25519).
    const { execSync } = require("child_process");
    const secret = execSync(`stellar keys show ${accountAlias}`, { encoding: "utf8" }).trim();
    keypair = Keypair.fromSecret(secret);
  }

  const account = await server.getAccount(keypair.publicKey());
  const adminAddr = keypair.publicKey();

  // Build XDR args — BytesN<N> encodes as ScvBytes
  const scBytes = (buf) => xdr.ScVal.scvBytes(buf);
  const scAddress = (addr) => nativeToScVal(addr, { type: "address" });

  const contractObj = new Contract(contractId);
  const tx = new TransactionBuilder(account, { fee: "10000000", networkPassphrase })
    .addOperation(contractObj.call(
      "initialize",
      scAddress(adminAddr),
      scAddress(tokenId),
      nativeToScVal(denomination, { type: "i128" }),
      scBytes(emptyRoot),   // empty_pool_root BytesN<32>
      scBytes(emptyRoot),   // empty_asp_root BytesN<32>
      scBytes(alphaBytes),  // vk_alpha BytesN<96>
      scBytes(betaBytes),   // vk_beta BytesN<192>
      scBytes(gammaBytes),  // vk_gamma BytesN<192>
      scBytes(deltaBytes),  // vk_delta BytesN<192>
      xdr.ScVal.scvVec(icBytesArr.map(scBytes)), // vk_ic Vec<BytesN<96>>
    ))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    throw new Error("Simulation failed:\n" + JSON.stringify(sim, null, 2));
  }

  const prepared = SorobanRpc.assembleTransaction(tx, sim).build();
  prepared.sign(keypair);

  console.log("Submitting initialize transaction...");
  const send = await server.sendTransaction(prepared);
  console.log("TX hash:", send.hash);

  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const poll = await server.getTransaction(send.hash);
    if (poll.status === "SUCCESS") { console.log("✅ Pool initialized!"); return; }
    if (poll.status === "FAILED") { console.error("❌ Failed:", poll.resultXdr); return; }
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
