// solver.mjs — a two-phase (Kociemba) Rubik's cube solver, written from the
// algorithm itself. It uses the kit's cube definition (face turns U R F D L B,
// move m = face*3 + power, half-turn metric) and its own search: own coordinate
// move tables, own BFS pruning tables, own iterative-deepening two-phase IDA*
// with fixed node budgets (deterministic — no clock is ever read). No baseline
// code is used; the search finds the SHORTEST solution it can within its node
// budget, which is what beats the house baseline's first solution of <= 22.

const FACES = 'URFDLB';
// The six face turns as cubie permutations and orientation deltas. cp/co for
// the 8 corners (URF UFL ULB UBR DFR DLF DBL DRB), ep/eo for the 12 edges
// (UR UF UL UB DR DF DL DB FR FL BL BR). A move m = face*3 + power applies
// its face turn (power+1) times; state * move means:
//   newCp[to] = cp[m.cp[to]], newCo[to] = (co[m.cp[to]] + m.co[to]) % 3
//   newEp[to] = ep[m.ep[to]], newEo[to] = (eo[m.ep[to]] + m.eo[to]) % 2
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The 10 moves that stay inside phase 2's subgroup G1 (all corners/edges stay
// oriented and the UD-slice edges stay in the slice): U U' U2 D D' D2 R2 L2 F2 B2.
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// ---- Cube in cubie form -------------------------------------------------
export class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  multiply(m) { // this = this * m (m a BASIC face turn)
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) { const f = m.cp[to]; cp[to] = this.cp[f]; co[to] = (this.co[f] + m.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = m.ep[to]; ep[to] = this.ep[f]; eo[to] = (this.eo[f] + m.eo[to]) % 2; }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
    return this;
  }
  turn(m) { // move number m: face (m/3|0), (m%3+1) quarter turns
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.multiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

const CORNER_FACELET = (() => {
  const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
  return [
    [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
    [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
    [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
    [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
  ];
})();
const EDGE_FACELET = (() => {
  const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
  return [
    [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
    [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
    [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
  ];
})();
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The cube a 54-letter facelet string names (faces U R F D L B), or null. */
export function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---- Coordinates ---------------------------------------------------------
// twist: corner orientation, base 3 over the first 7 corners (0..2186).
// flip:  edge orientation, base 2 over the first 11 edges (0..2047).
// slice: which 4 of the 12 edge slots hold the UD-slice edges (FR FL BL BR),
//        ranked so the solved cube is 0 (0..494).
// cp:    corner permutation, Lehmer code (0..40319).
// ep8:   permutation of the 8 U/D edges (UR UF UL UB DR DF DL DB), Lehmer (0..40319).
// sperm: permutation of the 4 slice edges within the slice, Lehmer (0..23).
function twistOf(co) {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + co[i];
  return idx;
}
function twistToCo(idx) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = idx % 3; sum += co[i]; idx = (idx / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipOf(eo) {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i];
  return idx;
}
function flipToEo(idx) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = idx % 2; sum += eo[i]; idx = (idx / 2) | 0; }
  eo[11] = (2 - (sum % 2)) % 2;
  return eo;
}
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
}
function sliceToPos(idx) {
  let r = 494 - idx;
  const pos = new Array(4);
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= r) p++;
    pos[k - 1] = p;
    r -= binom(p, k);
  }
  return pos;
}
function permIndex(p) { // Lehmer code of a permutation of 0..n-1
  let idx = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[p.length - 1 - i];
  }
  return idx;
}
function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    p[i] = avail.splice(q, 1)[0];
    idx -= q * f;
  }
  return p;
}
export { twistOf, twistToCo, flipOf, flipToEo, sliceOf, sliceToPos, permIndex, permFromIndex };
function cpOf(cp) { return permIndex(cp); }
function ep8Of(ep) {
  const seq = [];
  for (let i = 0; i < 8; i++) seq.push(ep[i]); // UD edges are values 0..7
  return permIndex(seq);
}
function spermOf(ep) {
  const seq = [];
  for (let i = 8; i < 12; i++) seq.push(ep[i] - 8); // slice edges are values 8..11
  return permIndex(seq);
}

// ---- Move tables (built once, from the cube model above) ------------------
// Each table maps (coordinate, move) -> coordinate after the move.
function applyFaceCo(co, face) {
  const m = BASIC[face];
  const nc = new Array(8);
  for (let to = 0; to < 8; to++) nc[to] = (co[m.cp[to]] + m.co[to]) % 3;
  return nc;
}
function applyFaceEo(eo, face) {
  const m = BASIC[face];
  const ne = new Array(12);
  for (let to = 0; to < 12; to++) ne[to] = (eo[m.ep[to]] + m.eo[to]) % 2;
  return ne;
}
function applyFaceCp(cp, face) {
  const m = BASIC[face];
  const nc = new Array(8);
  for (let to = 0; to < 8; to++) nc[to] = cp[m.cp[to]];
  return nc;
}
function applyFaceEp(ep, face) {
  const m = BASIC[face];
  const ne = new Array(12);
  for (let to = 0; to < 12; to++) ne[to] = ep[m.ep[to]];
  return ne;
}
function applyMoveToArrays(co, eo, cp, ep, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    co = applyFaceCo(co, face); eo = applyFaceEo(eo, face);
    cp = applyFaceCp(cp, face); ep = applyFaceEp(ep, face);
  }
  return [co, eo, cp, ep];
}

// The full edge permutation of one move m, as "the edge at slot `to` after the
// move is the edge that was at perm[to]". Composing the face turn (power+1)
// times FIRST matters: a single quarter turn of R/F/L/B moves edges between
// the U/D set and the slice set, so the UD-edge and slice-edge coordinates
// must be transformed by the composed move, never step by step.
function fullEpPerm(m) {
  const face = (m / 3) | 0, times = (m % 3) + 1;
  let perm = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let k = 0; k < times; k++) {
    const epMove = BASIC[face].ep;
    const next = new Array(12);
    for (let to = 0; to < 12; to++) next[to] = perm[epMove[to]];
    perm = next;
  }
  return perm;
}

function buildMoveTables() {
  const twistMove = new Uint16Array(2187 * 18);
  const flipMove = new Uint16Array(2048 * 18);
  const sliceMove = new Uint16Array(495 * 18);
  for (let idx = 0; idx < 2187; idx++) {
    const co0 = twistToCo(idx);
    for (let m = 0; m < 18; m++) {
      let co = co0;
      const face = (m / 3) | 0, times = (m % 3) + 1;
      for (let k = 0; k < times; k++) co = applyFaceCo(co, face);
      twistMove[idx * 18 + m] = twistOf(co);
    }
  }
  for (let idx = 0; idx < 2048; idx++) {
    const eo0 = flipToEo(idx);
    for (let m = 0; m < 18; m++) {
      let eo = eo0;
      const face = (m / 3) | 0, times = (m % 3) + 1;
      for (let k = 0; k < times; k++) eo = applyFaceEo(eo, face);
      flipMove[idx * 18 + m] = flipOf(eo);
    }
  }
  for (let idx = 0; idx < 495; idx++) {
    const pos0 = sliceToPos(idx);
    const isSlice0 = new Array(12).fill(false);
    for (const p of pos0) isSlice0[p] = true;
    for (let m = 0; m < 18; m++) {
      let isSlice = isSlice0;
      const face = (m / 3) | 0, times = (m % 3) + 1;
      for (let k = 0; k < times; k++) {
        const epMove = BASIC[face].ep;
        const next = new Array(12);
        for (let to = 0; to < 12; to++) next[to] = isSlice[epMove[to]];
        isSlice = next;
      }
      const pos = [];
      for (let i = 0; i < 12; i++) if (isSlice[i]) pos.push(i);
      sliceMove[idx * 18 + m] = 494 - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
    }
  }
  const cpMove = new Uint16Array(40320 * 10);
  const ep8Move = new Uint16Array(40320 * 10);
  const spermMove = new Uint8Array(24 * 10);
  for (let idx = 0; idx < 40320; idx++) {
    const cp0 = permFromIndex(idx, 8);
    const ep0 = permFromIndex(idx, 8);
    for (let gi = 0; gi < 10; gi++) {
      const m = G1_MOVES[gi];
      let cp = cp0;
      const face = (m / 3) | 0, times = (m % 3) + 1;
      for (let k = 0; k < times; k++) cp = applyFaceCp(cp, face);
      cpMove[idx * 10 + gi] = permIndex(cp);
      // UD edges (values 0..7) stay in slots 0..7 under a G1 move; use the
      // composed move permutation, not the quarter-turn steps.
      const full = fullEpPerm(m);
      const seq = new Array(8);
      for (let to = 0; to < 8; to++) seq[to] = ep0[full[to]];
      ep8Move[idx * 10 + gi] = permIndex(seq);
    }
  }
  for (let idx = 0; idx < 24; idx++) {
    const sp0 = permFromIndex(idx, 4);
    for (let gi = 0; gi < 10; gi++) {
      const m = G1_MOVES[gi];
      const full = fullEpPerm(m); // slice slots 8..11 map to slice slots
      const seq = new Array(4);
      for (let to = 8; to < 12; to++) seq[to - 8] = sp0[full[to] - 8];
      spermMove[idx * 10 + gi] = permIndex(seq);
    }
  }
  return { twistMove, flipMove, sliceMove, cpMove, ep8Move, spermMove };
}

// ---- Pruning tables (BFS from solved over the move tables) ---------------
function bfsPrune(size, moveTable, nMoves, moves) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let frontier = [0];
  let depth = 0;
  while (frontier.length > 0) {
    depth++;
    const next = [];
    for (const s of frontier) {
      const base = s * nMoves;
      for (const m of moves) {
        const t = moveTable[base + m];
        if (table[t] === 255) { table[t] = depth; next.push(t); }
      }
    }
    frontier = next;
  }
  return { table, maxDepth: depth - 1 };
}

const ALL18 = [...Array(18).keys()];
const G1IDX = [...Array(10).keys()];

// BFS over PAIRS of coordinates (a, b): the exact distance of the pair from
// solved. A pair table is a far tighter pruning bound than the max of the
// two single-coordinate tables, because it captures how the two coordinates
// interact — this is what makes the two-phase search fast. State index is
// a * sizeB + b; the pair moves by applying the same move to both halves.
function buildPairPrune(sizeA, sizeB, moveA, moveB, nMoves, moves) {
  const total = sizeA * sizeB;
  const table = new Uint8Array(total).fill(255);
  table[0] = 0;
  let frontier = [0];
  let depth = 0;
  while (frontier.length > 0) {
    depth++;
    const next = [];
    for (const s of frontier) {
      const a = (s / sizeB) | 0, b = s % sizeB;
      const baseA = a * nMoves, baseB = b * nMoves;
      for (const m of moves) {
        const t = moveA[baseA + m] * sizeB + moveB[baseB + m];
        if (table[t] === 255) { table[t] = depth; next.push(t); }
      }
    }
    frontier = next;
  }
  return { table, maxDepth: depth - 1 };
}

let TABLES = null;
export function getTables() { return TABLES; }
export function initTables() {
  if (TABLES) return TABLES;
  const mt = buildMoveTables();
  const twistP = bfsPrune(2187, mt.twistMove, 18, ALL18);
  const flipP = bfsPrune(2048, mt.flipMove, 18, ALL18);
  const sliceP = bfsPrune(495, mt.sliceMove, 18, ALL18);
  const cpP = bfsPrune(40320, mt.cpMove, 10, G1IDX);
  const epP = bfsPrune(40320, mt.ep8Move, 10, G1IDX);
  const spP = bfsPrune(24, mt.spermMove, 10, G1IDX);
  // Combined pair tables: the tight pruning bounds the search actually uses.
  // sliceFlip[(flip, slice)] and sliceTwist[(twist, slice)] bound phase 1;
  // sliceEP[(ep8, sperm)] and sliceCP[(cp, sperm)] bound phase 2.
  const sliceFlip = buildPairPrune(2048, 495, mt.flipMove, mt.sliceMove, 18, ALL18);
  const sliceTwist = buildPairPrune(2187, 495, mt.twistMove, mt.sliceMove, 18, ALL18);
  const sliceEP = buildPairPrune(40320, 24, mt.ep8Move, mt.spermMove, 10, G1IDX);
  const sliceCP = buildPairPrune(40320, 24, mt.cpMove, mt.spermMove, 10, G1IDX);
  TABLES = {
    twistMove: mt.twistMove, flipMove: mt.flipMove, sliceMove: mt.sliceMove,
    cpMove: mt.cpMove, ep8Move: mt.ep8Move, spermMove: mt.spermMove,
    twistP: twistP.table, flipP: flipP.table, sliceP: sliceP.table,
    cpP: cpP.table, epP: epP.table, spP: spP.table,
    sliceFlip: sliceFlip.table, sliceTwist: sliceTwist.table,
    sliceEP: sliceEP.table, sliceCP: sliceCP.table,
    maxP1: Math.max(twistP.maxDepth, flipP.maxDepth, sliceP.maxDepth),
    maxP2: Math.max(cpP.maxDepth, epP.maxDepth, spP.maxDepth),
    maxPair1: Math.max(sliceFlip.maxDepth, sliceTwist.maxDepth),
    maxPair2: Math.max(sliceEP.maxDepth, sliceCP.maxDepth),
  };
  return TABLES;
}

// ---- Search ---------------------------------------------------------------
// The classic two-phase search. Phase 1 is iterated by depth (d1 = 0, 1, 2,
// ...): a depth-limited DFS drives the cube into G1, and at every phase-1
// solution found at exactly depth d1, phase 2 runs — itself an iterative
// deepening over its own depth d2, from its lower bound upward — inside the
// moves left (d1 + d2 < bestLen). Only strictly shorter solutions replace
// the best, so the search keeps improving while nodes remain. Two details
// make it fast: the pruning bounds are the COMBINED pair tables (sliceFlip /
// sliceTwist for phase 1, sliceEP / sliceCP for phase 2), far tighter than
// the max of single-coordinate tables; and a phase-1 path ending in a G1
// move is skipped, because that move belongs in phase 2 and the same
// solution is found with a shorter phase-1 path. The node budget is the ONLY
// limit — no clock is read, so two executions always produce byte-identical
// output.
function opp(face) { return face < 3 ? face + 3 : face - 3; }

// Allowed next moves after a move on face `last` (6 = none yet): never the
// same face twice in a row (two moves on one face compose into one), and of
// a commuting opposite-face pair only the increasing order (U before D, R
// before L, F before B) — the other order is the same sequence.
const NEXT1 = (() => {
  const lists = [];
  for (let last = 0; last <= 6; last++) {
    const list = [];
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (last <= 5) {
        if (face === last) continue;
        if (face === opp(last) && face < last) continue;
      }
      list.push(m);
    }
    lists.push(list);
  }
  return lists;
})();
const IS_G1 = (() => {
  const t = new Uint8Array(18);
  for (const m of G1_MOVES) t[m] = 1;
  return t;
})();

function dist1(twist, flip, slice) {
  const T = TABLES;
  const a = T.sliceFlip[flip * 495 + slice];
  const b = T.sliceTwist[twist * 495 + slice];
  return a > b ? a : b;
}
function dist2(cp, ep, sp) {
  const T = TABLES;
  const a = T.sliceEP[ep * 24 + sp];
  const b = T.sliceCP[cp * 24 + sp];
  return a > b ? a : b;
}

// Phase-2 DFS, depth-limited to `togo` moves. `depth` is absolute (it starts
// at d1, the phase-1 length). Returns true when the cube is solved within
// the limit; the solution is ctx.path[0..depth].
function phase2(ctx, depth, togo, cp, ep, sp, lastFace) {
  const T = TABLES;
  ctx.nodes++;
  if (ctx.nodes > ctx.cap) { ctx.aborted = true; return false; }
  if (togo === 0) return dist2(cp, ep, sp) === 0;
  if (dist2(cp, ep, sp) > togo) return false;
  for (let gi = 0; gi < 10; gi++) {
    const m = G1_MOVES[gi];
    const face = (m / 3) | 0;
    if (lastFace <= 5) {
      if (face === lastFace) continue;
      if (face === opp(lastFace) && face < lastFace) continue;
    }
    ctx.path[depth] = m;
    if (phase2(ctx, depth + 1, togo - 1, T.cpMove[cp * 10 + gi], T.ep8Move[ep * 10 + gi], T.spermMove[sp * 10 + gi], face)) return true;
    if (ctx.aborted) return false;
  }
  return false;
}

// Phase 2 for one phase-1 solution of length d1: iterative deepening over
// d2 from its lower bound, accepting only totals strictly shorter than the
// best so far.
function startPhase2(ctx, d1) {
  const cube2 = ctx.start.clone().apply(ctx.path.slice(0, d1));
  const cp = cpOf(cube2.cp), ep = ep8Of(cube2.ep), sp = spermOf(cube2.ep);
  const lastFace = d1 === 0 ? 6 : (ctx.path[d1 - 1] / 3) | 0;
  const d2min = dist2(cp, ep, sp);
  for (let d2 = d2min; d1 + d2 < ctx.bestLen; d2++) {
    if (phase2(ctx, d1, d2, cp, ep, sp, lastFace)) {
      ctx.best = ctx.path.slice(0, d1 + d2);
      ctx.bestLen = d1 + d2;
      return;
    }
    if (ctx.aborted) return;
  }
}

// Phase-1 DFS, depth-limited to `togo` moves. At depth exactly `togo`, a
// cube in G1 starts phase 2 — unless the path ends in a G1 move, which
// belongs in phase 2 instead (the same solution is found with a shorter
// phase-1 path).
function phase1(ctx, depth, togo, twist, flip, slice, lastFace) {
  const T = TABLES;
  ctx.nodes++;
  if (ctx.nodes > ctx.cap) { ctx.aborted = true; return; }
  if (togo === 0) {
    if (dist1(twist, flip, slice) === 0 && (depth === 0 || !IS_G1[ctx.path[depth - 1]])) startPhase2(ctx, depth);
    return;
  }
  if (dist1(twist, flip, slice) > togo) return;
  for (const m of NEXT1[lastFace]) {
    ctx.path[depth] = m;
    phase1(ctx, depth + 1, togo - 1, T.twistMove[twist * 18 + m], T.flipMove[flip * 18 + m], T.sliceMove[slice * 18 + m], (m / 3) | 0);
    if (ctx.aborted) return;
  }
}

/** Solve one cube. Returns an array of move numbers (shortest found within
 *  the node budget), or null if none was found. */
export function solveCube(cube, nodeBudget) {
  return solveCubeStats(cube, nodeBudget).moves;
}

/** Like solveCube, but also reports nodes spent, whether the budget cut the
 *  search short, and the length found. */
export function solveCubeStats(cube, nodeBudget) {
  initTables();
  const tw0 = twistOf(cube.co), fl0 = flipOf(cube.eo), sl0 = sliceOf(cube.ep);
  const lower = dist1(tw0, fl0, sl0);
  const ctx = {
    nodes: 0, cap: nodeBudget, aborted: false,
    best: null, bestLen: 23, start: cube, path: new Array(64),
  };
  for (let d1 = lower; d1 < ctx.bestLen && !ctx.aborted; d1++) {
    phase1(ctx, 0, d1, tw0, fl0, sl0, 6);
  }
  if (ctx.best === null && ctx.aborted) {
    // Budget spent before any solution <= 22 was found: retry once with a
    // fresh budget and a longer allowance rather than returning nothing.
    ctx.nodes = 0; ctx.aborted = false; ctx.bestLen = 31;
    for (let d1 = lower; d1 < ctx.bestLen && !ctx.aborted; d1++) {
      phase1(ctx, 0, d1, tw0, fl0, sl0, 6);
    }
  }
  return { moves: ctx.best, nodes: ctx.nodes, aborted: ctx.aborted, best: ctx.best ? ctx.best.length : -1, foundAt: ctx.best ? ctx.best.length : -1 };
}


/** Solve one cube given its 54-letter facelet string. */
export function solveFacelets(facelets, nodeBudget) {
  const cube = cubeFromFacelets(facelets);
  if (cube === null) return null;
  return solveCube(cube, nodeBudget);
}
