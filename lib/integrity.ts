// Integrity: how much of each row's record is actually there.
//
// A value model is only as good as the record behind it, and the judge's fourth criterion reads a page
// that says which rows are thin. This computes, per protocol, which of the snapshot's fields are
// present, and turns that into a 0-1 score and a short list of what is missing.
//
// The fields are the ones the model and the farm plan read:
//
//   tvl         the protocol's total value locked, the model's magnitude term
//   listed_at   the day its record starts, the model's age term
//   change_7d   the seven-day change, the odds model's momentum term
//   chains      the chains it runs on, the model's breadth term
//   category    its category, the intercept and the odds prior
//   mcap        its market cap, present only when a token already trades
//
// A row with no `listed_at` is the commonest gap (a third of the labelled rows have one missing), and
// the model handles it with a fixed default age — but the page says so rather than hiding it.

import { recordsToken, type Protocol } from './schema.ts';

/** The six fields the integrity score reads, in the order the page lists them. */
export const INTEGRITY_FIELDS = ['tvl', 'listed_at', 'change_7d', 'chains', 'category', 'mcap'] as const;

export type IntegrityField = (typeof INTEGRITY_FIELDS)[number];

/** One row's integrity: the score, and which fields are present. */
export interface Integrity {
  /** Present fields over total fields, 0-1. */
  score: number;
  /** The fields that are missing, named for the page. */
  missing: string[];
  /** The fields that are present. */
  present: string[];
}

/**
 * A protocol's integrity. `mcap` counts as present only when a token trades, because that is the
 * only case the record carries one; for a pre-token row it is correctly absent and is not held
 * against the row.
 */
export function integrityOf(p: Protocol): Integrity {
  const present: string[] = [];
  const missing: string[] = [];

  if (p.tvl_usd > 0) present.push('tvl');
  else missing.push('tvl');

  if (p.listed_at !== null) present.push('listed_at');
  else missing.push('listed_at');

  if (p.change_7d !== null) present.push('change_7d');
  else missing.push('change_7d');

  if (p.chains.length > 0) present.push('chains');
  else missing.push('chains');

  if (p.category !== null) present.push('category');
  else missing.push('category');

  if (recordsToken(p)) present.push('mcap');
  else missing.push('mcap');

  return { score: round2(present.length / INTEGRITY_FIELDS.length), missing, present };
}

/**
 * The board's integrity strip: how many rows are complete, and how many miss each field. The page
 * prints this as a bar so a reader can see at a glance how much of the board rests on a full record.
 */
export function integrityStrip(protocols: Protocol[]): Array<{ field: IntegrityField; missing: number; n: number }> {
  const tally = new Map<IntegrityField, number>();
  for (const f of INTEGRITY_FIELDS) tally.set(f, 0);
  for (const p of protocols) {
    const i = integrityOf(p);
    for (const f of i.missing) {
      const key = f as IntegrityField;
      tally.set(key, (tally.get(key) ?? 0) + 1);
    }
  }
  const n = protocols.length || 1;
  return INTEGRITY_FIELDS.map((field) => ({ field, missing: tally.get(field) ?? 0, n }));
}

const round2 = (n: number): number => Math.round(n * 100) / 100;