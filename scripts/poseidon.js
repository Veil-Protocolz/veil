/**
 * Poseidon hash over the BLS12-381 scalar field.
 *
 * Uses the circom-generated WASM witness calculators so the output is
 * byte-identical to what the shielded_transfer circuit computes in-circuit.
 */
"use strict";

const path = require("path");
const fs = require("fs");

const BUILD = path.join(__dirname, "../build");

// Cache loaded witness calculators
const _cache = {};

async function loadWC(name) {
  if (_cache[name]) return _cache[name];
  const wcPath = path.join(BUILD, `${name}_js/witness_calculator.js`);
  const wasmPath = path.join(BUILD, `${name}_js/${name}.wasm`);
  const wasm = fs.readFileSync(wasmPath);
  // witness_calculator.js uses CommonJS default export
  const mod = require(wcPath);
  const builder = mod.default ?? mod;
  const wc = await builder(wasm);
  _cache[name] = wc;
  return wc;
}

// Extract the first public output signal (index 1 in the witness vector).
async function hash(circuitName, inputs) {
  const wc = await loadWC(circuitName);
  const witness = await wc.calculateWitness(inputs, false);
  // witness[0] = 1 (constant), witness[1] = 'out' (first public output)
  return witness[1];
}

/** Poseidon(a) — nullifier hash */
async function poseidon1(a) {
  return hash("poseidon1", { a: a.toString() });
}

/** Poseidon(a, b) — Merkle pair hash */
async function poseidon2(a, b) {
  return hash("poseidon_helper", { a: a.toString(), b: b.toString() });
}

/** Poseidon(a, b, c) — note commitment */
async function poseidon3(a, b, c) {
  return hash("poseidon3", { a: a.toString(), b: b.toString(), c: c.toString() });
}

module.exports = { poseidon1, poseidon2, poseidon3 };
