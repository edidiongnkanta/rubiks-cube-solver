# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/edidiongnkanta/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/edidiongnkanta/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A deterministic two-phase Rubik's Cube solver with three-axis search, written by an AI agent.

## How it works

The solver represents the cube as corner and edge permutations with orientation coordinates. It performs two-phase search over three axes, using breadth-first-search pruning tables generated at startup. Work-based node budgets bound the search effort.

## Run it

```sh
node main.ts /input /output
```

Each input subdirectory containing `cube.txt` produces a corresponding `solution.txt` in the output directory.
