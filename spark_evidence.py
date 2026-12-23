"""Save the actual Spark web UI and the REST metrics used in the analysis."""

import json
import re
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_name(path.name + ".tmp")
    pending.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    pending.replace(path)


class SparkEvidence:
    def __init__(self, spark, directory):
        self.directory = directory
        self.directory.mkdir(parents=True, exist_ok=True)
        context = spark.sparkContext
        self.ui = re.sub(r"//[^:/]+", "//127.0.0.1", context.uiWebUrl)
        self.api = f"/api/v1/applications/{context.applicationId}"

    def get(self, endpoint):
        with urlopen(self.ui + endpoint, timeout=120) as response:
            return response.read()

    def metrics(self, endpoint, filename):
        result = json.loads(self.get(self.api + endpoint))
        write_json(self.directory / filename, result)
        return result

    def page(self, endpoint, filename):
        source = self.get(endpoint).decode("utf-8")

        def local_asset(match):
            asset = match[1]
            path = self.directory.parent / "ui-assets" / asset.lstrip("/")
            if not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                try:
                    path.write_bytes(self.get(asset))
                except HTTPError:
                    return match[0]
            return '="../ui-assets' + asset + '"'

        snapshot = re.sub(r'="(/static/[^"?#]+)"', local_asset, source)
        (self.directory / filename).write_text(snapshot, encoding="utf-8")
        return source

    def batch(self, group, expected_rows):
        jobs = self.metrics("/jobs", "jobs.json")
        stage_ids = {stage for job in jobs if job.get("jobGroup") == group for stage in job["stageIds"]}
        stages = self.metrics("/stages", "stages.json")
        timed = [stage for stage in stages if stage["stageId"] in stage_ids and stage["status"] == "COMPLETE"]
        if not timed:
            raise RuntimeError("The Spark UI did not return the measured stages")
        # The final all-row shuffle is the Silver-to-Gold routing exchange.
        routed = [stage for stage in timed if stage["shuffleReadRecords"] == expected_rows]
        if not routed:
            raise RuntimeError("The Spark UI did not identify a shuffle reading all unique sales")
        stage = max(routed, key=lambda item: item["stageId"])
        stage_key = f'{stage["stageId"]}/{stage["attemptId"]}'
        summary = self.metrics(f"/stages/{stage_key}/taskSummary?quantiles=0.5,0.95,1.0", "routing-tasks.json")
        tasks = sum(item["numCompleteTasks"] for item in timed)
        lifecycle_ms = sum(item["executorDeserializeTime"] + item["resultSerializationTime"] for item in timed)
        self.page("/jobs/", "jobs.html")
        self.page("/SQL/", "sql.html")
        self.page(f'/stages/stage/?id={stage["stageId"]}&attempt={stage["attemptId"]}', "routing-stage.html")
        return {
            "stage_id": stage["stageId"], "stage_tasks": stage["numCompleteTasks"],
            "stage_shuffle_read_rows": stage["shuffleReadRecords"],
            "median_task_ms": summary["duration"][0], "max_task_ms": summary["duration"][-1],
            "median_executor_run_ms": summary["executorRunTime"][0], "max_executor_run_ms": summary["executorRunTime"][-1],
            "median_scheduler_delay_ms": summary["schedulerDelay"][0], "p95_scheduler_delay_ms": summary["schedulerDelay"][1],
            "timed_tasks": tasks, "task_lifecycle_ms": lifecycle_ms, "task_lifecycle_ms_per_task": lifecycle_ms / tasks,
            "shuffle_write_bytes": sum(item["shuffleWriteBytes"] for item in timed),
            "disk_spill_bytes": sum(item["diskBytesSpilled"] for item in timed),
        }

    def stream(self, run_id):
        jobs = self.page("/jobs/", "jobs.html")
        self.page("/SQL/", "sql.html")
        self.metrics("/stages", "stages.json")
        tab = re.search(r'href="([^"]*streamingquery[^"?]*)"', jobs, re.I)
        if tab:
            endpoint = tab[1].rstrip("/")
            self.page(endpoint + "/", "streaming.html")
            self.page(endpoint + f"/statistics/?id={run_id}", "streaming-statistics.html")
