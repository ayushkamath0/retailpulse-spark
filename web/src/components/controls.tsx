import { useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  Store,
  MapPin,
  Search,
  Check,
} from "lucide-react";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { clock, storeName, regionName, type Filters } from "@/lib/model";
export function Segments({
  options,
  active,
  onChange,
  label,
}: {
  options: string[];
  active: number;
  onChange: (i: number) => void;
  label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((s, i) => (
        <button key={s} aria-pressed={i === active} onClick={() => onChange(i)}>
          {s}
        </button>
      ))}
    </div>
  );
}
const indices = (n: number) => Array.from({ length: n }, (_, i) => i);
export function Location({
  value,
  change,
  region = false,
  required = false,
  label = "Store",
  restrict = -1,
  exclude = -2,
}: {
  value: number;
  change: (id: number) => void;
  region?: boolean;
  required?: boolean;
  label?: string;
  restrict?: number;
  exclude?: number;
}) {
  const [open, set] = useState(false),
    [q, search] = useState("");
  const name = region ? regionName : storeName;
  const ids = indices(region ? 10 : 500).filter(
    (id) =>
      id !== exclude &&
      (restrict < 0 || id % 10 === restrict) &&
      name(id).toLowerCase().includes(q.toLowerCase().trim()),
  );
  const all = region
    ? "All regions"
    : label === "Comparison"
      ? "Choose store"
      : "All stores";
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        set(v);
        search("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          aria-label={label + " filter, " + (value < 0 ? all : name(value))}
        >
          {region ? <MapPin /> : <Store />}
          {value < 0 ? all : name(value)}
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={label + " choices"}>
        {!region && (
          <label className="search">
            <Search />
            <input
              aria-label="Find store"
              placeholder="Search stores"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        )}
        <div className="choices">
          {!required && (
            <button
              onClick={() => {
                change(-1);
                set(false);
              }}
            >
              {all}
              {value < 0 && <Check />}
            </button>
          )}
          {ids.map((id) => (
            <button
              key={id}
              onClick={() => {
                change(id);
                set(false);
              }}
            >
              {name(id)}
              {value === id && <Check />}
            </button>
          ))}
          {!ids.length && <p>No matches</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
export function Period({
  f,
  change,
}: {
  f: Filters;
  change: (f: Filters) => void;
}) {
  const [open, set] = useState(false),
    [a, from] = useState(f.start),
    [b, to] = useState(f.end);
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        set(v);
        from(f.start);
        to(f.end);
      }}
    >
      <PopoverTrigger asChild>
        <Button>
          <span className="sr-only">Date and time range </span>
          <CalendarDays />
          {f.start === 0 && f.end === 96
            ? "Jan 1, 2025"
            : clock(f.start) + " – " + clock(f.end)}
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="period" aria-label="UTC date range">
        <b>January 1, 2025 · UTC</b>
        <p>One day of data. Choose a start and an exclusive end time.</p>
        <div className="flex gap-3">
          {[a, b].map((v, i) => (
            <label key={i}>
              {i ? "End" : "Start"}
              <select
                aria-label={i ? "End" : "Start"}
                value={v}
                onChange={(e) => (i ? to : from)(+e.target.value)}
              >
                {indices(96).map((n) => (
                  <option key={n} value={n + i}>
                    {clock(n + i)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <div className="flex justify-between">
          <Button
            variant="ghost"
            onClick={() => {
              from(0);
              to(96);
            }}
          >
            Full day
          </Button>
          <Button
            variant="default"
            disabled={a >= b}
            onClick={() => {
              change({ ...f, start: a, end: b });
              set(false);
            }}
          >
            Apply range
          </Button>
        </div>
        {a >= b && <small role="alert">End must be later than start.</small>}
      </PopoverContent>
    </Popover>
  );
}
