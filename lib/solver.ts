import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  applySequence,
  assertValidCube,
  cubeFromFacelets,
  cubeToFacelets,
  getCornerPerm,
  getFlip,
  getSlice,
  getSlicePerm,
  getTwist,
  getUDEdgePerm,
  inverseMoveSequence,
  isSolved,
  MOVE_TOKENS,
  rotateFace90,
  rotateFacelets90,
  setCornerPerm,
  setSlicePerm,
  setUDEdgePerm,
  SOLVED_CUBE,
  sliceMove,
  twistMove,
  flipMove,
  type Face,
  type Move,
  type Cube,
} from "./cube.ts";

const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16] as const;
const OPPOSITE_FACE = [3, 4, 5, 0, 1, 2] as const;
const MAX_PHASE1_DEPTH = 12;
const MAX_TOTAL_LENGTH = 24;
const MAX_PHASE2_DEPTH = 14;
// 30M total: each axis is capped at 10M; reserve 750K for inverse search (2.5% of the total).
const TWO_PHASE_NODE_BUDGET = 30_000_000;
const AXIS_NODE_BUDGET = 10_000_000;
const INVERSE_NODE_BUDGET = 750_000;
const SLICE_GOAL = getSlice(SOLVED_CUBE);
const COORDINATE_SIZE = {
  twist: 2187,
  flip: 2048,
  slice: 495,
  cornerPerm: 40320,
  slicePerm: 24,
  udEdgePerm: 40320,
} as const;

function buildCoordinateMoves(
  size: number,
  moves: readonly number[],
  setter: (cube: Cube, coordinate: number) => Cube,
  getter: (cube: Cube) => number,
): Uint8Array[] | Uint16Array[] {
  const tables = Array.from({ length: size }, () =>
    size <= 256 ? new Uint8Array(moves.length) : new Uint16Array(moves.length));
  for (let coordinate = 0; coordinate < size; coordinate++) {
    const state = setter({
      cp: [...SOLVED_CUBE.cp],
      co: [...SOLVED_CUBE.co],
      ep: [...SOLVED_CUBE.ep],
      eo: [...SOLVED_CUBE.eo],
    }, coordinate);
    for (let move = 0; move < moves.length; move++) {
      const after = applySequence(state, [MOVE_TOKENS[moves[move]]]);
      tables[coordinate][move] = getter(after);
    }
  }
  return tables;
}

function buildPruningTable(
  firstMoves: readonly ArrayLike<number>[],
  secondMoves: readonly ArrayLike<number>[],
  firstSize: number,
  secondSize: number,
  firstGoal: number,
  secondGoal: number,
): Uint8Array {
  const total = firstSize * secondSize;
  const distances = new Uint8Array(total);
  distances.fill(255);
  const queue = new Int32Array(total);
  const start = firstGoal * secondSize + secondGoal;
  distances[start] = 0;
  queue[0] = start;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const index = queue[head++];
    const first = Math.floor(index / secondSize);
    const second = index - first * secondSize;
    const nextDistance = distances[index] + 1;
    for (let move = 0; move < firstMoves[first].length; move++) {
      const next = firstMoves[first][move] * secondSize + secondMoves[second][move];
      if (distances[next] === 255) {
        distances[next] = nextDistance;
        queue[tail++] = next;
      }
    }
  }
  if (tail !== total) throw new Error(`Pruning table reached ${tail} of ${total} coordinate pairs`);
  return distances;
}

const phase2CornerMove = buildCoordinateMoves(
  COORDINATE_SIZE.cornerPerm, PHASE2_MOVES, setCornerPerm, getCornerPerm,
) as Uint16Array[];
const phase2SlicePermMove = buildCoordinateMoves(
  COORDINATE_SIZE.slicePerm, PHASE2_MOVES, setSlicePerm, getSlicePerm,
) as Uint8Array[];
const phase2UDEdgeMove = buildCoordinateMoves(
  COORDINATE_SIZE.udEdgePerm, PHASE2_MOVES, setUDEdgePerm, getUDEdgePerm,
) as Uint16Array[];

export const phase1TwistSlicePrune = buildPruningTable(
  twistMove, sliceMove, COORDINATE_SIZE.twist, COORDINATE_SIZE.slice, 0, SLICE_GOAL,
);
export const phase1FlipSlicePrune = buildPruningTable(
  flipMove, sliceMove, COORDINATE_SIZE.flip, COORDINATE_SIZE.slice, 0, SLICE_GOAL,
);
const phase2CornerSlicePrune = buildPruningTable(
  phase2CornerMove, phase2SlicePermMove,
  COORDINATE_SIZE.cornerPerm, COORDINATE_SIZE.slicePerm, 0, 0,
);
const phase2UDEdgeSlicePrune = buildPruningTable(
  phase2UDEdgeMove, phase2SlicePermMove,
  COORDINATE_SIZE.udEdgePerm, COORDINATE_SIZE.slicePerm, 0, 0,
);

export let lastSolveNodeCount = 0;
export let lastSolveStageNodeCounts = { ud: 0, rl: 0, fb: 0, inverse: 0 };

export function formatSolution(moves: readonly number[]): string {
  return moves.map((move) => {
    if (!Number.isInteger(move) || move < 0 || move >= MOVE_TOKENS.length) {
      throw new RangeError(`Move index must be 0..${MOVE_TOKENS.length - 1}`);
    }
    return MOVE_TOKENS[move];
  }).join(" ");
}

function inverseCube(cube: Cube): Cube {
  const inverse: Cube = {
    cp: Array(8), co: Array(8), ep: Array(12), eo: Array(12),
  };
  for (let position = 0; position < 8; position++) {
    const piece = cube.cp[position];
    inverse.cp[piece] = position;
    inverse.co[piece] = (3 - cube.co[position]) % 3;
  }
  for (let position = 0; position < 12; position++) {
    const piece = cube.ep[position];
    inverse.ep[piece] = position;
    inverse.eo[piece] = (2 - cube.eo[position]) % 2;
  }
  return inverse;
}

function searchOrientation(
  start: Cube,
  nodeBudget: number,
  exclusiveLengthBound: number,
  stopAfterFirst = false,
): {
  solution?: number[];
  nodes: number;
} {
  let nodes = 0;
  let exhausted = false;
  let best: number[] | undefined;
  const path: number[] = [];
  const phase2Path: number[] = [];

  const phase2Search = (cube: Cube, phase1Length: number): void => {
    phase2Path.length = 0;
    const cornerStart = getCornerPerm(cube);
    const sliceStart = getSlicePerm(cube);
    const edgeStart = getUDEdgePerm(cube);
    const maxDepth = Math.min(MAX_PHASE2_DEPTH, exclusiveLengthBound - phase1Length - 1);
    const heuristic = (corner: number, slice: number, edges: number): number =>
      Math.max(
        phase2CornerSlicePrune[corner * COORDINATE_SIZE.slicePerm + slice],
        phase2UDEdgeSlicePrune[edges * COORDINATE_SIZE.slicePerm + slice],
      );
    const initialDepth = heuristic(cornerStart, sliceStart, edgeStart);

    const visit = (
      depthLeft: number,
      corner: number,
      slice: number,
      edges: number,
      previousFace: number,
    ): boolean => {
      if (nodes >= nodeBudget) {
        exhausted = true;
        return false;
      }
      nodes++;
      if (heuristic(corner, slice, edges) > depthLeft) return false;
      if (depthLeft === 0) return corner === 0 && slice === 0 && edges === 0;
      for (let move = 0; move < PHASE2_MOVES.length; move++) {
        const moveIndex = PHASE2_MOVES[move];
        const face = Math.floor(moveIndex / 3);
        if (face === previousFace || (OPPOSITE_FACE[previousFace] === face && face < previousFace)) continue;
        phase2Path.push(moveIndex);
        if (visit(
          depthLeft - 1,
          phase2CornerMove[corner][move],
          phase2SlicePermMove[slice][move],
          phase2UDEdgeMove[edges][move],
          face,
        )) return true;
        phase2Path.pop();
        if (exhausted) return false;
      }
      return false;
    };

    for (let depth = initialDepth; depth <= maxDepth; depth++) {
      if (visit(depth, cornerStart, sliceStart, edgeStart, -1)) {
        best = [...path, ...phase2Path];
        return;
      }
      if (exhausted) return;
    }
  };

  const phase1Visit = (
    depthLeft: number,
    twist: number,
    flip: number,
    slice: number,
    previousFace: number,
  ): void => {
    if (nodes >= nodeBudget) {
      exhausted = true;
      return;
    }
    nodes++;
    const indexTwist = twist * COORDINATE_SIZE.slice + slice;
    const indexFlip = flip * COORDINATE_SIZE.slice + slice;
    if (Math.max(phase1TwistSlicePrune[indexTwist], phase1FlipSlicePrune[indexFlip]) > depthLeft) return;
    if (twist === 0 && flip === 0 && slice === SLICE_GOAL) {
      const phase1Cube = applySequence(start, path.map((index) => MOVE_TOKENS[index]));
      phase2Search(phase1Cube, path.length);
      if (stopAfterFirst && best) return;
      return;
    }
    if (depthLeft === 0) {
      return;
    }
    for (let move = 0; move < MOVE_TOKENS.length; move++) {
      const face = Math.floor(move / 3);
      if (face === previousFace || (OPPOSITE_FACE[previousFace] === face && face < previousFace)) continue;
      path.push(move);
      phase1Visit(
        depthLeft - 1,
        twistMove[twist][move],
        flipMove[flip][move],
        sliceMove[slice][move],
        face,
      );
      path.pop();
      if (exhausted) return;
      if (stopAfterFirst && best) return;
      if (best && best.length < exclusiveLengthBound) {
        exclusiveLengthBound = Math.min(exclusiveLengthBound, best.length);
      }
    }
  };

  const startTwist = getTwist(start);
  const startFlip = getFlip(start);
  const startSlice = getSlice(start);
  const initialDepth = Math.max(
    phase1TwistSlicePrune[startTwist * COORDINATE_SIZE.slice + startSlice],
    phase1FlipSlicePrune[startFlip * COORDINATE_SIZE.slice + startSlice],
  );
  for (let depth = initialDepth; depth <= MAX_PHASE1_DEPTH; depth++) {
    phase1Visit(depth, startTwist, startFlip, startSlice, -1);
    if (exhausted) break;
    if (stopAfterFirst && best) break;
    if (best) exclusiveLengthBound = Math.min(exclusiveLengthBound, best.length);
  }
  return { solution: best, nodes };
}

export function solve(cube: Cube): number[] {
  assertValidCube(cube);
  lastSolveNodeCount = 0;
  lastSolveStageNodeCounts = { ud: 0, rl: 0, fb: 0, inverse: 0 };
  if (isSolved(cube)) return [];

  const verifies = (start: Cube, moves: readonly number[]): boolean => {
    const replayed = applySequence(start, moves.map((move) => MOVE_TOKENS[move]));
    return isSolved(replayed) && cubeToFacelets(replayed) === cubeToFacelets(SOLVED_CUBE);
  };
  const orientations: readonly { stage: "ud" | "rl" | "fb"; axis: "R" | "F" | null }[] = [
    { stage: "ud", axis: null },
    { stage: "rl", axis: "F" },
    { stage: "fb", axis: "R" },
  ];
  let solution: number[] | undefined;

  for (const { stage, axis } of orientations) {
    const nodesUsed = Object.values(lastSolveStageNodeCounts)
      .reduce((sum, nodes) => sum + nodes, 0);
    const axisBudget = Math.min(
      AXIS_NODE_BUDGET,
      Math.max(0, TWO_PHASE_NODE_BUDGET - nodesUsed - INVERSE_NODE_BUDGET),
    );
    const orientedCube = axis === null
      ? cube
      : cubeFromFacelets(rotateFacelets90(cubeToFacelets(cube), axis));
    const result = searchOrientation(
      orientedCube,
      axisBudget,
      solution?.length ?? MAX_TOTAL_LENGTH + 1,
      false,
    );
    lastSolveStageNodeCounts[stage] = result.nodes;
    if (!result.solution) continue;

    const candidate = axis === null
      ? result.solution
      : result.solution.map((move) => {
        const rotatedFace = MOVE_TOKENS[move][0] as Face;
        const originalFace = (["U", "R", "F", "D", "L", "B"] as const)
          .find((face) => rotateFace90(face, axis) === rotatedFace);
        if (!originalFace) throw new Error(`Could not map rotated face ${rotatedFace} to original orientation`);
        const mappedMove = `${originalFace}${MOVE_TOKENS[move].slice(1)}` as Move;
        const mappedIndex = MOVE_TOKENS.indexOf(mappedMove);
        if (mappedIndex < 0) throw new Error(`Could not map rotated move ${MOVE_TOKENS[move]}`);
        return mappedIndex;
      });
    if (!verifies(cube, candidate)) {
      throw new Error(`Two-phase ${stage} search produced a sequence that does not solve the input cube`);
    }
    if (!solution || candidate.length < solution.length) solution = candidate;
  }

  const inverseResult = searchOrientation(
    inverseCube(cube),
    Math.min(
      INVERSE_NODE_BUDGET,
      Math.max(0, TWO_PHASE_NODE_BUDGET - Object.values(lastSolveStageNodeCounts)
        .reduce((sum, nodes) => sum + nodes, 0)),
    ),
    solution?.length ?? MAX_TOTAL_LENGTH + 1,
    false,
  );
  lastSolveStageNodeCounts.inverse = inverseResult.nodes;
  if (inverseResult.solution) {
    const candidate = inverseMoveSequence(inverseResult.solution.map((move) => MOVE_TOKENS[move]))
      .map((token) => MOVE_TOKENS.indexOf(token));
    if (!verifies(cube, candidate)) {
      throw new Error("Inverse two-phase search produced a sequence that does not solve the input cube");
    }
    if (!solution || candidate.length < solution.length) solution = candidate;
  }

  lastSolveNodeCount = Object.values(lastSolveStageNodeCounts).reduce((sum, nodes) => sum + nodes, 0);
  if (!solution) {
    throw new Error(`No solution found within ${lastSolveNodeCount} two-phase search nodes`);
  }
  if (!verifies(cube, solution)) {
    throw new Error("Solver produced a sequence that does not solve the input cube");
  }
  return solution;
}

async function findCubeFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await findCubeFiles(path));
    else if (entry.isFile() && entry.name === "cube.txt") found.push(path);
  }
  return found.sort();
}

async function selfTest(): Promise<void> {
  const inputDirectory = resolve(process.argv[2] ?? "/tmp/kitref/practice/input");
  const files = await findCubeFiles(inputDirectory);
  if (files.length !== 10) throw new Error(`Expected 10 practice cubes, found ${files.length}`);
  console.log("Pruning tables generated at module initialization (a few seconds).");
  let totalNodes = 0;
  const solvedFacelets = cubeToFacelets(SOLVED_CUBE);
  for (const file of files) {
    const input = (await readFile(file, "utf8")).trim();
    const cube = cubeFromFacelets(input);
    const solution = solve(cube);
    const replayed = applySequence(cube, solution.map((move) => MOVE_TOKENS[move]));
    if (!isSolved(replayed)) throw new Error(`Replay verification failed for ${basename(dirname(file))}`);
    if (cubeToFacelets(replayed) !== solvedFacelets) {
      throw new Error(`Facelet verification failed for ${basename(dirname(file))}`);
    }
    totalNodes += lastSolveNodeCount;
    console.log(
      `${basename(dirname(file))}: final ${solution.length} moves; ` +
      `nodes=${lastSolveNodeCount} (UD=${lastSolveStageNodeCounts.ud}, ` +
      `RL=${lastSolveStageNodeCounts.rl}, FB=${lastSolveStageNodeCounts.fb}, ` +
      `inverse=${lastSolveStageNodeCounts.inverse}; ` +
      `${totalNodes} cumulative)`,
    );
  }
  console.log("PASS");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await selfTest();
}
