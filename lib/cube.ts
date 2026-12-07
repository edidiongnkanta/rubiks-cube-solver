import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export type Face = "U" | "R" | "F" | "D" | "L" | "B";
export type Move = Face | `${Face}2` | `${Face}'`;

const CORNER_FACELETS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
] as const;
const EDGE_FACELETS = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
] as const;

const CORNER_COLORS = CORNER_FACELETS.map((stickers) => stickers.map((i) => "URFDLB"[Math.floor(i / 9)]));
const EDGE_COLORS = EDGE_FACELETS.map((stickers) => stickers.map((i) => "URFDLB"[Math.floor(i / 9)]));

const QUARTER_TURNS: Record<Face, Cube> = {
  U: {
    cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: Array(12).fill(0),
  },
  R: {
    cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: Array(12).fill(0),
  },
  F: {
    cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  D: {
    cp: [0, 1, 2, 3, 5, 6, 7, 4], co: Array(8).fill(0),
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: Array(12).fill(0),
  },
  L: {
    cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: Array(12).fill(0),
  },
  B: {
    cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
};

const cloneCube = (cube: Cube): Cube => ({
  cp: [...cube.cp], co: [...cube.co], ep: [...cube.ep], eo: [...cube.eo],
});

export const SOLVED_CUBE: Cube = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: Array(8).fill(0),
  ep: Array.from({ length: 12 }, (_, i) => i),
  eo: Array(12).fill(0),
};

export function parseMove(token: string): Move {
  if (/^[URFDLB](?:2|')?$/.test(token)) return token as Move;
  throw new Error(`Invalid move token: ${token}`);
}

export function parseMoves(text: string): Move[] {
  return text.trim() === "" ? [] : text.trim().split(/\s+/).map(parseMove);
}

export function formatMove(move: Move): string {
  return parseMove(move);
}

export function formatMoves(moves: readonly Move[]): string {
  return moves.map(formatMove).join(" ");
}

export const MOVE_TOKENS: readonly Move[] = (["U", "R", "F", "D", "L", "B"] as const)
  .flatMap((face) => [face, `${face}2`, `${face}'`] as Move[]);

function multiply(first: Cube, second: Cube): Cube {
  const result = cloneCube(first);
  for (let i = 0; i < 8; i++) {
    result.cp[i] = first.cp[second.cp[i]];
    result.co[i] = (first.co[second.cp[i]] + second.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    result.ep[i] = first.ep[second.ep[i]];
    result.eo[i] = (first.eo[second.ep[i]] + second.eo[i]) % 2;
  }
  return result;
}

export function compose(first: Cube, second: Cube): Cube {
  return multiply(first, second);
}

const MOVE_CUBES = new Map<Move, Cube>();
for (const face of ["U", "R", "F", "D", "L", "B"] as const) {
  const quarter = QUARTER_TURNS[face];
  const half = multiply(quarter, quarter);
  const inverse = multiply(half, quarter);
  MOVE_CUBES.set(face, quarter);
  MOVE_CUBES.set(`${face}2`, half);
  MOVE_CUBES.set(`${face}'`, inverse);
}

export function applyMove(cube: Cube, move: Move): Cube {
  return multiply(cube, MOVE_CUBES.get(parseMove(move))!);
}

export function inverseMoveSequence(moves: readonly Move[]): Move[] {
  return [...moves].reverse().map((move) => {
    const token = parseMove(move);
    if (token.endsWith("2")) return token;
    return (token.endsWith("'") ? token[0] : `${token[0]}'`) as Move;
  });
}

export function applySequence(cube: Cube, moves: readonly Move[]): Cube {
  return moves.reduce((state, move) => applyMove(state, move), cloneCube(cube));
}

function permutationParity(permutation: readonly number[]): number {
  let parity = 0;
  for (let i = 0; i < permutation.length; i++) {
    for (let j = i + 1; j < permutation.length; j++) {
      if (permutation[i] > permutation[j]) parity ^= 1;
    }
  }
  return parity;
}

export function assertValidCube(cube: Cube): void {
  const validatePermutation = (values: number[], size: number, label: string) => {
    if (values.length !== size || new Set(values).size !== size ||
        values.some((value) => !Number.isInteger(value) || value < 0 || value >= size)) {
      throw new Error(`Invalid ${label} permutation`);
    }
  };
  validatePermutation(cube.cp, 8, "corner");
  validatePermutation(cube.ep, 12, "edge");
  if (cube.co.length !== 8 || cube.co.some((value) => !Number.isInteger(value) || value < 0 || value > 2) ||
      cube.co.reduce((sum, value) => sum + value, 0) % 3 !== 0) {
    throw new Error("Invalid corner orientation");
  }
  if (cube.eo.length !== 12 || cube.eo.some((value) => !Number.isInteger(value) || value < 0 || value > 1) ||
      cube.eo.reduce((sum, value) => sum + value, 0) % 2 !== 0) {
    throw new Error("Invalid edge orientation");
  }
  if (permutationParity(cube.cp) !== permutationParity(cube.ep)) {
    throw new Error("Corner and edge permutation parity mismatch");
  }
}

export function cubeFromFacelets(facelets: string): Cube {
  if (facelets.length !== 54) throw new Error(`Expected 54 facelets, got ${facelets.length}`);
  const faceNames = "URFDLB";
  for (let face = 0; face < 6; face++) {
    if (facelets[face * 9 + 4] !== faceNames[face]) {
      throw new Error(`Invalid center at face ${faceNames[face]}`);
    }
  }
  const counts = new Map([...faceNames].map((face) => [face, 0]));
  for (const sticker of facelets) {
    if (!counts.has(sticker)) throw new Error(`Invalid facelet color: ${sticker}`);
    counts.set(sticker, counts.get(sticker)! + 1);
  }
  for (const face of faceNames) {
    if (counts.get(face) !== 9) throw new Error(`Expected nine ${face} facelets`);
  }

  const cube: Cube = { cp: Array(8).fill(-1), co: Array(8).fill(0), ep: Array(12).fill(-1), eo: Array(12).fill(0) };
  for (let position = 0; position < 8; position++) {
    let orientation = 0;
    while (orientation < 3 && !"UD".includes(facelets[CORNER_FACELETS[position][orientation]])) {
      orientation++;
    }
    if (orientation === 3) throw new Error(`Corner ${position} has no U/D facelet`);
    const first = facelets[CORNER_FACELETS[position][(orientation + 1) % 3]];
    const second = facelets[CORNER_FACELETS[position][(orientation + 2) % 3]];
    const piece = CORNER_COLORS.findIndex((colors) =>
      colors[0] === facelets[CORNER_FACELETS[position][orientation]] && colors[1] === first && colors[2] === second);
    if (piece < 0) throw new Error(`Invalid corner colors at position ${position}`);
    cube.cp[position] = piece;
    cube.co[position] = orientation % 3;
  }
  for (let position = 0; position < 12; position++) {
    const first = facelets[EDGE_FACELETS[position][0]];
    const second = facelets[EDGE_FACELETS[position][1]];
    let piece = EDGE_COLORS.findIndex((colors) => colors[0] === first && colors[1] === second);
    if (piece >= 0) {
      cube.ep[position] = piece;
      cube.eo[position] = 0;
      continue;
    }
    piece = EDGE_COLORS.findIndex((colors) => colors[0] === second && colors[1] === first);
    if (piece < 0) throw new Error(`Invalid edge colors at position ${position}`);
    cube.ep[position] = piece;
    cube.eo[position] = 1;
  }
  assertValidCube(cube);
  return cube;
}

export function cubeToFacelets(cube: Cube): string {
  assertValidCube(cube);
  const facelets = Array(54).fill("?");
  for (let face = 0; face < 6; face++) facelets[face * 9 + 4] = "URFDLB"[face];
  for (let position = 0; position < 8; position++) {
    const piece = cube.cp[position];
    for (let sticker = 0; sticker < 3; sticker++) {
      facelets[CORNER_FACELETS[position][(sticker + cube.co[position]) % 3]] = CORNER_COLORS[piece][sticker];
    }
  }
  for (let position = 0; position < 12; position++) {
    const piece = cube.ep[position];
    for (let sticker = 0; sticker < 2; sticker++) {
      facelets[EDGE_FACELETS[position][(sticker + cube.eo[position]) % 2]] = EDGE_COLORS[piece][sticker];
    }
  }
  if (facelets.includes("?")) throw new Error("Facelet conversion left an empty sticker");
  return facelets.join("");
}

type Vector = readonly [number, number, number];

const FACE_LAYOUT: Record<Face, { normal: Vector; right: Vector; down: Vector }> = {
  U: { normal: [0, 1, 0], right: [1, 0, 0], down: [0, 0, 1] },
  R: { normal: [1, 0, 0], right: [0, 0, -1], down: [0, -1, 0] },
  F: { normal: [0, 0, 1], right: [1, 0, 0], down: [0, -1, 0] },
  D: { normal: [0, -1, 0], right: [1, 0, 0], down: [0, 0, -1] },
  L: { normal: [-1, 0, 0], right: [0, 0, 1], down: [0, -1, 0] },
  B: { normal: [0, 0, -1], right: [-1, 0, 0], down: [0, -1, 0] },
};

function rotateVector(vector: Vector, axis: "R" | "F"): Vector {
  const [x, y, z] = vector;
  return axis === "R" ? [x, -z, y] : [y, -x, z];
}

function faceForNormal(normal: Vector): Face {
  const face = (Object.keys(FACE_LAYOUT) as Face[]).find((candidate) =>
    FACE_LAYOUT[candidate].normal.every((component, i) => component === normal[i]));
  if (!face) throw new Error("Rotation produced an invalid face normal");
  return face;
}

export function rotateFace90(face: Face, axis: "R" | "F"): Face {
  if (axis !== "R" && axis !== "F") throw new Error(`Invalid rotation axis: ${axis}`);
  const layout = FACE_LAYOUT[face];
  if (!layout) throw new Error(`Invalid face: ${face}`);
  return faceForNormal(rotateVector(layout.normal, axis));
}

export function rotateFacelets90(facelets: string, axis: "R" | "F"): string {
  if (facelets.length !== 54 || [...facelets].some((face) => !("URFDLB".includes(face)))) {
    throw new Error("Expected 54 facelets using only URFDLB");
  }
  if (axis !== "R" && axis !== "F") throw new Error(`Invalid rotation axis: ${axis}`);

  const rotated = Array<string>(54);
  for (let index = 0; index < 54; index++) {
    const sourceFace = "URFDLB"[Math.floor(index / 9)] as Face;
    const sourceLayout = FACE_LAYOUT[sourceFace];
    const withinFace = index % 9;
    const row = Math.floor(withinFace / 3);
    const column = withinFace % 3;
    const position: Vector = [
      sourceLayout.normal[0] + (column - 1) * sourceLayout.right[0] + (row - 1) * sourceLayout.down[0],
      sourceLayout.normal[1] + (column - 1) * sourceLayout.right[1] + (row - 1) * sourceLayout.down[1],
      sourceLayout.normal[2] + (column - 1) * sourceLayout.right[2] + (row - 1) * sourceLayout.down[2],
    ];
    const destinationPosition = rotateVector(position, axis);
    const destinationFace = faceForNormal(rotateVector(sourceLayout.normal, axis));
    const destinationLayout = FACE_LAYOUT[destinationFace];
    const relative: Vector = [
      destinationPosition[0] - destinationLayout.normal[0],
      destinationPosition[1] - destinationLayout.normal[1],
      destinationPosition[2] - destinationLayout.normal[2],
    ];
    const destinationColumn = relative[0] * destinationLayout.right[0] +
      relative[1] * destinationLayout.right[1] + relative[2] * destinationLayout.right[2] + 1;
    const destinationRow = relative[0] * destinationLayout.down[0] +
      relative[1] * destinationLayout.down[1] + relative[2] * destinationLayout.down[2] + 1;
    const destinationIndex = "URFDLB".indexOf(destinationFace) * 9 + destinationRow * 3 + destinationColumn;
    const colorFace = facelets[index] as Face;
    rotated[destinationIndex] = rotateFace90(colorFace, axis);
  }
  return rotated.join("");
}

export function isSolved(cube: Cube): boolean {
  return cube.cp.length === 8 && cube.co.length === 8 && cube.ep.length === 12 && cube.eo.length === 12 &&
    cube.cp.every((piece, i) => piece === i) &&
    cube.co.every((orientation) => orientation === 0) &&
    cube.ep.every((piece, i) => piece === i) &&
    cube.eo.every((orientation) => orientation === 0);
}

export function getTwist(cube: Cube): number {
  let coordinate = 0;
  for (let i = 0; i < 7; i++) coordinate = coordinate * 3 + cube.co[i];
  return coordinate;
}

export function setTwist(cube: Cube, coordinate: number): Cube {
  if (!Number.isInteger(coordinate) || coordinate < 0 || coordinate >= 2187) throw new RangeError("Twist coordinate must be 0..2186");
  let remaining = coordinate;
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    cube.co[i] = remaining % 3;
    sum += cube.co[i];
    remaining = Math.floor(remaining / 3);
  }
  cube.co[7] = (3 - sum % 3) % 3;
  return cube;
}

export function getFlip(cube: Cube): number {
  let coordinate = 0;
  for (let i = 0; i < 11; i++) coordinate = coordinate * 2 + cube.eo[i];
  return coordinate;
}

export function setFlip(cube: Cube, coordinate: number): Cube {
  if (!Number.isInteger(coordinate) || coordinate < 0 || coordinate >= 2048) throw new RangeError("Flip coordinate must be 0..2047");
  let remaining = coordinate;
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    cube.eo[i] = remaining % 2;
    sum += cube.eo[i];
    remaining = Math.floor(remaining / 2);
  }
  cube.eo[11] = sum % 2;
  return cube;
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let i = 1; i <= k; i++) result = result * (n - k + i) / i;
  return result;
}

function unrankSlice(coordinate: number): number[] {
  if (!Number.isInteger(coordinate) || coordinate < 0 || coordinate >= 495) throw new RangeError("Slice coordinate must be 0..494");
  let rank = coordinate;
  const positions = Array<number>(4);
  let max = 11;
  for (let k = 4; k >= 1; k--) {
    let value = max;
    while (value >= k && choose(value, k) > rank) value--;
    positions[k - 1] = 11 - value;
    rank -= choose(value, k);
    max = value - 1;
  }
  if (rank !== 0) {
    throw new Error("Could not decode slice coordinate");
  }
  return positions;
}

export function getSlice(cube: Cube): number {
  const positions: number[] = [];
  for (let position = 0; position < 12; position++) if (cube.ep[position] >= 8) positions.push(position);
  if (positions.length !== 4) throw new Error("Cube does not contain four UD-slice edges");
  let coordinate = 0;
  for (let i = 1; i <= 4; i++) {
    coordinate += choose(11 - positions[4 - i], i);
  }
  return coordinate;
}

export function setSlice(cube: Cube, coordinate: number): Cube {
  const positions = unrankSlice(coordinate);
  const slicePosition = new Set(positions);
  let slicePiece = 8;
  let otherPiece = 0;
  for (let position = 0; position < 12; position++) {
    cube.ep[position] = slicePosition.has(position) ? slicePiece++ : otherPiece++;
  }
  return cube;
}

function rankPermutation(permutation: readonly number[]): number {
  let rank = 0;
  for (let i = 0; i < permutation.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < permutation.length; j++) {
      if (permutation[j] < permutation[i]) smaller++;
    }
    rank = rank * (permutation.length - i) + smaller;
  }
  return rank;
}

function unrankPermutation(coordinate: number, size: number, label: string): number[] {
  const factorial = (value: number): number => {
    let result = 1;
    for (let i = 2; i <= value; i++) result *= i;
    return result;
  };
  if (!Number.isInteger(coordinate) || coordinate < 0 || coordinate >= factorial(size)) {
    throw new RangeError(`${label} coordinate must be 0..${factorial(size) - 1}`);
  }
  let remaining = coordinate;
  const available = Array.from({ length: size }, (_, i) => i);
  const permutation = Array<number>(size);
  for (let i = 0; i < size; i++) {
    const unit = factorial(size - i - 1);
    const index = Math.floor(remaining / unit);
    remaining %= unit;
    permutation[i] = available.splice(index, 1)[0];
  }
  return permutation;
}

export function getCornerPerm(cube: Cube): number {
  return rankPermutation(cube.cp);
}

export function setCornerPerm(cube: Cube, coordinate: number): Cube {
  cube.cp = unrankPermutation(coordinate, 8, "Corner permutation");
  return cube;
}

export function getSlicePerm(cube: Cube): number {
  const pieces: number[] = [];
  for (let position = 0; position < 12; position++) {
    if (cube.ep[position] >= 8) pieces.push(cube.ep[position] - 8);
  }
  if (pieces.length !== 4) throw new Error("Cube does not contain four UD-slice edges");
  return rankPermutation(pieces);
}

export function setSlicePerm(cube: Cube, coordinate: number): Cube {
  const positions: number[] = [];
  for (let position = 0; position < 12; position++) {
    if (cube.ep[position] >= 8) positions.push(position);
  }
  if (positions.length !== 4) throw new Error("Cube does not contain four UD-slice edges");
  const permutation = unrankPermutation(coordinate, 4, "Slice permutation");
  for (let i = 0; i < 4; i++) cube.ep[positions[i]] = permutation[i] + 8;
  return cube;
}

export function getUDEdgePerm(cube: Cube): number {
  const pieces: number[] = [];
  for (let position = 0; position < 12; position++) {
    if (cube.ep[position] < 8) pieces.push(cube.ep[position]);
  }
  if (pieces.length !== 8) throw new Error("Cube does not contain eight non-slice edges");
  return rankPermutation(pieces);
}

export function setUDEdgePerm(cube: Cube, coordinate: number): Cube {
  const positions: number[] = [];
  for (let position = 0; position < 12; position++) {
    if (cube.ep[position] < 8) positions.push(position);
  }
  if (positions.length !== 8) throw new Error("Cube does not contain eight non-slice edges");
  const permutation = unrankPermutation(coordinate, 8, "UD-edge permutation");
  for (let i = 0; i < 8; i++) cube.ep[positions[i]] = permutation[i];
  return cube;
}

function buildCoordinateMoveTable(
  size: number,
  setter: (cube: Cube, coordinate: number) => Cube,
  getter: (cube: Cube) => number,
): Uint16Array[] {
  const table = Array.from({ length: size }, () => new Uint16Array(MOVE_TOKENS.length));
  for (let coordinate = 0; coordinate < size; coordinate++) {
    const state = setter(cloneCube(SOLVED_CUBE), coordinate);
    for (let move = 0; move < MOVE_TOKENS.length; move++) {
      table[coordinate][move] = getter(applyMove(state, MOVE_TOKENS[move]));
    }
  }
  return table;
}

export const twistMove = buildCoordinateMoveTable(2187, setTwist, getTwist);
export const flipMove = buildCoordinateMoveTable(2048, setFlip, getFlip);
export const sliceMove = buildCoordinateMoveTable(495, setSlice, getSlice);
export const cornerPermMove = buildCoordinateMoveTable(40320, setCornerPerm, getCornerPerm);

function buildEdgePermutationSlotMoves(): { ud: Uint8Array; slice: Uint8Array } {
  const ud = new Uint8Array(495 * MOVE_TOKENS.length * 8);
  const slice = new Uint8Array(495 * MOVE_TOKENS.length * 4);
  const slicePositions: number[][] = [];
  for (let coordinate = 0; coordinate < 495; coordinate++) {
    const state = setSlice(cloneCube(SOLVED_CUBE), coordinate);
    slicePositions.push(state.ep.flatMap((piece, position) => piece >= 8 ? [position] : []));
  }
  for (let move = 0; move < MOVE_TOKENS.length; move++) {
    const edgeMove = MOVE_CUBES.get(MOVE_TOKENS[move])!.ep;
    const destination = Array<number>(12);
    for (let position = 0; position < 12; position++) destination[edgeMove[position]] = position;
    for (let coordinate = 0; coordinate < 495; coordinate++) {
      const currentSlicePositions = slicePositions[coordinate];
      const nextSlicePositions = slicePositions[sliceMove[coordinate][move]];
      const currentUdPositions = Array.from({ length: 12 }, (_, position) => position)
        .filter((position) => !currentSlicePositions.includes(position));
      const nextUdPositions = Array.from({ length: 12 }, (_, position) => position)
        .filter((position) => !nextSlicePositions.includes(position));
      const base = (coordinate * MOVE_TOKENS.length + move);
      for (let slot = 0; slot < 8; slot++) {
        const nextSlot = nextUdPositions.indexOf(destination[currentUdPositions[slot]]);
        if (nextSlot < 0) throw new Error("Move did not preserve the UD-edge group");
        ud[base * 8 + slot] = nextSlot;
      }
      for (let slot = 0; slot < 4; slot++) {
        const nextSlot = nextSlicePositions.indexOf(destination[currentSlicePositions[slot]]);
        if (nextSlot < 0) throw new Error("Move did not preserve the slice-edge group");
        slice[base * 4 + slot] = nextSlot;
      }
    }
  }
  return { ud, slice };
}

const edgePermutationSlotMoves = buildEdgePermutationSlotMoves();
export const udEdgePermSlotMove = edgePermutationSlotMoves.ud;
export const slicePermSlotMove = edgePermutationSlotMoves.slice;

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
  let failed = false;
  try {
    for (const move of MOVE_TOKENS) assertValidCube(applyMove(SOLVED_CUBE, move));
    console.log("PASS single-move cube validity");
  } catch (error) {
    console.log(`FAIL single-move cube validity: ${error instanceof Error ? error.message : String(error)}`);
    failed = true;
  }
  const scramble = parseMoves("R U F2 L' D B2");
  if (isSolved(applySequence(SOLVED_CUBE, [...scramble, ...inverseMoveSequence(scramble)]))) {
    console.log("PASS scramble/inverse");
  } else {
    console.log("FAIL scramble/inverse");
    failed = true;
  }
  try {
    for (const coordinate of [0, 1, 42, 40319]) {
      if (getCornerPerm(setCornerPerm(cloneCube(SOLVED_CUBE), coordinate)) !== coordinate) {
        throw new Error("corner permutation coordinate round-trip mismatch");
      }
      if (getUDEdgePerm(setUDEdgePerm(cloneCube(SOLVED_CUBE), coordinate)) !== coordinate) {
        throw new Error("UD-edge permutation coordinate round-trip mismatch");
      }
    }
    for (const coordinate of [0, 1, 11, 23]) {
      if (getSlicePerm(setSlicePerm(cloneCube(SOLVED_CUBE), coordinate)) !== coordinate) {
        throw new Error("slice permutation coordinate round-trip mismatch");
      }
    }
    console.log("PASS permutation coordinate round-trips");
  } catch (error) {
    console.log(`FAIL permutation coordinate round-trips: ${error instanceof Error ? error.message : String(error)}`);
    failed = true;
  }
  const practiceInput = resolve(process.argv[2] ?? join(
    "/tmp/kitref/practice/input",
  ));
  let files: string[];
  try {
    files = await findCubeFiles(practiceInput);
  } catch (error) {
    console.log(`FAIL practice input: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return;
  }
  if (files.length !== 10) {
    console.log(`FAIL expected 10 practice cubes, found ${files.length}`);
    failed = true;
  }
  for (const file of files) {
    try {
      const input = (await readFile(file, "utf8")).trim();
      const cube = cubeFromFacelets(input);
      const roundTrip = cubeToFacelets(cube);
      if (roundTrip !== input) throw new Error("facelet round-trip mismatch");
      console.log(`PASS facelet round-trip ${basename(dirname(file))}`);
    } catch (error) {
      console.log(`FAIL facelet round-trip ${basename(dirname(file))}: ${error instanceof Error ? error.message : String(error)}`);
      failed = true;
    }
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await selfTest();
}
