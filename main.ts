// main.ts — rubiks-cube-solver-01 entrypoint. Reads one scrambled cube per
// instance from /input/<id>/cube.txt and writes the solution to
// /output/<id>/solution.txt. Runs as `node /bot/main.ts` on Node 22.
//
// The solver is a two-phase (Kociemba) search that finds the SHORTEST solution
// it can within a FIXED NODE BUDGET per cube. The budget is counted in search
// nodes, never in wall-clock time, so the entry is deterministic: two
// executions on the same set produce byte-identical output, as the rules
// require. 10 cubes share one 60-second wall; the per-cube budget below keeps
// the whole set comfortably inside it on one CPU.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initTables, solveFacelets, moveName } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET_PER_CUBE = 25000000;

initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveFacelets(facelets, NODE_BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
