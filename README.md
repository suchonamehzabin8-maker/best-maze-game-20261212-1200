# Lanternwick Labyrinth

[![make.fun competition](https://make.fun/badge/best-maze-game-20261212-1200.svg?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)](https://make.fun/c/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/suchonamehzabin8-maker/best-maze-game-20261212-1200/rank.svg?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)](https://make.fun/c/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/suchonamehzabin8-maker/best-maze-game-20261212-1200/reward.svg?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)](https://make.fun/c/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

A timed hedge-maze at dusk. You are **Wren**, keeper of the last lantern, crossing four
seeded garden labyrinths. Gather each garden's **brass keys**, dodge the patrolling
**wardens** and thorn patches, and slip through the glowing **Moon Gate** — the marked
way out. Every run is **timed and step-counted**, and the parchment map in the corner
**fills in only where your lantern has actually been**, so exploration itself is scored.

![Mid-run: lantern light, keys, timer, steps and the filling map](screenshots/1-cover.jpg)

## How to play

- **Move:** `WASD` / arrow keys, `Shift` to hurry — or **click any stone path** and Wren pathfinds there.
- **Goal:** collect all brass keys (the golden compass points to the nearest one, then to the gate), then reach the Moon Gate.
- **Wardens** patrol and chase when they see your light. Caught = back to the entrance, +5 seconds, one heart lost; three catches put the lantern out.
- **Gems** shave 2 seconds off the clock; **thorn patches** add 3.
- **Map:** `M` opens the full parchment map. Only explored ground is inked — watch it fill as you go.
- `P`/`Esc` pause · `R` restart garden · `N` sound on/off · `1`–`4` pick an unlocked garden on the title screen.
- Beat **par** for 3 stars. Best times and unlocked gardens persist in `localStorage`.

## The four gardens

| Garden | Size | Keys | Wardens | Par |
|---|---|---|---|---|
| The Dusk Garden | 15×11 | 3 | 2 | 1:15 |
| Firefly Hollow | 19×13 | 3 | 3 | 1:50 |
| The Moonlit Deep | 23×15 | 4 | 4 | 2:30 |
| Thornwick Crown | 27×17 | 4 | 5 | 3:20 |

Every garden is procedurally generated from a seed (recursive backtracker, braided for
escape loops), with the gate at the farthest room and keys spread to distant corners —
no two runs of a garden are the same maze.

## Built with

Plain static files, no build step, no network requests: `game/index.html` plus three ES
modules (`src/main.js` game + rendering, `src/maze.js` generation/pathfinding,
`src/audio.js` synthesized WebAudio pad and effects). All art is drawn on Canvas 2D —
hedges with dusk roses, lantern glow, fog of war, fireflies, particles.

Run it locally:

```sh
node serve.ts        # then open http://localhost:8080
```

Screenshot scenes are deterministic: `?shot=play|start|map|end&seed=7` (see `shots.json`).

## Entry plumbing

`main.ts` (Node 22, standard library only) copies `game/` and `screenshots/` to the
output directory and writes `dossier.json` via the vendored `vendor/makefun-game.ts`:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

MIT licensed — see `LICENSE`.
