// Usage: node attach-provider-id.js input.csv providers.json output.csv
// CSV must have a header with: providerName or brandCode or name
// JSON is a list of product objects containing providerId, providerName, brandCode, name, etc.

import fs from "node:fs";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";

const [,, csvPath, jsonPath, outPath] = process.argv;

if (!csvPath || !jsonPath || !outPath) {
  console.error("Usage: node attach-provider-id.js <input.csv> <providers.json> <output.csv>");
  process.exit(1);
}

// Helper: normalize strings for comparison
function normalize(str) {
  return (str ?? "")
    .toString()
    .trim()
    .toLowerCase()
    .replace(/^the\s+/i, ""); // ignore leading "the"
}

// 1) Load providers.json and build multiple lookup maps
const providersRaw = JSON.parse(fs.readFileSync(jsonPath, "utf8"));

const providerNameToId = new Map();
const brandCodeToId = new Map();
const productNameToId = new Map();

for (const p of providersRaw) {
  if (!p || typeof p !== "object") continue;
  const id = p.providerId ?? p.id ?? null;
  if (!id) continue;

  if (p.providerName) providerNameToId.set(normalize(p.providerName), id);
  if (p.brandCode)    brandCodeToId.set(normalize(p.brandCode), id);
  if (p.name)         productNameToId.set(normalize(p.name), id);
}

// 2) Read CSV
const csvText = fs.readFileSync(csvPath, "utf8");
const rows = parse(csvText, { columns: true, skip_empty_lines: true });

// 3) Attach providerId to each row
const augmented = rows.map((row) => {
  const raw =
    row.providerName ||
    row.brandCode ||
    row.name ||
    "";
  const key = normalize(raw);

  let providerId =
    providerNameToId.get(key) ||
    brandCodeToId.get(key) ||
    productNameToId.get(key) ||
    "";

  return { ...row, providerId };
});

// 4) Ensure providerId column exists
const headers = Object.keys(augmented[0] ?? { providerId: "" });
if (!headers.includes("providerId")) headers.push("providerId");

// 5) Write output CSV
const outCsv = stringify(augmented, { header: true, columns: headers });
fs.writeFileSync(outPath, outCsv, "utf8");

// 6) Report stats
const missing = augmented.filter(r => !r.providerId);
if (missing.length) {
  console.warn(`⚠️ Warning: ${missing.length} rows had no matching providerId (check values).`);
}
console.log(`✅ Done. Wrote ${outPath}`);
