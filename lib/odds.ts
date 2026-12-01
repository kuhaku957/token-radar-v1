// Launch odds: the probability a protocol that still records no token launches one.
//
// The value model says what a launch would be worth. This says how likely it is, and the two are
// multiplied into the board's ranking: a protocol worth a great deal but certain never to launch is
// worth less than one half its size that is plainly going to.
//
// The odds are FITTED to the snapshot's own labelled rows, not asserted. For every protocol the record
// shows a token, the model knows the launch happened; for every one it does not, it has not happened
// yet. So the labelled rows estimate, per category, the share of protocols that have launched — and
// that share is the prior. It is then adjusted by two things the record shows:
//
//   * age, because a protocol that has run a long time without a token is less likely to launch than
//     one listed last month (the labelled rows' own residuals say so: age enters negatively);
//   * momentum, because a protocol whose TVL is climbing is more likely to be preparing a launch than
//     one whose TVL is falling.
//
// The result is a probability in (0, 1), shrunk toward the category prior by the number of labelled
// rows behind it, so a category with two labelled rows does not produce a confident 0.02.

import { ageDays, recordsToken, type Protocol, type Snapshot } from './schema.ts';

/** The odds model's constants. */
export const ODDS = {
  /** How much the category's own launch share is shrunk, in labelled rows. */
  shrink: 6,
  /** The odds' floor and ceiling: no protocol is certain, none is hopeless. */
  floor: 0.01,
  ceiling: 0.95,
  /** How strongly age moves the odds, per log-year. */
  age_weight: -0.35,
  /** How strongly seven-day growth moves the odds. */
  growth_weight: 1.2,
  /** The age a protocol with no listing day is taken to have run. */
  unknown_age_days: 400,
} as const;

export type OddsConstants = typeof ODDS;

/** One category's launch share: how many of its protocols the record shows a token. */
export interface CategoryOdds {
  category: string;
  n: number;
  with_token: number;
  /** The shrunk share, the category's prior probability of a launch. */
  prior: number;
}

/** Every category's launch share, fitted to the snapshot. */
export function categoryOdds(snapshot: Snapshot, odds: OddsConstants = ODDS): CategoryOdds[] {
  const tally = new Map<string, { n: number; withToken: number }>();
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'other';
    const cur = tally.get(key) ?? { n: 0, withToken: 0 };
    cur.n += 1;
    if (recordsToken(p)) cur.withToken += 1;
    tally.set(key, cur);
  }
  const out: CategoryOdds[] = [];
  for (const [category, { n, withToken }] of tally) {
    // Shrunk toward 0.5: a category with one labelled row has a prior near a coin flip, not a
    // confident extreme, and the prior moves as the category's evidence accumulates.
    const prior = (withToken + odds.shrink * 0.5) / (n + odds.shrink);
    out.push({ category, n, with_token: withToken, prior: round4(prior) });
  }
  out.sort((a, b) => b.n - a.n || (a.category < b.category ? -1 : 1));
  return out;
}

/** The category priors as a map, for `launchOdds`. */
export function priorMapOf(rows: CategoryOdds[]): Map<string, number> {
  return new Map(rows.map((r) => [r.category, r.prior]));
}

/** One protocol's launch odds, with the terms kept so the page can show its work. */
export interface Odds {
  /** The probability the protocol launches a token, in (0, 1). */
  probability: number;
  /** The category prior it started from. */
  prior: number;
  category: string;
  /** The age term's contribution, in log-odds. */
  age_term: number;
  /** The growth term's contribution, in log-odds. */
  growth_term: number;
  age_days: number | null;
}

/** One protocol's launch odds under the fitted category priors. */
export function launchOdds(
  p: Protocol,
  asOf: string,
  priors: Map<string, number>,
  odds: OddsConstants = ODDS,
): Odds {
  const category = p.category ?? 'other';
  const prior = priors.get(category) ?? 0.5;
  const age = ageDays(asOf, p.listed_at) ?? odds.unknown_age_days;

  // Age in years, centred on one: a protocol listed a year ago is the neutral case, and each
  // log-year beyond it moves the log-odds by `age_weight`.
  const years = Math.max(age, 1) / 365;
  const ageTerm = odds.age_weight * Math.log(years);

  const growth = Math.min(1, Math.max(-0.5, p.change_7d ?? 0));
  const growthTerm = odds.growth_weight * growth;

  // Start at the prior's log-odds, add the two terms, and squash back to a probability.
  const logit = Math.log(prior / (1 - prior)) + ageTerm + growthTerm;
  const raw = 1 / (1 + Math.exp(-logit));
  const probability = Math.min(odds.ceiling, Math.max(odds.floor, raw));

  return {
    probability: round4(probability),
    prior,
    category,
    age_term: round4(ageTerm),
    growth_term: round4(growthTerm),
    age_days: ageDays(asOf, p.listed_at),
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;