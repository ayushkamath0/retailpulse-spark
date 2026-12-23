"""Plot every trial in the raw-clock series, with a common time axis."""
import csv
from pathlib import Path
import statistics

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import MaxNLocator

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "results/review-2026-12-22/full-raw/trials.csv"


def main():
    with DATA.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    times = {(int(r["slots"]), int(r["repeat"])): float(r["runtime_s"]) for r in rows}
    slots = (1, 2, 4, 8)
    if len(rows) != 12 or any(r["timer"] != "monotonic_raw" or r["unique_sales"] != "10000000"
                              for r in rows):
        raise ValueError("Expected the complete 10M raw-clock experiment")
    navy, gray = "#17324D", "#486079"
    fig, axis = plt.subplots(figsize=(10.5, 4.4))
    fig.subplots_adjust(top=.72, bottom=.17, left=.11, right=.86)
    fig.text(.035, .895, "10 million sales   /   Local Spark runtime", size=18, weight="bold", color=navy)
    fig.text(.035, .82, "One fresh JVM per trial   ·   16 shuffle partitions   ·   8 salt buckets   ·   4 GiB heap",
             color=gray, size=11)
    for y, n in enumerate(slots):
        values = [times[n, i] for i in (1, 2, 3)]
        axis.hlines(y, min(values), max(values), color="#BCCAD9", linewidth=2)
        axis.text(1.05, y, f"{statistics.median(values):.2f} s", transform=axis.get_yaxis_transform(),
                  color=navy, size=12, va="center", weight="bold")
    for i, (color, marker) in enumerate(zip(("#1766AC", "#008170", "#B25413"), ("o", "s", "^")), 1):
        axis.scatter([times[n, i] for n in slots], [y + .105 * (i-2) for y in range(4)],
                     color=color, marker=marker, s=68, linewidths=.8, edgecolors="white",
                     zorder=3, label=f"Trial {i}")
    axis.legend(frameon=False, ncol=3, loc="lower left", bbox_to_anchor=(0, .97),
                borderaxespad=0, labelcolor=gray, handletextpad=.2)
    axis.text(1.05, 1.018, "Median", transform=axis.transAxes, size=10, color=gray)
    axis.set_yticks(range(4), ["1 slot", "2 slots", "4 slots", "8 slots"])
    axis.set_ylim(3.48, -.48)
    axis.set_xlim(0, max(times.values()) * 1.06)
    axis.xaxis.set_major_locator(MaxNLocator(nbins=8, integer=True))
    axis.set_xlabel("Elapsed seconds from Bronze filter to Gold signature", color=gray, labelpad=9)
    axis.spines[:].set_visible(False)
    axis.tick_params(length=0, colors=navy, pad=8, labelsize=11)
    axis.grid(axis="x", color="#E1E8EE")
    axis.set_axisbelow(True)
    fig.savefig(ROOT / "docs/repeated-runtime.png", dpi=150, facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    main()
