"""Check repeat-run CSVs against the preparation manifest and run settings."""
import argparse
import csv
import json
import math
from pathlib import Path
import random
import statistics


def read_csv(path):
    with path.open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def verify(directory):
    def require(ok, label):
        if not ok:
            raise ValueError(f"{directory}: inconsistent {label}")

    config = json.loads((directory / "repeat-settings.json").read_text(encoding="utf-8"))
    dataset = json.loads((directory / "dataset.json").read_text(encoding="utf-8"))
    expected = dataset["expected_gold"]
    require(set(expected) == {"gold_windows", "unique_sales", "total_cents", "group_checksum"},
            "signature fields")
    require(config["seed"] == dataset["seed"], "seed")
    require(config["rows"] == dataset["distinct_ids"] == expected["unique_sales"], "sales")
    require(dataset["bronze_sales"] == config["rows"] + dataset["duplicate_rows"], "replays")
    require(expected["total_cents"] == dataset["unique_cents"], "money")
    trials = read_csv(directory / "trials.csv")
    groups = {n: [] for n in config["slots"]}
    rng = random.Random(config["order_seed"])
    order = []
    for i in range(1, config["repeats"] + 1):
        slots = sorted(groups)
        rng.shuffle(slots)
        order.extend((i, n) for n in slots)
    require(len(trials) == len(order) > 0, "trial count")
    for row, (repeat, n) in zip(trials, order):
        case = f"repeat-{repeat:02}-n{n}"
        require((int(row["repeat"]), int(row["slots"]), row["case"]) == (repeat, n, case), "order")
        require(all(row[key] == str(value) for key, value in expected.items()), f"{case} signature")
        seconds = float(row["runtime_s"])
        require(math.isfinite(seconds) and seconds > 0, f"{case} runtime")
        if "timer" in config or "timer" in row:
            timer = config.get("timer")
            require(timer in ("perf_counter", "monotonic_raw") and row.get("timer") == timer,
                    f"{case} timer")
            for field in ("perf_counter_s", "monotonic_raw_s"):
                if field == "monotonic_raw_s" and timer == "perf_counter" and row.get(field) == "":
                    continue  # Platforms without CLOCK_MONOTONIC_RAW.
                value = float(row.get(field) or "nan")
                require(math.isfinite(value) and value > 0, f"{case} {field}")
            require(float(row[f"{timer}_s"]) == seconds, f"{case} selected duration")
        require(math.isclose(float(row["sales_per_s"]), config["rows"] / seconds), f"{case} rate")
        groups[n].append(seconds)

    rows = read_csv(directory / "summary.csv")
    require([int(row["slots"]) for row in rows] == sorted(groups), "summary slots")
    for row in rows:
        values = groups[int(row["slots"])]
        require(int(row["samples"]) == len(values), "sample count")
        for key, fn in (("min_s", min), ("median_s", statistics.median), ("max_s", max)):
            require(math.isclose(float(row[key]), fn(values)), key)
        if 1 in groups:
            speedup = statistics.median(groups[1]) / statistics.median(values)
            require(math.isclose(float(row["speedup_vs_one_slot"]), speedup), "speedup")
        else:
            require(not row["speedup_vs_one_slot"], "absent baseline")
    return len(trials)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directories", type=Path, nargs="+")
    for directory in parser.parse_args().directories:
        print(f"{directory}: {verify(directory)} trials match the manifest, settings and summary")
