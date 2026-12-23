// Read-only, store-major grid of (sales, cents) derived from the same Parquet file.
let grid;
onmessage = async ({ data: { start, end, store, region } }) => {
  try {
    if (!grid) {
      const r = await fetch("/generated/grid.bin");
      if (!r.ok) throw Error();
      const buf = await r.arrayBuffer();
      if (buf.byteLength !== 384000) throw Error();
      grid = new DataView(buf);
    }
    const stores = [],
      trend = Array.from({ length: end - start }, (_, i) => ({
        id: start + i,
        sales: 0,
        cents: 0,
      }));
    for (let id = 0; id < 500; id++) {
      if ((store >= 0 && id !== store) || (region >= 0 && id % 10 !== region))
        continue;
      const row = { id, sales: 0, cents: 0 };
      for (const point of trend) {
        const at = (id * 96 + point.id) * 8;
        const sales = grid.getUint32(at, true),
          cents = grid.getUint32(at + 4, true);
        row.sales += sales;
        row.cents += cents;
        point.sales += sales;
        point.cents += cents;
      }
      stores.push(row);
    }
    postMessage({ stores, trend });
  } catch {
    postMessage(null);
  }
};
