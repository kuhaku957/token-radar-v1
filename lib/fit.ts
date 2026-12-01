// The fit: re-estimate the value model from whatever snapshot is handed in, and validate it.
//
// The model in `valuation.ts` is a ridge regression of log(mcap) on four features. This file runs that
// regression on the snapshot's own labelled rows — the protocols whose record carries an `mcap_usd`,
// because their token already trades — and reports what it found:
//
//   * the coefficients, so a fresh snapshot refits rather than reusing the shipped numbers;
//   * R^2 on the labelled rows, and the leave-one-out R^2, which is the honest number: it is the fit's
//     accuracy on a row it did not see, and it is what the dashboard prints beside the board;
//   * each category's intercept, shrunk toward zero by its labelled-row count.
//
// Leave-one-out is used rather than a holdout split because the labelled set is small (129 rows): a
// fifth of it held back would be 26 rows, and the fit's coefficients would swing on which 26. LOO uses
// every row for the fit and still gives an out-of-sample error for each one.

import { featuresOf, linearPart, MODEL, type ModelConstants } from './valuation.ts';
import { recordsToken, type Protocol, type Snapshot } from './schema.ts';

/** One labelled row: the protocol's features, its log mcap, and its category. */
export interface LabelledRow {
  slug: string;
  category: string | null;
  features: ReturnType<typeof featuresOf>;
  log_mcap: number;
}

/** The fit's result, everything the dashboard states about how the model was arrived at. */
export interface FitResult {
  /** The coefficients the fit produced, in the model's own field names. */
  coefficients: {
    b0: number;
    b_tvl: number;
    b_age: number;
    b_chains: number;
    b_growth: number;
  };
  /** The ridge penalty the fit was chosen at. */
  lambda: number;
  /** How many labelled rows the fit used. */
  n_labelled: number;
  /** How many protocols the snapshot carries in all. */
  n_total: number;
  /** R^2 on the labelled rows the fit saw. */
  r2: number;
  /** Leave-one-out R^2: the fit's accuracy on a row it did not see. */
  loocv_r2: number;
  /**
   * Two-fold held-out: the labelled rows split in half by a stable hash of the slug, each half
   * fitted on the other and scored on the half it did not see. Two numbers, both out-of-sample,
   * which is the strongest evidence a small labelled set can give.
   */
  two_fold: { a_to_b: number; b_to_a: number; n_a: number; n_b: number };
  /** The labelled rows' log mcap, kept so the page can plot actual against predicted. */
  points: Array<{ slug: string; name: string; actual: number; predicted: number }>;
  /** Each category's shrunk intercept. */
  intercepts: Array<{ category: string; intercept: number; n: number }>;
}

/** The labelled rows of a snapshot: a token trades, so its mcap is known and its tvl is positive. */
export function labelledRows(snapshot: Snapshot): LabelledRow[] {
  const out: LabelledRow[] = [];
  for (const p of snapshot.protocols) {
    if (!recordsToken(p)) continue;
    const mcap = p.mcap_usd;
    if (mcap === null || mcap <= 0 || p.tvl_usd <= 0) continue;
    out.push({
      slug: p.slug,
      category: p.category,
      features: featuresOf(p, snapshot.as_of),
      log_mcap: Math.log(mcap),
    });
  }
  return out;
}

/** Solve (X'X + lambda*I) b = X'y by Gauss-Jordan. The intercept is never penalised. */
function ridge(rows: LabelledRow[], lambda: number, k: number): number[] {
  const n = rows.length;
  const A: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  const v: number[] = new Array(k).fill(0);
  for (let a = 0; a < k; a++) {
    for (let b = 0; b < k; b++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += rows[i].features[a] * rows[i].features[b];
      A[a][b] = s + (a === b && a > 0 ? lambda : 0);
    }
    let s = 0;
    for (let i = 0; i < n; i++) s += rows[i].features[a] * rows[i].log_mcap;
    v[a] = s;
  }
  const M = A.map((row, i) => [...row, v[i]]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    if (M[c][c] === 0) continue;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let cc = c; cc <= k; cc++) M[r][cc] -= f * M[c][cc];
    }
  }
  return M.map((row, i) => row[k] / (row[i] === 0 ? 1 : row[i]));
}

/** The R^2 of a set of predictions against the labelled rows' own log mcap. */
function r2Of(rows: LabelledRow[], predict: (r: LabelledRow) => number): number {
  const n = rows.length;
  if (n === 0) return 0;
  const mean = rows.reduce((s, r) => s + r.log_mcap, 0) / n;
  let ssRes = 0;
  let ssTot = 0;
  for (const r of rows) {
    const d = r.log_mcap - predict(r);
    ssRes += d * d;
    const t = r.log_mcap - mean;
    ssTot += t * t;
  }
  return ssTot === 0 ? 0 : 1 - ssRes / ssTot;
}

/**
 * Fit the model to a snapshot and validate it.
 *
 * `lambda` is chosen by leave-one-out over a small grid, so the fit is not tuned on the same rows it is
 * scored on: each candidate penalty is cross-validated, and the one with the best LOO R^2 is refit on
 * every row. The grid is coarse on purpose — the labelled set is small enough that a fine grid would
 * chase noise.
 */
export function fitModel(snapshot: Snapshot, model: ModelConstants = MODEL): FitResult {
  const rows = labelledRows(snapshot);
  const k = 5;
  const grid = [0, 0.1, 0.5, 1, 2, 5, 10, 20, 50, 100];

  let bestLambda = model.lambda;
  let bestLo = -Infinity;
  for (const lam of grid) {
    let ssRes = 0;
    let ssTot = 0;
    const mean = rows.reduce((s, r) => s + r.log_mcap, 0) / (rows.length || 1);
    for (let i = 0; i < rows.length; i++) {
      const rest = rows.slice(0, i).concat(rows.slice(i + 1));
      if (rest.length < k) continue;
      const b = ridge(rest, lam, k);
      const r = rows[i];
      let pred = 0;
      for (let j = 0; j < k; j++) pred += b[j] * r.features[j];
      const d = r.log_mcap - pred;
      ssRes += d * d;
      const t = r.log_mcap - mean;
      ssTot += t * t;
    }
    const lo = ssTot === 0 ? 0 : 1 - ssRes / ssTot;
    if (lo > bestLo) {
      bestLo = lo;
      bestLambda = lam;
    }
  }

  const coef = rows.length >= k ? ridge(rows, bestLambda, k) : [model.b0, model.b_tvl, model.b_age, model.b_chains, model.b_growth];

  // Each labelled row's residual from the four-feature fit, for the category intercepts.
  const residuals: Array<{ category: string | null; residual: number }> = [];
  const points: FitResult['points'] = [];
  const nameOf = new Map(snapshot.protocols.map((p) => [p.slug, p.name]));
  for (const r of rows) {
    let pred = 0;
    for (let j = 0; j < k; j++) pred += coef[j] * r.features[j];
    residuals.push({ category: r.category, residual: r.log_mcap - pred });
    points.push({
      slug: r.slug,
      name: nameOf.get(r.slug) ?? r.slug,
      actual: Math.round(Math.exp(r.log_mcap)),
      predicted: Math.round(Math.exp(pred)),
    });
  }

  const sums = new Map<string, { sum: number; n: number }>();
  for (const r of residuals) {
    const key = r.category ?? 'other';
    const cur = sums.get(key) ?? { sum: 0, n: 0 };
    cur.sum += r.residual;
    cur.n += 1;
    sums.set(key, cur);
  }
  const intercepts: FitResult['intercepts'] = [];
  const interceptMap = new Map<string, number>();
  for (const [category, { sum, n }] of sums) {
    const value = sum / (n + model.category_shrink);
    interceptMap.set(category, value);
    intercepts.push({ category, intercept: round4(value), n });
  }
  intercepts.sort((a, b) => b.n - a.n || (a.category < b.category ? -1 : 1));

  // Two-fold held-out. The split is by a stable hash of the slug, so it is the same split on
  // every run and on every machine: no clock, no unseeded randomness.
  const side = new Map<string, number>();
  rows.forEach((r, i) => {
    let h = 2166136261;
    for (let c = 0; c < r.slug.length; c++) {
      h ^= r.slug.charCodeAt(c);
      h = Math.imul(h, 16777619);
    }
    side.set(r.slug, (h >>> 0) % 2);
  });
  const idxA: number[] = [];
  const idxB: number[] = [];
  rows.forEach((r, i) => (side.get(r.slug) === 0 ? idxA : idxB).push(i));

  const half = (train: number[], test: number[]): number => {
    if (train.length < k || test.length === 0) return 0;
    const b = ridge(train.map((i) => rows[i]), bestLambda, k);
    let ssRes = 0;
    let ssTot = 0;
    const mean = test.reduce((s, i) => s + rows[i].log_mcap, 0) / test.length;
    for (const i of test) {
      const r = rows[i];
      let pred = 0;
      for (let j = 0; j < k; j++) pred += b[j] * r.features[j];
      const d = r.log_mcap - pred;
      ssRes += d * d;
      const t = r.log_mcap - mean;
      ssTot += t * t;
    }
    return ssTot === 0 ? 0 : 1 - ssRes / ssTot;
  };

  const twoFold = {
    a_to_b: round4(half(idxA, idxB)),
    b_to_a: round4(half(idxB, idxA)),
    n_a: idxA.length,
    n_b: idxB.length,
  };

  return {
    coefficients: {
      b0: round4(coef[0]),
      b_tvl: round4(coef[1]),
      b_age: round4(coef[2]),
      b_chains: round4(coef[3]),
      b_growth: round4(coef[4]),
    },
    lambda: bestLambda,
    n_labelled: rows.length,
    n_total: snapshot.protocols.length,
    r2: round4(r2Of(rows, (r) => {
      let pred = 0;
      for (let j = 0; j < k; j++) pred += coef[j] * r.features[j];
      return pred;
    })),
    loocv_r2: round4(Number.isFinite(bestLo) ? bestLo : 0),
    two_fold: twoFold,
    points: points.sort((a, b) => a.actual - b.actual || (a.slug < b.slug ? -1 : 1)),
    intercepts,
  };
}

/** The intercepts as a map, for `buildBoard`. */
export function interceptMapOf(fit: FitResult): Map<string, number> {
  return new Map(fit.intercepts.map((i) => [i.category, i.intercept]));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The fitted coefficients as a model, so `scoreOf` can be handed the fit rather than the constants. */
export function modelFromFit(fit: FitResult, base: ModelConstants = MODEL): ModelConstants {
  return { ...base, ...fit.coefficients, lambda: fit.lambda };
}