/**
 * Poseidon Merkle tree over BLS12-381.
 * Matches the in-circuit MerkleProof(levels) template exactly.
 */
"use strict";

const { poseidon2 } = require("./poseidon");

const LEVELS = 20;
const ZERO_LEAF = 0n;

// Cache the zero-value hashes for each level bottom-up.
let _zeros = null;

async function getZeros() {
  if (_zeros) return _zeros;
  _zeros = new Array(LEVELS + 1);
  _zeros[0] = ZERO_LEAF;
  for (let i = 1; i <= LEVELS; i++) {
    _zeros[i] = await poseidon2(_zeros[i - 1], _zeros[i - 1]);
  }
  return _zeros;
}

class MerkleTree {
  constructor() {
    this.leaves = [];
    // _layers[0] = leaves, _layers[LEVELS] = [root]
    this._layers = null;
    this._zeros = null;
    this._ready = false;
  }

  async _init() {
    if (this._ready) return;
    this._zeros = await getZeros();
    this._layers = Array.from({ length: LEVELS + 1 }, () => []);
    this._ready = true;
  }

  async root() {
    await this._init();
    if (this.leaves.length === 0) return this._zeros[LEVELS];
    await this._rebuild();
    return this._layers[LEVELS][0];
  }

  async insert(leaf) {
    await this._init();
    this.leaves.push(leaf);
    await this._rebuild();
  }

  async _rebuild() {
    const zeros = this._zeros;
    this._layers[0] = [...this.leaves];
    for (let level = 0; level < LEVELS; level++) {
      const current = this._layers[level];
      const next = [];
      for (let i = 0; i < current.length || next.length < Math.ceil(current.length / 2); ) {
        const left = current[i * 2] ?? zeros[level];
        const right = current[i * 2 + 1] ?? zeros[level];
        next.push(await poseidon2(left, right));
        i++;
        if (i * 2 >= current.length && next.length >= Math.ceil(current.length / 2)) break;
      }
      // Rebuild level fully
      const size = Math.max(current.length, 1);
      const nextFull = [];
      for (let i = 0; i < Math.ceil(size / 2); i++) {
        const l = current[i * 2] ?? zeros[level];
        const r = current[i * 2 + 1] ?? zeros[level];
        nextFull.push(await poseidon2(l, r));
      }
      this._layers[level + 1] = nextFull;
    }
  }

  /** Return Merkle proof for leaf at `index`. */
  async proof(index) {
    await this._init();
    if (index >= this.leaves.length) throw new Error("index out of range");
    await this._rebuild();
    const zeros = this._zeros;
    const pathElements = [];
    const pathIndices = [];
    let idx = index;
    for (let level = 0; level < LEVELS; level++) {
      const layer = this._layers[level];
      const isRight = idx % 2 === 1;
      const siblingIdx = isRight ? idx - 1 : idx + 1;
      const sibling = layer[siblingIdx] ?? zeros[level];
      pathElements.push(sibling);
      pathIndices.push(isRight ? 1 : 0);
      idx = Math.floor(idx / 2);
    }
    return { pathElements, pathIndices };
  }
}

module.exports = { MerkleTree, LEVELS };
