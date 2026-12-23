"""Check the archived benchmark summaries against individual saved results."""
import csv
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "results/historical"
EXPECTED_COUNTS = {"e1-strong.csv": 4, "e2-weak.csv": 4, "e3-shuffle.csv": 5,
                   "e4-skew.csv": 2, "e5-stream.csv": 6}


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def check(condition, detail):
    if not condition:
        raise ValueError(f"Historical verification failed: {detail}")


def verify(root):
    dataset = load(root / "dataset.json")
    expected = dataset["expected_gold"]
    check(dataset["bronze_sales"] == dataset["distinct_ids"] + dataset["duplicate_rows"], "row count")
    check(expected["unique_sales"] == dataset["distinct_ids"], "unique sales")
    check(expected["total_cents"] == dataset["unique_cents"], "total cents")
    counts = {}
    for filename, count in EXPECTED_COUNTS.items():
        with (root / filename).open(encoding="utf-8", newline="") as stream:
            rows = list(csv.DictReader(stream))
        check(len(rows) == len({r["case"] for r in rows}) == count, filename)
        if filename in ("e1-strong.csv", "e2-weak.csv"):
            check([int(r["slots"]) for r in rows] == [1, 2, 4, 8], f"{filename} slots")
            baseline = float(rows[0]["runtime_s"])
            for r in rows:
                ratio = baseline / float(r["runtime_s"])
                if filename == "e1-strong.csv":
                    check(math.isclose(float(r["speedup"]), ratio), f"{r['case']} speedup")
                    check(math.isclose(float(r["efficiency"]), ratio / int(r["slots"])),
                          f"{r['case']} efficiency")
                else:
                    check(math.isclose(float(r["weak_efficiency"]), ratio), f"{r['case']} weak efficiency")
        for row in rows:
            case = row["case"]
            directory = root / "evidence" / case
            actual = load(directory / "result.json")
            for key, value in actual.items():
                if not isinstance(value, dict):
                    check(row.get(key) == ("" if value is None else str(value)), f"{filename} {case} {key}")
            if actual["kind"] == "batch":
                check(actual["unique_sales"] == actual["shards"] * dataset["unique_sales_per_shard"], case)
                if actual["shards"] == dataset["shards"]:
                    check(all(actual[k] == v for k, v in expected.items()), f"{case} signature")
            else:
                samples = load(directory / "measured-batches.json")
                check(len(samples) == actual["observed_batches"], f"{case} samples")
                for key in ("duplicates_dropped", "watermark_dropped", "input_rows"):
                    target = "measured_source_rows" if key == "input_rows" else key
                    check(sum(s[key] for s in samples) == actual[target], f"{case} {target}")
                times = sorted(s["trigger_ms"] for s in samples)
                p95 = times[math.ceil(.95*len(times))-1] if times else None
                check(p95 == actual["p95_trigger_ms"], f"{case} p95")
                check(samples[-1]["lag_s"] == actual["end_lag_s"], f"{case} lag")
                passed = (len(samples) >= actual["min_observed_batches"]
                          and p95 <= 1000 * actual["trigger_s"]
                          and actual["end_lag_s"] <= 2 * actual["trigger_s"] + 1)
                check(passed == actual["keeps_up"], f"{case} pass rule")
        counts[filename] = len(rows)
    return counts


if __name__ == "__main__":
    counts = verify(ROOT)
    print("Archived CSV/result consistency:",counts)
    print("Historical full-data signatures and streaming pass rules match. No Spark re-execution implied.")
