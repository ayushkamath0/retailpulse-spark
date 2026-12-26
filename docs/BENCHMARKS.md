# RetailPulse benchmark report

The [December 22 engineering review](REVIEW.md) covers the new repeated runs, clock investigation and local validation. Its evidence is in [results/review-2026-12-22](../results/review-2026-12-22/). All E1–E5 tables below describe the December 1 archive. The original CSVs retain their original fields. In E2–E4 the common eight-slot row carries extra columns copied from E1. Read `speedup`, `efficiency`, `karp_flatt` and `amdahl_prediction` only in E1. The current reporter isolates derived fields by experiment.

## Historical environment and methodology

I originally built **ShopFast** for a graduate parallel processing assignment at Middle Tennessee State University. I renamed the project **RetailPulse** for my portfolio. The chart below still uses the original ShopFast name, and the [archived benchmark results](../results/historical/) remain unchanged.

![Historical strong scaling, shuffle tuning and streaming results](benchmark-overview.png)

Original run: December 1, 2026, Ubuntu 24.04.3 under WSL2; Intel Core i7-1255U host, 12 logical CPUs exposed to WSL, about 7.6 GiB WSL RAM; Python 3.12.3, Microsoft OpenJDK 17.0.21.1, Spark/PySpark 4.0.3, 4 GiB heap, native ext4 work directory. AQE disabled to control configured shuffle counts. Local slots change task concurrency, not the number of cluster machines or physical cores allocated.

The original data manifest records 10,000,000 unique synthetic sales, 200,000 replay rows, 100,184 delayed unique sales (max delay 7,200 s), 500 stores and ~19.98× hot-store volume relative to the median ordinary store. Seed 43306330; 165.4 MiB Snappy Parquet across 32 files. The archived Gold sample contains 48,000 unique store/window/region keys and 1,000,729,596,556 cents. A reference aggregation over original Bronze records and the measured signature matched; the original check compared group count, total counts, exact money total and sum of group hashes, not a literal row-by-row comparison. The portfolio revision adds a bidirectional group comparison to preparation for future runs.

Batch measurement begins with filtering the prepared Bronze and ends after a Gold signature action. Spark startup, data generation, warmup (up to 50K sales), separate output materialization and UI capture are excluded. Filesystem caches enabled. One sample per distinct config; the eight-slot 16-partition salted configuration was reused in E1–E4. No confidence intervals or causal performance guarantee.

## E1 — strong scaling (fixed 10M sales)
| Local slots | Runtime (s) | Speedup vs 1 | Efficiency |
| ---: | ---: | ---: | ---: |
| 1 | 29.35 | 1.00× | 100.0% |
| 2 | 13.49 | 2.18× | 108.8% |
| 4 | 16.10 | 1.82× | 45.6% |
| 8 | 10.62 | 2.76× | 34.5% |

Non-monotonic scaling is visible: 4 slots were slower than 2; GC and scan/first-shuffle timing differed. The 2-slot result exceeds ideal linear speedup in a single sample, not evidence of general superlinear scaling. Amdahl's s=0.10 curve is an assumption, not an independent fit. [CSV](../results/historical/e1-strong.csv) · [Plot](../results/historical/plots/e1-strong.png).

## E2 — weak scaling (1.25M sales per slot)
| Local slots | Unique sales | Runtime (s) | Weak efficiency |
| ---: | ---: | ---: | ---: |
| 1 | 1,250,000 | 3.31 | 100.0% |
| 2 | 2,500,000 | 5.67 | 58.4% |
| 4 | 5,000,000 | 6.02 | 55.0% |
| 8 | 10,000,000 | 10.62 | 31.1% |

Wall time grew 3.21× while volume grew 8×. The configurations ran on the same host and shared its memory subsystem and disk. The archived application IDs differ by configuration. [CSV](../results/historical/e2-weak.csv) · [Plot](../results/historical/plots/e2-weak.png).

## E3 — shuffle partition count
| Partitions | Runtime (s) | Completed tasks |
| ---: | ---: | ---: |
| 16 | 10.62 | 82 |
| 64 | 11.64 | 226 |
| 256 | 18.80 | 802 |
| 1,000 | 69.13 | 3,034 |
| 2,000 | 94.22 | 6,034 |

2,000 partitions took 8.87× as long as 16; this is consistent with growing task overhead at this scale. Summed task lifecycle time is not wall time. The original 1,000-partition attempt finished the action but failed UI collection; the table uses a successful retry. [CSV](../results/historical/e3-shuffle.csv) · [Plot](../results/historical/plots/e3-shuffle.png).

## E4 — hot-store salting
| Configuration | Pipeline (s) | Median routing task (ms) | Longest task (ms) |
| --- | ---: | ---: | ---: |
| Unsalted | 21.30 | 1,911 | 2,414 |
| 8 salt buckets | 10.62 | 610 | 955 |

Longest task was 60.4% shorter, and the largest routing partition had 9.7% fewer rows. The salted plan also adds a recombination shuffle. Single-run difference includes run-to-run variation; it does not prove a universal causal improvement. [CSV](../results/historical/e4-skew.csv) · [Plot](../results/historical/plots/e4-skew.png).

## E5 — short streaming rate sweep
Eight slots, eight state partitions, 10 s processing trigger; 40 s warmup, 55 s target measurement. Spark rate source emits a compact synthetic sale; replays add ~2% internal events. 600× event clock, 160-minute event-time watermark. Pass = at least five nonempty post-warmup batches, nearest-rank p95 trigger execution ≤10 s, final source lag ≤21 s. p95 of five or six samples is effectively their maximum; neither end-to-end dashboard latency nor long-duration stability was measured.

| Offered source sales/s | Batches | p95 trigger (s) | Final lag (s) | Passed |
| ---: | ---: | ---: | ---: | --- |
| 1,000 | 5 | 3.710 | 4.28 | Yes |
| 10,000 | 5 | 5.721 | 6.05 | Yes |
| 14,142 | 6 | 5.073 | 3.54 | Yes |
| 20,000 | 5 | 11.601 | 9.60 | No |
| 40,000 | 5 | 12.320 | 12.52 | No |
| 100,000 | 1 | 29.274 | 29.28 | No |

At the highest passing **tested** rate, 848,520 source rows were measured; 16,971 duplicates dropped, zero watermark drops reported and 22,236 finalized Gold groups observed. Finalized outputs include warmup and are not a proof of exact streaming reconciliation. The source offset lag is distinct from Gold event-time watermark finalization. The 1,000/s pilot with a 3-second trigger did not pass and is excluded from the 10-second sweep. [CSV](../results/historical/e5-stream.csv) · [Measured batches](../results/historical/evidence/stream-r14142-t10-p8/measured-batches.json) · [Plot](../results/historical/plots/e5-stream.png).

## Repeatability and evidence

- The archive contains original result JSON, measured-batch JSON, task summaries, Gold samples, CSVs and plots. Raw host/process logs, UI snapshots, event logs and arbitrary Spark config dumps are intentionally omitted from this public candidate; preserve the original private archive.
- `verify_historical.py` cross-checks CSVs with per-case results, full-data signatures and stream pass rules without Spark. It is not a replay. The portfolio review also independently inspected the archived Parquet using PyArrow.
- `repeat_benchmark.py` runs fresh JVMs, interleaves slot order deterministically within each repetition, reports medians and min/max, and retains trials. Keep all rows including anomalies. To reproduce historical full volume use `--rows 10000000 --slots 1 2 4 8 --repeats 3 --heap 4g`.
- Report hardware, Python/Java/Spark version, JVM heap, input size, run order, warmup and cache caveats for new results. Don't compare unlike datasets or claim an exact cluster capacity.
- The next highest tested failing rate was 20,000 source sales/s. The original POS burst estimate assumes linear scaling of a narrow synthetic workload and is not a deployed sizing recommendation. The preserved throughput JSON's historical “sustainable” label refers only to the short test.

## Interpretation of new runs

The original E5 reports lag at the **last measured batch completion**. The revised collector reports that value as `last_completion_lag_s` and computes `end_lag_s` at the observation cutoff from the latest completed source offset. This includes waiting for an unfinished batch. The two pass rules can therefore differ. New result files also include monotonic observation duration and the difference between wall-clock and monotonic elapsed time. The archived E5 rows have not been reclassified.

Only the 10M fixed-workload scaling experiment is repeated at full volume in the new review. The earlier partition sweep, weak scaling and salt comparison remain historical. The E2 partial-shard batch path checks the selected sale count only. Full-shard trials additionally check all four signature fields. The signature is a compact regression check and can miss differences that a full row comparison would catch.

