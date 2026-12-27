import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import Link, { navigate } from "./link";
import {
  DollarSign,
  ReceiptText,
  ShoppingBag,
  Store,
  ArrowUpRight,
  ChevronRight,
  ArrowUpDown,
  Search,
  ChevronLeft,
  ArrowLeft,
} from "lucide-react";
import { Button } from "./ui/button";
import { Segments, Location } from "./controls";
import {
  type Point,
  type Slice,
  type Filters,
  group,
  total,
  clock,
  money,
  num,
  storeName,
  regionName,
  average,
} from "@/lib/model";
import { readSlice, timeout, fallback } from "@/lib/db";
const Chart = dynamic(() => import("./chart"), {
  ssr: false,
  loading: () => <div className="loading">Drawing chart…</div>,
});
const colors = [
  "#0caa99",
  "#4479d8",
  "#8669cc",
  "#f2ae55",
  "#5496ad",
  "#e37775",
  "#394e80",
  "#80c5af",
  "#af88bb",
  "#98abc6",
];
function Metrics({ data }: { data: Slice }) {
  const t = total(data.stores);
  const rows = [
    [DollarSign, "Total revenue", money(t.cents), "Sum of sales in USD"],
    [ReceiptText, "Transactions", num(t.sales), "Unique sales"],
    [ShoppingBag, "Avg. transaction", money(average(t)), "Revenue per sale"],
    [
      Store,
      "Active stores",
      num(data.stores.length),
      group(data.stores, (p) => p.id % 10).length + " regions represented",
    ],
  ] as const;
  return (
    <div className="metrics">
      {rows.map(([Icon, label, value, note]) => (
        <div className="panel metric" key={label}>
          <div className="flex items-center gap-2">
            <i>
              <Icon />
            </i>
            {label}
          </div>
          <strong>{value}</strong>
          <small>{note.replace("1 regions", "1 region")}</small>
        </div>
      ))}
    </div>
  );
}
function Trend({
  data,
  dark,
  other,
  names,
}: {
  data: Slice;
  dark: boolean;
  other?: Slice;
  names?: string[];
}) {
  const [metric, pick] = useState(0),
    [step, interval] = useState(1);
  const series = [data, ...(other ? [other] : [])].map((s) =>
    step ? group(s.trend, (p) => Math.floor(p.id / 4) * 4) : s.trend,
  );
  const points = series[0],
    tone = dark ? "#a0b1c9" : "#63738b",
    teal = dark ? "#39dbc4" : "#009d8d";
  const format = (v: number) => (metric ? num(v) : money(v));
  const values = series.map((row) =>
    row.map((p) => (metric ? p.sales : p.cents)),
  );
  const title = metric ? "Transactions" : "Revenue";
  const labels = points.map((p, i) => clock(i ? p.id : data.trend[0].id));
  const end = data.trend.at(-1)!.id + 1;
  return (
    <section className="panel trend">
      <div className="line">
        <h2>Sales trend</h2>
        <Segments
          options={["Revenue", "Transactions"]}
          active={metric}
          onChange={pick}
          label="Trend metric"
        />
      </div>
      <div className="line subline">
        <div className="legend">
          {(names ?? [metric ? "Transactions" : "Revenue (USD)"]).map(
            (s, i) => (
              <span key={s}>
                <i style={{ background: i ? colors[1] : teal }} />
                {s}
              </span>
            ),
          )}
        </div>
        <select
          aria-label="Trend interval"
          value={step}
          onChange={(e) => interval(+e.target.value)}
        >
          <option value={1}>Hourly</option>
          <option value={0}>15 min</option>
        </select>
      </div>
      <div className="plot">
        <Chart
          label={
            title +
            " by UTC time. " +
            points.length +
            " intervals. Peak " +
            format(Math.max(...values[0]))
          }
          options={{
            grid: {
              left: 6,
              right: 18,
              top: 16,
              bottom: 5,
              containLabel: true,
            },
            tooltip: {
              trigger: "axis",
              confine: true,
              formatter: (ps: { dataIndex: number }[]) => {
                const i = ps[0].dataIndex;
                return (
                  labels[i] +
                  " – " +
                  clock(points[i + 1]?.id ?? end) +
                  " UTC<br/>" +
                  values
                    .map(
                      (v, j) =>
                        (names?.[j] ?? title) + ": <b>" + format(v[i]) + "</b>",
                    )
                    .join("<br/>")
                );
              },
            },
            xAxis: {
              type: "category",
              boundaryGap: false,
              data: labels,
              axisLine: { show: false },
              axisTick: { show: false },
              axisLabel: {
                color: tone,
                margin: 15,
                hideOverlap: true,
                fontSize: 11,
              },
            },
            yAxis: {
              type: "value",
              scale: true,
              splitNumber: 5,
              axisLabel: {
                color: tone,
                fontSize: 11,
                formatter: (n: number) =>
                  (metric ? "" : "$") +
                  Intl.NumberFormat("en-US", {
                    notation: "compact",
                    maximumSignificantDigits: 5,
                  }).format(metric ? n : n / 100),
              },
              splitLine: {
                lineStyle: {
                  color: dark ? "#304258" : "#e1e7ee",
                  type: "dashed",
                },
              },
            },
            series: values.map((v, i) => ({
              name: names?.[i] ?? title,
              type: "line",
              smooth: 0.19,
              symbol: "circle",
              showSymbol: v.length === 1,
              symbolSize: 7,
              data: v,
              color: i ? colors[1] : teal,
              lineStyle: { width: 2.5 },
              areaStyle: other
                ? undefined
                : {
                    color: {
                      type: "linear",
                      x: 0,
                      x2: 0,
                      y: 0,
                      y2: 1,
                      colorStops: [
                        { offset: 0, color: "rgba(18,180,161,.32)" },
                        { offset: 1, color: "rgba(18,180,161,.015)" },
                      ],
                    },
                  },
            })),
          }}
        />
      </div>
    </section>
  );
}
function Regions({
  data,
  dark,
  filter,
}: {
  data: Slice;
  dark: boolean;
  filter: (id: number) => void;
}) {
  const regions = group(data.stores, (p) => p.id % 10).sort(
    (a, b) => b.cents - a.cents,
  );
  const t = total(regions);
  return (
    <section className="panel regions">
      <h2>Revenue by region</h2>
      <div className="pie">
        <Chart
          label={
            "Regional revenue. " +
            regionName(regions[0].id) +
            " leads at " +
            money(regions[0].cents)
          }
          click={(i) => filter(regions[i].id)}
          options={{
            color: regions.map((p) => colors[p.id]),
            tooltip: { confine: true, trigger: "item", valueFormatter: money },
            series: [
              {
                type: "pie",
                radius: ["68%", "94%"],
                label: { show: false },
                itemStyle: {
                  borderColor: dark ? "#152235" : "#fff",
                  borderWidth: 2,
                  borderRadius: 3,
                },
                data: regions.map((r) => ({
                  value: r.cents,
                  name: regionName(r.id),
                })),
              },
            ],
          }}
        />
        <div className="center">
          <b>{regions.length}</b>
          <small>{regions.length === 1 ? "Region" : "Regions"}</small>
        </div>
      </div>
      <div className="shares">
        {regions.map((p) => (
          <button
            key={p.id}
            onClick={() => filter(p.id)}
            title={money(p.cents) + " · " + num(p.sales) + " sales"}
          >
            <i style={{ background: colors[p.id] }} />
            {regionName(p.id)}
            <b>{((100 * p.cents) / t.cents).toFixed(2)}%</b>
          </button>
        ))}
      </div>
    </section>
  );
}
function Ranking({
  data,
  drill,
  short = false,
}: {
  data: Slice;
  drill: (id: number) => void;
  short?: boolean;
}) {
  const [q, set] = useState(""),
    [sort, order] = useState(3),
    [asc, direction] = useState(false),
    [page, go] = useState(0);
  const list = data.stores.filter((p) =>
    storeName(p.id).toLowerCase().includes(q.toLowerCase().trim()),
  );
  const key = (p: Point) =>
    [p.id, p.id % 10, p.sales, p.cents, average(p)][sort];
  list.sort((a, b) => (asc ? 1 : -1) * (key(a) - key(b)) || a.id - b.id);
  const n = short ? 5 : 12;
  return (
    <section className="panel ranks">
      <div className="line">
        <h2>{short ? "Top stores" : "Store rankings"}</h2>
        {short ? (
          <Link href="/stores/" className="action" onClick={() => drill(-1)}>
            View all <ArrowUpRight />
          </Link>
        ) : (
          <label className="search">
            <Search />
            <input
              value={q}
              aria-label="Search rankings"
              onChange={(e) => {
                set(e.target.value);
                go(0);
              }}
              placeholder="Search stores"
            />
          </label>
        )}
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {["Store", "Region", "Transactions", "Revenue", "Avg. sale"]
                .slice(0, short ? 4 : 5)
                .map((s, i) => (
                  <th
                    key={i}
                    aria-sort={
                      sort === i ? (asc ? "ascending" : "descending") : "none"
                    }
                  >
                    {short ? (
                      s
                    ) : (
                      <button
                        onClick={() => {
                          go(0);
                          order(i);
                          direction(i === sort ? !asc : i < 2);
                        }}
                      >
                        {s} <ArrowUpDown />
                      </button>
                    )}
                  </th>
                ))}
              <th aria-label="Open store" />
            </tr>
          </thead>
          <tbody>
            {list.slice(page * n, page * n + n).map((p, i) => (
              <tr key={p.id} onClick={() => drill(p.id)}>
                <td>
                  <Link
                    href="/stores/"
                    onClick={(e) => {
                      e.stopPropagation();
                      drill(p.id);
                    }}
                  >
                    <span>{String(page * n + i + 1).padStart(2, "0")}</span>
                    {storeName(p.id)}
                  </Link>
                </td>
                <td>{regionName(p.id % 10)}</td>
                <td>{num(p.sales)}</td>
                <td>
                  <b>{money(p.cents)}</b>
                </td>
                {!short && <td>{money(average(p))}</td>}
                <td>
                  <ChevronRight />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!list.length && (
        <p className="p-5" role="status">
          No stores match this search.
        </p>
      )}
      {!short && list.length > 0 && (
        <div className="line pt-4">
          <small>
            {page * n + 1}–{Math.min(list.length, page * n + n)} of{" "}
            {list.length}
          </small>
          <div className="flex gap-2">
            <Button
              size="icon"
              aria-label="Previous page"
              disabled={!page}
              onClick={() => go(page - 1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              size="icon"
              aria-label="Next page"
              disabled={(page + 1) * n >= list.length}
              onClick={() => go(page + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
type Props = { data: Slice; dark: boolean };
export function Overview({
  data,
  dark,
  drill,
  filter,
}: Props & { drill: (id: number) => void; filter: (id: number) => void }) {
  const peak = [...data.trend].sort((a, b) => b.sales - a.sales).slice(0, 5);
  return (
    <>
      <Metrics data={data} />
      <div className="split">
        <Trend data={data} dark={dark} />
        <Regions data={data} dark={dark} filter={filter} />
        <Ranking
          short
          data={data}
          drill={(id) => {
            drill(id);
            if (id >= 0) navigate("/stores/");
          }}
        />
        <section className="panel peaks">
          <h2>Busiest windows</h2>
          <p>Transactions per 15 minutes · UTC</p>
          {peak.map((p) => (
            <div key={p.id}>
              <span>
                {clock(p.id)} – {clock(p.id + 1)}
              </span>
              <b>{num(p.sales)}</b>
              <i>
                <span
                  style={{ width: (100 * p.sales) / peak[0].sales + "%" }}
                />
              </i>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
export function Stores({
  data,
  f,
  dark,
  focused,
  focus,
}: Props & {
  f: Filters;
  focused: number | null;
  focus: (id: number | null) => void;
}) {
  const [peer, compare] = useState(-1),
    [comparison, set] = useState<{ key: string; rows: Slice[] }>(),
    [error, fail] = useState(false);
  const id = focused ?? -1;
  const key = JSON.stringify([f, id, peer]);
  const rows = comparison?.key === key ? comparison.rows : [];
  useEffect(() => {
    if (id < 0) return;
    let current = true;
    window.scrollTo(0, 0);
    const consumer = new AbortController();
    set(undefined);
    fail(false);
    Promise.all(
      [id, peer]
        .filter((i) => i >= 0)
        .map((store) => {
          const filter = { ...f, store, region: -1 };
          return timeout(readSlice(filter), 35000, consumer.signal).catch(
            () => {
              consumer.signal.throwIfAborted();
              return fallback(filter);
            },
          );
        }),
    )
      .then((v) => {
        if (current) set({ key, rows: v });
      })
      .catch(() => {
        if (current) fail(true);
      });
    return () => {
      current = false;
      consumer.abort();
    };
  }, [id, peer, f, key]);
  if (id < 0)
    return (
      <>
        <Metrics data={data} />
        <Ranking data={data} drill={focus} />
      </>
    );
  return (
    <>
      <section className="panel line wrap">
        <Button
          variant="ghost"
          onClick={() => {
            focus(null);
            compare(-1);
          }}
        >
          <ArrowLeft />
          Rankings
        </Button>
        <h2>
          {storeName(id)} · {regionName(id % 10)}
        </h2>
        <div className="flex items-center gap-2">
          <small>Compare with</small>
          <Location
            exclude={id}
            value={peer}
            label="Comparison"
            change={compare}
          />
          {peer >= 0 && (
            <Button size="sm" onClick={() => compare(-1)}>
              Clear
            </Button>
          )}
        </div>
      </section>
      {rows.length ? (
        <>
          <Metrics data={rows[0]} />
          <Trend
            data={rows[0]}
            other={rows[1]}
            names={rows.map((d) => storeName(d.stores[0].id))}
            dark={dark}
          />
          <div className="panel scroll">
            <table>
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Region</th>
                  <th>Revenue</th>
                  <th>Transactions</th>
                  <th>Avg. sale</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const p = d.stores[0];
                  return (
                    <tr key={p.id}>
                      <td>{storeName(p.id)}</td>
                      <td>{regionName(p.id % 10)}</td>
                      <td>{money(p.cents)}</td>
                      <td>{num(p.sales)}</td>
                      <td>{money(average(p))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p role="status">
          {error
            ? "Store detail unavailable. Try again."
            : "Loading comparison…"}
        </p>
      )}
    </>
  );
}
