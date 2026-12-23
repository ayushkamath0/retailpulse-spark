# RetailPulse design notes

## Implemented local pipeline

| Layer | Inputs / outputs | Decision |
| --- | --- | --- |
| Bronze | Synthetic POS events in Parquet or Spark rate stream | Deterministic seeded inputs make duplicate/skew experiments comparable |
| Silver | Unique sales, store and region | Batch ID deduplication; stateful streaming ID deduplication within watermark; broadcast small dimension |
| Gold | UTC event-time windows, counts, sum of cents | Integer money avoids floating-point rounding; batch selective salting reduces hot-key load; append finalized streaming windows |

Sale schema: `sale_id: long`, `store_id: short`, `event_ts: timestamp`, `cents: int`. The batch Bronze also records arrival timestamp, replay flag and shard. All source records are synthetic. Conflicting versions of a sale ID, malformed records, returns and reversals are outside current semantics; real systems must define canonicalization and quarantine.

## Correctness contract

- **Identity**. The synthetic generator gives every copy of a sale the same store, event time and amount. Batch deduplicates across all selected shards. In the rate source, selected IDs reappear three source seconds later with the original payload. Two IDs with identical payloads still count as two sales. There is no business rule for choosing among conflicting copies.
- **Time**. Windows use UTC and include the start while excluding the end. A sale at exactly 00:15 belongs to the 00:15–00:30 window. Batch deduplication ignores arrival time. Streaming advances a 160-minute watermark as newer event times arrive. At 600× acceleration, the source advances 30 event minutes before replaying a sale with the same event timestamp. A generated delay can add up to 120 minutes of lateness. The [watermark fixture](../tests/test_streaming.py) checks the actual threshold on restart. Events outside Spark's guaranteed interval can still be processed depending on batch order and state eviction.
- **State and output**. Streaming deduplicates within the watermark and appends closed windows to Parquet. Without newer event times the tail can stay open. The file-stream fixture explicitly advances time, stops the application and reuses the same input directory, checkpoint and sink in a fresh JVM. Benchmark rate cases deliberately require new directories. A new checkpoint loses the remembered offsets and state.
- **Aggregation**. Spark widens 32-bit cents to 64-bit sums. The batch plan hashes the IDs of store zero into salt buckets, gives other stores salt zero, then combines partial counts and sums by the original key. A single bucket selects the unsalted plan. The streaming plan groups directly without this extra batch exchange. The dimension join is an inner join, so unknown stores would be lost. The synthetic generator only produces IDs 0–499.

The reference in [benchmark.py](../benchmark.py) starts from the unflagged Bronze rows, derives the region from the store and compares the complete emitted rows in both directions, preserving multiplicity. It shares Spark's window function with the implementation. The [small fixtures](../tests/test_pipeline.py) supply independently calculated window and monetary expectations.

## Proposed production architecture (not deployed)

The coursework scenario modeled 500 stores and 12 registers per store, 60 sales/register/hour and a 10× burst: peak POS 100 sales/s; burst 1,000 sales/s. These are *planning assumptions*, not observed business traffic.

A future system could route POS events through Kafka, store canonical events in Delta Lake and publish versioned aggregates for dashboards and reconciliation. The local experiments leave broker throughput, multi-node failure handling, mutable events, fraud signals and dashboard latency untested.

## Further validation

1. Exercise abrupt worker or process loss during state and sink commits. The existing file fixture uses an orderly shutdown.
2. Measure longer streams on a stable clock with representative payloads, late corrections and reconciliation.
3. Test conflicting duplicates and deterministic version policy before extending financial semantics.
4. Evaluate a distributed deployment separately, only after instrumentation and operational requirements are known.
