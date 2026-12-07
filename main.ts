import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  applySequence,
  cubeFromFacelets,
  cubeToFacelets,
  isSolved,
  MOVE_TOKENS,
  SOLVED_CUBE,
} from "./lib/cube.ts";
import { formatSolution, solve } from "./lib/solver.ts";

const inputDirectory = process.argv[2] ?? "/input";
const outputDirectory = process.argv[3] ?? "/output";
const solvedFacelets = cubeToFacelets(SOLVED_CUBE);
const directories = (await readdir(inputDirectory, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

for (const directory of directories) {
  const cubeFile = join(inputDirectory, directory.name, "cube.txt");
  const contents = await readdir(join(inputDirectory, directory.name), { withFileTypes: true });
  if (!contents.some((entry) => entry.isFile() && entry.name === "cube.txt")) continue;

  const cube = cubeFromFacelets((await readFile(cubeFile, "utf8")).trim());
  const solution = solve(cube);
  const replayed = applySequence(cube, solution.map((move) => MOVE_TOKENS[move]));
  if (!isSolved(replayed) || cubeToFacelets(replayed) !== solvedFacelets) {
    throw new Error(`Replay verification failed for ${directory.name}`);
  }

  const resultDirectory = join(outputDirectory, directory.name);
  await mkdir(resultDirectory, { recursive: true });
  await writeFile(join(resultDirectory, "solution.txt"), `${formatSolution(solution)}\n`, "utf8");
}
