# token-radar-v1

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kuhaku957/token-radar-v1/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/kuhaku957/token-radar-v1/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar: it reads one frozen DefiLlama snapshot, scores every protocol whose record shows
no token yet, ranks them by what a token would be worth if that record stayed as it is, and gives each
one the steps to farm it — with what those steps cost and how long they take.

## What it does

The board covers all 40 protocols the snapshot's watchlist names and then looks past the floor: the
watchlist is a size threshold the house drew, never the edge of the search. Every row outside it is a
protocol the watchlist rule left out but whose own figures still make it a launch candidate.

The value model is one product of five factors, each read off the snapshot's own fields:

```
implied = TVL × 0.85 × category_prior × momentum × breadth × patience × scarcity
```

- **scale** — TVL at the multiple a fully diluted launch is taken to be worth.
- **category_prior** — an ordinal prior per category kind: a lending market and a perp venue carry a
  token's worth differently from a bridge or a risk curator.
- **momentum** — the seven-day TVL change, clamped to ±50/100% and weighted a third, so one outlier
  print cannot carry a row to the top.
- **breadth** — a log of the protocol's chain count: a protocol on one chain is not a protocol on eleven.
- **patience** — how long the record has run with no token, climbing to three years. This is the radar's
  whole reason: time without a token says more about a launch than a week of TVL does.
- **scarcity** — how many of the protocol's category peers still record no token, capped. A category
  whose launch wave has not arrived gives each of its members the option value of being early in it.

No protocol name is special-cased anywhere. The same function scores rank 1 and the last row, so a
fresh snapshot scores the same way, and the page shows every factor beside the number it produced.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Then open `out/dashboard/index.html` in a browser. The page reads `out/data.js`, which `main.ts` writes
from the same board it hands in, so nothing on screen is a figure the board does not carry.

## Entering it

The program is Node 22, standard library only, and runs in a container with no network:

- `main.ts` reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`, the dashboard,
  the screenshots, and `/output/dossier.json`.
- It runs twice and both runs write the same bytes: no clock, no randomness, no network, and every sort
  is total (implied value, then slug).
- The gate's seven rows are `dashboard_files`, `board_file`, `sorted_by_value`, `coverage`, `farm_steps`,
  `screenshots` and `dossier_matches`.
