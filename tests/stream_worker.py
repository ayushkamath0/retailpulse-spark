"""Run one bounded file stream in its own Spark JVM for the restart test."""
import json
from pathlib import Path
import sys
from types import SimpleNamespace

from pyspark.sql import functions as F

from benchmark import spark_session
from pipeline import gold, silver, store_reference


def main(root, case):
    args = SimpleNamespace(work=root, output=root / "runs", slots=2, partitions=2,
                           heap="1g", case=case)
    spark = spark_session(args, root / case)
    try:
        schema = "sale_id long, store_id short, event_ts timestamp, cents int"
        source = spark.readStream.schema(schema).json(str(root / "in"))
        totals = gold(silver(source, store_reference(spark)), args.partitions, 1)
        sink = str(root / "gold")
        query = (totals.writeStream.format("parquet").outputMode("append")
                 .option("checkpointLocation", str(root / "checkpoint"))
                 .trigger(availableNow=True).start(sink))
        try:
            if not query.awaitTermination(120):
                raise TimeoutError("File stream did not drain")
            progress = [json.loads(p.json) for p in query.recentProgress]
        finally:
            query.stop()
        groups = spark.read.schema(totals.schema).parquet(sink).select(
            F.unix_seconds("window.start"), F.unix_seconds("window.end"),
            "store_id", "region_id", "sales", "total_cents",
        )
        state = [op for batch in progress for op in batch["stateOperators"]]
        result = {
            "app": spark.sparkContext.applicationId, "query": str(query.id), "run": str(query.runId),
            "input": sum(batch["numInputRows"] for batch in progress),
            "input_watermarks": [batch["eventTime"]["watermark"] for batch in progress
                                 if batch["numInputRows"]],
            "duplicates": sum(op["customMetrics"].get("numDroppedDuplicateRows", 0) for op in state),
            "late": sum(op["numRowsDroppedByWatermark"] for op in state),
            "groups": sorted(tuple(row) for row in groups.collect()),
        }
        (root / f"{case}.json").write_text(json.dumps(result), encoding="utf-8")
    finally:
        spark.stop()


if __name__ == "__main__":
    main(Path(sys.argv[1]), sys.argv[2])
