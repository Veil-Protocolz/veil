/**
 * Veil — build Merkle tree from commitments and update on-chain root.
 *
 * Usage (pool root):
 *   node scripts/update_root.js \
 *     --commitment <bigint-string> \
 *     --pool-db /tmp/pool_db.json \
 *     --contract <C...> --network testnet --account alice
 *
 * Usage (ASP root, same set for demo):
 *   node scripts/update_root.js ... --asp
 */
"use strict";

const fs = require("fs");
const { execSync } = require("child_process");
const { MerkleTree } = require("./merkle");

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dbPath = args["pool-db"] || "/tmp/pool_db.json";
  const isAsp = "asp" in args;

  // Load or init the database of commitments.
  let db = { commitments: [] };
  if (fs.existsSync(dbPath)) db = JSON.parse(fs.readFileSync(dbPath));

  if (args["commitment"] && !db.commitments.includes(args["commitment"])) {
    db.commitments.push(args["commitment"]);
    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
  }

  const tree = new MerkleTree();
  for (const c of db.commitments) tree.leaves.push(BigInt(c));
  if (tree.leaves.length > 0) {
    await tree._init();
    await tree._rebuild();
  } else {
    await tree._init();
  }
  const root = await tree.root();
  const rootHex = "0x" + root.toString(16).padStart(64, "0");
  console.log(isAsp ? "ASP root:" : "Pool root:", rootHex);

  const contract = args["contract"];
  const network = args["network"] || "testnet";
  const account = args["account"] || "alice";
  const dryRun = "dry-run" in args;
  const fn = isAsp ? "update_asp_root" : "update_pool_root";

  if (dryRun) {
    console.log("[dry-run] Would call", fn, "with root:", rootHex);
    return;
  }

  const cmd = [
    "stellar contract invoke",
    `--network ${network}`,
    `--id ${contract}`,
    `--source ${account}`,
    "--",
    fn,
    `--caller $(stellar keys address ${account})`,
    `--new_root "${rootHex}"`,
  ].join(" ");

  console.log("Calling:", fn);
  execSync(cmd, { stdio: "inherit", shell: true });
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      if (argv[i + 1] && !argv[i + 1].startsWith("--")) { out[argv[i].slice(2)] = argv[i + 1]; i++; }
      else out[argv[i].slice(2)] = true;
    }
  }
  return out;
}

main().catch(e => { console.error(e); process.exit(1); });
