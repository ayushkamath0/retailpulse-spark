import json
import math
from pathlib import Path
import unittest

from benchmark import assess_stream


class StreamMetricsTests(unittest.TestCase):
    def test_retained_stream_decisions_against_trigger_timelines(self):
        root = Path(__file__).resolve().parents[1] / "results" / "review-2026-12-22"
        for name, passed in (("stream", False), ("stream-long", True)):
            with self.subTest(name=name):
                folder = root / name
                observation = json.loads((folder / "observation.json").read_text())
                result = json.loads((folder / "result.json").read_text())
                samples = json.loads((folder / "measured-batches.json").read_text())
                cutoff = observation["cutoff_ms"]
                completed = [b for b in observation["batches"]
                             if b["start_ms"] + b["duration_ms"] <= cutoff]
                measured = [b for b in completed if b["input_rows"]
                            and b["start_ms"] >= result["warmup_s"] * 1000]
                self.assertEqual([(b["batch"], b["duration_ms"], b["input_rows"]) for b in measured],
                                 [(b["batch_id"], b["trigger_ms"], b["input_rows"]) for b in samples])
                self.assertEqual(len(measured), result["observed_batches"])
                self.assertEqual(sum(b["input_rows"] for b in measured), result["measured_source_rows"])
                for key in ("duplicates_dropped", "watermark_dropped"):
                    self.assertEqual(sum(b[key] for b in samples), result[key])
                p95, lag, decision = assess_stream(
                    samples, result["trigger_s"], 0, cutoff, completed[-1]["end_offset_s"]
                )
                self.assertEqual(p95, result["p95_trigger_ms"])
                self.assertTrue(math.isclose(lag, result["end_lag_s"]))
                self.assertEqual(decision, passed)
                self.assertEqual(result["keeps_up"], passed)

    def test_clock_anomalies_cannot_produce_a_pass(self):
        samples = [{"trigger_ms": 1000}] * 5
        self.assertEqual(assess_stream(samples, 10, 0, 50_000, 51), (1000, -1, False))
        for duration in (0, -1):
            invalid = samples + [{"trigger_ms": duration}]
            self.assertEqual(assess_stream(invalid, 10, 0, 50_000, 49), (None, 1, False))

    def test_stall_after_last_completion_counts_against_rate(self):
        samples = [{"trigger_ms": 2000, "lag_s": 2}] * 5
        self.assertEqual(assess_stream(samples, 10, 1000, 72_000, 50), (2000, 21, True))
        self.assertEqual(assess_stream(samples, 10, 1000, 73_000, 50), (2000, 22, False))

    def test_nearest_rank_and_minimum_sample_count(self):
        samples = [{"trigger_ms": 10000}] * 19 + [{"trigger_ms": 10001}]
        self.assertEqual(assess_stream(samples, 10, 0, 205000, 200), (10000, 5, True))
        self.assertEqual(assess_stream(samples[-5:], 10, 0, 205000, 200), (10001, 5, False))
        self.assertFalse(assess_stream(samples[:4], 10, 0, 45000, 40)[2])
        self.assertEqual(assess_stream([], 10, 0, 45000, 0), (None, 45, False))
