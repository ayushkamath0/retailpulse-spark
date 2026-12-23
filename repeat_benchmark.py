"""Repeat fixed-volume batch measurements in separate Spark JVMs.

Uses the same prepared Bronze files for all trials. Randomized order within each
repeat reduces (but does not eliminate) cache/thermal/order bias.
"""
import argparse
import csv
import json
import random
import statistics
import subprocess
import sys
import time
from pathlib import Path

from spark_evidence import write_json


def summarize(rows):
    groups = {}
    for row in rows:
        groups.setdefault(row["slots"], []).append(row["runtime_s"])
    baseline = statistics.median(groups[1]) if 1 in groups else None
    return [{"slots": n, "samples": len(values), "median_s": statistics.median(values),
             "min_s": min(values), "max_s": max(values),
             "speedup_vs_one_slot": baseline / statistics.median(values) if baseline else None}
            for n, values in sorted(groups.items())]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--work", required=True, type=Path)
    p.add_argument("--output", required=True, type=Path)
    p.add_argument("--rows", type=int, default=200_000)
    p.add_argument("--slots", nargs="+", type=int, choices=(1,2,4,8), default=[1,2,4])
    p.add_argument("--repeats", type=int, default=3)
    p.add_argument("--partitions", type=int, default=16)
    p.add_argument("--salt", type=int, default=8)
    p.add_argument("--heap", default="2g")
    p.add_argument("--timer", choices=("perf_counter", "monotonic_raw"), default="perf_counter",
                   help="Select the clock used to summarize the batch trials")
    p.add_argument("--seed", type=int, default=43306330)
    p.add_argument("--order-seed", type=int, default=17)
    a = p.parse_args()
    if a.timer == "monotonic_raw" and not hasattr(time, "CLOCK_MONOTONIC_RAW"):
        p.error("CLOCK_MONOTONIC_RAW is unavailable on this platform")
    if a.rows < 8 or a.rows % 8 or min(a.repeats,a.partitions,a.salt) < 1:
        p.error("rows must be a multiple of 8; repeats, partitions and salt must be positive")
    work, output = a.work.resolve(), a.output.resolve()
    if work == output or work in output.parents or output in work.parents:
        p.error("work and output must be distinct, nonnested directories")
    if any(d.exists() and any(d.iterdir()) for d in (work,output)):
        p.error("use fresh work and output directories")
    work.mkdir(parents=True,exist_ok=True)
    output.mkdir(parents=True,exist_ok=True)
    options = dict(vars(a), work=str(work), output=str(output), slots=sorted(set(a.slots)))
    write_json(output/"repeat-settings.json",options)
    script = Path(__file__).with_name("benchmark.py")
    common = ["--work",str(work),"--output",str(output),"--rows",str(a.rows),"--seed",str(a.seed),
              "--heap",a.heap,"--partitions",str(a.partitions),"--salt",str(a.salt),
              "--timer",a.timer,"--timing-only"]
    def run(kind,case,slots):
        log = output / "evidence" / case / "console.log"
        log.parent.mkdir(parents=True,exist_ok=True)
        print(f"Running {case}",flush=True)
        with log.open("w",encoding="utf-8") as f:
            subprocess.run([sys.executable,str(script),kind,"--case",case,"--slots",str(slots),*common],
                           stdout=f,stderr=subprocess.STDOUT,check=True)
        return json.loads(log.with_name("result.json").read_text())
    data = run("prepare","prepare",max(a.slots))
    trials = []
    rng = random.Random(a.order_seed)
    for i in range(1,a.repeats+1):
        order = sorted(set(a.slots))
        rng.shuffle(order)
        for n in order:
            row = run("batch",f"repeat-{i:02}-n{n}",n)
            for key,val in data["expected_gold"].items():
                if row[key] != val:
                    raise ValueError(f"Incorrect aggregation in {row['case']}: {key}")
            trials.append({"repeat":i,"slots":n,"case":row["case"],"runtime_s":row["runtime_s"],
                           "timer":row["timer"],"perf_counter_s":row["perf_counter_s"],
                           "monotonic_raw_s":row["monotonic_raw_s"],
                           "sales_per_s":row["sales_per_s"],"unique_sales":row["unique_sales"],
                           "gold_windows":row["gold_windows"],"total_cents":row["total_cents"],
                           "group_checksum":row["group_checksum"]})
            write_json(output/"trials.json", trials)
    for name,rows in [("trials",trials),("summary",summarize(trials))]:
        with (output/f"{name}.csv").open("w",newline="",encoding="utf-8") as f:
            w = csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
    print(json.dumps(summarize(trials),indent=2))
if __name__ == "__main__": main()
