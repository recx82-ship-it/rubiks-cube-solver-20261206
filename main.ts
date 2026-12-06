// main.ts — entry point.
//
// Reads /input/<id>/cube.txt for every instance in the set, solves each
// cube with the two-phase solver, verifies the solution by replaying it
// on the parsed cube, and writes /output/<id>/solution.txt (moves
// separated by spaces). An instance that cannot be solved gets an empty
// solution, which is the stated format and scores nothing for it.
//
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the directories for
// local runs, exactly as the kit's starter does; the grader uses
// /input and /output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyMoves, fromFacelets, isSolved, moveName } from './cube.ts';
import { solveFacelets } from './solver.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(I).sort()) {
  let out = '';
  try {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const state = fromFacelets(text);
    if (state !== null) {
      const res = solveFacelets(text);
      if (res.moves !== null) {
        const check = fromFacelets(text);
        if (check !== null) {
          applyMoves(check, res.moves);
          if (isSolved(check)) out = res.moves.map(moveName).join(' ');
        }
      }
    }
  } catch {
    out = '';
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), out + '\n');
}
