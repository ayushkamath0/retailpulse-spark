"""Run one local Spark application for a dataset or benchmark configuration."""

import argparse
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import platform
import re
import shutil
import statistics
import subprocess
import sys
import time

from pyspark.sql import SparkSession, functions as F

from pipeline import (
    HOT_STORE, SEED, STORE_COUNT, STREAM_TIME_FACTOR, WATERMARK, WINDOW,
    batch_bronze, gold, gold_signature, silver, store_reference, stream_bronze,
)
from spark_evidence import SparkEvidence, write_json

SHARDS = 8
BASE_ROWS = 10_000_000
MIN_STREAM_BATCHES = 5


def spark_session(args, directory):
    local = args.work / "shuffle"
    local.mkdir(parents=True, exist_ok=True)
    logs = args.output / "event-logs"
    logs.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("SPARK_LOCAL_IP", "127.0.0.1")
    os.environ["SPARK_LOCAL_DIRS"] = str(local)
    rocks = "spark.sql.streaming.stateStore.rocksdb."
    # Keep all progress for long sweeps too. Spark otherwise discards early
    # batches before the collector takes its snapshot.
    history = 200
    if getattr(args, "kind", None) == "stream":
        history = max(history, math.ceil((args.warmup + args.measure) / args.trigger) + 10)
    settings = {
        "spark.driver.memory": args.heap,
        "spark.driver.bindAddress": "127.0.0.1",
        "spark.driver.host": "127.0.0.1",
        "spark.ui.showConsoleProgress": "false",
        "spark.eventLog.enabled": "true",
        "spark.eventLog.compress": "true",
        "spark.eventLog.dir": logs.as_uri(),
        "spark.sql.adaptive.enabled": "false",
        "spark.sql.shuffle.partitions": str(args.partitions),
        "spark.sql.session.timeZone": "UTC",
        "spark.sql.files.maxPartitionBytes": str(8 * 1024 ** 2),
        "spark.sql.files.openCostInBytes": str(4 * 1024 ** 2),
        "spark.sql.files.minPartitionNum": "1",
        "spark.sql.parquet.compression.codec": "snappy",
        "spark.sql.streaming.numRecentProgressUpdates": str(history),
        "spark.sql.streaming.stateStore.providerClass": "org.apache.spark.sql.execution.streaming.state.RocksDBStateStoreProvider",
        rocks + "changelogCheckpointing.enabled": "true",
        rocks + "boundedMemoryUsage": "true",
        rocks + "maxMemoryUsageMB": "256",
        rocks + "allowFAllocate": "false",
        "spark.sql.warehouse.dir": (args.work / "warehouse").as_uri(),
    }
    builder = SparkSession.builder.master(f"local[{args.slots}]").appName(f"RetailPulse {args.case}")
    for key, value in settings.items():
        builder = builder.config(key, value)
    spark = builder.getOrCreate()
    spark.sparkContext.setLogLevel("WARN")
    write_json(directory / "settings.json", {
        "application_id": spark.sparkContext.applicationId,
        "spark_version": spark.version,
        # An inherited SparkConf may include connector credentials or local account paths.
        "settings": {key: spark.sparkContext.getConf().get(key)
                     for key in sorted([*settings, "spark.master"])
                     if key not in {"spark.eventLog.dir", "spark.sql.warehouse.dir"}},
        "jvm_heap_bytes": spark.sparkContext._jvm.java.lang.Runtime.getRuntime().maxMemory(),
        "heap_arg": args.heap,
    })
    return spark


def hardware(args):
    mem = Path("/proc/meminfo")
    cpu = shutil.which("lscpu")
    root = args.work
    root.mkdir(parents=True, exist_ok=True)
    return {
        "os": platform.platform(), "os_release": platform.freedesktop_os_release() if mem.exists() else {},
        "logical_cpus": os.cpu_count(),
        "cpu_topology": subprocess.check_output([cpu, "-J"], text=True).strip() if cpu else None,
        "memory": [line for line in mem.read_text().splitlines() if line.startswith(("MemTotal:", "MemAvailable:", "SwapTotal:"))] if mem.exists() else [],
        "work_filesystem": subprocess.check_output(["df", "-T", str(root)], text=True).strip() if mem.exists() else None,
        "work_disk_free_bytes": shutil.disk_usage(root).free,
        "output_disk_free_bytes": shutil.disk_usage(args.output).free,
        "python": sys.version, "java": subprocess.getoutput("java -version"),
    }


def prepare(spark, args):
    data = args.work / "data"
    bronze_path = data / "bronze"
    started = time.perf_counter()
    batch_bronze(spark, args.rows, args.seed, SHARDS).write.partitionBy("shard").parquet(str(bronze_path))
    generation_s = time.perf_counter() - started
    bronze = spark.read.parquet(str(bronze_path))
    source = bronze.where(~F.col("is_duplicate"))
    raw = bronze.agg(F.count("*").alias("bronze_sales"),
                     F.count_if("is_duplicate").alias("duplicate_rows"),
                     F.sum("cents").alias("bronze_cents")).first().asDict()
    unique = source.agg(
        F.countDistinct("sale_id").alias("distinct_ids"),
        F.count_if(F.col("arrival_ts") > F.col("event_ts")).alias("late_unique_sales"),
        F.max(F.unix_seconds("arrival_ts") - F.unix_seconds("event_ts")).alias("max_late_seconds"),
        F.sum("cents").alias("unique_cents"),
    ).first().asDict()
    stores = {item.store_id: item["count"] for item in source.groupBy("store_id").count().collect()}
    ordinary_counts = [count for store, count in stores.items() if store != HOT_STORE]
    ordinary_store_median = statistics.median(ordinary_counts) if ordinary_counts else None
    reference_totals = source.withColumn("region_id", (F.col("store_id") % 10).cast("byte")).groupBy(
        F.window("event_ts", WINDOW).alias("window"), "store_id", "region_id"
    ).agg(F.count("*").alias("sales"), F.sum("cents").alias("total_cents"))
    expected = gold_signature(reference_totals)
    enriched = silver(bronze, store_reference(spark))
    enriched.write.parquet(str(data / "silver"))
    materialized = spark.read.parquet(str(data / "silver"))
    totals = gold(materialized, args.partitions, args.salt).select(
        "window", "store_id", "region_id", "sales", "total_cents"
    )
    totals.coalesce(1).write.parquet(str(data / "gold"))
    actual_totals = spark.read.parquet(str(data / "gold"))
    actual = gold_signature(actual_totals)
    # Compare every key and value, including missing/extra groups; checksum is supplemental.
    columns = ["window", "store_id", "region_id", "sales", "total_cents"]
    left, right = actual_totals.select(*columns), reference_totals.select(*columns)
    if left.exceptAll(right).limit(1).count() or right.exceptAll(left).limit(1).count():
        raise ValueError("Gold differs from reference aggregation")
    if actual != expected:
        raise ValueError(f"Gold signature mismatch: {actual} vs {expected}")
    if actual["unique_sales"] != args.rows or unique["distinct_ids"] != args.rows:
        raise ValueError("Unexpected unique sale count")
    if actual["total_cents"] != unique["unique_cents"]:
        raise ValueError("Gold cents differ from original sales")
    if raw["bronze_sales"] != args.rows + raw["duplicate_rows"]:
        raise ValueError("Unexpected Bronze row count")
    if args.rows >= BASE_ROWS and len(stores) != STORE_COUNT:
        raise ValueError("Full dataset does not cover all stores")
    parquet = next((data / "gold").glob("*.parquet"))
    shutil.copyfile(parquet, args.output / "batch-gold.parquet")
    dataset = {
        **raw, **unique, "expected_gold": expected, "store_count": len(stores),
        "seed": args.seed, "shards": SHARDS, "unique_sales_per_shard": args.rows // SHARDS,
        "hot_store_sales": stores.get(HOT_STORE, 0), "ordinary_store_median_sales": ordinary_store_median,
        "hot_store_multiplier": stores.get(HOT_STORE, 0) / ordinary_store_median if ordinary_store_median else None,
        "duplicates_pct_of_unique": 100 * raw["duplicate_rows"] / args.rows,
        "late_pct_of_unique": 100 * unique["late_unique_sales"] / args.rows,
        "bronze_parquet_bytes": sum(file.stat().st_size for file in bronze_path.rglob("*.parquet")),
        "bronze_parquet_files": len(list(bronze_path.rglob("*.parquet"))),
        "generation_s": generation_s,
    }
    write_json(args.output / "dataset.json", dataset)
    write_json(data / "manifest.json", dataset)
    return dataset


def batch(spark, args, evidence):
    data = args.work / "data"
    manifest = json.loads((data / "manifest.json").read_text())
    if (manifest["seed"] != args.seed or manifest["shards"] != SHARDS
            or manifest["unique_sales_per_shard"] * SHARDS != args.rows):
        raise ValueError("The prepared data does not match this seed and row count")
    source = spark.read.parquet(str(data / "bronze"))
    reference = store_reference(spark)
    rows = manifest["unique_sales_per_shard"] * args.shards

    # Warm the shared expression and join code on a small shard slice.
    spark.conf.set("spark.sql.shuffle.partitions", "16")
    warmup_rows = min(50_000, manifest["unique_sales_per_shard"])
    spark.sparkContext.setJobGroup("warmup", f"Untimed warm-up on {warmup_rows} sales")
    warmup = source.where((F.col("shard") == 0) & (F.col("sale_id") < warmup_rows))
    gold_signature(gold(silver(warmup, reference), 16, args.salt))
    spark.conf.set("spark.sql.shuffle.partitions", str(args.partitions))

    spark.sparkContext.setJobGroup(args.case, f"Measured {args.case}")
    raw_clock = getattr(time, "CLOCK_MONOTONIC_RAW", None)
    raw_start = time.clock_gettime(raw_clock) if raw_clock is not None else None
    started = time.perf_counter()
    selected = source.where(F.col("shard") < args.shards)
    totals = gold(silver(selected, reference), args.partitions, args.salt)
    checksum = gold_signature(totals)
    perf_s = time.perf_counter() - started
    raw_s = time.clock_gettime(raw_clock) - raw_start if raw_clock is not None else None
    elapsed = raw_s if args.timer == "monotonic_raw" else perf_s
    if checksum["unique_sales"] != rows:
        raise ValueError(f"Expected {rows} sales, got {checksum}")
    if args.shards == SHARDS and checksum != manifest["expected_gold"]:
        raise ValueError(f"Gold signature mismatch: {checksum} vs {manifest['expected_gold']}")
    result = {
        "kind": "batch", "case": args.case, "slots": args.slots, "shuffle_partitions": args.partitions,
        "salt_buckets": args.salt, "shards": args.shards, "seed": args.seed,
        "timer": args.timer, "perf_counter_s": perf_s, "monotonic_raw_s": raw_s,
        "warmup_sales": warmup_rows, "runtime_s": elapsed, "sales_per_s": rows / elapsed, **checksum,
    }
    write_json(evidence.directory / "timing.json", {**result, "application_id": spark.sparkContext.applicationId})
    totals.explain()  # Recorded in the case console log after the timer.
    return result if args.timing_only else {**result, **evidence.batch(args.case, rows)}


def assess_stream(samples, trigger_s, origin_ms, observed_at_ms, last_offset_s):
    """Count unfinished-trigger lag and reject impossible timing observations."""
    times = sorted(row["trigger_ms"] for row in samples)
    # Spark can report zero elapsed time after a wall-clock adjustment.
    p95 = times[math.ceil(0.95 * len(times)) - 1] if times and times[0] > 0 else None
    lag = (observed_at_ms - origin_ms) / 1000 - last_offset_s
    passed = (len(samples) >= MIN_STREAM_BATCHES and p95 is not None
              and p95 <= trigger_s * 1000 and 0 <= lag <= 2 * trigger_s + 1)
    return p95, lag, passed


def streaming(spark, args, evidence):
    run_dir = args.work / "streams" / args.case
    checkpoint = run_dir / "checkpoint"
    gold_path = run_dir / "gold"
    if run_dir.exists():
        raise FileExistsError(f"Use a fresh --work or --case for streaming checkpoints: {run_dir}")
    bronze = stream_bronze(spark, args.rate, args.slots, args.seed)
    totals = gold(silver(bronze, store_reference(spark)), args.partitions, 1)
    query = totals.writeStream.format("parquet").outputMode("append").queryName(args.case).option(
        "checkpointLocation", str(checkpoint)
    ).trigger(processingTime=f"{args.trigger} seconds").start(str(gold_path))
    started = time.monotonic()
    started_at_ms = time.time_ns() // 1_000_000
    try:
        while time.monotonic() - started < args.warmup + args.measure:
            if query.awaitTermination(1):
                raise RuntimeError("The rate stream terminated early")
        observed_at_ms = time.time_ns() // 1_000_000
        elapsed_s = time.monotonic() - started
        progress = [json.loads(item.json) for item in query.recentProgress]
        write_json(evidence.directory / "progress.json", progress)
        if not args.timing_only:
            evidence.stream(str(query.runId))
    finally:
        query.stop()

    origin_ms = int(json.loads((checkpoint / "sources" / "0" / "0").read_text().splitlines()[1]))
    write_json(evidence.directory / "observation.json", {"source_origin_ms": origin_ms, "observed_at_ms": observed_at_ms})
    samples = []
    last_committed_offset_s = 0
    for item in progress:
        tick_ms = round(datetime.fromisoformat(item["timestamp"].replace("Z", "+00:00")).timestamp() * 1000)
        duration = item["durationMs"].get("triggerExecution", 0)
        if tick_ms + duration > observed_at_ms:
            continue
        source = item["sources"][0]
        end = source["endOffset"]
        if end is None:
            continue
        last_committed_offset_s = int(end)
        if not item["numInputRows"] or tick_ms - origin_ms < args.warmup * 1000:
            continue
        samples.append({
            "batch_id": item["batchId"], "trigger_ms": duration, "input_rows": item["numInputRows"],
            "committed_offset_s": int(end), "elapsed_source_s": (tick_ms - origin_ms) / 1000,
            "lag_s": (tick_ms + duration - origin_ms) / 1000 - int(end),
            "input_rows_per_second": item["inputRowsPerSecond"],
            "processed_rows_per_second": item["processedRowsPerSecond"],
            "sink_output_rows": item["sink"]["numOutputRows"],
            "duplicates_dropped": sum(op["customMetrics"].get("numDroppedDuplicateRows", 0) for op in item["stateOperators"]),
            "watermark_dropped": sum(op["numRowsDroppedByWatermark"] for op in item["stateOperators"]),
        })
    write_json(evidence.directory / "measured-batches.json", samples)
    p95, tail_lag, passed = assess_stream(
        samples, args.trigger, origin_ms, observed_at_ms, last_committed_offset_s
    )
    first = samples[0] if samples else None
    last = samples[-1] if samples else None
    observed = spark.read.schema(totals.schema).parquet(str(gold_path))
    verified = gold_signature(observed)
    example = [json.loads(row) for row in observed.orderBy("window.start", "store_id").limit(12).toJSON().collect()]
    write_json(evidence.directory / "gold-example.json", example)
    return {
        "kind": "stream", "case": args.case, "slots": args.slots, "shuffle_partitions": args.partitions,
        "source_rate": args.rate, "seed": args.seed, "rate_source": "rate", "trigger_s": args.trigger,
        "warmup_s": args.warmup, "target_measure_s": args.measure, "stream_time_factor": STREAM_TIME_FACTOR,
        "watermark": WATERMARK, "observed_batches": len(samples), "min_observed_batches": MIN_STREAM_BATCHES, "keeps_up": passed,
        "p95_trigger_ms": p95, "end_lag_s": tail_lag, "first_lag_s": first["lag_s"] if first else None,
        "last_completion_lag_s": last["lag_s"] if last else None,
        "observation_elapsed_s": elapsed_s,
        "wall_minus_monotonic_s": (observed_at_ms - started_at_ms) / 1000 - elapsed_s,
        "median_input_per_s": statistics.median(row["input_rows_per_second"] for row in samples) if samples else None,
        "median_processed_per_s": statistics.median(row["processed_rows_per_second"] for row in samples) if samples else None,
        "observed_source_rows_per_s": ((last["committed_offset_s"] - first["committed_offset_s"]) * args.rate /
            (last["elapsed_source_s"] - first["elapsed_source_s"])) if len(samples) >= 2 and last["elapsed_source_s"] > first["elapsed_source_s"] else None,
        "measured_source_rows": sum(row["input_rows"] for row in samples),
        "duplicates_dropped": sum(row["duplicates_dropped"] for row in samples),
        "watermark_dropped": sum(row["watermark_dropped"] for row in samples),
        "finalized_gold": verified,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=["prepare", "batch", "stream"])
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--case", required=True)
    parser.add_argument("--slots", type=int, default=8, choices=(1, 2, 4, 8))
    parser.add_argument("--partitions", type=int, default=16)
    parser.add_argument("--shards", type=int, default=SHARDS, choices=(1, 2, 4, 8))
    parser.add_argument("--rows", type=int, default=BASE_ROWS)
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--salt", type=int, default=8)
    parser.add_argument("--heap", default="4g")
    parser.add_argument("--timer", choices=("perf_counter", "monotonic_raw"), default="perf_counter",
                        help="Clock for batch runtime and throughput. Record both when available.")
    parser.add_argument("--timing-only", action="store_true", help="Skip UI evidence collection; retain timing and correctness metrics")
    parser.add_argument("--rate", type=int, default=10_000)
    parser.add_argument("--trigger", type=int, default=10)
    parser.add_argument("--warmup", type=int, default=40)
    parser.add_argument("--measure", type=int, default=55)
    args = parser.parse_args()
    if args.timer == "monotonic_raw" and not hasattr(time, "CLOCK_MONOTONIC_RAW"):
        parser.error("CLOCK_MONOTONIC_RAW is unavailable on this platform")
    if args.rows < SHARDS or args.rows % SHARDS or min(args.salt, args.partitions, args.rate, args.trigger, args.measure) < 1:
        parser.error(f"--rows must be a positive multiple of {SHARDS}, and other counts must be positive")
    if args.warmup < 0 or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", args.case):
        parser.error("warmup must be nonnegative and case must be a safe filename")
    args.work, args.output = args.work.resolve(), args.output.resolve()
    if args.kind == "prepare" and any(path.exists() for path in (
        args.work / "data", args.output / "dataset.json", args.output / "batch-gold.parquet"
    )):
        parser.error("prepare requires fresh data and dataset output paths")
    directory = args.output / "evidence" / args.case
    directory.mkdir(parents=True, exist_ok=True)
    if (directory / "result.json").exists():
        parser.error("this case already has a completed result; use a fresh case or output")
    write_json(directory / "host.json", hardware(args))
    spark = spark_session(args, directory)
    try:
        evidence = SparkEvidence(spark, directory)
        if args.kind == "prepare":
            result = prepare(spark, args)
        elif args.kind == "batch":
            result = batch(spark, args, evidence)
        else:
            result = streaming(spark, args, evidence)
        result["recorded_utc"] = datetime.now(timezone.utc).isoformat()
        result["application_id"] = spark.sparkContext.applicationId
        write_json(directory / "result.json", result)
        print(json.dumps(result), flush=True)
    finally:
        spark.stop()


if __name__ == "__main__":
    main()
