import { useState } from "react";
import { Play } from "lucide-react";
import { Button } from "./ui/button";
import { explore, timeout } from "@/lib/db";
const examples = [
  [
    "Top stores",
    "SELECT store_id, SUM(total_cents) AS revenue_cents, SUM(sales) AS transactions\nFROM gold GROUP BY store_id\nORDER BY revenue_cents DESC LIMIT 10",
  ],
  [
    "Regions",
    "SELECT region_id, SUM(sales) AS transactions\nFROM gold GROUP BY region_id ORDER BY transactions DESC",
  ],
  [
    "First hour",
    "SELECT slot, SUM(total_cents) AS revenue_cents\nFROM gold WHERE slot BETWEEN 0 AND 3 GROUP BY slot ORDER BY slot",
  ],
  [
    "Reconcile",
    "SELECT COUNT(*) AS windows, SUM(total_cents) AS revenue_cents, SUM(sales) AS transactions\nFROM gold",
  ],
];
export default function Explorer() {
  const [sql, edit] = useState(examples[0][1]),
    [result, set] = useState<Awaited<ReturnType<typeof explore>>>(),
    [pending, busy] = useState(false),
    [error, fail] = useState("");
  function change(v: string) {
    edit(v);
    fail("");
    set(undefined);
  }
  async function run() {
    busy(true);
    fail("");
    set(undefined);
    try {
      set(await timeout(explore(sql)));
    } catch (e) {
      fail(
        e instanceof Error
          ? e.message
          : "Query failed. Check WebAssembly support and reload.",
      );
    } finally {
      busy(false);
    }
  }
  return (
    <>
      <section className="panel prose">
        <h2>Gold · 48,000 rows</h2>
        <p>
          Query the full batch dataset independently of dashboard filters. Slot
          0 starts at 00:00 UTC. Each slot spans 15 minutes.
        </p>
        <div className="flex gap-2 flex-wrap">
          {["store_id", "region_id", "slot", "sales", "total_cents"].map(
            (k) => (
              <code key={k}>{k}</code>
            ),
          )}
        </div>
        <div className="flex gap-2 flex-wrap">
          {examples.map(([k, q]) => (
            <Button
              size="sm"
              disabled={pending}
              key={k}
              onClick={() => change(q)}
            >
              {k}
            </Button>
          ))}
        </div>
        <textarea
          aria-label="SQL query"
          spellCheck={false}
          disabled={pending}
          value={sql}
          maxLength={1200}
          onChange={(e) => change(e.target.value)}
        />
        <div className="line wrap">
          <small>Read only · up to 100 rows · 35 s timeout</small>
          <Button variant="default" disabled={pending} onClick={run}>
            <Play />
            {pending ? "Running…" : "Run query"}
          </Button>
        </div>
        <details>
          <summary>Supported syntax</summary>
          <p>
            One SELECT from gold. Use numeric filters, BETWEEN, GROUP BY, ORDER
            BY, LIMIT, SUM, COUNT, MIN, MAX and AVG. Supported aliases are
            revenue_cents, transactions, stores and windows. Use unique column
            names. SQL requires WebAssembly.
          </p>
        </details>
      </section>
      {error && (
        <p role="alert" className="panel negative">
          {error}
        </p>
      )}
      {result && (
        <section className="panel prose">
          <h2 role="status">
            {result.rows.length
              ? result.rows.length + " rows returned"
              : "No rows matched"}
          </h2>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {result.cols.map((n, i) => (
                    <th key={i}>{n}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
