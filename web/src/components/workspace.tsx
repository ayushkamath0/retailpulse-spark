"use client";
import { useEffect, useState } from "react";
import Link from "./link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  LayoutDashboard,
  Store,
  ShieldCheck,
  ChartNoAxesCombined,
  Workflow,
  SquareTerminal,
  PanelLeft,
  Sun,
  Moon,
  Download,
  ChevronRight,
  Database,
  Menu,
  X,
  RotateCcw,
  Layers3,
} from "lucide-react";
import { Button } from "./ui/button";
import { Period, Location } from "./controls";
import { full, type Slice, type Filters, storeName } from "@/lib/model";
import { readSlice, timeout, fallback, reset } from "@/lib/db";
import initial from "@/generated/initial.json";
import { Overview, Stores } from "./sales";
// These interactive controls must not accept input before their handlers mount.
const loading = () => <p role="status">Loading workspace…</p>;
const Evidence = dynamic(() => import("./evidence"), { ssr: false, loading });
const Explorer = dynamic(() => import("./explorer"), { ssr: false, loading });
const sections = [
  ["", "Overview", LayoutDashboard, "Sales overview"],
  ["stores", "Store analytics", Store, "Store analytics"],
  ["quality", "Data quality", ShieldCheck, "Data quality"],
  ["performance", "Performance", ChartNoAxesCombined, "Performance"],
  ["pipeline", "Pipeline", Workflow, "Pipeline architecture"],
  ["sql", "SQL explorer", SquareTerminal, "SQL explorer"],
] as const;

function download(data: Slice, f: Filters) {
  const body = [
    "store_id,region_id,sales,total_cents,first_slot,end_slot_exclusive",
    ...data.stores.map((p) =>
      [p.id, p.id % 10, p.sales, p.cents, f.start, f.end].join(","),
    ),
  ].join("\n");
  const url = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "retailpulse-2025-01-01.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function Workspace() {
  const path = usePathname().split("/")[1];
  const index = Math.max(
    0,
    sections.findIndex(([key]) => key === path),
  );
  const sales = index < 2;
  const [mounted, setMounted] = useState(false);
  const [dark, theme] = useState(false),
    [mini, collapse] = useState(false),
    [open, drawer] = useState(false);
  const [f, set] = useState(full),
    [result, update] = useState<{ key: string; rows: Slice } | null>({
      key: JSON.stringify(full),
      rows: initial,
    });
  const key = JSON.stringify(f);
  const data = result?.key === key ? result.rows : null;
  const [state, status] = useState("Snapshot"),
    [retry, attempt] = useState(0);
  const [focused, focus] = useState<number | null>(null);
  useEffect(() => {
    theme(document.documentElement.dataset.theme === "dark");
    setMounted(true);
  }, []);
  useEffect(() => {
    drawer(false);
    window.scrollTo(0, 0);
    document.title = sections[index][3] + " · RetailPulse";
  }, [index]);
  useEffect(() => {
    if (!sales) return;
    const consumer = new AbortController();
    let active = true;
    const base = f.start === 0 && f.end === 96 && f.store < 0 && f.region < 0;
    update(base ? { key, rows: initial } : null);
    status(base ? "Snapshot" : "Loading");
    async function load() {
      try {
        const rows = await timeout(readSlice(f), 35000, consumer.signal);
        if (active) {
          update({ key, rows });
          status("DuckDB-Wasm");
        }
      } catch {
        if (!active) return;
        try {
          const rows = await fallback(f);
          if (active) {
            update({ key, rows });
            status("Verified grid");
          }
        } catch {
          if (active) status("Offline");
        }
      }
    }
    load();
    return () => {
      active = false;
      consumer.abort();
    };
  }, [sales, f, key, retry]);
  function change(v: Filters) {
    set(v);
    if (v.store !== f.store || v.region !== f.region) focus(null);
  }
  function drill(id: number) {
    focus(id);
  }
  const nav = (
    <>
      <div className="brand">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path
            d="M2 16l8-5v15l-8 5zM13 6l8-5v20l-8 5zM24 14l7-5v12l-7 5z"
            fill="currentColor"
          />
        </svg>
        <strong>RetailPulse</strong>
      </div>
      <nav aria-label="Workspace">
        {sections.map(([key, label, Icon], i) => (
          <div key={key}>
            {(i === 0 || i === 2) && (
              <div className="navGroup">{i ? "Engineering" : "Analytics"}</div>
            )}
            <Link
              href={"/" + key + (key ? "/" : "")}
              aria-current={index === i ? "page" : undefined}
              aria-label={label}
              title={label}
              onClick={() => {
                drawer(false);
                if (i === 1) focus(null);
              }}
            >
              <Icon />
              <span>{label}</span>
            </Link>
          </div>
        ))}
      </nav>
      <div className="dataset">
        <Layers3 />
        <div>
          <strong>Gold dataset</strong>
          <span>48,000 rows · Parquet</span>
        </div>
      </div>
    </>
  );
  return (
    <div className={mini ? "shell compact" : "shell"}>
      <a href="#content" className="skip">
        Skip to content
      </a>
      <aside className="rail">{nav}</aside>
      <div className="work">
        <header>
          <div className="flex items-center gap-3">
            <Button
              size="icon"
              variant="ghost"
              aria-label="Toggle sidebar"
              className="desktop"
              onClick={() => collapse(!mini)}
            >
              <PanelLeft />
            </Button>
            <Dialog.Root open={open} onOpenChange={drawer}>
              <Dialog.Trigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Open navigation"
                  className="mobile"
                >
                  <Menu />
                </Button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="overlay" />
                <Dialog.Content
                  aria-describedby={undefined}
                  className="drawer rail"
                >
                  <Dialog.Title className="sr-only">Workspace</Dialog.Title>
                  {nav}
                  <Dialog.Close className="close" aria-label="Close navigation">
                    <X />
                  </Dialog.Close>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <div className="mobile wordmark">RetailPulse</div>
            <div className="crumb">
              <span>{index < 2 ? "Analytics" : "Engineering"}</span>
              <ChevronRight />
              {sections[index][1]}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              disabled={!mounted}
              aria-label={dark ? "Use light theme" : "Use dark theme"}
              onClick={() => {
                document.documentElement.dataset.theme = dark
                  ? "light"
                  : "dark";
                theme(!dark);
                try {
                  localStorage.setItem("theme", dark ? "light" : "dark");
                } catch {}
              }}
            >
              {dark ? <Sun /> : <Moon />}
            </Button>
            {sales && (
              <Button
                className="export"
                aria-label="Export CSV of filtered store totals"
                disabled={
                  !mounted ||
                  !data?.stores.length ||
                  state === "Loading" ||
                  state === "Snapshot"
                }
                onClick={() => data && download(data, f)}
              >
                <Download />
                <span>Export CSV</span>
              </Button>
            )}
          </div>
        </header>
        <main id="content">
          <div className="pageTitle">
            <div>
              <h1>{sections[index][3]}</h1>
              {sales && (
                <p>
                  Saved synthetic Gold snapshot · No live Spark processing
                  <br />
                  January 1, 2025 ·{" "}
                  {f.start || f.end !== 96 ? "Selected windows" : "Full day"} ·
                  UTC
                </p>
              )}
            </div>
            {sales && (
              <div className="filters">
                {Object.keys(full).some(
                  (k) => f[k as keyof Filters] !== full[k as keyof Filters],
                ) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Clear filters"
                    onClick={() => change(full)}
                  >
                    <RotateCcw />
                  </Button>
                )}
                <Period f={f} change={change} />
                <Location
                  region
                  label="Region"
                  value={f.region}
                  change={(region) => change({ ...f, region, store: -1 })}
                />
                <Location
                  restrict={f.region}
                  value={f.store}
                  change={(store) => change({ ...f, store })}
                />
              </div>
            )}
          </div>
          {sales && (
            <>
              {(state === "Offline" || state === "Verified grid") && (
                <div className="notice" role="status">
                  {state === "Offline"
                    ? "Filtered data unavailable. Check your connection."
                    : "Using the verified Gold grid. DuckDB is unavailable."}{" "}
                  <Button
                    size="sm"
                    onClick={() => {
                      reset();
                      attempt((x) => x + 1);
                    }}
                  >
                    Retry
                  </Button>
                </div>
              )}
              {data ? (
                data.stores.length ? (
                  index === 0 ? (
                    <Overview
                      data={data}
                      dark={dark}
                      drill={drill}
                      filter={(region) => change({ ...f, region, store: -1 })}
                    />
                  ) : (
                    <Stores
                      key={JSON.stringify(f)}
                      data={data}
                      f={f}
                      dark={dark}
                      focused={focused}
                      focus={focus}
                    />
                  )
                ) : (
                  <p className="panel">No matching stores.</p>
                )
              ) : (
                state !== "Offline" && (
                  <div className="loading" role="status">
                    Querying Gold windows…
                  </div>
                )
              )}
              <footer>
                <Database />
                {state} <span>·</span> Synthetic sales <span>·</span> USD{" "}
                {f.store >= 0 && " · " + storeName(f.store)}
              </footer>
            </>
          )}
          {index >= 2 && index < 5 && <Evidence index={index} dark={dark} />}
          {index === 5 && <Explorer />}
        </main>
      </div>
    </div>
  );
}
