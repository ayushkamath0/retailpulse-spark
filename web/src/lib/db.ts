import type { Filters, Point, Slice } from "./model";
import { condition, validateSQL } from "./model";
import type { AsyncDuckDBConnection } from "@duckdb/duckdb-wasm";

type Connection = AsyncDuckDBConnection;
let generation = new AbortController();
let unavailable = false;
let ready: Promise<Connection> | undefined;
let worker: Worker | undefined;
export function reset() {
  generation.abort();
  generation = new AbortController();
  worker?.terminate();
  worker = undefined;
  ready = undefined;
  unavailable = false;
}
async function connect(signal: AbortSignal) {
  const duck = await import("@duckdb/duckdb-wasm");
  const asset = await fetch("/generated/duckdb.wasm.gz", { signal });
  if (!asset.ok || !asset.body)
    throw Error("The WebAssembly module is unavailable");
  // Native stream decompression keeps the JS thread free. Serve the worker an
  // ordinary Wasm URL regardless of the static host's compression settings.
  const stream = asset.body.pipeThrough(new DecompressionStream("gzip"));
  const module = await new Response(stream, {
    headers: { "Content-Type": "application/wasm" },
  }).blob();
  signal.throwIfAborted();
  const w = new Worker("/generated/db.worker.js");
  worker = w;
  const db = new duck.AsyncDuckDB(new duck.VoidLogger(), w);
  const moduleURL = URL.createObjectURL(module);
  try {
    await Promise.race([
      db.instantiate(moduleURL),
      new Promise<never>((_, reject) => {
        w.addEventListener(
          "error",
          () => reject(Error("Database worker unavailable")),
          { once: true },
        );
      }),
    ]);
  } finally {
    URL.revokeObjectURL(moduleURL);
  }
  await db.open({ query: { castBigIntToDouble: false } });
  const file = await fetch("/generated/gold.parquet", { signal });
  if (!file.ok) throw Error("Gold download failed");
  await db.registerFileBuffer(
    "gold.parquet",
    new Uint8Array(await file.arrayBuffer()),
  );
  const c = await db.connect();
  await c.query("SET memory_limit='128MB'");
  await c.query(
    "SET custom_extension_repository='" + location.origin + "/generated'",
  );
  await c.query("LOAD parquet");
  await c.query(`CREATE TABLE gold AS SELECT store_id,region_id, sales, total_cents,
     CAST(date_diff('minute', TIMESTAMP '2025-01-01', "window"."start") / 15 AS INTEGER) AS slot
     FROM read_parquet('gold.parquet')`);
  const [r] = (
    await c.query(
      "SELECT COUNT(*) AS n,SUM(sales)::BIGINT AS s,SUM(total_cents)::BIGINT AS c,MIN(slot) AS lo,MAX(slot) AS hi FROM gold",
    )
  ).toArray();
  if (
    Number(r.n) !== 48000 ||
    Number(r.s) !== 10000000 ||
    Number(r.c) !== 1000729596556 ||
    r.lo !== 0 ||
    r.hi !== 95
  )
    throw Error("Gold validation failed");
  return c;
}
function connection() {
  if (unavailable)
    throw Error("DuckDB unavailable. Retry from Overview or reload the page.");
  if (!ready) {
    const { signal } = generation;
    ready = connect(signal).catch((error) => {
      if (signal.aborted) throw error;
      unavailable = true;
      worker?.terminate();
      throw error;
    });
  }
  return ready;
}
export async function readSlice(f: Filters): Promise<Slice> {
  const c = await connection();
  const where = condition(f);
  async function sums(key: string) {
    const res = await c.query(
      "SELECT " +
        key +
        " AS id, SUM(sales)::BIGINT AS sales, SUM(total_cents)::BIGINT AS cents FROM gold WHERE " +
        where +
        " GROUP BY 1 ORDER BY 1",
    );
    return res.toArray().map((v): Point => ({
      id: Number(v.id),
      sales: Number(v.sales),
      cents: Number(v.cents),
    }));
  }
  return { stores: await sums("store_id"), trend: await sums("slot") };
}
export async function explore(source: string) {
  const query = validateSQL(source);
  const db = await connection();
  const result = await db.query(query);
  const cols = result.schema.fields.map((f) => f.name);
  return {
    cols,
    rows: Array.from({ length: result.numRows }, (_, i) =>
      cols.map((_, col) => String(result.getChildAt(col)?.get(i) ?? "NULL")),
    ),
  };
}
export function timeout<T>(
  task: Promise<T>,
  ms = 35000,
  consumer?: AbortSignal,
) {
  const { signal } = generation;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!signal.aborted && !consumer?.aborted) {
        reset();
        unavailable = true;
      }
      reject(Error("Query timed out. Retry or simplify your query."));
    }, ms);
    task
      .then(
        (value) =>
          signal.aborted ? reject(Error("Connection reset")) : resolve(value),
        reject,
      )
      .finally(() => clearTimeout(timer));
  });
}
export function fallback(f: Filters): Promise<Slice> {
  return new Promise((resolve, reject) => {
    const w = new Worker("/grid.worker.js");
    const timer = setTimeout(fail, 10000);
    function stop() {
      clearTimeout(timer);
      w.terminate();
    }
    function fail() {
      stop();
      reject(Error("Unable to load verified grid"));
    }
    w.onmessage = (e) => {
      stop();
      if (e.data) resolve(e.data);
      else fail();
    };
    w.onerror = fail;
    w.postMessage(f);
  });
}
