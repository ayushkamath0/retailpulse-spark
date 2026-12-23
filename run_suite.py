"""Run and resume the Part 5 experiment matrix, refreshing plots after each case."""

import argparse
import json
import math
import os
from pathlib import Path
import subprocess
import sys

from spark_evidence import write_json

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("runs/full-suite"))
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--only", nargs="+", choices=("E1", "E2", "E3", "E4", "E5"), default=("E1", "E2", "E3", "E4", "E5"))
    parser.add_argument("--rates", type=int, nargs="+", default=(1000, 10_000, 40_000, 100_000))
    parser.add_argument("--refine", type=int, default=2)
    parser.add_argument("--serial-fraction", type=float, default=0.10)
    args = parser.parse_args()
    if not 0 <= args.serial_fraction <= 1 or args.refine < 0 or min(args.rates) < 1:
        parser.error("Use a serial fraction in [0,1], nonnegative refinement steps and positive rates")
    work, output = args.work.resolve(), args.output.resolve()
    if work == output or work in output.parents or output in work.parents:
        parser.error("work and output must be distinct, nonnested directories")
    work.mkdir(parents=True, exist_ok=True)
    output.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("MPLCONFIGDIR", str(work / "matplotlib"))
    from reporting import (
        DEFAULT_SALT, PARTITIONS, SLOTS, STREAM_PARTITIONS, STREAM_SLOTS, STREAM_TRIGGER,
        batch_name, build_tables, draw, stream_name,
    )

    config = {"work": str(work), "serial_fraction_prediction": args.serial_fraction,
        "initial_stream_rates": list(args.rates), "refinement_steps": args.refine,
        "stream_trigger_s": STREAM_TRIGGER, "stream_shuffle_partitions": STREAM_PARTITIONS,
        "stream_lag_basis": "observation_cutoff"}
    settings_path = output / "suite-settings.json"
    if settings_path.exists():
        if read_result(settings_path) != config:
            parser.error("existing output has a different suite configuration; choose fresh directories")
    else:
        if any(output.iterdir()) or (work / "data").exists() or (work / "streams").exists():
            parser.error("existing untracked evidence/data; choose fresh directories")
        write_json(settings_path, config)

    def refresh():
        tables = build_tables(output, args.serial_fraction)
        draw(output, tables, args.serial_fraction)
        return tables

    def run(kind, name, *options):
        evidence = output / "evidence" / name
        evidence.mkdir(parents=True, exist_ok=True)
        result = evidence / "result.json"
        if result.exists():
            print(f"Reuse completed {name}", flush=True)
            return read_result(result)
        argv = [sys.executable, "-u", str(Path(__file__).with_name("benchmark.py")), kind,
                "--work", str(work), "--output", str(output), "--case", name, *map(str, options)]
        print(f"Run {name}", flush=True)
        with (evidence / "console.log").open("a", encoding="utf-8") as log:
            subprocess.run(argv, stdout=log, stderr=subprocess.STDOUT, check=True)
        row = read_result(result)
        if kind == "batch":
            print(f'{name}: {row["runtime_s"]:.2f} s', flush=True)
        elif kind == "stream":
            print(f'{name}: {row["observed_batches"]} batches, p95 {row["p95_trigger_ms"]} ms, '
                  f'lag {row["end_lag_s"]:.2f} s, keeps up = {row["keeps_up"]}', flush=True)
        refresh()
        return row

    if any(item in args.only for item in ("E1", "E2", "E3", "E4")):
        manifest = work / "data" / "manifest.json"
        prepared = output / "evidence" / "prepare" / "result.json"
        if manifest.exists() and prepared.exists():
            dataset = read_result(manifest)
            result = read_result(prepared)
            if (dataset != read_result(output / "dataset.json")
                    or any(result.get(k) != v for k, v in dataset.items())
                    or not (manifest.parent / "bronze" / "_SUCCESS").is_file()):
                parser.error("inconsistent preparation evidence or incomplete Bronze data")
        elif prepared.exists() or (work / "data").exists():
            parser.error("incomplete preparation; choose fresh directories")
        else:
            run("prepare", "prepare")

    def batch(slots, shards, partitions, salt=DEFAULT_SALT):
        run("batch", batch_name(slots, shards, partitions, salt), "--slots", slots,
            "--shards", shards, "--partitions", partitions, "--salt", salt)

    if "E1" in args.only:
        for n in SLOTS:
            batch(n, 8, 16)
    if "E2" in args.only:
        for n in SLOTS:
            batch(n, n, 2 * n)
    if "E3" in args.only:
        for partitions in PARTITIONS:
            batch(8, 8, partitions)
    if "E4" in args.only:
        for salt in (1, DEFAULT_SALT):
            batch(8, 8, 16, salt)
    if "E5" in args.only:
        rates = {}

        def stream(rate):
            rates[rate] = run("stream", stream_name(rate), "--rate", rate, "--slots", STREAM_SLOTS, "--trigger", STREAM_TRIGGER,
                              "--partitions", STREAM_PARTITIONS)["keeps_up"]

        for rate in sorted(set(args.rates)):
            stream(rate)
        for _ in range(args.refine):
            low = max((rate for rate in rates if rates[rate]), default=None)
            high = min((rate for rate in rates if not rates[rate] and (low is None or rate > low)), default=None)
            if low and high:
                candidate = math.isqrt(low * high)
                if candidate in rates or candidate <= low:
                    break
            elif low:
                candidate = low * 2
                if candidate > 400_000:
                    break
            else:
                candidate = max(1, high // 2)
                if candidate in rates:
                    break
            stream(candidate)
    refresh()


def read_result(path):
    return json.loads(path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
