import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { asyncBufferFromFile, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";

const root = "../results/",
  history = root + "historical/",
  review = root + "review-2026-12-22/";
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const manifest = json(history + "dataset.json");
const parquet = history + "batch-gold.parquet";
const rows = await parquetReadObjects({
  file: await asyncBufferFromFile(parquet),
  compressors,
});
const vector = (n) =>
  Array.from({ length: n }, (_, id) => ({ id, sales: 0, cents: 0 }));
const stores = vector(500),
  trend = vector(96);
const grid = Buffer.alloc(500 * 96 * 8);
const start = Date.UTC(2025, 0, 1);
for (const row of rows) {
  const id = row.store_id,
    slot = (row.window.start.getTime() - start) / 900000;
  assert(
    Number.isInteger(slot) &&
      slot >= 0 &&
      slot < 96 &&
      row.window.end - row.window.start === 900000,
  );
  assert(id >= 0 && id < 500 && row.region_id === id % 10);
  const offset = (id * 96 + slot) * 8;
  assert(grid.readUInt32LE(offset) === 0 && row.sales > 0n);
  grid.writeUInt32LE(Number(row.sales), offset);
  grid.writeUInt32LE(Number(row.total_cents), offset + 4);
  for (const point of [stores[id], trend[slot]]) {
    point.sales += Number(row.sales);
    point.cents += Number(row.total_cents);
  }
}
const totals = manifest.expected_gold;
assert.equal(rows.length, 48000);
assert.equal(rows.length, totals.gold_windows);
assert.equal(
  stores.reduce((n, r) => n + r.sales, 0),
  totals.unique_sales,
);
assert.equal(
  stores.reduce((n, r) => n + r.cents, 0),
  totals.total_cents,
);
assert(Number.isSafeInteger(totals.total_cents));

// The archived tables use simple, unquoted numeric fields. Reject format changes.
function csv(path) {
  const [head, ...rows] = readFileSync(path + ".csv", "utf8")
    .trim()
    .split(/\r?\n/)
    .map((s) => s.split(","));
  return rows.map((row) => {
    assert.equal(row.length, head.length);
    return Object.fromEntries(head.map((key, i) => [key, row[i]]));
  });
}
const series = {};
for (const dir of ["full-raw", "full", "quick"]) {
  const trials = csv(review + dir + "/trials");
  series[dir] = csv(review + dir + "/summary").map((s) => {
    const runs = trials
      .filter((t) => t.slots === s.slots)
      .map((t) => +t.runtime_s);
    assert.equal(runs.length, 3);
    assert.equal([...runs].sort((a, b) => a - b)[1], +s.median_s);
    return {
      x: +s.slots,
      time: +s.median_s,
      speed: +s.speedup_vs_one_slot,
      runs,
    };
  });
}
for (const [name, field] of [
  ["e1-strong", "slots"],
  ["e2-weak", "slots"],
  ["e3-shuffle", "shuffle_partitions"],
  ["e4-skew", "salt_buckets"],
]) {
  series[name] = csv(history + name).map((s) => ({
    x: +s[field],
    time: +s.runtime_s,
    speed: name === "e1-strong" ? +s.speedup : 0,
    runs: [],
  }));
}
const stream = (s) => ({
  rate: +s.source_rate,
  duration: +s.target_measure_s,
  batches: +s.observed_batches,
  p95: +s.p95_trigger_ms,
  observed: +s.observed_source_rows_per_s,
  pass: String(s.keeps_up).toLowerCase() === "true",
});
const streams = csv(history + "e5-stream").map(stream);
const checks = ["stream", "stream-long"].map((key) =>
  stream(json(review + key + "/result.json")),
);
const assets = "public/generated/";
mkdirSync(assets, { recursive: true });
mkdirSync("src/generated", { recursive: true });
copyFileSync(parquet, assets + "gold.parquet");
writeFileSync(assets + "grid.bin", grid);
// This release of the MVP runtime loads its signed Parquet reader separately.
// Fetch it only during preparation. Visitors never contact the extension registry.
const reader = "v1.5.4/wasm_mvp/parquet.duckdb_extension.wasm";
const digest = "b64c255a7f7d06cc234535b2f0ecab345fda91bffff5509d3179004bc13aa19a";
const destination = assets + reader;
async function fetchReader() {
  const response = await fetch("https://extensions.duckdb.org/" + reader, {
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw Error("Parquet extension download failed: " + response.status);
  return Buffer.from(await response.arrayBuffer());
}
const binary = existsSync(destination) ? readFileSync(destination) : await fetchReader();
assert.equal(createHash("sha256").update(binary).digest("hex"), digest);
mkdirSync(assets + "v1.5.4/wasm_mvp", { recursive: true });
writeFileSync(destination, binary);

const dist = "node_modules/@duckdb/duckdb-wasm/dist/";
// Keep cold transfers small on static hosts that do not compress large Wasm files.
writeFileSync(
  assets + "duckdb.wasm.gz",
  gzipSync(readFileSync(dist + "duckdb-mvp.wasm"), { level: 9 }),
);
copyFileSync(dist + "duckdb-browser-mvp.worker.js", assets + "db.worker.js");
writeFileSync("src/generated/initial.json", JSON.stringify({ stores, trend }));
writeFileSync(
  "src/generated/evidence.json",
  JSON.stringify({ series, streams, checks, manifest }),
);
console.log(
  "Gold verified:",
  rows.length,
  totals.unique_sales,
  totals.total_cents,
);
