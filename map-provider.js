#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse');
const { stringify } = require('csv-stringify');

// --- CLI Args ---
const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? args[idx + 1] : def;
}
function parseBool(v, def = false) {
  return v == null ? def : ['1', 'true', 'yes', 'y'].includes(String(v).toLowerCase());
}

const CSV_IN = getArg('csv');
const JSON_IN = getArg('json');
const BRAND_COL = getArg('brand-col', 'providerName');
const OUT_CSV = getArg('out') || (() => {
  const ext = path.extname(CSV_IN || '');
  const base = ext ? CSV_IN.slice(0, -ext.length) : (CSV_IN || 'output');
  return `${base}.with-providerId${ext || '.csv'}`;
})();
const REQUIRE_MATCH = parseBool(getArg('require-match'), false);

if (!CSV_IN || !JSON_IN) {
  console.error('ERROR: --csv and --json are required.');
  process.exit(1);
}

// --- Helpers ---
const normalize = s => String(s ?? '').trim().toLowerCase();

function loadEntries(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.response)) return raw.response;
  throw new Error('JSON must be an array or contain a "response" array.');
}

function buildBrandMap(entries) {
  const map = new Map();
  for (const e of entries) {
    if (!e.brandCode || e.providerId == null) continue;
    map.set(normalize(e.brandCode), e.providerId);
  }
  return map;
}

// --- Main ---
(async () => {
  const entries = loadEntries(JSON_IN);
  const brandMap = buildBrandMap(entries);

  const inStream = fs.createReadStream(CSV_IN);
  const outStream = fs.createWriteStream(OUT_CSV);

  const parser = parse({ columns: true, bom: true, skip_empty_lines: true });
  const rows = [];

  parser.on('readable', () => {
    let rec;
    while ((rec = parser.read()) !== null) {
      if (!(BRAND_COL in rec)) {
        throw new Error(`CSV missing column "${BRAND_COL}"`);
      }
      const key = normalize(rec[BRAND_COL]);
      const providerId = brandMap.get(key);
      if (providerId == null && REQUIRE_MATCH) {
        throw new Error(`No providerId for brandCode: "${rec[BRAND_COL]}"`);
      }
      rows.push({ ...rec, providerId: providerId ?? '' });
    }
  });

  parser.on('end', () => {
    const columns = rows.length ? Object.keys(rows[0]) : [];
    const stringifier = stringify({ header: true, columns });
    stringifier.pipe(outStream);
    for (const row of rows) stringifier.write(row);
    stringifier.end();
  });

  parser.on('error', err => {
    console.error('CSV parse error:', err.message);
    process.exit(1);
  });

  inStream.pipe(parser);
})();
