export type Point = { id: number; cents: number; sales: number };
export type Slice = { stores: Point[]; trend: Point[] };
export type Filters = {
  start: number;
  end: number;
  store: number;
  region: number;
};
export const full: Filters = { start: 0, end: 96, store: -1, region: -1 };
export const storeName = (id: number) => "Store " + String(id).padStart(3, "0");
export const regionName = (id: number) =>
  "Region " + String(id).padStart(2, "0");
export const num = (n: number) => n.toLocaleString("en-US");
export const money = (c: number) =>
  "$" + num(Math.floor(c / 100)) + "." + String(c % 100).padStart(2, "0");
export const clock = (i: number) =>
  String(Math.floor(i / 4)).padStart(2, "0") +
  ":" +
  String((i % 4) * 15).padStart(2, "0");
export const average = (r: Point) =>
  r.sales ? Math.floor((r.cents + Math.floor(r.sales / 2)) / r.sales) : 0;
export function group(rows: Point[], key: (r: Point) => number) {
  const groups = new Map<number, Point>();
  for (const r of rows) {
    const id = key(r),
      v = groups.get(id) ?? { id, sales: 0, cents: 0 };
    v.sales += r.sales;
    v.cents += r.cents;
    groups.set(id, v);
  }
  return Array.from(groups.values());
}
export const total = (rows: Point[]) =>
  group(rows, () => 0)[0] ?? { id: 0, sales: 0, cents: 0 };
export function condition(f: Filters) {
  const { start, end, region, store } = f;
  if (
    ![start, end, store, region].every(Number.isInteger) ||
    start < 0 ||
    start >= end ||
    end > 96 ||
    region < -1 ||
    region > 9 ||
    store < -1 ||
    store > 499
  )
    throw Error("Invalid time or location");
  return (
    "slot >= " +
    start +
    " AND slot < " +
    end +
    (store >= 0 ? " AND store_id = " + store : "") +
    (region >= 0 ? " AND region_id = " + region : "")
  );
}
export function validateSQL(source: string) {
  const sql = source.trim().replace(/;$/, "");
  if (
    sql.length > 1200 ||
    !/^select\s/i.test(sql) ||
    !/^[-\sa-z0-9_,()*=<>]+$/i.test(sql) ||
    /--|\/|\*\*|\)\s*\(/.test(sql)
  )
    throw Error(
      "Enter one short SELECT on gold. No comments, strings or extra statements.",
    );
  const words = sql.toLowerCase().match(/[a-z_][a-z_0-9]*/g) ?? [];
  const allowed =
    "select from gold store_id region_id slot sales total_cents sum count min max avg as where between and or group by order asc desc limit transactions revenue_cents stores windows".split(
      " ",
    );
  if (
    words.some((w) => !allowed.includes(w)) ||
    words.filter((w) => w === "select").length !== 1 ||
    words.filter((w) => w === "from").length !== 1 ||
    words.filter((w) => w === "gold").length !== 1 ||
    !/\bfrom\s+gold\s*(where\b|group\b|order\b|limit\b|$)/i.test(sql) ||
    /[()]/.test(
      sql.replace(
        /\b(sum|count|max|min|avg)\s*\(\s*(\*|store_id|region_id|slot|sales|total_cents)\s*\)/gi,
        "",
      ),
    ) ||
    sql.split("(").length > 13 ||
    /\bfrom\s+gold\s*,/i.test(sql)
  )
    throw Error(
      "Use one gold table and supported columns, aggregates and clauses. See the examples for aliases.",
    );
  return "SELECT * FROM (" + sql + ") AS limited_rows LIMIT 100";
}
