// The sealed snapshot's shape, and the one place that reads it.
//
// The snapshot is frozen: `as_of` is the day DefiLlama was fetched, `source` names the exact fetch,
// `floor_usd` is the watchlist's size floor, `protocols` is every protocol at or above $5,000,000 of
// TVL, and `watchlist` names the slugs that record no token and are not a wrapped or staked product
// of one that trades. Nothing in it is a ranking: every figure this entry states is derived here.

/** One protocol: exactly the ten fields the sealed input carries, and no others. */
export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  /** The protocol's TVL change over seven days, in per cent; null when unreported. */
  change_7d: number | null;
  /** Its token's market cap; null when it records no token or no market cap. */
  mcap_usd: number | null;
  /** The UTC day DefiLlama began tracking it; null when unreported. */
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole sealed document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

/** A snapshot this entry cannot score, with the reason in the message. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** A finite number out of an unknown field, else null. */
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** A string out of an unknown field, else null. DefiLlama's `-` placeholder is no value. */
function str(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' || t === '-' ? null : t;
}

/** The snapshot out of a file's text, refused unless it is the shape this entry scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('the snapshot is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('the snapshot is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !ISO_DAY.test(o.as_of)) {
    throw new SnapshotError('the snapshot has no as_of day');
  }
  if (typeof o.source !== 'string' || o.source === '') {
    throw new SnapshotError('the snapshot names no source');
  }
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('the snapshot has no floor_usd');
  }
  if (!Array.isArray(o.protocols) || o.protocols.length === 0) {
    throw new SnapshotError('the snapshot has no protocols');
  }
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('the snapshot has no watchlist of slugs');
  }
  const protocols = o.protocols.map((v, i): Protocol => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    const tvl = num(p.tvl_usd);
    if (typeof p.slug !== 'string' || p.slug === '') throw new SnapshotError(`protocol ${i} has no slug`);
    if (typeof p.name !== 'string' || p.name === '') throw new SnapshotError(`protocol ${i} has no name`);
    if (tvl === null) throw new SnapshotError(`protocol ${i} has no TVL`);
    const chains = Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string' && c !== '') : [];
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains,
      tvl_usd: tvl,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: typeof p.listed_at === 'string' && ISO_DAY.test(p.listed_at) ? p.listed_at : null,
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: [...new Set(o.watchlist as string[])],
  };
}

/**
 * Whether the record shows a token that trades today. The rule reads all three fields, because a
 * protocol may carry a market cap with no CoinGecko id, or a symbol with no market cap, and one of
 * the three is enough to say the launch already happened.
 */
export function recordsToken(p: Protocol): boolean {
  return p.symbol !== null || p.gecko_id !== null || p.mcap_usd !== null;
}

/** Whole days from a protocol's listing day to the snapshot's own day; null when undated. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The index the board resolves a watchlist slug through. */
export function indexBySlug(protocols: Protocol[]): Map<string, Protocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}
