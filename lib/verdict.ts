// The verdict: whether a protocol is worth farming, and what the reader should do instead.
//
// The farm plan says how to take a position. The verdict says whether to. It compares what the
// position could be worth against what it locks up.
//
// The comparison has to be per dollar of the protocol, not per dollar of the position, or every row
// on a large protocol comes out "worth it" by construction. A farmer's $200 is a share of the
// protocol's TVL, and their share of the launch is the same share of the value:
//
//   share  = capital / tvl_usd
//   return = expected_value_usd * share
//   ratio  = return / capital  =  expected_value_usd / tvl_usd
//
// So the ratio is the protocol's expected value over its own TVL — a number a reader can check
// against the row above it, and the same for a $30 position as for a $300 one.
//
// A ratio above 0.23 is `worth it`: the launch could be worth twenty-three cents on the dollar of
// TVL locked. Between 0.065 and 0.23 is `marginal`. Below 0.065 is `skip`. The two lines are the
// launch lane's own 75th and 25th percentiles on this snapshot, so the three verdicts split the
// lane into quarters rather than all landing in one — and they are constants in one exported object,
// with the ratio printed beside the verdict, so a reader can disagree with the line and see exactly
// where the row sits against it.

import { type Protocol } from './schema.ts';
import { capitalFor, holdDaysFor } from './farm.ts';

/** The verdict's thresholds, and the words it uses. */
export const VERDICT = {
  /** expected value over TVL at or above this is worth farming. */
  worth_at: 0.23,
  /** ... and at or above this is marginal. Below it is a skip. */
  marginal_at: 0.065,
} as const;

export type VerdictKind = 'worth it' | 'marginal' | 'skip';

/** One row's verdict: the kind, the ratio behind it, and the one line that explains it. */
export interface Verdict {
  kind: VerdictKind;
  /** expected_value_usd / tvl_usd: the launch's value per dollar of TVL locked. */
  ratio: number;
  /** The capital the plan locks up, read off the protocol's own TVL. */
  capital: number;
  /** The days the plan holds the position. */
  hold_days: number;
  /** One sentence, built from the numbers, that says why. */
  note: string;
}

/** A protocol's verdict, given the model's expected value for it. */
export function verdictFor(p: Protocol, expectedValueUsd: number, ageDays: number | null): Verdict {
  const capital = capitalFor(p);
  const hold = holdDaysFor(ageDays);
  const ratio = p.tvl_usd > 0 ? expectedValueUsd / p.tvl_usd : 0;

  let kind: VerdictKind;
  if (ratio >= VERDICT.worth_at) kind = 'worth it';
  else if (ratio >= VERDICT.marginal_at) kind = 'marginal';
  else kind = 'skip';

  const note =
    kind === 'worth it'
      ? `${(ratio * 100).toFixed(1)}¢ of launch value per $1 of TVL locked, held ${hold} days — the position is a cheap claim on the launch.`
      : kind === 'marginal'
        ? `${(ratio * 100).toFixed(1)}¢ of launch value per $1 of TVL locked, held ${hold} days — worth a small position, not a large one.`
        : `${(ratio * 100).toFixed(1)}¢ of launch value per $1 of TVL locked, held ${hold} days — the capital is better kept until the odds or the value rise.`;

  return { kind, ratio: round3(ratio), capital, hold_days: hold, note };
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;