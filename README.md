# RetailPulse · Retail sales pipeline

RetailPulse uses **PySpark batch processing and Structured Streaming** to turn synthetic point-of-sale events from 500 stores into 15-minute sales reports. Both paths remove duplicate sales, join each store to its region and sum revenue in integer cents.

[Pipeline code](pipeline.py) · [Test suite](tests/) · [Benchmark report](docs/REVIEW.md) · [Independent audit](docs/AUDIT.md)

## What the pipeline produced

| Full-volume batch | Verified result |
| --- | ---: |
| Input rows | 10,200,000 |
| Replays removed | 200,000 |
| Unique sales | 10,000,000 |
| Store-window groups | 48,000 |
| Total revenue | 1,000,729,596,556 cents |

An independent query recomputed every group from the saved input using integer time buckets and decimal sums. All 48,000 rows matched the original Parquet output and both later runs. [See the correctness checks](docs/AUDIT.md).

## How it works

```mermaid
flowchart TD
    B["Parquet files"] --> S["Deduplicate<br/>by sale_id"]
    R["Rate stream"] --> S
    S --> J["Join by store_id"]
    D["500 stores<br/>and regions"] --> J
    J --> G["15-minute totals<br/>in Parquet"]
```

- **Batch** — The busiest store receives about 20 times the median volume of an ordinary store. RetailPulse splits that store's sales across eight salt buckets, then recombines the partial counts and sums.
- **Streaming** — A 160-minute event-time watermark bounds deduplication state. Spark appends closed windows to Parquet. A [restart test](tests/test_streaming.py) checks that a new JVM recovers the open window, watermark and prior sale IDs from the checkpoint.

Windows use UTC and exclude the end time. A sale at exactly 00:15 belongs to the 00:15–00:30 window. The [design notes](docs/ARCHITECTURE.md) explain the input assumptions and separate the implemented Spark pipeline from proposed services such as Kafka and Delta Lake.

## How well did it scale?

On one WSL2 laptop, moving from one to eight local Spark slots reduced median batch time from **20.61 s to 11.36 s** for the same 10 million sales. Moving from one to two slots saved 7.86 s. Going from four to eight saved 0.68 s.

![All 12 trials. Median runtimes were 20.61, 12.75, 12.03 and 11.36 seconds at 1, 2, 4 and 8 local slots.](docs/repeated-runtime.png)

**December 22 repeated benchmark** — The **1.81× speedup** compares medians from three fresh JVMs per configuration. Timing starts at the input filter and ends when Spark computes the aggregate signature. It excludes startup, warmup and writing the output. The chart uses the Linux raw monotonic clock after a [comparison with the Windows host](docs/AUDIT.md#timing-and-reproducibility). The first series ranked four slots ahead of eight, so the results do not establish an optimal slot count.

[Full-size chart](docs/repeated-runtime.png) · [Individual trials](results/review-2026-12-22/full-raw/trials.csv) · [Medians and ranges](results/review-2026-12-22/full-raw/summary.csv) · [Both series](docs/REVIEW.md)

**Streaming check** — At 1,000 offered sales/s, the 55-second test yielded four eligible batches and missed the five-batch minimum. A separate 80-second test passed with seven. [Trigger timing and clock drift](docs/REVIEW.md#streaming-smoke-test) limit what these short runs establish about sustained throughput.

**December 1 coursework** — The [original five experiments](docs/BENCHMARKS.md) used one sample per configuration. Their 2.76× speedup and short rate sweep are preserved separately in the [historical archive](results/historical/).

## Run locally

The verified environment used Python 3.12.3, Java 17 and PySpark 4.0.3 on Ubuntu under WSL2. Run these commands in Bash from the root of `retailpulse-spark`.

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
export PYSPARK_PYTHON="$(command -v python)"
python -m unittest discover -s tests -v
```

All **21 tests** passed locally. To check the saved benchmark evidence without launching Spark, run the two standard-library verifiers.

```bash
python verify_historical.py
python verify_repeats.py results/review-2026-12-22/{quick,full,full-raw}
```

### Try a smaller workload

This command prepares 200,000 sales and runs three trials each at one, two and four slots. Use fresh directories for each run.

```bash
python repeat_benchmark.py \
  --work work/quick-01 --output runs/quick-01 \
  --rows 200000 --slots 1 2 4 --repeats 3 --heap 2g
```

Inspect `summary.csv`, `trials.csv` and `batch-gold.parquet` in `runs/quick-01/`. The [full reproduction guide](docs/REVIEW.md#reproduction-and-evidence) includes both 10M runs and the streaming checks. For full volume, allow roughly 8 GiB of RAM, several GiB of disk and eight available logical slots. On WSL, use the native Linux filesystem for benchmark data.

## Attribution and scope

Course project designed by Ayush Kamath (CSCI 4330/6330, Parallel Processing Systems). AI assistance was used to implement, run and document the original prototype; the design ideas were Ayush's own. AI assistance also prepared this portfolio revision. All records are synthetic. This repository is a local research prototype, not a commercial product. No third-party datasets or live POS records are included.
