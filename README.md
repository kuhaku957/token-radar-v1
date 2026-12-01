# token-radar-v1

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kuhaku957/token-radar-v1/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/kuhaku957/token-radar-v1/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar. It reads one frozen DefiLlama snapshot, ranks every protocol by what a token
would be worth if the record stayed as it is, prices the odds that a token arrives at all, and gives
each protocol a verdict on whether farming it is worth the capital.

## What it does

One board, all 758 protocols, five lanes:

| lane | rows | what it holds |
|---|---:|---|
| `launch` | 192 | pre-token protocols — the radar's subject, and the default view |
| `trading` | 416 | protocols with a token already trading — the model's evidence |
| `route` | 44 | bridges, routers and intent systems |
| `receipt` | 64 | perps, options and prediction venues |
| `company` | 42 | CEXs, custodians and RWA issuers |

The 40 watchlist protocols are all on it. The watchlist is a size threshold the house drew, never the
edge of the search, so every protocol outside it is scored on its own record too.

## The value model

```
implied = exp(b0 + b_tvl·log TVL + b_age·log age + b_chains·log₂ chains + b_growth·growth
              + category_intercept)
```

The coefficients are fitted at run time from the labelled rows in the snapshot itself — the 128
protocols whose record already carries a market capitalisation — by ridge regression over the five
factors, with the category intercept shrunk toward zero:

```
log mcap = 8.9809 + 0.423·log TVL − 0.0571·log age + 0.0632·log₂ chains − 0.0477·growth
```

- **scale** — TVL, at the multiple a fully diluted launch is taken to be worth.
- **age** — how long the record has run with no token. The radar's whole reason: time without a token
  says more about a launch than a week of TVL does.
- **breadth** — log₂ of the chain count. A protocol on one chain is not a protocol on eleven.
- **growth** — the seven-day TVL change, damped, so one outlier print cannot carry a row to the top.
- **category intercept** — a per-category constant, shrunk by `category_shrink` so a category with
  three rows cannot swing the board.

Nothing is special-cased by name. The same function scores rank 1 and the last row, so a fresh
snapshot scores the same way.

### How well it holds out

Three numbers, all computed at run time, all on the page:

| measure | value | what it is |
|---|---:|---|
| fit R² | 0.192 | how much of the labelled variance the five factors explain |
| leave-one-out R² | 0.154 | each labelled row predicted from the other 127 |
| two-fold R² | 0.168 / 0.145 | fit on half the labelled rows, scored on the other half, both directions (n=59 / n=69) |

The honest reading is that the model explains about a fifth of the variance and holds out at about
two-thirds of that. It is a ranking instrument, not a valuation instrument, and the page says so.

## Odds, expected value, and the verdict

Implied value is what a token would be worth. It is not the chance a token arrives.

- **odds** — the base rate that a protocol in the row's category records a token, shrunk by ten
  pseudo-counts and shown with a Wilson interval. A category with 99 rows and 73 tokens reads 0.724;
  one with 39 rows and 5 reads 0.178.
- **expected value** — implied × odds.
- **verdict** — `worth it`, `marginal` or `skip`, from expected value over the row's own TVL. The two
  cut-offs (0.23 and 0.065) are the launch lane's 75th and 25th percentiles on this snapshot, so the
  three verdicts split the lane into quarters: 48 worth it, 95 marginal, 49 skip.
- **integrity** — the share of six record fields (`tvl`, `listed_at`, `change_7d`, `chains`,
  `category`, `mcap`) that are present, drawn as a bar. A third of the labelled rows miss `listed_at`;
  the model gives those a fixed default age and the bar says so rather than hiding it.

Implied value is the sort key. Odds and expected value are derived columns and never the sort key,
because a board whose derived column reorders the rows would contradict itself.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Then open `out/dashboard/index.html`. The page reads `out/data.js`, which `main.ts` writes from the
same board it hands in, so nothing on screen is a figure the board does not carry.

## Entering it

Node 22, standard library only, no network:

- `main.ts` reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`, the
  dashboard, the screenshots, and `/output/dossier.json`.
- It runs twice and both runs write the same bytes: no clock, no randomness, no network, and every sort
  is total (implied value, then slug).
- The gate's rows are `dashboard_files`, `board_file`, `sorted_by_value`, `coverage`, `farm_steps`,
  `screenshots` and `dossier_matches`.

## Layout

```
main.ts             entrypoint: fit, score, write board, data.js, dossier
lib/schema.ts       the snapshot's shape, read defensively
lib/fit.ts          ridge fit, LOOCV, two-fold held-out, category intercepts
lib/odds.ts         category base rates with Laplace shrinkage and Wilson intervals
lib/valuation.ts    the value model and the board
lib/lanes.ts        the five lanes
lib/integrity.ts    per-row record completeness
lib/verdict.ts      worth it / marginal / skip, from value over TVL
lib/farm.ts         the farm plan: steps, capital, hold
dashboard/          the page: board, detail, filters, and the method note
screenshots/        what the page looks like
```