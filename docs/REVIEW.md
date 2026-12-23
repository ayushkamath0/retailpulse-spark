# RetailPulse engineering review · December 22, 2026

The fixed-volume experiment measures local Spark concurrency on one laptop. Each trial starts a fresh JVM. Its timer covers the Bronze filter, deduplication, broadcast join, selective salting, 15-minute aggregation and signature action. Startup, preparation, warmup, Gold file writes and UI collection are outside that interval. No cache flush or CPU pinning was performed.

## Release assessment

**Suitable for a portfolio review as a local prototype.** This report records the original 16-test candidate. The [independent publication audit](AUDIT.md) covers the revised 21-test release. All 33 recorded batch applications matched their preparation signatures, including 24 at full volume. The file-stream fixture verified an orderly checkpoint restart. The rate experiment exposed a short observation window and unstable clock behavior. Capacity, crash recovery during a commit and multi-node behavior remain unproven.

The GitHub Actions workflow has only been exercised through its local Python commands. The author still needs to confirm redistribution rights and decide on licensing before publishing.

## Primary measurement · 10M sales on the host-checked clock

| Local slots | Trial 1 s | Trial 2 s | Trial 3 s | Median s | Min–max s | Median speedup |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 22.41 | 20.49 | 20.61 | 20.61 | 20.49–22.41 | 1.00× |
| 2 | 12.75 | 16.50 | 12.75 | 12.75 | 12.75–16.50 | 1.62× |
| 4 | 11.71 | 12.03 | 13.06 | 12.03 | 11.71–13.06 | 1.71× |
| 8 | 11.10 | 11.65 | 11.36 | 11.36 | 11.10–11.65 | 1.81× |

[Paired clock trials](../results/review-2026-12-22/full-raw/trials.csv) · [Summary](../results/review-2026-12-22/full-raw/summary.csv) · [Input manifest](../results/review-2026-12-22/full-raw/dataset.json) · [Stage counters](../results/review-2026-12-22/full-raw/stages.csv)

Going from one to two slots saved 7.86 s at the median. Moving from four to eight saved another 0.68 s. The earlier series put four ahead of eight, and its third-repetition slowdown did not recur across all configurations. Clock selection cannot explain the entire change. Within the paired trials, the default timer exceeded the raw timer by 0.79–8.33% with a median of 8.31%. For the same 12 applications the default timer also ranked eight slots first by median.

The second two-slot trial took 16.50 s while both others rounded to 12.75 s. The scan and first shuffle consumed 12.40 summed task CPU seconds, compared with 9.58 and 10.40. Summed task GC across all stages was 808 ms, compared with 66 and 240 ms. All three read the same input and reported zero disk spill. These counters help locate extra work without isolating one cause. Thirteen task intervals across six trials had reversed wall-clock timestamps. All trials remain included.

## Test system

| Component | Observed configuration |
| --- | --- |
| Host | Windows 11 Home build 26300, Intel Core i7-1255U, 10 physical cores, 12 logical processors, 16,876,888,064 bytes of physical memory |
| Guest | Ubuntu 24.04.3 LTS on WSL2, kernel 5.15.167.4-microsoft-standard-WSL2, 12 logical CPUs, 7,988,400 KiB memory, 2 GiB swap, ext4 work and output |
| Runtime | CPython 3.12.3, Microsoft OpenJDK 17.0.21.1+2-LTS, Spark and PySpark 4.0.3, Py4J 0.10.9.9, Matplotlib 3.10.8 |
| Spark | Local mode, UTC, adaptive query execution disabled, 16 shuffle partitions, 8 salt buckets, broadcast dimension, Snappy Parquet, 8 MiB maximum scan partition size, 4 MiB file open cost |
| Inputs | Seed 43306330, 8 shards, 32 Bronze files, one day, 500 stores. Each series used fresh preparation and shared only its own files across trials. |
| Trial design | Three repetitions per slot count, deterministic shuffling within a repetition using seed 17. CSV order is execution order. Speedup is the one-slot median divided by the selected median. |

## Clock investigation

One smoke stage appeared to finish **996 ms before it started**. Eight tasks in five trials of the first full series also had negative finish-minus-launch intervals. The JVM event timestamps cross wall-clock adjustments. Using them to reconstruct the elapsed time would be misleading.

I compared successive WSL clock samples against a Windows Stopwatch receiving unbuffered output. The [178 relative readings](../results/review-2026-12-22/clock-check.csv) include three backward steps in WSL wall time. Over the same first-to-last sample interval, the clocks advanced by the following amounts.

| Clock | Elapsed seconds |
| --- | ---: |
| Windows Stopwatch | 82.6052 |
| WSL `CLOCK_MONOTONIC_RAW` | 82.6062 |
| WSL Python `perf_counter` using `CLOCK_MONOTONIC` | 89.4741 |
| WSL wall time | 82.0461 |

The default Python timer advanced **8.32% more** than the host stopwatch in this check. The raw clock and the host agreed to about 1 ms over the interval. Interprocess transport adds sampling noise. The check identifies a local timing discrepancy without establishing its cause or its size during earlier trials. All original readings are retained. The second full run records both clocks around the same action. Its primary durations use the raw clock. No times have been rescaled.

A [second comparison](../results/review-2026-12-22/paired-clock-check.csv) during the fresh rerun measured 82.3736 s on the host, 82.3734 s on the raw clock and 89.1062 s on the default Python timer. To repeat the check, sample WSL `time.time()`, `time.perf_counter()` and `time.clock_gettime(time.CLOCK_MONOTONIC_RAW)` together every 0.5 s. Flush each line immediately. Record Windows `System.Diagnostics.Stopwatch.Elapsed.TotalSeconds` when PowerShell receives each line. Subtract the initial reading from each column separately. The stopwatch checks were independent of the Spark driver.

## First series · default Python clock

These are observed guest timer readings. Use them to inspect variability and correctness. The clock discrepancy limits comparisons with elapsed seconds on other systems.

| Unique sales | Slots | Median s | Min–max s | Median speedup |
| ---: | ---: | ---: | ---: | ---: |
| 200,000 | 1 | 4.62 | 3.67–5.73 | 1.00× |
| 200,000 | 2 | 3.61 | 3.14–3.64 | 1.28× |
| 200,000 | 4 | 3.10 | 2.96–3.49 | 1.49× |
| 10,000,000 | 1 | 22.78 | 22.10–34.13 | 1.00× |
| 10,000,000 | 2 | 21.15 | 17.89–21.36 | 1.08× |
| 10,000,000 | 4 | 12.85 | 12.80–18.77 | 1.77× |
| 10,000,000 | 8 | 13.50 | 11.95–17.08 | 1.69× |

[Smoke trials](../results/review-2026-12-22/quick/trials.csv) · [Full trials](../results/review-2026-12-22/full/trials.csv) · [Full stage metrics](../results/review-2026-12-22/full/stages.csv)

The smoke test used a 2 GiB JVM heap and warmed up on all 25,000 originals in shard zero. Its 204,000 Bronze rows include 4,000 copies. The output has 47,147 groups and 20,011,954,372 cents. All nine trials matched their preparation signature.

The full series used a 4 GiB heap and 50,000 warmup sales. Each trial processed 10.2M input rows and matched the signature. At eight slots the median was slower than at four, despite eight producing the fastest individual trial. The median sum of task CPU time for the scan and first shuffle rose from 17.31 to 39.30 seconds. The median sum of reported task GC time in that stage rose from 454 to 1,928 ms. Concurrent tasks can count the same JVM pause. These are work counters, not additive components of wall time.

All four slot counts had their slowest trial in repetition three. For one slot, scan-stage task CPU rose from 7.40 s in repetition two to 14.92 s in repetition three on the same 10.2M rows and identical shuffle byte count. All full trials had 82 measured tasks and zero reported disk spill. The measurements do not isolate scheduling, thermal effects or other host activity. Three samples per configuration are too few to establish an optimal slot count.

## Correctness evidence

The 10M generator produced 200,000 replay rows, 100,184 delayed original sales and 385,174 sales at store zero. Input size was 173,469,325 bytes. The median ordinary store had 19,278 sales. The full Gold reference consists of **48,000 unique keys, 10,000,000 sales and 1,000,729,596,556 cents**. The group checksum is `-585790476045474940071`.

During preparation, Spark compares the materialized Gold rows with an independently grouped set of original Bronze rows in both directions using `exceptAll`. Each timed trial checks group count, sale count, cent total and the sum of group hashes. Only preparation performs the full row comparison. A separate Spark comparison of the first fresh 10M Gold file against the [archived Parquet](../results/historical/batch-gold.parquet) found zero rows missing or extra, zero repeated keys and zero invalid region mappings, nonpositive aggregates or misaligned windows. Both files use long counts and long cent totals.

The [restart fixture](../tests/test_streaming.py) processed six records in each of two JVMs using the same file source, checkpoint and append-only Parquet output. An initial duplicate and a replay across restart were each counted once. At a restored watermark of 00:20 UTC, the events at −1 ms and exactly on the watermark were dropped. The +1 ms event joined the still-open window. The resulting three sales summed to 4,294,967,297 cents. The test also checks that a closed window stays unique and the final open window stays unpublished.

## Streaming smoke test

The [1,000/s case](../results/review-2026-12-22/stream/result.json) **failed the minimum batch count**. With eight local slots, eight state partitions, RocksDB, 10 s triggers, 40 s warmup and a 55 s measurement target, four nonempty batches qualified. The nearest-rank p95 was 1.049 s. The last completed batch had 1.096 s lag and the cutoff had 10.101 s lag. Both timing thresholds passed, but the rule requires at least five batches. The [eligible batches](../results/review-2026-12-22/stream/measured-batches.json) covered 40,000 source rows, 800 duplicates dropped and zero watermark drops.

The [trigger timeline](../results/review-2026-12-22/stream/observation.json) explains the count. Batch 4 began at 39.234 source seconds, before warmup ended. Batches 5–8 qualified. The observation ended at 89.101 source seconds, just before the next nominal trigger at 89.220. The elapsed Python timer read 95.748 s while wall time advanced 6.621 s less. Trigger alignment and clock disagreement left fewer samples than intended. This result alone cannot establish a processing-capacity limit. The compact payload and 600× event clock also preclude a production throughput claim.

The [separate 80 s diagnostic](../results/review-2026-12-22/stream-long/result.json) used a new checkpoint, the same offered rate, warmup, trigger and pass thresholds. Seven eligible batches passed with p95 of 1.448 s and 5.882 s cutoff lag. There were 70,000 measured source rows, 1,400 duplicates dropped and zero reported watermark drops. Wall time advanced 9.384 s less than the observation timer. The [timeline](../results/review-2026-12-22/stream-long/observation.json) also records a zero-duration warmup trigger with 9,000 rows. That implausible reading was outside the measurement interval. The longer run demonstrates sensitivity to observation length and timing. Both decisions were checked against the stored trigger timelines. Neither run validates the historical 14,142/s case.

## Reproduction and evidence

Use the [README setup](../README.md) and fresh directories. The [December 1 report](BENCHMARKS.md) gives the earlier context. The first two commands below repeat the default-clock design with the current runner, which now also stores a second reading on Linux. The third uses the checked raw clock for the summary. Each batch series prepares its own data once.

```bash
base=~/retailpulse/review
python repeat_benchmark.py --work "$base/work/quick" --output "$base/runs/quick" \
  --rows 200000 --slots 1 2 4 --repeats 3 --heap 2g
python repeat_benchmark.py --work "$base/work/full" --output "$base/runs/full" \
  --rows 10000000 --slots 1 2 4 8 --repeats 3 --heap 4g
python repeat_benchmark.py --work "$base/work/full-raw" --output "$base/runs/full-raw" \
  --rows 10000000 --slots 1 2 4 8 --repeats 3 --heap 4g --timer monotonic_raw
python verify_repeats.py "$base"/runs/{quick,full,full-raw}
python scripts/plot_repeats.py  # Rebuilds the README chart from the saved full-raw trials
python run_suite.py --work "$base/work/stream" --output "$base/runs/stream" \
  --only E5 --rates 1000 --refine 0
python benchmark.py stream --work "$base/work/stream-long" --output "$base/runs/stream-long" \
  --case stream-r1000-t10-p8 --slots 8 --partitions 8 --rate 1000 \
  --trigger 10 --warmup 40 --measure 80 --heap 4g
```

The [evidence directory](../results/review-2026-12-22/) contains the input manifests, settings without machine paths, per-trial CSVs, summaries and stage counters. `verify_repeats.py` recomputes the expected run order, signature agreement, rates and summary statistics. It does not regenerate input data. The two clock series are separate experiments. The raw clock option covers the timed batch action only. Preparation's `generation_s` is still a Python default-clock diagnostic.

For each measured Spark job group, `stages.csv` records one row per completed stage. Stage IDs come from the event log's job-start records. Counts, input rows, shuffle records and bytes, spill, executor time, CPU time and GC time come from the corresponding task-end records. CPU nanoseconds were summed per stage and rounded to milliseconds. `wall_ms` is completion minus submission. `negative_task_intervals` counts task finishes earlier than their launches. Wall-derived stage and task durations can be unreliable even when positive. Raw event logs, checkpoints, app settings, local paths and UI snapshots are excluded.
