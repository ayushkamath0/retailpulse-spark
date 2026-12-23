import dynamic from "next/dynamic";
import { useState } from "react";
import {
  Fingerprint,
  Clock3,
  Coins,
  CheckCheck,
  Server,
  Layers3,
  Filter,
  Database,
  ChartColumn,
  SquareTerminal,
  ArrowDown,
  Radio,
} from "lucide-react";
import { Segments } from "./controls";
import evidence from "@/generated/evidence.json";
import { money, num } from "@/lib/model";
const Chart = dynamic(() => import("./chart"), { ssr: false });
const { manifest: m, streams, checks, series } = evidence;
function Quality() {
  return (
    <>
      <section className="panel">
        <h2>Batch reconciliation</h2>
        <p>Recorded input manifest · one synthetic day</p>
        <div className="flow">
          {[
            [m.bronze_sales, "Input events"],
            [m.duplicate_rows, "Replays removed"],
            [m.distinct_ids, "Unique sales"],
            [m.expected_gold.gold_windows, "Gold groups"],
          ].map(([n, label]) => (
            <div key={label}>
              <strong>{num(Number(n))}</strong>
              {label}
            </div>
          ))}
        </div>
      </section>
      <div className="pairs">
        {(
          [
            [
              Fingerprint,
              "Replay handling",
              num(m.duplicate_rows) +
                " repeated sale IDs account for " +
                m.duplicates_pct_of_unique +
                "% of unique sales. The generator emits identical copies. Deduplication cannot resolve conflicting versions.",
            ],
            [
              Clock3,
              "Late arrivals",
              num(m.late_unique_sales) +
                " unique sales were delayed by up to " +
                m.max_late_seconds / 60 +
                " minutes. This is a generator statistic, not a count of watermark drops.",
            ],
            [
              Coins,
              "Financial accuracy",
              money(m.unique_cents) +
                " after removing " +
                money(m.bronze_cents - m.unique_cents) +
                " in replays. Integer-cent sums were checked against a separate decimal aggregation across all 48,000 groups.",
            ],
            [
              CheckCheck,
              "Recorded regression suite",
              "21 tests passed on the pipeline revision. Fixtures cover exact sums, boundary times, deterministic routing, replay handling and checkpoint restart.",
            ],
          ] as const
        ).map(([Icon, title, body]) => (
          <article key={title} className="panel">
            <Icon />
            <h2>{title}</h2>
            <p>{body}</p>
          </article>
        ))}
      </div>
      <section className="panel prose">
        <h2>Streaming fixture · recorded results</h2>
        <p>
          A fresh JVM resumed the file stream with the same query ID and a new
          run ID. It retained the open window, earlier sale IDs, committed
          output and the 00:20 UTC watermark after an orderly stop.
        </p>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Event time (UTC)</th>
                <th>Relative to watermark</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {["00:19:59.999", "00:20:00.000", "00:20:00.001"].map((s, i) => (
                <tr key={s}>
                  <td>{s}</td>
                  <td>{["−1 ms", "At threshold", "+1 ms"][i]}</td>
                  <td>{i === 2 ? "Retained" : "Dropped"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          These are observed micro-batch outcomes with a 160-minute delay.
          Arrival order can affect eviction. Recovery during a failed commit and
          broker replay remain untested.
        </p>
      </section>
    </>
  );
}
const experiments = [
  [
    "full-raw",
    "Repeated · 10M · raw clock",
    "Local slots",
    "Three fresh JVMs per setting. The raw clock tracked the Windows host closely in a separate check.",
  ],
  [
    "full",
    "Repeated · 10M · first series",
    "Local slots",
    "The first series favored four slots. WSL clock drift affected absolute timing. No durations were corrected.",
  ],
  [
    "quick",
    "Repeated · 200K · smoke test",
    "Local slots",
    "A smaller workload measured with the default Python timer.",
  ],
  [
    "e1-strong",
    "E1 · Strong scaling",
    "Local slots",
    "Fixed volume of 10 million sales. Historical single runs gave 2.76× at eight slots.",
  ],
  [
    "e2-weak",
    "E2 · Weak scaling",
    "Local slots",
    "Each additional slot adds 1.25 million unique sales and two shuffle partitions.",
  ],
  [
    "e3-shuffle",
    "E3 · Shuffle partitions",
    "Partitions",
    "Eight slots, 10 million sales. Additional partitions increased task scheduling work.",
  ],
  [
    "e4-skew",
    "E4 · Hot-store salting",
    "Salt buckets",
    "Store 000 handled about 20 times the ordinary median. Eight salt buckets split the hot key before a second aggregation.",
  ],
  [
    "stream",
    "E5 · Streaming throughput",
    "Offered sales/s",
    "10-second triggers after 40 seconds of warmup. At least five eligible batches are required.",
  ],
] as const;
function Rates({ rows }: { rows: typeof checks }) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {[
              "Offered/s",
              "Observed/s",
              "Target",
              "Batches",
              "p95 trigger",
              "Outcome",
            ].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.duration + "-" + r.rate}>
              <td>{num(r.rate)}</td>
              <td>{r.observed.toFixed(2)}</td>
              <td>{r.duration}s</td>
              <td>{r.batches}</td>
              <td>{r.p95} ms</td>
              <td className={r.pass ? "positive" : "negative"}>
                {r.pass ? "Pass" : "Fail"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Performance({ dark }: { dark: boolean }) {
  const [i, set] = useState(0),
    [mode, pick] = useState(0);
  const [key, title, axis, note] = experiments[i];
  const rows = key === "stream" ? [] : series[key];
  const baseline = series["full-raw"];
  const speed = mode === 1,
    canSpeed = i < 4;
  const tone = dark ? "#bdcde0" : "#52657c";
  return (
    <>
      <section className="panel result">
        <h2>{baseline.at(-1)!.speed.toFixed(2)}× speedup</h2>
        <p>
          10M sales · one to eight local slots · repeated medians of{" "}
          {baseline[0].time.toFixed(2)} s and {baseline.at(-1)!.time.toFixed(2)}{" "}
          s
        </p>
      </section>
      <section className="panel prose">
        <div className="line wrap">
          <select
            aria-label="Experiment"
            value={i}
            onChange={(e) => {
              set(+e.target.value);
              pick(0);
            }}
          >
            {["Repeated measurements", "Historical · single runs"].map(
              (s, j) => (
                <optgroup key={s} label={s}>
                  {experiments.map(
                    (e, k) =>
                      k < 3 === (j === 0) && (
                        <option value={k} key={k}>
                          {e[1]}
                        </option>
                      ),
                  )}
                </optgroup>
              ),
            )}
          </select>
          {canSpeed && (
            <Segments
              label="Measure"
              options={["Runtime", "Speedup"]}
              active={mode}
              onChange={pick}
            />
          )}
        </div>
        <h2>
          {i < 3
            ? "Repeated measurements · December 22"
            : "Historical single runs · December 1"}
        </h2>
        <p>{note}</p>
        {key === "stream" ? (
          <Rates rows={streams} />
        ) : (
          <>
            <div className="benchplot">
              <Chart
                label={title + " · " + axis}
                options={{
                  tooltip: { trigger: "axis", confine: true },
                  grid: { left: 58, right: 14, bottom: 48, top: 26 },
                  xAxis: {
                    type: "category",
                    data: rows.map((r) => r.x),
                    axisLabel: { color: tone },
                    name: axis,
                    nameLocation: "center",
                    nameGap: 30,
                    nameTextStyle: { color: tone },
                  },
                  yAxis: {
                    type: "value",
                    axisLabel: {
                      formatter: speed ? "{value}×" : "{value}s",
                      color: tone,
                    },
                    splitLine: {
                      lineStyle: { color: dark ? "#344357" : "#e8ecf3" },
                    },
                  },
                  series: [
                    {
                      type: "bar",
                      name: speed ? "Speedup" : "Runtime (s)",
                      barMaxWidth: 62,
                      itemStyle: {
                        color: "#109d90",
                        borderRadius: [5, 5, 0, 0],
                      },
                      label: { show: true, position: "top", color: tone },
                      data: rows.map(
                        (r) => +(speed ? r.speed : r.time).toFixed(2),
                      ),
                    },
                  ],
                }}
              />
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>{axis}</th>
                    {i < 3 && (
                      <>
                        <th>Trials (s)</th>
                        <th>Range (s)</th>
                      </>
                    )}
                    <th>{i < 3 ? "Median" : "Runtime"}</th>
                    {canSpeed && <th>Speedup</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.x}>
                      <td>{r.x}</td>
                      {i < 3 && (
                        <>
                          <td>{r.runs.map((t) => t.toFixed(2)).join(" · ")}</td>
                          <td>
                            {Math.min(...r.runs).toFixed(2)} –{" "}
                            {Math.max(...r.runs).toFixed(2)}
                          </td>
                        </>
                      )}
                      <td>{r.time.toFixed(2)} s</td>
                      {canSpeed && <td>{r.speed.toFixed(2)}×</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      <section className="panel prose">
        <h2>Streaming follow-up · December 22</h2>
        <Rates rows={checks} />
        <p>
          The 55-second check missed the five-batch minimum. The separate
          80-second check passed. Trigger alignment and clock drift limit both
          observations. Sustained capacity remains unproven.
        </p>
      </section>
      <section className="panel prose">
        <h2>Test environment and scope</h2>
        <p>
          Intel Core i7-1255U · Windows 11 · WSL2 Ubuntu 24.04 · Python 3.12 ·
          Java 17 · PySpark 4.0.3. Local execution with adaptive query execution
          off. The repeated 10M runs used a 4 GiB heap, 16 shuffle partitions
          and eight salt buckets.
        </p>
        <p>
          Timing covers the Bronze filter through the Gold signature. Startup,
          preparation, warmup and file writes are excluded. Ratios use unrounded
          durations. Neither series establishes an optimal slot count or
          distributed scaling.
        </p>
      </section>
    </>
  );
}
function Pipeline() {
  const [mode, set] = useState(0);
  const stages = [
    [
      Server,
      "Generate",
      mode
        ? "Spark rate source with deterministic replays and accelerated event time."
        : "10 million synthetic sales across 500 stores, including a deliberately skewed store.",
    ],
    [
      Layers3,
      "Bronze",
      mode
        ? "Micro-batches carry event timestamps and sale IDs."
        : "32 Snappy Parquet files include 200,000 identical replays.",
    ],
    [
      Filter,
      "Silver",
      mode
        ? "A 160-minute watermark bounds ID state. A broadcast join adds the store region."
        : "Deduplicate by sale ID and broadcast the 500-store dimension to attach regions.",
    ],
    [
      Database,
      "Gold",
      mode
        ? "Append closed 15-minute windows to Parquet. A checkpoint persists offsets and state."
        : "Salt the busiest store, sum integer cents and recombine 15-minute UTC windows in Parquet.",
    ],
    [
      SquareTerminal,
      "DuckDB-Wasm",
      "Read the saved 48,000 batch groups in a browser worker. SQL filters by window, store and region.",
    ],
    [
      ChartColumn,
      "RetailPulse",
      "React and ECharts display the verified batch snapshot and historical evidence.",
    ],
  ] as const;
  return (
    <>
      <section className="panel prose">
        <div className="line wrap">
          <h2>Implemented data flow</h2>
          <Segments
            label="Pipeline path"
            options={["Batch", "Streaming"]}
            active={mode}
            onChange={set}
          />
        </div>
        <div className="path">
          {stages.slice(0, mode ? 4 : 6).map(([Icon, title, body], i) => (
            <div key={title}>
              <i>
                <Icon />
              </i>
              <div>
                <h3>{title}</h3>
                <p>{body}</p>
              </div>
              {i < (mode ? 3 : 5) && <ArrowDown />}
            </div>
          ))}
        </div>
        {mode === 1 && (
          <p>
            The streaming experiment stops at its own Parquet sink. The
            dashboard reads batch output only.
          </p>
        )}
      </section>
      <section className="panel prose">
        <Radio />
        <h2>Proposed extension</h2>
        <p>
          Kafka ingestion, Delta Lake storage and a distributed cluster belong
          to the original design proposal. The implemented Spark experiments ran
          locally.
        </p>
      </section>
    </>
  );
}
export default function Evidence({
  index,
  dark,
}: {
  index: number;
  dark: boolean;
}) {
  return index === 2 ? (
    <Quality />
  ) : index === 3 ? (
    <Performance dark={dark} />
  ) : (
    <Pipeline />
  );
}
