import test from "node:test";
import assert from "node:assert/strict";
import {
  full,
  group,
  total,
  average,
  clock,
  money,
  condition,
  validateSQL,
} from "../src/lib/model";
import initial from "../src/generated/initial.json";
import evidence from "../src/generated/evidence.json";
import { readFileSync } from "node:fs";
test("Both axes independently reconcile the manifest", () => {
  const rows = total(initial.stores);
  assert.deepEqual(rows, total(initial.trend));
  assert.equal(rows.sales, 10_000_000);
  assert.equal(rows.cents, 1_000_729_596_556);
  assert.equal(average(rows), 100073);
  assert.equal(money(rows.cents), "$10,007,295,965.56");
  assert.equal(group(initial.stores, (r) => r.id % 10).length, 10);
  assert.equal(initial.stores[0].sales, 385174);
});
test("Fallback grid reconciles every store and UTC quarter", () => {
  const grid = readFileSync("public/generated/grid.bin");
  const times = initial.trend.map(({ id }) => ({ id, sales: 0, cents: 0 }));
  for (const store of initial.stores) {
    let sales = 0,
      cents = 0;
    for (const t of times) {
      const k = 8 * (store.id * 96 + t.id);
      const n = grid.readUInt32LE(k),
        c = grid.readUInt32LE(k + 4);
      sales += n;
      cents += c;
      t.sales += n;
      t.cents += c;
    }
    assert.deepEqual({ id: store.id, sales, cents }, store);
  }
  assert.deepEqual(times, initial.trend);
});
test("UTC bounds, invalid inputs and store zero", () => {
  assert.equal(clock(96), "24:00");
  assert.equal(clock(1), "00:15");
  assert.equal(
    condition({ ...full, store: 0, end: 1 }),
    "slot >= 0 AND slot < 1 AND store_id = 0",
  );
  for (const invalid of [
    { end: 0 },
    { end: 97 },
    { store: 500 },
    { start: -1 },
    { region: 1.2 },
  ])
    assert.throws(() => condition({ ...full, ...invalid }));
});
test("SQL editor only accepts bounded single-table reads", () => {
  assert.match(validateSQL("select sum(sales) from gold;"), /LIMIT 100$/);
  for (const s of [
    "DROP TABLE gold",
    "select * from gold;select * from gold",
    "select * from gold, gold",
    "select * from read_csv(1)",
    "select * from gold where sleep(99)",
    "select * from gold join gold",
    "select * from gold -- comment",
    "select * from gold where slot in (select 1 from gold)",
  ])
    assert.throws(() => validateSQL(s));
});
test("Repeated medians and unsuccessful measurements stay visible", () => {
  const raw = evidence.series["full-raw"];
  assert.equal((raw[0].time / raw[3].time).toFixed(2), "1.81");
  assert.deepEqual(
    evidence.checks.map((x) => x.pass),
    [false, true],
  );
  assert.equal(evidence.streams.filter((s) => !s.pass).length, 3);
});
