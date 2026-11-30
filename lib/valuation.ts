// The value model: what a protocol's token would be worth if its record stayed as it is.
//
// The model is a product of five factors, each read off the snapshot's own fields. No protocol name is
// ever special-cased, so the same function scores row 1 and the last row alike, and a fresh snapshot
// scores the same way.
//
//   scale     = tvl_usd x SCALE_MULTIPLE
//   category  = CATEGORY_PRIOR[category kind]        (an ordinal prior, not a name)
//   momentum  = 1 + clamp(change_7d, -50, 100)/100 x MOMENTUM_WEIGHT
//   breadth   = 1 + log2(chains) x BREADTH_WEIGHT     (a protocol on one chain is not a protocol on eleven)
//   patience  = FLOOR + min(age_days, HORIZON)/HORIZON x (1 - FLOOR)
//   streak    = 1 + min(protocols_with_the_same_category_that_still_record_no_token, N) x SCARCITY_WEIGHT
//
//   implied   = max(1, round(scale x category x momentum x breadth x patience x streak))
//
// `patience` is the reason the radar exists: a protocol that has run a long time while its record still
// shows no token is further into a launch than one listed last month, so time without a token raises
// the estimate rather than lowering it. `streak` rewards a category the market has not priced yet: when
// many protocols in one category still record no token, that category's launch wave has not arrived, and
// each of its members carries the option value of being early in it.
//
// Every factor is bounded, so one outlier seven-day print cannot carry a row to the top on its own, and
// the product never leaves the gate's 100,000,000,000,000 ceiling: the largest TVL in the snapshot is
// $116bn, and SCALE_MULTIPLE x the five factors' maxima stays far under it.

import { ageDays, indexBySlug, recordsToken, type Protocol, type Snapshot } from './schema.ts';
import { farmStepsFor } from './farm.ts';

/** The model's constants. The dashboard states them and prints them beside the board it scored. */
export const MODEL = {
  /** The multiple of TVL a protocol's fully diluted token is taken to be worth at its launch. */
  scale_multiple: 0.85,
  /** How much of the seven-day growth is carried into the estimate, 0.35 = a third of it. */
  momentum_weight: 0.35,
  momentum_floor: -50,
  momentum_cap: 100,
  /** How much each doubling of the protocol's chain count adds, 0.06 = six per cent a doubling. */
  breadth_weight: 0.06,
  /** The patience factor's floor, and the day horizon it climbs over. */
  patience_floor: 0.55,
  patience_horizon_days: 1460,
  /** How many same-category pre-token peers one protocol's scarcity factor may count. */
  scarcity_cap: 12,
  scarcity_weight: 0.02,
  /** The age a protocol with no listing day is taken to have run. */
  unknown_age_days: 400,
} as const;

export type ModelConstants = typeof MODEL;

/** The model's label: the dashboard names it and the board states it. */
export const MODEL_NAME = 'radar-2/five-factor';

/**
 * The ordinal prior by category kind. A lending market, a perp venue and a yield aggregator hold a
 * token's worth differently from a bridge or a risk curator, and the order is the only place that
 * judgement lives. The kind is read from DefiLlama's category string, lowercased and matched on
 * substrings, so a category the snapshot spells a new way still lands in a kind.
 */
const CATEGORY_PRIORS: ReadonlyArray<readonly [readonly string[], number]> = [
  [['lending', 'cdp', 'collateral'], 1.55],
  [['perpetual', 'derivative', 'options'], 1.5],
  [['dex', 'dexs', 'yield', 'leveraged farm', 'farm'], 1.35],
  [['liquid staking', 'restaking', 'staking', 'staking pool'], 1.25],
  [['stablecoin', 'stable', 'rwa', 'real world asset'], 1.2],
  [['risk curator', 'curator', 'allocator', 'vault'], 1.15],
  [['prediction'], 1.1],
  [['insurance', 'basis trading', 'basis'], 1.05],
  [['bridge', 'canonical bridge', 'cross chain'], 0.95],
  [['cex', 'centralized'], 0.8],
];

/** The prior of a protocol's category kind, or 1.0 when the snapshot names none this model knows. */
export function categoryPrior(category: string | null): number {
  if (category === null) return 1;
  const c = category.toLowerCase();
  for (const [keys, prior] of CATEGORY_PRIORS) {
    for (const key of keys) {
      if (c.includes(key)) return prior;
    }
  }
  return 1;
}

/** The category kind's own key, for the scarcity count: the first prior key that matched, else `other`. */
export function categoryKind(category: string | null): string {
  if (category === null) return 'other';
  const c = category.toLowerCase();
  for (const [keys] of CATEGORY_PRIORS) {
    for (const key of keys) {
      if (c.includes(key)) return key;
    }
  }
  return 'other';
}

/** One protocol's score, with every factor kept so the page can show its work. */
export interface Score {
  implied_usd: number;
  tvl_usd: number;
  age_days: number | null;
  scale: number;
  category_prior: number;
  category_kind: string;
  growth_pct: number;
  momentum: number;
  breadth: number;
  patience: number;
  scarcity: number;
  scarcity_peers: number;
}

/** How many protocols of each category kind still record no token, the scarcity factor's input. */
function preTokenByKind(protocols: Protocol[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of protocols) {
    if (recordsToken(p)) continue;
    const kind = categoryKind(p.category);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return counts;
}

/** One protocol's score under `model`. */
export function scoreOf(p: Protocol, snapshot: Snapshot, peers: Map<string, number>, model: ModelConstants = MODEL): Score {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageForModel = age ?? model.unknown_age_days;

  const scale = p.tvl_usd * model.scale_multiple;

  const growth = p.change_7d ?? 0;
  const growthPct = Math.min(model.momentum_cap, Math.max(model.momentum_floor, growth));
  const momentum = 1 + (growthPct / 100) * model.momentum_weight;

  const chains = Math.max(1, p.chains.length);
  const breadth = 1 + Math.log2(chains) * model.breadth_weight;

  const capped = Math.min(Math.max(ageForModel, 0), model.patience_horizon_days);
  const patience = model.patience_floor + (capped / model.patience_horizon_days) * (1 - model.patience_floor);

  const kind = categoryKind(p.category);
  const scarcityPeers = Math.min(peers.get(kind) ?? 0, model.scarcity_cap);
  const scarcity = 1 + scarcityPeers * model.scarcity_weight;

  const prior = categoryPrior(p.category);
  const raw = scale * prior * momentum * breadth * patience * scarcity;
  const implied = Math.max(1, Math.round(raw));

  return {
    implied_usd: implied,
    tvl_usd: p.tvl_usd,
    age_days: age,
    scale: Math.round(scale),
    category_prior: prior,
    category_kind: kind,
    growth_pct: round2(growthPct),
    momentum: round4(momentum),
    breadth: round4(breadth),
    patience: round4(patience),
    scarcity: round4(scarcity),
    scarcity_peers: scarcityPeers,
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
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
  age_days: number | null;
  score: {
    model: string;
    scale_usd: number;
    category_prior: number;
    category_kind: string;
    momentum: number;
    breadth: number;
    patience: number;
    scarcity: number;
    scarcity_peers: number;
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
 * staked product of a protocol whose token already trades. A protocol that fails this test still has a
 * place on the page, in the view that names what already trades, but never in the ranked radar: the
 * radar's whole claim is about the launches still to come.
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
 * figures say it should: the floor is where the house's reading started, never where this one stops.
 */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = indexBySlug(snapshot.protocols);
  const peers = preTokenByKind(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);

  const carried = new Map<string, Score>();
  const missed: string[] = [];
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p === undefined) {
      missed.push(slug);
      continue;
    }
    carried.set(slug, scoreOf(p, snapshot, peers, model));
  }

  const candidates = snapshot.protocols
    .filter((p) => !carried.has(p.slug) && isLaunchCandidate(p))
    .map((p) => ({ p, s: scoreOf(p, snapshot, peers, model) }))
    .sort((a, b) => b.s.implied_usd - a.s.implied_usd || (a.p.slug < b.p.slug ? -1 : 1));

  for (const c of candidates) {
    if (carried.size >= BOARD_TARGET) break;
    carried.set(c.p.slug, c.s);
  }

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
    age_days: s.age_days,
    score: {
      model: MODEL_NAME,
      scale_usd: s.scale,
      category_prior: s.category_prior,
      category_kind: s.category_kind,
      momentum: s.momentum,
      breadth: s.breadth,
      patience: s.patience,
      scarcity: s.scarcity,
      scarcity_peers: s.scarcity_peers,
    },
    farm_steps: farmStepsFor(p, s.age_days),
  }));
}
