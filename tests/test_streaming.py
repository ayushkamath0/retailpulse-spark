"""Verify committed offsets, open windows and deduplication across a JVM restart."""
import json
from datetime import datetime, timezone
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class StreamingTests(unittest.TestCase):
    def run_file(self, root, case, rows):
        with (root / "in" / f"{case}.json").open("w", encoding="utf-8") as stream:
            for sale, store, clock, cents in rows:
                stream.write(json.dumps(dict(sale_id=sale, store_id=store,
                                             event_ts=f"2025-01-01T{clock}Z", cents=cents)) + "\n")
        worker = subprocess.run(
            [sys.executable, "-m", "tests.stream_worker", str(root), case],
            cwd=Path(__file__).resolve().parents[1], capture_output=True, text=True, timeout=180,
        )
        self.assertEqual(worker.returncode, 0, worker.stdout + worker.stderr)
        return json.loads((root / f"{case}.json").read_text(encoding="utf-8"))

    def test_watermark_replays_and_checkpoint_restart(self):
        midnight = 1735689600
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "in").mkdir()
            original = (1, 11, "00:00:00", 41)
            replay = (4, 0, "00:29:59.999999", 2_147_483_647)
            # Max event time 03:00 sets the watermark to 00:20. The first
            # window closes, the second window must survive the JVM shutdown.
            before = self.run_file(root, "before", [
                original, original, (2, 11, "00:14:59.999999", 1),
                (3, 0, "00:15:00", 2_147_483_647), replay, (5, 4, "03:00:00", 64),
            ])
            closed = [midnight, midnight + 900, 11, 1, 2, 42]
            self.assertEqual(before["input"], 6)
            self.assertEqual(before["duplicates"], 1)
            self.assertEqual(before["groups"], [closed])

            # All three probes land in the same still-open window. Only
            # the event strictly newer than the restored watermark survives.
            after = self.run_file(root, "after", [
                replay, (6, 0, "00:19:59.999", 100), (7, 0, "00:20:00", 200),
                (8, 0, "00:20:00.001", 3), (9, 0, "00:30:00", 8),
                (10, 4, "05:55:00", 32),
            ])
            self.assertNotEqual(before["app"], after["app"])
            self.assertEqual(before["query"], after["query"])
            self.assertNotEqual(before["run"], after["run"])
            self.assertEqual(after["input"], 6)
            self.assertEqual(
                [datetime.fromisoformat(ts) for ts in after["input_watermarks"]],
                [datetime(2025, 1, 1, 0, 20, tzinfo=timezone.utc)],
            )
            self.assertEqual(after["duplicates"], 1)
            self.assertEqual(after["late"], 2)
            self.assertEqual(after["groups"], [
                closed,
                [midnight + 900, midnight + 1800, 0, 0, 3, 4_294_967_297],
                [midnight + 1800, midnight + 2700, 0, 0, 1, 8],
                [midnight + 10800, midnight + 11700, 4, 4, 1, 64],
            ])
