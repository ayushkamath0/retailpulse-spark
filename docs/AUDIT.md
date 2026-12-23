# RetailPulse publication audit · December 22, 2026

**Conditional go for a local Spark portfolio project.** The saved data supports the correctness and local timing claims below. The remaining publication decisions concern authorship, course redistribution, licensing and the scope of the Git repository.

## What was checked independently

- Extracted the original release into a clean WSL directory and ran all 16 tests. The revised suite passes 21 tests with Python 3.12.3, Java 17 and PySpark 4.0.3. Compilation, dependency checks and both evidence verifiers passed. Hosted CI is unverified.
- A separate command-line check prepared 800 sales and 16 replays. The revised runner and verifier agreed on 789 groups and 80,071,161 cents. This small test is excluded from the performance tables.
- Read the existing 10.2M-row Bronze dataset once. A separate Spark SQL query computed UTC buckets using integer epoch seconds divided by 900, summed original sales as decimal values, and counted flagged copies. All 48,000 rows matched the archived Gold file and both full-volume preparations, including window ends, regions, counts and cents. The reference accepts the generator's replay flags. It cannot resolve conflicting ID versions.
- Compared all 33 timed trials with their saved application results, timing records, settings and manifests. Application IDs were distinct. Recalculated the distributions from unrounded times. No large benchmark was repeated during this audit.
- Reconstructed the two rate-test decisions from trigger times, observation cutoffs and committed offsets. At 1,000 offered sales/s, the 55 s target produced four eligible batches and failed. The 80 s target produced seven and passed. The clock anomalies limit both observations. Neither establishes sustained capacity.
- Checked all 61 historical files against the original pre-review hashes. The prior archive is preserved separately. New artifacts live under [review-2026-12-22](../results/review-2026-12-22/) and [independent-2026-12-22](../results/independent-2026-12-22/).

## Timing and reproducibility

| Series | One slot | Eight slots | Speedup |
| --- | ---: | ---: | ---: |
| December 1 single sample | 29.354827 s | 10.621292 s | 2.763772× |
| December 22 first series, medians | 22.775535 s | 13.500274 s | 1.687042× |
| December 22 paired series, raw clock medians | 20.613586 s | 11.358339 s | 1.814842× |
| Same paired applications, default clock medians | 22.331376 s | 12.304857 s | 1.814842× |

The numerator and denominator are medians of three runs per configuration except in the historical row. The paired clocks give almost identical one-to-eight ratios. They give different absolute seconds and different four-slot speedups. The first series ranked four slots ahead of eight. With only three observations per setting, the experiments do not establish a universally optimal slot count. The [engineering report](REVIEW.md) includes every trial, measurement boundaries and commands.

The original two traces have 178 and 177 samples. Linear regression of guest elapsed time against host receipt time gave raw-clock slopes of 1.000008 and 0.999999. The corresponding default-clock slopes were 1.083080 and 1.081984. Maximum absolute raw-to-host differences across the traces were 10.47 and 3.26 ms, larger than the first-to-last discrepancies. Each trace contained three backward steps in guest wall time.

An [independent 120-sample check](../results/independent-2026-12-22/clock-check.csv) measured 57.708 s on the host, 57.743 s on the raw clock and 62.179 s on the default timer. It recorded one backward wall-time step. This supports using the raw clock for this host and session. Windows sampled receipt of each line, so buffering and scheduling affect the comparison. The observations cannot identify the cause, calibrate other machines or justify correcting past timings. Linux documents the frequency-adjustment distinction between the [monotonic clocks](https://man7.org/linux/man-pages/man2/clock_gettime.2.html). Check the local implementation with [Python’s clock information API](https://docs.python.org/3.12/library/time.html#time.get_clock_info).

### Repeating the independent clock check

Run the following in Windows PowerShell with WSL Ubuntu available. The guest requests a half-second sleep between samples. The host timestamps each line as it arrives. To get the relative CSV columns, subtract the first value in each column and divide stopwatch ticks by 10 million and nanoseconds by one billion.

```powershell
$probe = @'
import time
for i in range(120):
    print(time.time_ns(), time.perf_counter_ns(),
          time.clock_gettime_ns(time.CLOCK_MONOTONIC_RAW), flush=True)
    time.sleep(0.5)
'@
$watch = [Diagnostics.Stopwatch]::StartNew()
$samples = $probe | wsl.exe -d Ubuntu --exec python3 -u - | ForEach-Object {
    $received = $watch.Elapsed.Ticks
    $wall, $perf, $raw = $_.Split(' ')
    [pscustomobject]@{host_ticks=$received; wall_ns=$wall; perf_ns=$perf; raw_ns=$raw}
}
if ($LASTEXITCODE -ne 0 -or $samples.Count -ne 120) {throw 'Incomplete clock trace'}
$samples | Format-Table
```

## Corrections and limits

| Finding | Resolution |
| --- | --- |
| A test with a 999× historical speedup was accepted because only source fields were compared. A nonfinite secondary clock also passed. | Verify E1 speedup and efficiency, E2 weak efficiency, required signature fields and both recorded clocks. The historical E2–E4 CSVs retain stray E1 columns on the shared row. Use their experiment-specific fields. |
| A nonempty zero-duration trigger or a future committed offset could yield a passing rate. | Reject invalid measured timing, retain the signed end lag, and recheck the two saved timelines. The zero-duration trigger in the longer recording occurred during warmup. |
| Identical salted and unsalted totals would also pass if every salt were zero. | Check all eight bucket values on the hot store, a single zero bucket on a regular store and stable routing for copies. Bucket count does not imply eight distinct physical reducers. |
| Watermark behavior was inferred from output and counters. | Assert the observed 00:20 UTC watermark in the restarted query. The same query ID, distinct application and run IDs, retained output and six new inputs provide evidence of a clean checkpoint restart. |
| Local diagnostics captured all Spark configuration values. | Save selected project settings, excluding inherited configuration and machine-specific directories. Keep logs, event logs, UI snapshots, checkpoints and full run directories private. |

The file fixture observed drops at the watermark and one millisecond before it. The event one millisecond after it was retained. This is evidence for the tested source and micro-batches. [Spark’s watermark guarantees](https://spark.apache.org/docs/4.0.3/streaming/apis-on-dataframes-and-datasets.html#semantic-guarantees-of-aggregation-with-watermarking) do not imply a universal exact cutoff for late data. [Deduplication within a watermark](https://spark.apache.org/docs/4.0.3/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.dropDuplicatesWithinWatermark.html) has bounded scope. Abrupt failure during commit, broker replay and reconciliation have no coverage.

PySpark emitted loopback socket cleanup warnings during collection. They remain visible. The full repeat runner and the historical experiment suite serve different purposes. Optional Spark UI evidence collection is the most environment-dependent part of the suite. The saved stage summaries are derived from local event logs. The repeat runner itself writes trials and summaries, not a stage CSV.

## Publication checklist

- [x] Validate saved metrics and retain the unsuccessful stream test.
- [x] Keep interview notes, local environment helpers, logs and checkpoints outside the public package.
- [ ] Confirm the public name and course attribution in the README, redistribution rights and license choice.
- [ ] Publish only the extracted project from its own Git root. Check the staged file list and any pre-existing history separately.
- [ ] After publication is authorized, check hosted CI and signed-out rendering of charts and links.
