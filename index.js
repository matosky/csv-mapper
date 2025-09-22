#!/usr/bin/env node
/**
 * Join CSV rows to API response by brandCode and inject providerId.
 *
 * Usage:
 *   node inject-provider-ids.js \
 *     --csv in.csv \
 *     --json api.json \
 *     [--brand-col providerName] \
 *     [--out out.csv] \
 *     [--require-match false]
 *
 * Notes:
 * - The JSON file may be:
 *     { ... , "response": [ { brandCode, providerId, ... }, ... ] }
 *   OR just:
 *     [ { brandCode, providerId, ... }, ... ]
 * - The CSV column holding brandCode defaults to "providerName" (matches your screenshot).
 * - If REQUIRE_MATCH is true, the script throws when a row’s brandCode is missing in the JSON.
 */

const fs = require('fs');
const path = require('path');
const { parse } = require('csv/parse');
const { stringify } = require('csv/stringify');

const args = process.argv.slice(2);
function getArg(name, def) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
}
function parseBool(v, def=false) {
  if (v == null) return def;
  return ['1','true','y','yes'].includes(String(v).toLowerCase());
}

const CSV_IN = getArg('csv');
const JSON_IN = getArg('json');
const BRAND_COL = getArg('brand-col', 'providerName'); // your sheet’s brandCode column
const OUT_CSV = getArg('out') || (() => {
  const ext = path.extname(CSV_IN || '');
  const base = ext ? CSV_IN.slice(0, -ext.length) : (CSV_IN || 'out');
  return `${base}.with-providerId${ext || '.csv'}`;
})();
const REQUIRE_MATCH = parseBool(getArg('require-match'), false);

if (!CSV_IN || !JSON_IN) {
  console.error('ERROR: --csv and --json are required.');
  process.exit(1);
}

// ---- helpers ----
const norm = s => String(s ?? '').trim().toLowerCase();

// Load JSON and extract array
function loadEntries(jsonPath) {
  const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.response)) return raw.response;
  throw new Error('JSON must be an array or an object with a "response" array.');
}

// Build brandCode -> providerId map with validation
function buildMap(entries) {
  const map = new Map();
  const conflicts = new Map();

  for (const e of entries) {
    const brand = norm(e.brandCode ?? '');
    const pid = e.providerId;
    if (!brand || pid == null) continue;

    if (!map.has(brand)) {
      map.set(brand, pid);
    } else if (map.get(brand) !== pid) {
      // record conflict
      const set = conflicts.get(brand) || new Set([map.get(brand)]);
      set.add(pid);
      conflicts.set(brand, set);
    }
  }

  if (conflicts.size) {
    const msgs = [];
    for (const [brand, set] of conflicts) {
      msgs.push(`brandCode "${brand}" has multiple providerIds: ${Array.from(set).join(', ')}`);
    }
    throw new Error('Mapping conflicts detected:\n' + msgs.join('\n'));
  }

  return map;
}

// ---- main ----
(async () => {
  const entries = loadEntries(JSON_IN);
  const b2p = buildMap(entries);

  const inStream = fs.createReadStream(CSV_IN);
  const outStream = fs.createWriteStream(OUT_CSV);

  const parser = parse({
    columns: true,
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true
  });

  const rows = [];
  parser.on('readable', () => {
    let rec;
    while ((rec = parser.read()) !== null) {
      if (!(BRAND_COL in rec)) {
        throw new Error(`CSV missing "${BRAND_COL}" column.`);
      }
      const brand = norm(rec[BRAND_COL]);
      const providerId = b2p.get(brand);

      if (providerId == null) {
        if (REQUIRE_MATCH) {
          throw new Error(`No providerId for brandCode "${rec[BRAND_COL]}" (row brand-col "${BRAND_COL}")`);
        }
        rows.push({ ...rec, providerId: '' });
      } else {
        rows.push({ ...rec, providerId });
      }
    }
  });

  parser.on('error', (err) => {
    console.error('CSV parse error:', err.message);
    process.exit(1);
  });

  parser.on('end', () => {
    const columns = rows.length ? Object.keys(rows[0]) : ['providerId'];
    const stringifier = stringify({ header: true, columns });
    stringifier.pipe(outStream);
    for (const r of rows) stringifier.write(r);
    stringifier.end();
  });

  inStream.pipe(parser);
})();
