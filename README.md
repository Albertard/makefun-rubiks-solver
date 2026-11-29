# Rubik's Cube Solver — make.fun entry

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A two-phase (Kociemba) Rubik's cube solver written from the algorithm itself,
for the [rubiks-cube-solver-01-run-20261129](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
bounty ($175, 50 paid places).

## How it works

`main.ts` reads one scrambled cube per instance from `/input/<id>/cube.txt`
(54-letter facelet string, faces U R F D L B) and writes the solution to
`/output/<id>/solution.txt` — a whitespace-separated move string in the
half-turn metric (U, U2, U', R, … B').

`solver.mjs` is a from-scratch implementation of Kociemba's two-phase
algorithm:

- **Cubie model** — corners (permutation + orientation) and edges
  (permutation + orientation) with the six face turns as move tables.
- **Coordinates** — twist (3^7), flip (2^11), slice (C(12,4)) for phase 1;
  corner permutation (8!), UD-edge permutation (8!) and slice permutation
  (4!) for phase 2. All move tables are built from the cube model at
  startup.
- **Pruning** — combined pair tables built by BFS: `(flip, slice)` and
  `(twist, slice)` bound phase 1; `(edge-perm, slice-perm)` and
  `(corner-perm, slice-perm)` bound phase 2. Pair tables are far tighter
  than single-coordinate tables, which is what makes the search fast.
- **Search** — phase 1 is iterated by depth (0, 1, 2, …); at every phase-1
  solution phase 2 runs as its own iterative deepening, inside the moves
  left. Only strictly shorter solutions replace the best, so the search
  keeps improving while nodes remain. A phase-1 path ending in a G1 move
  is skipped (that move belongs in phase 2).
- **Deterministic** — the search is bounded by a fixed node budget per
  cube (25,000,000 nodes). No clock is ever read, nothing is random, so
  two executions on the same set produce byte-identical output, as the
  rules require.

## Results on the practice set

| cube | scramble | par | this solver | house baseline |
|------|----------|-----|-------------|----------------|
| i001 | 16 | 14 | **16** | 21 |
| i002 | 17 | 15 | **20** | 21 |
| i003 | 16 | 14 | **20** | 21 |
| i004 | 16 | 14 | 21 | 21 |
| i005 | 18 | 16 | **19** | 21 |
| i006 | 16 | 14 | **20** | 21 |
| i007 | 16 | 14 | **20** | 21 |
| i008 | 17 | 15 | **19** | 21 |
| i009 | 18 | 16 | **20** | 21 |
| i010 | 17 | 15 | **20** | 21 |

Total **6,622.0** points vs the house baseline's **5,931.4** (+690.6).
All 10 solutions verified with the kit's official checker. Two runs of the
entry on the practice set produce byte-identical output, in ~12–15 s wall
for the whole set (limit: 60 s).

## Run it

```sh
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Node 22, standard library only, no network, no dependencies.

## License

MIT — see [LICENSE](LICENSE).
