"""Reject incomplete or inconsistent local benchmark reports."""
import csv
from pathlib import Path
import shutil
import tempfile
import unittest

from verify_repeats import read_csv, verify
import verify_historical


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        reference = Path(__file__).resolve().parents[1] / "results" / "review-2026-12-22" / "quick"
        for name in ("repeat-settings.json", "dataset.json", "summary.csv", "trials.csv"):
            shutil.copyfile(reference / name, self.root / name)

    def rewrite(self, name, rows):
        with (self.root / name).open("w", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=rows[0])
            writer.writeheader()
            writer.writerows(rows)

    def test_reject_one_cent_difference(self):
        rows = read_csv(self.root / "trials.csv")
        rows[0]["total_cents"] = str(int(rows[0]["total_cents"]) + 1)
        self.rewrite("trials.csv", rows)
        with self.assertRaisesRegex(ValueError, "signature"):
            verify(self.root)

    def test_reject_dropped_trial(self):
        rows = read_csv(self.root / "trials.csv")
        self.rewrite("trials.csv", rows[:-1])
        with self.assertRaisesRegex(ValueError, "trial count"):
            verify(self.root)

    def test_reject_best_runtime_as_median(self):
        rows = read_csv(self.root / "summary.csv")
        rows[0]["median_s"] = rows[0]["min_s"]
        self.rewrite("summary.csv", rows)
        with self.assertRaisesRegex(ValueError, "median_s"):
            verify(self.root)

    def test_reject_incorrect_historical_speedup(self):
        archive = self.root / "archive"
        shutil.copytree(verify_historical.ROOT, archive)
        rows = read_csv(archive / "e1-strong.csv")
        rows[-1]["speedup"] = "999"
        self.rewrite("archive/e1-strong.csv", rows)
        with self.assertRaisesRegex(ValueError, "speedup"):
            verify_historical.verify(archive)

    def test_reject_invalid_secondary_clock(self):
        paired = self.root / "paired"
        shutil.copytree(verify_historical.ROOT.parent / "review-2026-12-22" / "full-raw", paired)
        rows = read_csv(paired / "trials.csv")
        rows[0]["perf_counter_s"] = "NaN"
        self.rewrite("paired/trials.csv", rows)
        with self.assertRaisesRegex(ValueError, "perf_counter_s"):
            verify(paired)
