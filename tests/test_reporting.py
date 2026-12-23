import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from repeat_benchmark import summarize
from run_suite import main as run_suite
from spark_evidence import write_json

class SummaryTests(unittest.TestCase):
    def test_medians_and_speedup(self):
        rows = [{"slots":n,"runtime_s":t} for n,values in [(1,[10,12,11]),(2,[7,6,5])] for t in values]
        result = summarize(rows)
        self.assertEqual(result[0]["median_s"],11)
        self.assertEqual(result[1]["samples"],3)
        self.assertEqual(result[1]["speedup_vs_one_slot"],11/6)
    def test_without_baseline(self):
        self.assertIsNone(summarize([{"slots":4,"runtime_s":2}])[0]["speedup_vs_one_slot"])


class SuiteTests(unittest.TestCase):
    def test_shared_case_does_not_leak_strong_scaling_metrics(self):
        from reporting import batch_name, build_tables

        with TemporaryDirectory() as tmp:
            output = Path(tmp)
            for slots in (1, 8):
                case = batch_name(slots, 8, 16)
                write_json(output / "evidence" / case / "result.json", {
                    "kind": "batch", "case": case, "slots": slots, "runtime_s": 8 / slots,
                    "median_task_ms": 3, "max_task_ms": 6,
                })
            tables = build_tables(output, 0.1)
            self.assertEqual(tables["e1-strong"][-1]["speedup"], 8)
            for name in ("e2-weak", "e3-shuffle", "e4-skew"):
                self.assertNotIn("speedup", tables[name][0])

    def test_orphan_dataset_cannot_start_timed_trials(self):
        with TemporaryDirectory() as tmp:
            work = Path(tmp) / "work"
            output = Path(tmp) / "out"
            write_json(work / "data" / "manifest.json", {"seed": 123})
            argv = ["run_suite.py", "--work", str(work), "--output", str(output), "--only", "E1"]
            with patch("sys.argv", argv), patch("sys.stderr"), patch("run_suite.subprocess") as runner:
                with self.assertRaises(SystemExit) as error:
                    run_suite()
                self.assertEqual(error.exception.code, 2)
                runner.run.assert_not_called()

    def test_completed_evidence_must_match_work_manifest(self):
        with TemporaryDirectory() as tmp:
            work = Path(tmp) / "work"
            output = Path(tmp) / "out"
            argv = ["run_suite.py", "--work", str(work), "--output", str(output), "--only", "E1"]
            config = {"work": str(work.resolve()), "serial_fraction_prediction": 0.1,
                      "initial_stream_rates": [1000, 10000, 40000, 100000], "refinement_steps": 2,
                      "stream_trigger_s": 10, "stream_shuffle_partitions": 8,
                      "stream_lag_basis": "observation_cutoff"}
            write_json(output / "suite-settings.json", config)
            write_json(output / "evidence" / "prepare" / "result.json", {"seed": 1})
            write_json(output / "dataset.json", {"seed": 1})
            write_json(work / "data" / "manifest.json", {"seed": 2})
            (work / "data" / "bronze").mkdir()
            (work / "data" / "bronze" / "_SUCCESS").touch()
            with patch("sys.argv", argv), patch("sys.stderr"), patch("run_suite.subprocess") as runner:
                with self.assertRaises(SystemExit) as error:
                    run_suite()
                self.assertEqual(error.exception.code, 2)
                runner.run.assert_not_called()
