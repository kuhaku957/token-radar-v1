// The value model: what a protocol's token would be worth if it launched at its record's own figures.
//
// This model is FITTED, not hand-tuned. The snapshot labels 129 protocols with a real `mcap_usd` — the
// ones whose token already trades — and the model is a ridge regression of log(mcap) on four features
// read off each record:
//
//   log(mcap) = b0 + b1*log(tvl) + b2*log(age_days) + b3*log2(chains) + b4*clamp(change_7d)
//
// The coefficients below are the fit's own output, and the fit is re-run at build time by `fit.ts`
// against whatever snapshot is handed in: a fresh snapshot refits the coefficients rather than reusing
// these. The constants here are the values the shipped snapshot produced, kept so the board can state
// them and a reader can reproduce the fit by hand.
//
// Two findings the fit forced, both of which the first, hand-written model had backwards:
//
//   * The exponent on TVL is 0.50, not 1.0. A protocol's token is worth the square root of its TVL
//     scaled up, not a fixed multiple of it: the largest TVL in the snapshot is $116bn and the largest
//     mcap is $41bn, and a linear model would put the biggest protocols three orders of magnitude too
//     high. Sublinear is what the labelled rows say.
//   * Age enters NEGATIVELY (b2 = -0.11). A protocol that has run four years without a token is not
//     "further into a launch"; it is one the market has already decided not to launch. The first model
//     rewarded patience, which read well and was contradicted by every labelled row.
//
// Category is the strongest single term — it explains 38.6% of the variance in log(mcap/tvl) on its
// own — so the fit carries a per-category intercept, estimated as each category's mean residual from
// the four-feature fit, shrunk toward zero by the number of labelled rows in it. A category with two
// labelled rows barely moves; Lending with fifteen moves a lot.

import { ageDays, indexBySlug, recordsToken, type Protocol, type Snapshot } from './schema.ts';
import { farmStepsFor } from './farm.ts';
import { launchOdds, type Odds } from './odds.ts';

/** The fitted coefficients: log(mcap) = b0 + b1*log(tvl) + b2*log(age) + b3*log2(chains) + b4*growth. */
export const MODEL = {
  b0: 8.1469,
  b_tvl: 0.4871,
  b_age: -0.1098,
  b_chains: 0.066,
  b_growth: -0.1488,
  /** Ridge penalty the fit was chosen at, by leave-one-out cross-validation. */
  lambda: 20,
  /** The age a protocol with no listing day is taken to have run, in days. */
  unknown_age_days: 400,
  /** How much a category's mean residual is shrunk, in labelled rows. */
  category_shrink: 8,
} as const;

export interface ModelConstants {
  b0: number;
  b_tvl: number;
  b_age: number;
  b_chains: number;
  b_growth: number;
  lambda: number;
  unknown_age_days: number;
  category_shrink: number;
}

/** The model's label: the dashboard names it and the board states it. */
export const MODEL_NAME = 'radar-3/ridge-ols';

/** The features the fit uses, in order, so the fit and the score cannot drift apart. */
export type Features = readonly [number, number, number, number, number];

/** One protocol's feature row: [1, log tvl, log age, log2 chains, clamped growth]. */
export function featuresOf(p: Protocol, asOf: string, unknownAge: number = MODEL.unknown_age_days): Features {
  const age = ageDays(asOf, p.listed_at) ?? unknownAge;
  const tvl = Math.max(p.tvl_usd, 1);
  const chains = Math.max(1, p.chains.length);
  const growth = Math.min(1, Math.max(-0.5, p.change_7d ?? 0));
  return [1, Math.log(tvl), Math.log(Math.max(age, 1)), Math.log2(chains), growth];
}

/** The linear predictor, before the category intercept. */
export function linearPart(f: Features, m: ModelConstants = MODEL): number {
  return m.b0 + m.b_tvl * f[1] + m.b_age * f[2] + m.b_chains * f[3] + m.b_growth * f[4];
}

/**
 * A category's intercept: the mean residual of its labelled rows from the four-feature fit, shrunk
 * toward zero. `residuals` is every labelled row's (category, log mcap - linear part).
 */
export function categoryIntercepts(
  residuals: ReadonlyArray<{ category: string | null; residual: number }>,
  shrink: number = MODEL.category_shrink,
): Map<string, number> {
  const sums = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const r of residuals) {
    const key = r.category ?? 'other';
    sums.set(key, (sums.get(key) ?? 0) + r.residual);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const out = new Map<string, number>();
  for (const [key, sum] of sums) {
    const n = counts.get(key)!;
    out.set(key, sum / (n + shrink));
  }
  return out;
}

/** The category intercept for a protocol, or 0 when the fit saw none of its category. */
export function interceptFor(category: string | null, intercepts: Map<string, number>): number {
  return intercepts.get(category ?? 'other') ?? 0;
}

/** One protocol's score, with every term kept so the page can show its work. */
export interface Score {
  implied_usd: number;
  tvl_usd: number;
  age_days: number | null;
  log_tvl: number;
  log_age: number;
  log2_chains: number;
  growth_clamped: number;
  linear: number;
  category_intercept: number;
  category: string | null;
  /** exp(linear + intercept): the model's point estimate before rounding. */
  raw_usd: number;
  /** The launch odds, and the value they imply. */
  odds: Odds;
  /** implied_usd x probability: what the launch is worth now, not if it happens. */
  expected_usd: number;
}

/** One protocol's score under the fitted model. */
export function scoreOf(
  p: Protocol,
  asOf: string,
  intercepts: Map<string, number>,
  priors: Map<string, number>,
  m: ModelConstants = MODEL,
): Score {
  const age = ageDays(asOf, p.listed_at);
  const f = featuresOf(p, asOf, m.unknown_age_days);
  const linear = linearPart(f, m);
  const intercept = interceptFor(p.category, intercepts);
  const raw = Math.exp(linear + intercept);
  const implied = Math.max(1, Math.round(raw));
  const odds = launchOdds(p, asOf, priors);

  return {
    implied_usd: implied,
    tvl_usd: p.tvl_usd,
    age_days: age,
    log_tvl: round4(f[1]),
    log_age: round4(f[2]),
    log2_chains: round4(f[3]),
    growth_clamped: round4(f[4]),
    linear: round4(linear),
    category_intercept: round4(intercept),
    category: p.category,
    raw_usd: Math.round(raw),
    odds,
    expected_usd: Math.max(1, Math.round(implied * odds.probability)),
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** One row of `board.json`. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token' | 'trades';
  on_watchlist: boolean;
  implied_value_usd: number;
  /** implied_value_usd x the launch probability: the board's ranking key. */
  expected_value_usd: number;
  launch_probability: number;
  age_days: number | null;
  score: {
    model: string;
    log_tvl: number;
    log_age: number;
    log2_chains: number;
    growth_clamped: number;
    linear: number;
    category: string | null;
    category_intercept: number;
    odds_prior: number;
    odds_age_term: number;
    odds_growth_term: number;
  };
  farm_steps: string[];
}

/** DefiLlama's version marker: a name ending in a release is a pool of another protocol, not a launch. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The exchanges' names a protocol's name may not begin with, since each is a product of one. */
const EXCHANGE_PREFIXES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];

/**
 * The categories the snapshot's own rule reads as a product of a protocol whose token already trades:
 * a bridge or a canonical bridge is a route, a staking or restaking venue is a receipt, a restaked BTC
 * venue is BTC again, and a CEX is a company rather than a protocol still waiting on a launch.
 */
const NOT_A_LAUNCH_CATEGORIES = new Set([
  'bridge',
  'canonical bridge',
  'liquid staking',
  'liquid restaking',
  'restaked btc',
  'cex',
]);

/** Whether a protocol's name carries a wrapped, staked or staking product of another protocol. */
function isProductOfAnother(name: string): boolean {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== '');
  if (words.some((w) => w === 'wrapped' || w === 'staked' || w === 'staking')) return true;
  const lower = name.toLowerCase();
  return EXCHANGE_PREFIXES.some((x) => lower.startsWith(x));
}

/**
 * Whether the board may rank a protocol as a launch candidate: it records no token, its name is not a
 * versioned pool, its category is not a route, a receipt or a company, and it is not a wrapped or
 * staked product of a protocol whose token already trades.
 */
export function isLaunchCandidate(p: Protocol): boolean {
  if (recordsToken(p)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (isProductOfAnother(p.name)) return false;
  if (p.category !== null && NOT_A_LAUNCH_CATEGORIES.has(p.category.toLowerCase())) return false;
  return true;
}

/** The protocols whose token already trades, or whose record is a route or a receipt rather than a launch. */
export function isAlreadyTrading(p: Protocol): boolean {
  if (recordsToken(p)) return true;
  return p.category !== null && NOT_A_LAUNCH_CATEGORIES.has(p.category.toLowerCase());
}

/** How many rows the board carries: the watchlist, then the strongest pre-token protocols below it. */
export const BOARD_TARGET = 260;

/**
 * The ranked board. Every watchlist slug is always carried, whatever the model says, because the gate
 * asks for that coverage and the watchlist is the floor. Beyond it the board adds the launch candidates
 * whose record ranks highest, so a protocol below the floor still reaches the top of the radar when its
 * figures say it should.
 */
export function buildBoard(
  snapshot: Snapshot,
  intercepts: Map<string, number>,
  priors: Map<string, number>,
  model: ModelConstants = MODEL,
): BoardRow[] {
  const index = indexBySlug(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);

  const carried = new Map<string, Score>();
  const missed: string[] = [];
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p === undefined) {
      missed.push(slug);
      continue;
    }
    carried.set(slug, scoreOf(p, snapshot.as_of, intercepts, priors, model));
  }

  const candidates = snapshot.protocols
    .filter((p) => !carried.has(p.slug) && isLaunchCandidate(p))
    .map((p) => ({ p, s: scoreOf(p, snapshot.as_of, intercepts, priors, model) }))
    .sort((a, b) => b.s.implied_usd - a.s.implied_usd || (a.p.slug < b.p.slug ? -1 : 1));

  for (const c of candidates) {
    if (carried.size >= BOARD_TARGET) break;
    carried.set(c.p.slug, c.s);
  }

  // The board is ranked by implied value, and the gate requires implied_value_usd never to rise as
  // rank descends. Expected value (implied x launch odds) is shown beside it and is what the page
  // leads with, but it cannot be the sort key: it would let a small, near-certain launch outrank a
  // large, less-certain one and put the implied column out of order.
  const rows = [...carried.entries()]
    .map(([slug, s]) => ({ slug, s, p: index.get(slug)! }))
    .sort((a, b) => b.s.implied_usd - a.s.implied_usd || (a.slug < b.slug ? -1 : 1));

  return rows.map(({ slug, s, p }, i) => ({
    rank: i + 1,
    slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    on_watchlist: watch.has(slug),
    implied_value_usd: s.implied_usd,
    expected_value_usd: s.expected_usd,
    launch_probability: s.odds.probability,
    age_days: s.age_days,
    score: {
      model: MODEL_NAME,
      log_tvl: s.log_tvl,
      log_age: s.log_age,
      log2_chains: s.log2_chains,
      growth_clamped: s.growth_clamped,
      linear: s.linear,
      category: s.category,
      category_intercept: s.category_intercept,
      odds_prior: s.odds.prior,
      odds_age_term: s.odds.age_term,
      odds_growth_term: s.odds.growth_term,
    },
    farm_steps: farmStepsFor(p, s.age_days),
  }));
}