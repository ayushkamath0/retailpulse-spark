"""Refresh CSVs and plots from completed configurations only."""

import csv
import json
import math

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import ScalarFormatter

from spark_evidence import write_json

SLOTS = (1, 2, 4, 8)
PARTITIONS = (16, 64, 256, 1000, 2000)
DEFAULT_SALT = 8
STREAM_SLOTS = 8
STREAM_TRIGGER = 10
STREAM_PARTITIONS = 8
BURST_POS_PER_S = 500 * 12 * 60 * 10 // 3600


def batch_name(slots, shards, partitions, salt=DEFAULT_SALT):
    return f"batch-n{slots}-shards{shards}-p{partitions}-salt{salt}"


def stream_name(rate):
    return f"stream-r{rate}-t{STREAM_TRIGGER}-p{STREAM_PARTITIONS}"


def write_csv(path, rows):
    if not rows:
        return
    fields = list(dict.fromkeys(key for row in rows for key in row))
    pending = path.with_suffix(".tmp")
    with pending.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    pending.replace(path)


def build_tables(output, serial_fraction):
    records = {}
    for file in (output / "evidence").glob("*/result.json"):
        row = json.loads(file.read_text(encoding="utf-8"))
        if "case" in row:
            records[row["case"]] = row

    def batches(names):
        return [records[name] for name in names if name in records]

    # E1 through E4 share one configuration. Derived fields belong only to
    # the experiment that computed them.
    strong = [dict(row) for row in batches(batch_name(n, 8, 16) for n in SLOTS)]
    if strong and strong[0]["slots"] == 1:
        for row in strong:
            n = row["slots"]
            speedup = strong[0]["runtime_s"] / row["runtime_s"]
            row.update({
                "speedup": speedup, "efficiency": speedup / n,
                "karp_flatt": ((1 / speedup) - (1 / n)) / (1 - 1 / n) if n > 1 else None,
                "amdahl_prediction": 1 / (serial_fraction + (1 - serial_fraction) / n),
            })

    weak = [dict(row) for row in batches(batch_name(n, n, 2 * n) for n in SLOTS)]
    if weak and weak[0]["slots"] == 1:
        for row in weak:
            row["runtime_s_per_slot"] = row["runtime_s"] / row["slots"]
            row["sales_per_s_per_slot"] = row["sales_per_s"] / row["slots"]
            row["weak_efficiency"] = weak[0]["runtime_s"] / row["runtime_s"]

    shuffle = [dict(row) for row in batches(batch_name(8, 8, p) for p in PARTITIONS)]
    skew = [dict(row) for row in batches(batch_name(8, 8, 16, s) for s in (1, DEFAULT_SALT))]
    for row in skew:
        row["max_to_median_duration"] = row["max_task_ms"] / max(1, row["median_task_ms"])

    rates = sorted((row for row in records.values() if row["kind"] == "stream" and
                    row["case"] == stream_name(row["source_rate"]) and row["slots"] == STREAM_SLOTS and
                    row["trigger_s"] == STREAM_TRIGGER and row["shuffle_partitions"] == STREAM_PARTITIONS),
                   key=lambda row: row["source_rate"])
    best = max((row["source_rate"] for row in rates if row["keeps_up"]), default=None)
    failures = [row["source_rate"] for row in rates if (best is None or row["source_rate"] > best) and not row["keeps_up"]]
    write_json(output / "throughput.json", {
        "highest_tested_passing_sales_per_s": best,
        "lowest_tested_failure_above_best": min(failures, default=None),
        "retail_peak_pos_sales_per_s": BURST_POS_PER_S // 10,
        "retail_burst_pos_sales_per_s": BURST_POS_PER_S,
        "linear_slot_estimate_for_pos_burst_unverified": max(1, math.ceil(STREAM_SLOTS * BURST_POS_PER_S / best)) if best else None,
        "assumptions": "Eight-slot same-host calibration and linear rate per slot. POS sales only, compact payload, source rate before replay injection.",
    })
    return {
        "e1-strong": strong, "e2-weak": weak, "e3-shuffle": shuffle, "e4-skew": skew, "e5-stream": rates,
    }


def finish(fig, path):
    for axis in fig.axes:
        axis.grid(axis="y", alpha=0.23)
        axis.set_axisbelow(True)
    fig.savefig(path.with_suffix(".tmp.png"), dpi=170, bbox_inches="tight", facecolor="white")
    path.with_suffix(".tmp.png").replace(path)
    plt.close(fig)


def line(ax, x, y, label, **kwargs):
    ax.plot(x, y, "o-", label=label, linewidth=2, **kwargs)


def draw(output, tables, fraction):
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10, "axes.spines.top": False,
                         "axes.spines.right": False, "axes.titleweight": "bold"})
    blue, orange, green = "#1f5b88", "#b45d28", "#24786b"
    root = output / "plots"
    root.mkdir(exist_ok=True)
    for name, rows in tables.items():
        if not rows:
            continue
        write_csv(output / f"{name}.csv", [
            {key: value for key, value in row.items() if not isinstance(value, dict)} for row in rows
        ])
        if name == "e1-strong" and "speedup" in rows[0]:
            fig, (ax, right) = plt.subplots(1, 2, figsize=(9.5, 3.6), layout="constrained")
            x = [row["slots"] for row in rows]
            ax.plot(SLOTS, SLOTS, "--", color="#667484", label="Ideal")
            prediction = [1 / (fraction + (1 - fraction) / n) for n in SLOTS]
            ax.plot(SLOTS, prediction, ":", color=orange, linewidth=2.4, label=f"Amdahl, s = {fraction:g}")
            line(ax, x, [row["speedup"] for row in rows], "Measured", color=blue)
            ax.set(xlabel="Spark local slots", ylabel="Speedup vs. one slot", xticks=SLOTS, title="Strong scaling speedup")
            ax.legend(frameon=False)
            line(right, x, [row["runtime_s"] for row in rows], "Runtime", color=blue)
            right.set(xlabel="Spark local slots", ylabel="Runtime (s)", xticks=SLOTS, title="Fixed 10 million sales")
        elif name == "e2-weak" and "weak_efficiency" in rows[0]:
            fig, (ax, right) = plt.subplots(1, 2, figsize=(9.5, 3.6), layout="constrained")
            x = [row["slots"] for row in rows]
            line(ax, x, [row["runtime_s"] for row in rows], "Measured", color=blue)
            ax.axhline(rows[0]["runtime_s"], linestyle="--", color="#667484", label="Ideal weak scaling")
            ax.set(xlabel="Spark local slots", ylabel="Runtime (s)", xticks=SLOTS, title="Weak scaling runtime")
            ax.legend(frameon=False)
            line(right, x, [row["runtime_s_per_slot"] for row in rows], "Runtime per slot", color=green)
            right.set(xlabel="Spark local slots", ylabel="Runtime / slots (s)", xticks=SLOTS, title="1.25 million sales per slot")
        elif name == "e3-shuffle":
            fig, axes = plt.subplots(1, 3, figsize=(11.5, 3.6), layout="constrained")
            x = [row["shuffle_partitions"] for row in rows]
            for ax, field, label, title, color in zip(axes,
                ("runtime_s", "timed_tasks", "task_lifecycle_ms"),
                ("Runtime (s)", "Completed tasks", "Summed task overhead (ms)"),
                ("Pipeline runtime", "Task count", "Task deserialization and serialization"), (blue, green, orange)):
                line(ax, x, [row[field] for row in rows], label, color=color)
                ax.set(xscale="log", xticks=x, xlabel="Shuffle partitions", ylabel=label, title=title)
                ax.xaxis.set_major_formatter(ScalarFormatter())
                ax.tick_params(axis="x", labelrotation=30)
        elif name == "e4-skew":
            fig, ax = plt.subplots(figsize=(6.9, 3.6), layout="constrained")
            x = list(range(len(rows)))
            ax.bar([i - 0.18 for i in x], [row["median_task_ms"] for row in rows], 0.36, label="Median", color=blue)
            ax.bar([i + 0.18 for i in x], [row["max_task_ms"] for row in rows], 0.36, label="Max", color=orange)
            ax.set(xticks=x, xticklabels=["Unsalted" if row["salt_buckets"] == 1 else "8 salt buckets" for row in rows],
                   ylabel="Task duration (ms)", title="Silver-to-Gold routing stage")
            ax.legend(frameon=False)
        elif name == "e5-stream":
            fig, (ax, right) = plt.subplots(1, 2, figsize=(9.5, 3.6), layout="constrained")
            x = [row["source_rate"] for row in rows]
            colors = [green if row["keeps_up"] else orange for row in rows]
            trigger_seconds = [row["p95_trigger_ms"] / 1000 if row["p95_trigger_ms"] is not None else math.nan for row in rows]
            ax.scatter(x, trigger_seconds, c=colors, s=45, zorder=3)
            ax.axhline(rows[0]["trigger_s"], color="#667484", linestyle="--", label="Trigger interval")
            ax.set(ylabel="p95 trigger duration (s)", title="Streaming processing time")
            ax.legend(frameon=False)
            right.scatter(x, [row["end_lag_s"] for row in rows], c=colors, s=45, zorder=3)
            right.axhline(2 * rows[0]["trigger_s"] + 1, color="#667484", linestyle="--", label="Lag limit")
            right.set(ylabel="Final committed source lag (s)", title="Streaming backlog")
            right.legend(frameon=False)
            for axis in [ax, right]:
                axis.set(xlabel="Offered sales per second", xscale="log")
            minimum = rows[0]["min_observed_batches"]
            fig.supxlabel(f"Green passed both limits. Orange missed a limit or had fewer than {minimum} batches.", fontsize=9)
        else:
            continue
        finish(fig, root / f"{name}.png")
