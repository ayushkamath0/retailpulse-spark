"""Shared Spark DataFrame transformations for the retail experiments."""

from pyspark.sql import functions as F

STORE_COUNT = 500
HOT_STORE = 0
HOT_WEIGHT = 20
SEED = 43306330
WINDOW = "15 minutes"
WATERMARK = "160 minutes"
STREAM_TIME_FACTOR = 600
MAX_LATE_SECONDS = 7200
BASE_SECOND = 1735689600  # 2025-01-01 UTC


def seeded_bucket(seed, namespace, modulus):
    return F.pmod(F.xxhash64("sale_id", F.lit(seed), F.lit(namespace)), F.lit(modulus))


def unique_sales(ids, seed):
    weighted = seeded_bucket(seed, "store", STORE_COUNT + HOT_WEIGHT - 1)
    return ids.select(
        "*",
        F.greatest(weighted - (HOT_WEIGHT - 1), F.lit(0)).cast("short").alias("store_id"),
        (seeded_bucket(seed, "amount", 200_000) + 100).cast("int").alias("cents"),
    )


def late_seconds(seed):
    delayed = seeded_bucket(seed, "late", 100) == 0
    seconds = 1 + seeded_bucket(seed, "delay", MAX_LATE_SECONDS)
    return F.when(delayed, seconds).otherwise(0)


def duplicate_selected(id_column, seed):
    return F.pmod(id_column + F.lit(seed), F.lit(50)) == 0


def batch_bronze(spark, rows, seed, shards):
    ids = spark.range(rows, numPartitions=shards * 4).withColumnRenamed("id", "sale_id")
    sales = unique_sales(ids, seed).withColumn(
        "event_ts", F.timestamp_seconds(BASE_SECOND + seeded_bucket(seed, "time", 86_400))
    )
    sales = sales.withColumn(
        "arrival_ts", F.timestamp_seconds(F.unix_seconds("event_ts") + late_seconds(seed))
    )
    duplicate_flags = F.when(duplicate_selected(F.col("sale_id"), seed), F.array(F.lit(False), F.lit(True)))
    return sales.withColumn("is_duplicate", F.explode(duplicate_flags.otherwise(F.array(F.lit(False))))).withColumn(
        "shard", F.expr(f"sale_id DIV {rows // shards}").cast("int")
    )


def stream_bronze(spark, rate, slots, seed):
    source = spark.readStream.format("rate").option("rowsPerSecond", rate).option("numPartitions", slots).load()
    return stream_sales(source, rate, seed)


def stream_sales(source, rate, seed):
    """Map rate-source offsets to events, also usable with a finite offset fixture."""
    # Replays are dispatched three source seconds after their original sale.
    replay_id = F.col("value") - 3 * rate
    replays = F.when(
        (replay_id >= 0) & duplicate_selected(replay_id, seed), F.array(F.col("value"), replay_id)
    ).otherwise(F.array("value"))
    ids = source.select(F.col("timestamp").alias("arrival_ts"), F.explode(replays).alias("sale_id"))
    event_micros = F.expr(f"(sale_id * {1_000_000 * STREAM_TIME_FACTOR}L) DIV {rate}")
    return unique_sales(ids, seed).withColumn(
        "event_ts", F.timestamp_micros((BASE_SECOND - late_seconds(seed)) * 1_000_000 + event_micros)
    )


def store_reference(spark):
    return spark.range(STORE_COUNT, numPartitions=1).select(
        F.col("id").cast("short").alias("store_id"), (F.col("id") % 10).cast("byte").alias("region_id")
    )


def silver(bronze, reference):
    sales = bronze.select("sale_id", "store_id", "event_ts", "cents")
    if bronze.isStreaming:
        sales = sales.withWatermark("event_ts", WATERMARK).dropDuplicatesWithinWatermark(["sale_id"])
    else:
        sales = sales.dropDuplicates(["sale_id"])
    return sales.join(F.broadcast(reference), "store_id")


def route_salted_sales(sales, partitions, salt_buckets):
    """Split store zero deterministically. Other stores each use one routing key."""
    bucket = F.pmod(F.xxhash64("sale_id"), F.lit(salt_buckets))
    salt = F.when(F.col("store_id") == HOT_STORE, bucket).otherwise(0)
    return sales.withColumn("salt", salt).repartition(partitions, "store_id", "salt")


def gold(sales, partitions, salt_buckets):
    keys = [F.window("event_ts", WINDOW).alias("window"), "store_id", "region_id"]
    totals = [F.count("*").alias("sales"), F.sum("cents").alias("total_cents")]
    if sales.isStreaming:
        return sales.groupBy(*keys).agg(*totals)

    # Distribute the Silver-to-Gold exchange by store. In the salted variant the
    # hot store is routed to several reducers and recombined from partial sums.
    if salt_buckets == 1:
        return sales.repartition(partitions, "store_id").groupBy(*keys).agg(*totals)

    routed = route_salted_sales(sales, partitions, salt_buckets)
    return routed.groupBy(*keys, "salt").agg(*totals).groupBy("window", "store_id", "region_id").agg(
        F.sum("sales").alias("sales"), F.sum("total_cents").alias("total_cents")
    )


def gold_signature(totals):
    signature = F.xxhash64("window.start", "store_id", "region_id", "sales", "total_cents")
    return totals.agg(
        F.count("*").alias("gold_windows"),
        F.sum("sales").alias("unique_sales"),
        F.sum("total_cents").alias("total_cents"),
        F.sum(signature.cast("decimal(38,0)")).cast("string").alias("group_checksum"),
    ).first().asDict()
