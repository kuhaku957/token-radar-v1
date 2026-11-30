// Token Launch Radar: the entry point.
//
// Node 22, standard library only. The program reads the sealed snapshot, scores every launch candidate
// with the model in lib/valuation.ts, writes the ranked board and the dashboard's data, copies the
// dashboard and the screenshots into the output, and writes dossier.json for the judge.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// In the grader the snapshot is at /input/snapshot.json and the output is /output.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnapshot, type Snapshot } from './lib/schema.ts';
import { buildBoard, type BoardRow } from './lib/valuation.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));

/** The page's source budget: what the dossier shows whole before it cuts the text. */
const TEXT_MAX_BYTES = 65_536;
/** The gate's screenshot caps: at most four, each at most 512 KiB. */
const SCREENSHOT_CAP = { max: 4, max_bytes: 524_288 };

/** `--name value` or `--name=value` out of the arguments, else the fallback. */
function argOf(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const prefixed = process.argv.find((a) => a.startsWith(`--${name}=`));
  return prefixed === undefined ? fallback : prefixed.slice(name.length + 3);
}

/** Where the snapshot is: a file, or a directory that holds snapshot.json. */
function snapshotPath(spec: string): string {
  return spec.endsWith('.json') ? spec : join(spec, 'snapshot.json');
}

/** Copy one directory's regular files into `to`, skipping dot names, and return their names. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const entry of readdirSync(from)) {
    if (entry.startsWith('.')) continue;
    const source = join(from, entry);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(to, entry));
    names.push(entry);
  }
  return names;
}

/** A list of rows as the table the page sorts, with every field the detail view shows. */
function pagePayload(rows: BoardRow[], snapshot: Snapshot) {
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist: snapshot.watchlist.length,
    rows: rows.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      on_watchlist: r.on_watchlist,
      implied_value_usd: r.implied_value_usd,
      score: r.score,
      farm_steps: r.farm_steps,
    })),
  };
}

const input = snapshotPath(argOf('input', '/input'));
if (!existsSync(input)) {
  process.stderr.write(`token radar: no snapshot at ${input}: pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = argOf('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
const board = buildBoard(snapshot);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(pagePayload(board, snapshot))};\n`);

copyDir(join(HERE, 'dashboard'), join(out, 'dashboard'));
copyDir(join(HERE, 'screenshots'), join(out, 'screenshots'));

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAP });
writeFileSync(join(out, 'dossier.json'), dossier);

process.stdout.write(`token radar: ${board.length} rows, ${snapshot.watchlist.length} on the watchlist, ${dossier.length} bytes of dossier\n`);
