"""Synthetic checks. The optional CPU test uses only explicitly configured local files."""
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import icd_demo_server as demo, verifier
else:
    import icd_demo_server as demo
    import verifier


class VerifierTest(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("ICD_ACI_TEST_LOCAL_MODEL") == "1", "local weights opt-in")
    def test_local_cpu(self):
        with patch.dict(os.environ, ICD_DEMO_VERIFIER_DEVICE="cpu", CUDA_VISIBLE_DEVICES=""):
            model = verifier.AciVerifier(demo.CATALOG)
            code = next(iter(demo.CATALOG))
            score = model.score("Synthetic demonstration. No patient record provided.", code)
            self.assertIsNotNone(score)
            self.assertTrue(0 <= score <= 1)
            self.assertIsNone(model.score("Synthetic example.", "TEST-NO-TITLE"))

    def test_title_consistency(self):
        with tempfile.TemporaryDirectory() as folder:
            extra = Path(folder) / "test.jsonl"
            rows = [{"code": "X1.2", "title": "Synthetic"},
                    {"code": "X1.2", "title": "Conflicting"},
                    {"code": "Y1.2", "title": "Other"}]
            extra.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
            titles = verifier.title_map({"Z0": "Baseline"}, extra)
            self.assertNotIn("X12", titles)
            self.assertEqual(titles["Z0"], ("Z0", "Baseline"))
            self.assertEqual(titles[verifier.normalize(" y1.2 ")], ("Y1.2", "Other"))
        self.assertEqual(demo.tidy_codes(["y1.2", {"code": "y12"}]), ["Y1.2"])

    def test_unchanged_prompt(self):
        note = "SYNTHETIC\nWith spacing\n"
        system, user = verifier.score_messages(note, "S0", "Sample")
        self.assertEqual(system["role"], "system")
        self.assertEqual(user, {"role": "user", "content":
            "Target ICD system: ICD10CM\nTarget code: S0\nOfficial description: Sample"
            "\n\nComplete clinical note:\n" + note})

    def test_all_pipelines(self):
        codes = list(demo.CATALOG)[:2] + ["TEST"]
        concepts = [{"id": "A", "evidence": [{"quote": "one", "linked": False}]},
                    {"id": "B", "evidence": [{"quote": "two", "linked": False}]}]
        candidates = [{"concept": i, "rank": i + 1, "code": c, "title": demo.CATALOG[c]}
                      for i, c in enumerate(codes[:2])]
        for pipeline in ["G", "ERG", "ERGV"]:
            with self.subTest(pipeline=pipeline), \
                 patch.object(demo, "PIPELINE", pipeline), \
                 patch.object(demo, "PIPELINE_NAME", "-".join(pipeline)), \
                 patch.object(demo, "served_model", return_value="demo"), \
                 patch.object(demo, "run_extract", return_value=(concepts, False, False)) as extract, \
                 patch.object(demo, "run_retrieve", return_value=candidates), \
                 patch.object(demo, "run_generate", return_value=(codes, False, False)), \
                 patch.object(demo, "VERIFIER") as verifier_mock:
                verifier_mock.titles = {}
                verifier_mock.score.side_effect = [0.1999, 0.2, None]
                output = demo.run_pipeline(demo.Job("Synthetic note", "full"))
                ex = output["example"]
                self.assertEqual(output["pipeline"], "-".join(pipeline))
                self.assertEqual(ex["pipeline"], output["pipeline"])
                self.assertEqual(extract.called, pipeline != "G")
                self.assertEqual("verify" in output["stage_seconds"], pipeline == "ERGV")
                if pipeline != "ERGV":
                    self.assertFalse(verifier_mock.score.called)
                    self.assertEqual(ex["verification"]["status"], "not_run")
                    self.assertIsNone(ex["verification"]["threshold"])
                    self.assertEqual(ex["excluded_codes"], [])
                    self.assertEqual([c["code"] for c in ex["codes"]], codes)
                    continue
                self.assertEqual(ex["verification"], dict(status="applied", threshold=0.2,
                    generated=3, retained=2, excluded=1, unscored=1))
                self.assertEqual([c["code"] for c in ex["codes"]], codes[1:])
                self.assertEqual([c["verifier_score"] for c in ex["codes"]], [0.2, None])
                removed, = ex["excluded_codes"]
                self.assertEqual(removed["code"], codes[0])
                self.assertEqual(removed["item_ids"], ["A"])
                self.assertEqual(removed["evidence"], concepts[0]["evidence"])
                self.assertFalse(ex["items"][0]["has_proposal"])
                self.assertTrue(ex["items"][1]["has_proposal"])
                self.assertEqual(ex["items"][0]["candidates"][0]["code"], removed["code"])

    def test_no_candidates_and_all_removed(self):
        empty = demo.build_example("", [], [], [], {})
        self.assertEqual(empty["verification"]["generated"], 0)
        self.assertEqual(empty["codes"], [])
        self.assertEqual(empty["excluded_codes"], [])
        code = next(iter(demo.CATALOG))
        lost = demo.build_example("", [], [], [code], {code: 0.0})
        self.assertEqual(lost["codes"], [])
        self.assertEqual(lost["excluded_codes"][0]["code"], code)
        self.assertEqual(lost["excluded_codes"][0]["evidence"], [])

    def test_safe_failures_and_cancellation(self):
        note = "Synthetic note hidden from errors"
        job = demo.Job(note, "fast")
        with patch.object(demo, "VERIFIER") as model:
            for bad, expected in [(math.nan, "INVALID_SCORE"), (2, "INVALID_SCORE"),
                                  (verifier.ContextOverflow(), "CONTEXT"),
                                  (MemoryError(), "OOM"), (RuntimeError(note), "FAILED")]:
                model.score.side_effect = [bad]
                with self.assertRaises(demo.DemoError) as caught:
                    demo.run_verify(job, ["TEST"])
                self.assertEqual(caught.exception.code, "VERIFIER_" + expected)
                self.assertNotIn(note, caught.exception.message)
            model.reset_mock()
            job.cancelled = True
            with self.assertRaises(demo.DemoError) as caught:
                demo.run_verify(job, ["TEST"])
            self.assertEqual(caught.exception.code, "CANCELLED")
            model.score.assert_not_called()

    def test_saved_example_only_scores_the_original_proposals(self):
        entry = {"note": "Synthetic example", "codes": [{"code": "A00"}, {"code": "A01"}]}
        digest = hashlib.sha256(entry["note"].encode("utf-8")).hexdigest()
        with tempfile.TemporaryDirectory() as folder, patch.object(demo, "SITE", folder):
            Path(folder, "index_kr.html").write_text(
                "<script>window.ICD_EXAMPLES = " + json.dumps([entry]) + ";</script>", encoding="utf-8")
            self.assertIsNone(demo.example_by_digest("invalid"))
            self.assertIsNone(demo.example_by_digest("0" * 64))
            self.assertEqual(demo.example_by_digest(digest), entry)
        job = demo.Job(entry["note"], "full")
        job.example_codes = [c["code"] for c in entry["codes"]]
        with patch.object(demo, "VERIFIER") as model:
            model.score.side_effect = [0.2, 0.19]
            result = demo.score_example(job)
            self.assertEqual(result, {"scores": {"A00": 0.2, "A01": 0.19}, "threshold": 0.2})
            self.assertEqual(job.info, {"generated": 2, "processed": 2})
            self.assertEqual(job.stage, "verify")

    def test_compatibility_retry_has_no_token_limit(self):
        job = demo.Job("Synthetic", "full")
        response = {"choices": [{"message": {"content": "{}"}, "finish_reason": "stop"}]}
        with patch.object(demo, "llm_call", side_effect=[(400, b""), (200, json.dumps(response).encode())]) as call:
            demo.chat(job, "demo", "system", "synthetic")
        self.assertEqual(call.call_count, 2)
        for args, kwargs in call.call_args_list:
            self.assertIsNone(args[2]["max_tokens"])


if __name__ == "__main__":
    unittest.main()
