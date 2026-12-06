// cube.ts — cubie model of the 3x3x3 cube.
//
// A cube is kept as corner permutation / orientation (cp, co) and edge
// permutation / orientation (ep, eo). Positions and cubies are numbered:
//
//   corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB
//   edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB,
//            8 FR, 9 FL, 10 BL, 11 BR
//
// The facelet string is Kociemba's order: faces U, R, F, D, L, B, nine
// facelets each, read row by row as the face is seen from outside with U
// up for R, F, L and B, F at the bottom of U's picture and F at the top
// of D's. The solved cube is U*9 R*9 F*9 D*9 L*9 B*9.
//
// A move is numbered face * 3 + power, faces in U, R, F, D, L, B order,
// power 0 = clockwise quarter turn, 1 = half turn, 2 = counter-clockwise
// quarter turn. Each move counts one in the half-turn metric.

export const FACES = 'URFDLB';

// The six clockwise quarter turns, as cubie permutations and orientation
// deltas. For a move m: the cubie now at position `to` came from position
// m.cp[to] (corners) / m.ep[to] (edges), and its orientation changes by
// m.co[to] / m.eo[to].
export interface BasicMove {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export const BASIC: BasicMove[] = [
  // U
  {
    cp: [3, 0, 1, 2, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // R
  {
    cp: [4, 1, 2, 0, 7, 5, 6, 3],
    co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // F
  {
    cp: [1, 5, 2, 3, 0, 4, 6, 7],
    co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
    eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  // D
  {
    cp: [0, 1, 2, 3, 5, 6, 7, 4],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // L
  {
    cp: [0, 2, 6, 3, 4, 1, 5, 7],
    co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // B
  {
    cp: [0, 1, 3, 7, 4, 5, 2, 6],
    co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
    eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
];

// Facelet indices (0-based) of each cubie's stickers, in the order the
// cubie's colours are listed in CORNER_COLOR / EDGE_COLOR below.
const faceletIndex = (face: string, n: number): number =>
  9 * FACES.indexOf(face) + n - 1;

const CORNER_FACELET: number[][] = [
  [faceletIndex('U', 9), faceletIndex('R', 1), faceletIndex('F', 3)],
  [faceletIndex('U', 7), faceletIndex('F', 1), faceletIndex('L', 3)],
  [faceletIndex('U', 1), faceletIndex('L', 1), faceletIndex('B', 3)],
  [faceletIndex('U', 3), faceletIndex('B', 1), faceletIndex('R', 3)],
  [faceletIndex('D', 3), faceletIndex('F', 9), faceletIndex('R', 7)],
  [faceletIndex('D', 1), faceletIndex('L', 9), faceletIndex('F', 7)],
  [faceletIndex('D', 7), faceletIndex('B', 9), faceletIndex('L', 7)],
  [faceletIndex('D', 9), faceletIndex('R', 9), faceletIndex('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [faceletIndex('U', 6), faceletIndex('R', 2)],
  [faceletIndex('U', 8), faceletIndex('F', 2)],
  [faceletIndex('U', 4), faceletIndex('L', 2)],
  [faceletIndex('U', 2), faceletIndex('B', 2)],
  [faceletIndex('D', 6), faceletIndex('R', 8)],
  [faceletIndex('D', 2), faceletIndex('F', 8)],
  [faceletIndex('D', 4), faceletIndex('L', 8)],
  [faceletIndex('D', 8), faceletIndex('B', 8)],
  [faceletIndex('F', 6), faceletIndex('R', 4)],
  [faceletIndex('F', 4), faceletIndex('L', 6)],
  [faceletIndex('B', 6), faceletIndex('L', 4)],
  [faceletIndex('B', 4), faceletIndex('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = [
  'UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB',
  'FR', 'FL', 'BL', 'BR',
];

export interface CubieState {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export function solvedState(): CubieState {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** Apply one quarter-turn of the given face (0..5) to the state, in place. */
export function applyQuarter(state: CubieState, face: number): void {
  const m = BASIC[face];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = state.cp[from];
    co[to] = (state.co[from] + m.co[to]) % 3;
  }
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = state.ep[from];
    eo[to] = (state.eo[from] + m.eo[to]) % 2;
  }
  state.cp = cp;
  state.co = co;
  state.ep = ep;
  state.eo = eo;
}

/** Apply move number m (face * 3 + power) to the state, in place. */
export function applyMove(state: CubieState, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyQuarter(state, face);
}

/** Apply a list of move numbers to the state, in place. */
export function applyMoves(state: CubieState, moves: number[]): void {
  for (const m of moves) applyMove(state, m);
}

export function isSolved(state: CubieState): boolean {
  for (let i = 0; i < 8; i++) {
    if (state.cp[i] !== i || state.co[i] !== 0) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (state.ep[i] !== i || state.eo[i] !== 0) return false;
  }
  return true;
}

/** The facelet string of a cubie state. */
export function toFacelets(state: CubieState): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + state.co[i]) % 3]] = CORNER_COLOR[state.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + state.eo[i]) % 2]] = EDGE_COLOR[state.ep[i]][n];
    }
  }
  return out.join('');
}

/**
 * Parse a 54-letter facelet string into a cubie state, or null when the
 * string names no reachable cube. A corner is found by its U/D sticker
 * (orientation = which of its three facelets carries U or D); an edge by
 * its two stickers in either order (orientation 1 when flipped).
 */
export function fromFacelets(s: string): CubieState | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) {
    if (s[9 * i + 4] !== FACES[i]) return null;
  }
  const c = solvedState();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (
      ori < 3 &&
      s[CORNER_FACELET[i][ori]] !== 'U' &&
      s[CORNER_FACELET[i][ori]] !== 'D'
    ) {
      ori++;
    }
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) =>
        cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

/** The name of move number m: U, U2, U', R, ... */
export function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

/** Parse a whitespace-separated move string into move numbers, or null. */
export function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

/** The inverse of move number m (quarter <-> counter-quarter, half stays). */
export function inverseMove(m: number): number {
  const p = m % 3;
  if (p === 1) return m;
  return m - p + (p === 0 ? 2 : 0);
}
