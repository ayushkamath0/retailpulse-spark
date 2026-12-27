# RetailPulse

[![CI](https://github.com/ayushkamath0/retailpulse-spark/actions/workflows/ci.yml/badge.svg)](https://github.com/ayushkamath0/retailpulse-spark/actions/workflows/ci.yml)

Explore one day of synthetic retail sales across **500 stores**. PySpark removes replays and precomputes 15-minute sales totals. The static Next.js dashboard uses DuckDB-Wasm to query those saved Parquet aggregates in your browser. No live Spark cluster is required.

[**Open the live dashboard**](https://retailpulse-spark.vercel.app/) &nbsp; · &nbsp; [Run the dashboard](docs/DASHBOARD.md) · [Mobile view](docs/dashboard-mobile.png) · [Pipeline code](pipeline.py)

**60-second walkthrough** · I built the pipeline and dashboard for a graduate assignment that explicitly incorporated AI-assisted development. Open **Data quality** to trace 10.2M synthetic inputs through removal of 200K replay rows. In **SQL explorer**, choose **Reconcile** and **Run query**. Expect 48,000 windows, 10,000,000 sales and 1,000,729,596,556 cents from saved Gold. Compare the local runs in **Performance**.

![RetailPulse sales overview with hourly revenue, regional shares and store rankings](docs/dashboard-desktop.png)

**Dashboard reliability** · CSV downloads use the same filter selection as the displayed totals. Export waits for a matching result. A reset isolates late worker initialization and deadlines. Seven web unit tests and 14 Chrome and Firefox checks passed locally, including a [delayed selection and CSV comparison](web/tests/dashboard.spec.ts). The [worker regressions](web/tests/generation.test.ts) use simulated failures.

## Engineering results

| Check | Verified result |
| --- | --- |
| Replay handling | 10,200,000 inputs → 10,000,000 unique sales |
| Financial reconciliation | 1,000,729,596,556 cents across 48,000 independently matched groups |
| Local scaling | **1.81×** speedup from one to eight slots, comparing three-run medians |
| Validation | 21 pipeline tests and 33 recorded batch applications |

[Benchmark report](docs/REVIEW.md) · [Independent audit](docs/AUDIT.md) · [Historical evidence](docs/BENCHMARKS.md)

## Explore the dashboard

Use Node.js 24 and npm from the repository root.

```bash
cd web
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). Filter the UTC day, compare stores, inspect quality checks and benchmark trials, or query the full Gold table in SQL Explorer. The dashboard uses saved outputs. Spark is only needed to run pipeline tests or generate new experiments.

[Build, data preparation, tests and deployment](docs/DASHBOARD.md)

## Implemented architecture

```mermaid
flowchart TD
    B["Synthetic sales<br/>Bronze Parquet"] --> S["Silver<br/>Deduplicate and enrich"]
    S --> G["Batch Gold<br/>15-minute Parquet"]
    G --> D["DuckDB-Wasm<br/>Browser worker"]
    D --> A["Next.js dashboard<br/>React and ECharts"]
    R["Rate stream"] --> W["Watermarked deduplication<br/>and enrichment"]
    W --> T["Streaming Gold<br/>Separate sink and checkpoint"]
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

## Run the PySpark pipeline tests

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

## Project background

Ayush Kamath originally developed **ShopFast** for a graduate parallel processing assignment at Middle Tennessee State University and renamed it **RetailPulse** for his portfolio. The project explores scalable retail data processing, financial aggregation, stateful streaming, and performance optimization using reproducible synthetic workloads.

AI-assisted development was used for implementation, testing, documentation, and repository refinement.

Course · CSCI 4330/6330, Parallel Processing Systems. The [historical benchmark report](docs/BENCHMARKS.md) preserves the original coursework evidence.
