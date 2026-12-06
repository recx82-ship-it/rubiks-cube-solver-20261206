# Strategy — two-phase Kociemba solver

## Idea

Every cube is solved in two phases, following Kociemba's two-phase
algorithm:

- **Phase 1** reaches the subgroup G1 — all corners and edges oriented,
  and all four slice edges sitting in the slice — using any of the 18
  face turns.
- **Phase 2** solves the cube from inside G1 using only U, U2, U', D,
  D2, D', R2, L2, F2, B2, which never leave G1.

Phase 1 is searched by iterative deepening on its depth, from its
pruning lower bound up to a cap (12 in the guarantee pass, 14 in the
improvement pass). At every phase-1-solved node, phase 2 is tried with
whatever depth remains. The search never goes deeper in phase 1 from a
phase-1-solved node: the only moves that keep phase 1 solved are U/D
turns, and phase 2 already tries those as its own first moves, so
nothing is lost.

## Coordinates and tables

The cube is tracked with six coordinates:

- `flip` (2048): edge orientation of the first 11 edges.
- `twist` (2187): corner orientation of the first 7 corners.
- `slice` (495): which 4 of the 12 edge slots hold slice edges, counted
  from the far end so the solved cube is index 0.
- `cornerPerm` (40320): permutation of the 8 corners.
- `udEdgePerm` (40320): permutation of the 8 U/D edges (only defined
  inside G1).
- `slicePerm` (24): permutation of the 4 slice edges (only defined
  inside G1).

Move tables for every coordinate are built at runtime from the six
quarter turns, by decoding each coordinate value to a representative
cubie state, applying the move, and re-encoding. The half-turn and
counter-quarter columns follow by composing the quarter-turn column
with itself.

Pruning tables are exact breadth-first depths on projected state
spaces, built at runtime in about a second and a half:

- `sliceTwist` (495 x 2187), `sliceFlip` (495 x 2048): depth to solve
  the slice positions plus the twist / flip, ignoring the other
  coordinate.
- `flipTwist` (2048 x 2187): depth to solve flip and twist together,
  ignoring the slice. This is the strongest phase-1 bound and is what
  keeps the search fast.
- `sliceURFtoDLFParity` and `sliceURtoDFParity` (24 x 40320 x 2 each):
  phase-2 depth to solve the slice permutation plus the corner
  permutation (respectively the U/D edge permutation), with the
  permutation parity. The parity is forced by the cube-group rule that
  corner parity equals edge parity, so only half of each table is
  reachable.

All five tables are exact breadth-first depths, so the bounds are
admissible and the search stays complete.

## Two passes per cube

1. **Guarantee pass**: first solution of at most 22 moves, 5M-node cap,
   phase-1 depth at most 12. Phase-1 depth 12 always suffices to reach
   G1, so this pass almost always lands.
2. **Improvement pass** (only when the guarantee is 19 moves or
   longer): look for a solution shorter than the guarantee and at most
   20 moves, 30M nodes per cube, phase-1 depth at most 14. A longer
   phase 1 can pair with a much shorter phase 2, which is how most 19s
   and 20s are found.

If the guarantee pass ever finds nothing, a relaxed pass (at most 26
moves, 10M nodes) runs instead: a long valid solution still scores, an
unanswered instance scores nothing.

Failed phase-2 searches are memoised per cube by their G1 state and the
largest limit they failed at, so the same state is never re-searched at
the same or a smaller limit across phase-1 depths or passes.

## Determinism

Node budgets only — no clock reads, no randomness, no environment
input. The same input always produces the same output bytes, so the two
grading runs agree. Every returned solution is replayed on the parsed
cube and checked solved before it is written out.

## Performance notes

The phase-1 search does not maintain the edge permutation
incrementally: applying and undoing a 12-element permutation on every
search edge cost more than rebuilding it, so at a G1 node the edge
permutation is rebuilt by replaying the short phase-1 move list from
the scrambled cube, and the phase-2 coordinates are read off it. That
change alone cut the search to about a third of its previous time.

About 10 MB of pruning tables, peak memory well under the 512 MB limit.
A set of 10 cubes takes roughly 18 seconds wall on one core, inside
the 60-second budget. Node caps are deliberately kept at 30M per cube
in the improvement pass: raising them further buys almost nothing and
risks the wall on a slower grading container.
