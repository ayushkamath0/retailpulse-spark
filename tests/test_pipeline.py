"""Small deterministic fixtures; not performance tests."""
from collections import defaultdict
from datetime import datetime, timezone
import os
import unittest
from pyspark.sql import SparkSession
from pyspark.sql import functions as F
from pipeline import (BASE_SECOND, SEED, batch_bronze, gold, route_salted_sales,
                      silver, store_reference, stream_sales)

class PipelineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ.setdefault("SPARK_LOCAL_IP", "127.0.0.1")
        cls.spark = (SparkSession.builder.master("local[2]").appName("retailpulse-tests")
                     .config("spark.ui.enabled", "false")
                     .config("spark.ui.showConsoleProgress", "false")
                     .config("spark.sql.session.timeZone", "UTC")
                     .config("spark.sql.shuffle.partitions", "4")
                     .config("spark.driver.bindAddress", "127.0.0.1")
                     .getOrCreate())
        cls.spark.sparkContext.setLogLevel("ERROR")

    @classmethod
    def tearDownClass(cls):
        cls.spark.stop()

    def test_generator_is_reproducible_and_replays_match(self):
        df = batch_bronze(self.spark, 800, 43306330, 8)
        rows = df.collect()
        self.assertEqual(len(rows), 816)
        self.assertEqual(len({r.sale_id for r in rows}), 800)
        self.assertEqual({r.shard for r in rows}, set(range(8)))
        canonical = {r.sale_id: (r.store_id, r.event_ts, r.cents, r.arrival_ts)
                     for r in rows if not r.is_duplicate}
        self.assertEqual(set(canonical), set(range(800)))
        self.assertEqual(sorted(r.sale_id for r in rows if r.is_duplicate), list(range(20, 800, 50)))
        self.assertTrue(any(r.arrival_ts > r.event_ts for r in rows))
        for r in rows:
            self.assertEqual(r.shard, r.sale_id // 100)
            self.assertTrue(0 <= (r.arrival_ts - r.event_ts).total_seconds() <= 7200)
            self.assertEqual(canonical[r.sale_id], (r.store_id, r.event_ts, r.cents, r.arrival_ts))
        regenerated = batch_bronze(self.spark, 800, 43306330, 8)
        self.assertEqual(df.exceptAll(regenerated).count(), 0)

    def test_gold_against_independent_python_reference(self):
        t = lambda minute: datetime(2025, 1, 1, 0, minute, tzinfo=timezone.utc)
        rows = [(1,0,t(14),100), (1,0,t(14),100), (2,0,t(15),250),
                (3,1,t(0),300), (4,0,t(29),400), (5,11,t(30),500)]
        raw = self.spark.createDataFrame(rows, "sale_id long, store_id short, event_ts timestamp, cents int")
        expected = defaultdict(lambda: [0,0])
        seen = set()
        for sale,store,ts,cents in rows:
            if sale in seen: continue
            seen.add(sale)
            epoch = int(ts.timestamp()) // 900 * 900
            key = (epoch,store,store % 10)
            expected[key][0] += 1
            expected[key][1] += cents
        enriched = silver(raw,store_reference(self.spark))
        for salt in (1,8):
            actual = gold(enriched,4,salt).select(
                F.unix_seconds("window.start").alias("start"), "store_id", "region_id", "sales", "total_cents")
            groups = actual.collect()
            self.assertEqual(len(groups), len(expected))
            result = {(r.start,r.store_id,r.region_id):[r.sales,r.total_cents] for r in groups}
            self.assertEqual(dict(expected),result)

    def test_only_hot_store_splits_and_replays_route_consistently(self):
        sales = self.spark.range(1024, numPartitions=4).select(
            (F.col("id") % 512).alias("sale_id"),
            (F.col("id") % 2).cast("short").alias("store_id"),
        )
        routed = route_salted_sales(sales, partitions=16, salt_buckets=8)
        buckets = defaultdict(set)
        copies = defaultdict(list)
        for row in routed.collect():
            buckets[row.store_id].add(row.salt)
            copies[row.sale_id].append(row.salt)
        self.assertEqual(buckets, {0: set(range(8)), 1: {0}})
        self.assertEqual(len(copies), 512)
        self.assertTrue(all(len(v) == 2 and v[0] == v[1] for v in copies.values()))

    def test_hot_store_recombines_across_partitions_with_exact_long_totals(self):
        # All sales have identical business fields except their IDs. Each ID
        # occurs three times and must count once, even across input partitions.
        raw = self.spark.range(3 * 257, numPartitions=6).select(
            (F.col("id") % 257).alias("sale_id"),
            F.lit(0).cast("short").alias("store_id"),
            F.timestamp_seconds(F.lit(BASE_SECOND)).alias("event_ts"),
            F.lit(2_147_483_647).alias("cents"),
        )
        sales = silver(raw, store_reference(self.spark))
        for buckets in (1, 2, 8):
            with self.subTest(buckets=buckets):
                totals = gold(sales, 4, buckets)
                self.assertEqual(totals.schema["total_cents"].dataType.simpleString(), "bigint")
                self.assertEqual(
                    [tuple(r) for r in totals.select("store_id", "sales", "total_cents").collect()],
                    [(0, 257, 257 * 2_147_483_647)],
                )

    def test_microsecond_boundaries_and_utc_day_rollover(self):
        offsets = [-1, 0, 1, 899_999_999, 900_000_000, 900_000_001]
        raw = self.spark.createDataFrame(list(enumerate(offsets)), "sale_id long, us long").select(
            "sale_id", F.lit(499).cast("short").alias("store_id"),
            F.timestamp_micros(F.lit(BASE_SECOND * 1_000_000) + F.col("us")).alias("event_ts"),
            F.lit(1).alias("cents"),
        )
        groups = gold(silver(raw, store_reference(self.spark)), 4, 8).select(
            F.unix_seconds("window.start") - BASE_SECOND,
            F.unix_seconds("window.end") - BASE_SECOND, "region_id", "sales", "total_cents",
        )
        self.assertEqual(sorted(tuple(r) for r in groups.collect()),
                         [(-900, 0, 9, 1, 1), (0, 900, 9, 3, 3), (900, 1800, 9, 2, 2)])

    def test_rate_replays_preserve_event_payload_and_arrive_three_seconds_later(self):
        rate = 100
        source = self.spark.range(rate * 5).select(
            F.col("id").alias("value"), F.timestamp_micros(F.col("id") * 10_000).alias("timestamp")
        )
        rows = stream_sales(source, rate, SEED).select(
            "sale_id", "store_id", "cents", F.unix_micros("event_ts"), F.unix_micros("arrival_ts")
        ).collect()
        by_id = defaultdict(list)
        for row in sorted(rows, key=lambda r: r[-1]):
            by_id[row.sale_id].append(tuple(row)[1:])
        self.assertEqual(set(by_id), set(range(500)))
        self.assertEqual({i for i, copies in by_id.items() if len(copies) > 1}, {20, 70, 120, 170})
        for sale_id, copies in by_id.items():
            store, cents, event, arrival = copies[0]
            self.assertEqual(arrival, sale_id * 10_000)
            delay = (BASE_SECOND + sale_id * 6) * 1_000_000 - event
            self.assertTrue(0 <= delay <= 7200 * 1_000_000)
            if len(copies) > 1:
                self.assertEqual(copies[1:], [(store, cents, event, arrival + 3_000_000)])
