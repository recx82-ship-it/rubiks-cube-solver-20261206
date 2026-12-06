// solver.ts — Kociemba two-phase solver for the 3x3x3 cube.
//
// Phase 1 reaches the subgroup G1 (all corners and edges oriented, all
// four slice edges sitting in the slice) using any of the 18 face turns.
// Phase 2 solves from inside G1 using only U, U2, U', D, D2, D',
// R2, L2, F2, B2, which never leave G1.
//
// Coordinates:
//   flip  (0..2047)  edge orientation of the first 11 edges
//   twist (0..2186)  corner orientation of the first 7 corners
//   slice (0..494)   which 4 of the 12 edge slots hold slice edges
//   cornerPerm (0..40319)  permutation of the 8 corners
//   udEdgePerm (0..40319)  permutation of the 8 U/D edges (G1 only)
//   slicePerm  (0..23)     permutation of the 4 slice edges (G1 only)
//
// Pruning tables are exact breadth-first depths on projected state
// spaces, built once at import, so every bound used by the search is
// admissible:
//   sliceTwist (495 x 2187), sliceFlip (495 x 2048),
//   flipTwist (2048 x 2187),
//   phase2Corner (24 x 40320 x 2), phase2Edge (24 x 40320 x 2).
// The last two index (slice permutation, corner / U-D edge permutation,
// parity of the other permutation); the parity is forced by the cube
// group constraint that corner parity equals edge parity, so only half
// of each table is reachable.
//
// The search is deterministic: node budgets only, no clock reads, no
// randomness, no environment input. Every solution is verified by the
// caller by replaying it on the parsed cube.

import { BASIC, fromFacelets } from './cube.ts';

// ---------- small numeric helpers ----------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Binomial coefficients C[n][k] for n <= 12.
const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array<number>(13).fill(0));
  BINOM[n][0] = 1;
  for (let k = 1; k <= n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}

/** Lehmer code of a[ start .. start+n ), values distinct. */
function permToIndexRange(a: number[], start: number, n: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[start + j] < a[start + i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}

/** Inverse of the Lehmer code, plus the permutation parity. */
function indexToPerm(idx: number, n: number): { perm: number[]; parity: number } {
  const perm = new Array<number>(n);
  const used = new Array<boolean>(n).fill(false);
  let rest = idx;
  let parity = 0;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (rest / f) | 0;
    rest -= d * f;
    parity += d;
    let count = -1;
    for (let v = 0; v < n; v++) {
      if (!used[v]) {
        count++;
        if (count === d) {
          perm[i] = v;
          used[v] = true;
          break;
        }
      }
    }
  }
  return { perm, parity: parity & 1 };
}

/**
 * Combination index of 4 sorted slice-edge positions among 12. The
 * positions are counted from the far end, so the solved cube — slice
 * edges at positions 8, 9, 10, 11 — has index 0, matching the BFS root
 * of the phase-1 pruning tables and the G1 test (slice === 0).
 */
function slicePositionsToIndex(pos: number[]): number {
  const rev = [11 - pos[3], 11 - pos[2], 11 - pos[1], 11 - pos[0]];
  return BINOM[rev[0]][1] + BINOM[rev[1]][2] + BINOM[rev[2]][3] + BINOM[rev[3]][4];
}

function sliceIndexToPositions(idx: number): number[] {
  const rev = [0, 0, 0, 0];
  let rest = idx;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (BINOM[p + 1][k + 1] <= rest) p++;
    rev[k] = p;
    rest -= BINOM[p][k + 1];
  }
  return [11 - rev[3], 11 - rev[2], 11 - rev[1], 11 - rev[0]];
}

// ---------- cubie state plumbing for table building ----------

interface WorkState {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

const TMP: WorkState = {
  cp: new Array<number>(8),
  co: new Array<number>(8),
  ep: new Array<number>(12),
  eo: new Array<number>(12),
};

/** One clockwise quarter turn of a face, in place. */
function quarterInPlace(st: WorkState, face: number): void {
  const mv = BASIC[face];
  for (let i = 0; i < 8; i++) {
    TMP.cp[i] = st.cp[mv.cp[i]];
    TMP.co[i] = (st.co[mv.cp[i]] + mv.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    TMP.ep[i] = st.ep[mv.ep[i]];
    TMP.eo[i] = (st.eo[mv.ep[i]] + mv.eo[i]) % 2;
  }
  for (let i = 0; i < 8; i++) {
    st.cp[i] = TMP.cp[i];
    st.co[i] = TMP.co[i];
  }
  for (let i = 0; i < 12; i++) {
    st.ep[i] = TMP.ep[i];
    st.eo[i] = TMP.eo[i];
  }
}

function applyMoveInPlace(st: WorkState, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterInPlace(st, face);
}

function copyState(dst: WorkState, src: WorkState): void {
  for (let i = 0; i < 8; i++) {
    dst.cp[i] = src.cp[i];
    dst.co[i] = src.co[i];
  }
  for (let i = 0; i < 12; i++) {
    dst.ep[i] = src.ep[i];
    dst.eo[i] = src.eo[i];
  }
}

function setIdentity(st: WorkState): void {
  for (let i = 0; i < 8; i++) {
    st.cp[i] = i;
    st.co[i] = 0;
  }
  for (let i = 0; i < 12; i++) {
    st.ep[i] = i;
    st.eo[i] = 0;
  }
}

/**
 * Build an 18-column move table for one coordinate: decode each value to
 * a representative cubie state, apply each quarter turn, re-encode. The
 * half-turn and counter-quarter columns follow by composing the quarter
 * column with itself.
 */
function buildMoveTable(
  size: number,
  decode: (v: number, st: WorkState) => void,
  encode: (st: WorkState) => number,
): Int32Array {
  const table = new Int32Array(size * 18);
  const st: WorkState = {
    cp: new Array<number>(8),
    co: new Array<number>(8),
    ep: new Array<number>(12),
    eo: new Array<number>(12),
  };
  const st2: WorkState = {
    cp: new Array<number>(8),
    co: new Array<number>(8),
    ep: new Array<number>(12),
    eo: new Array<number>(12),
  };
  for (let v = 0; v < size; v++) {
    decode(v, st);
    for (let face = 0; face < 6; face++) {
      copyState(st2, st);
      quarterInPlace(st2, face);
      table[v * 18 + face * 3] = encode(st2);
    }
  }
  for (let v = 0; v < size; v++) {
    for (let face = 0; face < 6; face++) {
      const q = table[v * 18 + face * 3];
      const h = table[q * 18 + face * 3];
      table[v * 18 + face * 3 + 1] = h;
      table[v * 18 + face * 3 + 2] = table[h * 18 + face * 3];
    }
  }
  return table;
}

/** Like buildMoveTable, but only for the given move numbers (slot order). */
function buildMoveTableForMoves(
  size: number,
  moves: number[],
  decode: (v: number, st: WorkState) => void,
  encode: (st: WorkState) => number,
): Int32Array {
  const table = new Int32Array(size * moves.length);
  const st: WorkState = {
    cp: new Array<number>(8),
    co: new Array<number>(8),
    ep: new Array<number>(12),
    eo: new Array<number>(12),
  };
  const st2: WorkState = {
    cp: new Array<number>(8),
    co: new Array<number>(8),
    ep: new Array<number>(12),
    eo: new Array<number>(12),
  };
  for (let v = 0; v < size; v++) {
    decode(v, st);
    for (let si = 0; si < moves.length; si++) {
      copyState(st2, st);
      applyMoveInPlace(st2, moves[si]);
      table[v * moves.length + si] = encode(st2);
    }
  }
  return table;
}

// Coordinate decode / encode pairs. Each decode builds a representative
// state with the given coordinate and everything else solved.

function decodeFlip(v: number, st: WorkState): void {
  setIdentity(st);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    st.eo[i] = (v >> i) & 1;
    sum += st.eo[i];
  }
  st.eo[11] = sum & 1;
}
function encodeFlip(st: WorkState): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f |= st.eo[i] << i;
  return f;
}

function decodeTwist(v: number, st: WorkState): void {
  setIdentity(st);
  let rest = v;
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    st.co[i] = rest % 3;
    rest = (rest / 3) | 0;
    sum += st.co[i];
  }
  st.co[7] = (3 - (sum % 3)) % 3;
}
function encodeTwist(st: WorkState): number {
  let t = 0;
  let mult = 1;
  for (let i = 0; i < 7; i++) {
    t += st.co[i] * mult;
    mult *= 3;
  }
  return t;
}

function decodeSlice(v: number, st: WorkState): void {
  setIdentity(st);
  const pos = sliceIndexToPositions(v);
  let s = 0;
  let o = 0;
  for (let i = 0; i < 12; i++) {
    if (s < 4 && pos[s] === i) {
      st.ep[i] = 8 + s;
      s++;
    } else {
      st.ep[i] = o;
      o++;
    }
  }
}
function encodeSlice(st: WorkState): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (st.ep[i] >= 8) pos.push(i);
  return slicePositionsToIndex(pos);
}

function decodeCornerPerm(v: number, st: WorkState): void {
  setIdentity(st);
  const { perm } = indexToPerm(v, 8);
  for (let i = 0; i < 8; i++) st.cp[i] = perm[i];
}
function encodeCornerPerm(st: WorkState): number {
  return permToIndexRange(st.cp, 0, 8);
}

function decodeUDEdgePerm(v: number, st: WorkState): void {
  setIdentity(st);
  const { perm } = indexToPerm(v, 8);
  for (let i = 0; i < 8; i++) st.ep[i] = perm[i];
}
function encodeUDEdgePerm(st: WorkState): number {
  return permToIndexRange(st.ep, 0, 8);
}

function decodeSlicePerm(v: number, st: WorkState): void {
  setIdentity(st);
  const { perm } = indexToPerm(v, 4);
  for (let i = 0; i < 4; i++) st.ep[8 + i] = 8 + perm[i];
}
function encodeSlicePerm(st: WorkState): number {
  return permToIndexRange(st.ep, 8, 4);
}

// ---------- move tables ----------

const flipMove = buildMoveTable(2048, decodeFlip, encodeFlip);
const twistMove = buildMoveTable(2187, decodeTwist, encodeTwist);
const sliceMove = buildMoveTable(495, decodeSlice, encodeSlice);
const cornerPermMove = buildMoveTable(40320, decodeCornerPerm, encodeCornerPerm);

// Phase-2 moves, in slot order: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

const udEdgePermMove10 = buildMoveTableForMoves(
  40320, P2_MOVES, decodeUDEdgePerm, encodeUDEdgePerm,
);
const slicePermMove10 = buildMoveTableForMoves(
  24, P2_MOVES, decodeSlicePerm, encodeSlicePerm,
);
const cornerPermMove10 = new Int32Array(40320 * 10);
for (let c = 0; c < 40320; c++) {
  for (let si = 0; si < 10; si++) {
    cornerPermMove10[c * 10 + si] = cornerPermMove[c * 18 + P2_MOVES[si]];
  }
}

// ---------- permutation parity ----------

/** Parity (inversion count mod 2) of each permutation index. */
function buildParity(size: number, n: number): Uint8Array {
  const arr = new Uint8Array(size);
  for (let v = 0; v < size; v++) {
    let rest = v;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const f = FACT[n - 1 - i];
      const d = (rest / f) | 0;
      rest -= d * f;
      sum += d;
    }
    arr[v] = sum & 1;
  }
  return arr;
}
const cornerParity = buildParity(40320, 8);
const udEdgeParity = buildParity(40320, 8);
const sliceParity = buildParity(24, 4);

function inversionParity(a: number[]): number {
  let inv = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) if (a[j] < a[i]) inv++;
  }
  return inv & 1;
}

/** The edge (or corner) permutation array of a full move, from identity. */
function movePermArray(m: number, kind: 'ep' | 'cp'): number[] {
  const arr = kind === 'ep'
    ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    : [0, 1, 2, 3, 4, 5, 6, 7];
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  const mv = kind === 'ep' ? BASIC[face].ep : BASIC[face].cp;
  for (let k = 0; k < times; k++) {
    const next = new Array<number>(arr.length);
    for (let i = 0; i < arr.length; i++) next[i] = arr[mv[i]];
    for (let i = 0; i < arr.length; i++) arr[i] = next[i];
  }
  return arr;
}

// How each phase-2 move flips the parity of the U/D edge permutation,
// the corner permutation, and the slice permutation. These three flips
// always xor to 0, which is what keeps the merge tables consistent.
const flipUD: number[] = [];
const flipCP: number[] = [];
const flipSlice: number[] = [];
for (let si = 0; si < 10; si++) {
  const m = P2_MOVES[si];
  const ep = movePermArray(m, 'ep');
  const cp = movePermArray(m, 'cp');
  flipUD.push(inversionParity(ep.slice(0, 8)));
  flipCP.push(inversionParity(cp));
  flipSlice.push(inversionParity([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]));
}

// ---------- pruning tables (exact BFS depths) ----------

/** BFS over two coordinates moved by all 18 turns; index = a * dimB + b. */
function bfs18(
  size: number, moveA: Int32Array, moveB: Int32Array, dimB: number,
): Int8Array {
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const d = depth[idx];
    const a = (idx / dimB) | 0;
    const b = idx - a * dimB;
    const ab = a * 18;
    const bb = b * 18;
    for (let m = 0; m < 18; m++) {
      const nidx = moveA[ab + m] * dimB + moveB[bb + m];
      if (depth[nidx] < 0) {
        depth[nidx] = d + 1;
        queue[tail++] = nidx;
      }
    }
  }
  return depth;
}

/**
 * BFS over (slice permutation, corner or U/D edge permutation, parity);
 * index = (a * dimB + b) * 2 + p, moved by the 10 phase-2 turns.
 */
function bfs10(
  size: number, moveA: Int32Array, moveB: Int32Array, dimB: number,
  flipParity: number[],
): Int8Array {
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const d = depth[idx];
    const p = idx & 1;
    const tmp = idx >> 1;
    const b = tmp % dimB;
    const a = (tmp / dimB) | 0;
    const ab = a * 10;
    const bb = b * 10;
    for (let slot = 0; slot < 10; slot++) {
      const nidx =
        (moveA[ab + slot] * dimB + moveB[bb + slot]) * 2 + (p ^ flipParity[slot]);
      if (depth[nidx] < 0) {
        depth[nidx] = d + 1;
        queue[tail++] = nidx;
      }
    }
  }
  return depth;
}

const sliceTwist = bfs18(495 * 2187, sliceMove, twistMove, 2187);
const sliceFlip = bfs18(495 * 2048, sliceMove, flipMove, 2048);
const flipTwist = bfs18(2048 * 2187, flipMove, twistMove, 2187);
const phase2Corner = bfs10(24 * 40320 * 2, slicePermMove10, cornerPermMove10, 40320, flipUD);
const phase2Edge = bfs10(24 * 40320 * 2, slicePermMove10, udEdgePermMove10, 40320, flipCP);

// ---------- search ----------

const OPP_FACE = [3, 4, 5, 0, 1, 2];

let nodeCap = 0;
let nodes = 0;
let aborted = false;
let totalLimit = 0;
let findFirst = true;
let passBest: number[] | null = null;
let passBestLen = Infinity;
// States whose phase-2 search already failed, mapped to the largest
// phase-2 limit they failed at (a failure at limit L fails at any
// smaller limit too). Keyed by (slicePerm, cornerPerm, udEdgePerm).
let phase2Fail = new Map<number, number>();

const EP_SCRATCH = new Array<number>(12);

// The scrambled cube's edge permutation, set per solve. The phase-1
// search does not maintain the edge permutation incrementally (that
// costs a 12-element apply and an inverse apply on every search edge);
// instead, at a G1 node it is rebuilt by replaying the phase-1 move
// list, which is short and G1 nodes are comparatively rare.
let startEp: number[] = [];

/** The edge permutation after a move list, from the scrambled cube. */
function replayEp(moves: number[]): number[] {
  const ep = startEp.slice();
  for (const m of moves) {
    const face = (m / 3) | 0;
    const times = (m % 3) + 1;
    const mv = BASIC[face].ep;
    for (let k = 0; k < times; k++) {
      for (let i = 0; i < 12; i++) EP_SCRATCH[i] = ep[mv[i]];
      for (let i = 0; i < 12; i++) ep[i] = EP_SCRATCH[i];
    }
  }
  return ep;
}

/** Phase-2 depth-first search to an exact depth limit. */
function dfs2(
  depth: number, limit: number, lastFace: number,
  s: number, c: number, e: number, out: number[],
): boolean {
  nodes++;
  if (nodes > nodeCap) {
    aborted = true;
    return false;
  }
  if (s === 0 && c === 0 && e === 0) return true;
  if (depth === limit) return false;
  const pUD = cornerParity[c] ^ sliceParity[s];
  const pCP = udEdgeParity[e] ^ sliceParity[s];
  const b1 = phase2Corner[(s * 40320 + c) * 2 + pUD];
  const b2 = phase2Edge[(s * 40320 + e) * 2 + pCP];
  const b = b1 > b2 ? b1 : b2;
  if (depth + b > limit) return false;
  for (let slot = 0; slot < 10; slot++) {
    const face = P2_FACE[slot];
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP_FACE[lastFace] && face < lastFace) continue;
    out.push(P2_MOVES[slot]);
    if (
      dfs2(
        depth + 1, limit, face,
        slicePermMove10[s * 10 + slot],
        cornerPermMove10[c * 10 + slot],
        udEdgePermMove10[e * 10 + slot],
        out,
      )
    ) {
      return true;
    }
    out.pop();
    if (aborted) return false;
  }
  return false;
}

/**
 * Phase-2 search from a G1 state, iterative deepening from its lower
 * bound up to `limit`, so the first solution found is the shortest for
 * this state. Returns null when no solution fits the limit.
 */
function searchPhase2(s: number, c: number, e: number, limit: number): number[] | null {
  if (limit < 0) return null;
  const key = (s * 40320 + c) * 40320 + e;
  const failedUpTo = phase2Fail.get(key);
  if (failedUpTo !== undefined && failedUpTo >= limit) return null;
  const pUD = cornerParity[c] ^ sliceParity[s];
  const pCP = udEdgeParity[e] ^ sliceParity[s];
  const b1 = phase2Corner[(s * 40320 + c) * 2 + pUD];
  const b2 = phase2Edge[(s * 40320 + e) * 2 + pCP];
  const bound = b1 > b2 ? b1 : b2;
  for (let lim = bound; lim <= limit; lim++) {
    const out: number[] = [];
    if (dfs2(0, lim, -1, s, c, e, out)) return out;
    if (aborted) return null;
  }
  phase2Fail.set(key, limit);
  return null;
}

/**
 * Phase-1 depth-first search to an exact depth limit. At every G1 node
 * phase 2 is tried with whatever depth remains; the search never goes
 * deeper in phase 1 from a G1 node (the only moves that keep phase 1
 * solved are U/D turns, which phase 2 tries as its own first moves).
 * Returns true when the pass should stop (first-solution mode).
 */
function dfs1(
  depth: number, maxDepth: number, lastFace: number,
  flip: number, twist: number, slice: number, cornerPerm: number,
  out: number[],
): boolean {
  nodes++;
  if (nodes > nodeCap) {
    aborted = true;
    return false;
  }
  if (flip === 0 && twist === 0 && slice === 0) {
    if (depth >= passBestLen) return false;
    const limit2 = Math.min(totalLimit - depth, passBestLen - 1 - depth);
    if (limit2 < 0) return false;
    const ep = replayEp(out);
    const ud = permToIndexRange(ep, 0, 8);
    const sp = permToIndexRange(ep, 8, 4);
    const p2 = searchPhase2(sp, cornerPerm, ud, limit2);
    if (p2 !== null) {
      const total = depth + p2.length;
      if (total < passBestLen) {
        passBestLen = total;
        passBest = out.concat(p2);
      }
      return findFirst;
    }
    return false;
  }
  if (depth === maxDepth) return false;
  const b = Math.max(
    sliceTwist[slice * 2187 + twist],
    sliceFlip[slice * 2048 + flip],
    flipTwist[flip * 2187 + twist],
  );
  if (depth + b > maxDepth) return false;
  if (depth + b >= passBestLen) return false;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP_FACE[lastFace] && face < lastFace) continue;
    out.push(m);
    if (
      dfs1(
        depth + 1, maxDepth, face,
        flipMove[flip * 18 + m],
        twistMove[twist * 18 + m],
        sliceMove[slice * 18 + m],
        cornerPermMove[cornerPerm * 18 + m],
        out,
      )
    ) {
      return true;
    }
    out.pop();
    if (aborted) return false;
  }
  return false;
}

/** Table health, for testing: counts of unvisited entries and max depths. */
export function tableStats(): { name: string; size: number; unvisited: number; maxDepth: number }[] {
  const stats = (name: string, t: Int8Array) => {
    let unvisited = 0;
    let maxDepth = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] < 0) unvisited++;
      else if (t[i] > maxDepth) maxDepth = t[i];
    }
    return { name, size: t.length, unvisited, maxDepth };
  };
  return [
    stats('sliceTwist', sliceTwist),
    stats('sliceFlip', sliceFlip),
    stats('flipTwist', flipTwist),
    stats('phase2Corner', phase2Corner),
    stats('phase2Edge', phase2Edge),
  ];
}

// ---------- top level ----------

// Pass budgets (node caps are the only wall-clock control: the search is
// deterministic, so the same input always costs the same nodes).
const GUARANTEE_D1_CAP = 12;
const GUARANTEE_NODE_CAP = 5_000_000;
const IMPROVE_D1_CAP = 14;
const IMPROVE_NODE_CAP = 30_000_000;
const RELAXED_D1_CAP = 14;
const RELAXED_NODE_CAP = 10_000_000;

export interface SolveResult {
  moves: number[] | null;
  guaranteeLen: number;
  nodes: number;
}

export function solveFacelets(facelets: string): SolveResult {
  const state = fromFacelets(facelets);
  if (state === null) return { moves: null, guaranteeLen: 0, nodes: 0 };

  let flip = 0;
  for (let i = 0; i < 11; i++) flip |= state.eo[i] << i;
  let twist = 0;
  let mult = 1;
  for (let i = 0; i < 7; i++) {
    twist += state.co[i] * mult;
    mult *= 3;
  }
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (state.ep[i] >= 8) pos.push(i);
  const slice = slicePositionsToIndex(pos);
  const cornerPerm = permToIndexRange(state.cp, 0, 8);
  startEp = state.ep.slice();

  phase2Fail = new Map<number, number>();
  let totalNodes = 0;

  const p1bound = Math.max(
    sliceTwist[slice * 2187 + twist],
    sliceFlip[slice * 2048 + flip],
    flipTwist[flip * 2187 + twist],
  );

  const runPass = (opts: {
    totalLimit: number;
    d1Cap: number;
    cap: number;
    first: boolean;
    start: number[] | null;
  }): number[] | null => {
    nodes = 0;
    aborted = false;
    nodeCap = opts.cap;
    totalLimit = opts.totalLimit;
    findFirst = opts.first;
    passBest = opts.start !== null ? opts.start.slice() : null;
    passBestLen = opts.start !== null ? opts.start.length : Infinity;
    for (let d1 = p1bound; d1 <= opts.d1Cap; d1++) {
      const out: number[] = [];
      if (dfs1(0, d1, -1, flip, twist, slice, cornerPerm, out)) {
        if (findFirst) break;
      }
      if (aborted) break;
    }
    totalNodes += nodes;
    return passBest;
  };

  // Guarantee pass: first solution of at most 22 moves.
  let best = runPass({
    totalLimit: 22,
    d1Cap: GUARANTEE_D1_CAP,
    cap: GUARANTEE_NODE_CAP,
    first: true,
    start: null,
  });
  const guaranteeLen = best !== null ? best.length : 0;

  // Improvement pass, only when the guarantee is 19 moves or longer:
  // shorter than the guarantee and at most 20 moves.
  if (best !== null && best.length >= 19) {
    const improved = runPass({
      totalLimit: Math.min(20, best.length - 1),
      d1Cap: IMPROVE_D1_CAP,
      cap: IMPROVE_NODE_CAP,
      first: false,
      start: best,
    });
    if (improved !== null) best = improved;
  }

  // Relaxed pass if nothing was found at all.
  if (best === null) {
    best = runPass({
      totalLimit: 26,
      d1Cap: RELAXED_D1_CAP,
      cap: RELAXED_NODE_CAP,
      first: true,
      start: null,
    });
  }

  return { moves: best, guaranteeLen, nodes: totalNodes };
}
