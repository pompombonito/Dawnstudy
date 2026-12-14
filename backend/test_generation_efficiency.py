"""Simulate quotas and real upload requests without billable provider calls."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import unittest
from unittest.mock import Mock, patch

import gemini_capacity as capacity
import test_generation_limits as api
from generation_prompts import history_hint, study_contract
from material_batches import source_windows
from study_quality import is_source_lookup_question, overstates_comparison
from youtube_material import is_study_question

main = api.main
SMALL = "gemini-4-hydrogen"
LITE = "gemini-3.5-flash-lite"
GEMMA = "gemma-4-31b-it"


def google(model):
    return ("gemini:" + model, "gemini", model, "test", model)


class CapacityTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 12, 17, tzinfo=capacity.PACIFIC).timestamp()
        self.pool = capacity.Budget(lambda: self.now)

    def test_concurrent_requests_do_not_overbook_or_consume_rejected_slots(self):
        with ThreadPoolExecutor(max_workers=8) as workers:
            delays = list(workers.map(lambda _: self.pool.reserve(SMALL, 300)[1], range(24)))
        self.assertEqual(delays.count(0), 5)
        self.assertEqual(delays.count(60), 19)
        self.assertEqual(self.pool.daily[SMALL], 5)
        self.assertEqual(self.pool.reserve(LITE, 300)[1], 0)

    def test_full_daily_budget_survives_minute_reset_and_ends_at_pacific_midnight(self):
        for _ in range(4):
            for _ in range(5):
                self.assertEqual(self.pool.reserve(SMALL, 1)[1], 0)
            self.now += 60
        self.assertEqual(self.pool.reserve(SMALL, 1)[1], 7 * 3600 - 240)
        self.now = capacity.reset_at(self.now)
        self.assertEqual(self.pool.reserve(SMALL, 1)[1], 0)
        self.assertEqual(self.pool.daily[SMALL], 1)

    def test_video_and_text_share_token_budget_adjusted_by_returned_usage(self):
        ticket, _ = self.pool.reserve(LITE, 100_000)
        self.pool.reconcile(LITE, ticket, 200, {}, {"usage": {"total_input_tokens": 248_000}})
        self.assertEqual(self.pool.reserve(LITE, 4000)[1], 60)
        ticket, _ = self.pool.reserve(GEMMA, 4000)
        self.pool.reconcile(GEMMA, ticket, 200, {}, {"usageMetadata": {"promptTokenCount": 15000}})
        self.now += 20
        self.assertEqual(self.pool.reserve(GEMMA, 1000)[1], 0)
        self.assertEqual(self.pool.reserve(GEMMA, 1)[1], 40)
        self.assertEqual(self.pool.reserve(GEMMA, 15999)[1], 60)
        self.now += 40
        self.assertEqual(self.pool.reserve(GEMMA, 15000)[1], 0)

    def test_provider_daily_exhaustion_blocks_future_jobs_without_sending_again(self):
        url = "https://generativelanguage.googleapis.com/v1beta/models/" + SMALL + ":generateContent"
        body = {"error": {"details": [{"@type": "type.googleapis.com/google.rpc.QuotaFailure",
                "violations": [{"quotaDimensions": {"model": SMALL},
                                "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}]}}
        response = Mock(status_code=429, headers={"Retry-After": "28"})
        response.json.return_value = body
        with patch.object(capacity, "budget", self.pool), patch.object(main.requests, "post", return_value=response) as post:
            for _ in range(2):
                with self.assertRaises(main.ProviderError) as error:
                    main.post_provider_json(url, {}, {"contents": []})
                self.assertEqual(error.exception.retry_after, 7 * 3600)
                self.assertTrue(error.exception.model_scoped_quota)
            post.assert_called_once()
        self.assertEqual(self.pool.reserve(LITE, 300)[1], 0)


class BatchingTests(unittest.TestCase):
    def setUp(self):
        self.upload = api.GenerationLimitTests(methodName="runTest")
        self.upload.setUp()
        self.addCleanup(self.upload.doCleanups)

    def run_job(self, model, count):
        with patch.object(main, "configured_ai_models", return_value=[google(model)]):
            response = self.upload.generate(count)
        self.assertEqual(response.status_code, 200, response.text[:200])
        self.assertEqual(len(response.json()["items"]), count)
        return [c.args[4]["properties"]["items"]["maxItems"] for c in self.upload.provider.call_args_list]

    def test_sixty_questions_fit_three_or_four_calls_when_supported(self):
        for model, sizes in [(SMALL, [20, 20, 20]), (LITE, [16, 16, 16, 12]), (GEMMA, [4] * 15)]:
            with self.subTest(model=model):
                self.upload.provider.reset_mock()
                self.assertEqual(self.run_job(model, 60), sizes)

    def test_large_batch_sees_new_sections_and_small_retry_stays_at_start(self):
        windows = [(f"[SOURCE: Section {i}]\nFact in group {i}.", [f"Section {i}"]) for i in range(10)]
        def reply(*args):
            if self.upload.provider.call_count == 1:
                raise main.ProviderError("gemini", "gemini:" + LITE, 200, "invalid", error_code="invalid_json")
            return self.upload.provide(*args)
        self.upload.provider.side_effect = reply
        with patch.object(main, "source_windows", return_value=windows):
            self.assertEqual(self.run_job(LITE, 48), [16, 8, 8, 16, 16])
        prompts = [c.args[3] for c in self.upload.provider.call_args_list]
        for i in range(4):
            self.assertIn(f"Fact in group {i}.", prompts[0])
        self.assertIn("Fact in group 0.", prompts[1])
        self.assertNotIn("Fact in group 1.", prompts[1])
        self.assertIn("Fact in group 1.", prompts[2])
        self.assertIn("Fact in group 5.", prompts[3])

    def test_partial_batch_keeps_verified_questions_and_only_refills_gap(self):
        def reply(*args):
            result = self.upload.provide(*args)
            if self.upload.provider.call_count == 1:
                result["items"][0]["question"] = "What was configured first on R1?"
            return result
        self.upload.provider.side_effect = reply
        self.assertEqual(self.run_job(SMALL, 20), [20, 1])

    def test_shorter_hint_does_not_weaken_duplicate_checks(self):
        previous = ["What determines the pitch of a sound?"] + [f"{i} " + "x" * 300 for i in range(100)]
        hint = history_hint([], previous, set(), None)
        self.assertLess(len(hint), 1300)
        self.assertNotIn("pitch", hint)
        self.assertTrue(main.repeats_question("Which determines the pitch of a sound?", previous))
        self.assertFalse(main.repeats_question("What determines the speed of sound?", previous))

    def test_distractors_apply_only_to_single_choice(self):
        item = {"question": "What affects pitch?", "answer": "Frequency", "distractors": ["A", "B", "C"]}
        self.assertEqual(main.safe_model_items([item], study_format="multiple_choice")[0]["options"],
                         ["Frequency", "A", "B", "C"])
        self.assertNotIn("options", main.safe_model_items([item], study_format="checkbox")[0])
        fields = study_contract("multiple_choice", False, False, False)[0]["properties"]["items"]["items"]
        self.assertNotIn("correct_answer", fields["properties"])
        self.assertNotIn("options", fields["properties"])

    def test_oversize_source_label_cannot_block_windows(self):
        windows = source_windows("[SOURCE: " + "a" * 300 + "]\n" + "prefix " * 200 + "last",
                                 maximum=100, full_context_maximum=100)
        self.assertIn("last", windows[-1][0])

    def test_presentation_order_is_not_a_learning_objective(self):
        for q in ["What is the initial step performed on R1 after introducing the network topology in the CCNA 200–301 lab series?",
                  "What did the instructor demonstrate next?",
                  "Which command was entered first in the tutorial?"]:
            self.assertTrue(is_source_lookup_question(q), q)
        for q in ["Which message does a client send first in DHCP discovery?",
                  "Why must R1's interface be enabled before testing connectivity in the lab?",
                  "Which command sets the router hostname in global configuration mode?"]:
            self.assertFalse(is_source_lookup_question(q), q)

    def test_unsupported_comparison_perspective_and_empty_reasons(self):
        self.assertTrue(overstates_comparison({"question": "What medium allows sound to travel fastest?",
                                               "source_evidence": "Sound travels faster in steel than in air."}))
        item = {"question": "What is the shape of the orbit?", "answer": "Elliptical",
                "explanation": "A tilted viewing angle changes the observed geometry.",
                "source_evidence": "The trajectory appears elliptical from this perspective."}
        self.assertFalse(is_study_question(item, "multiple_choice"))
        item.update(source_evidence="The satellite follows an elliptical orbit.",
                    explanation="The provided material indicates that it is elliptical.")
        self.assertFalse(is_study_question(item, "multiple_choice"))

    def test_silent_video_does_not_require_remembering_artwork_or_props(self):
        item = {"answer": "A shield structure", "source_evidence": "The spacecraft has a shield structure.",
                "explanation": "The shield faces the Sun as the spacecraft moves around it."}
        for question in (
            "What is the primary feature included on the spacecraft that moves along the trajectory?",
            "What does the outer yellow trajectory represent in the animation?",
            "What specific structural feature is visible on the spacecraft as it moves along its orbital trajectory?",
        ):
            self.assertFalse(is_study_question(dict(item, question=question), "multiple_choice"), question)
        item["question"] = "Which part of the spacecraft stays oriented toward the Sun as it moves?"
        for reason in ("The text explicitly notes the presence of a shield structure on the spacecraft.",
                       "The observation of the spacecraft explicitly depicts it featuring a shield structure.",
                       "The shield structure stays oriented toward the Sun."):
            self.assertFalse(is_study_question(dict(item, explanation=reason), "multiple_choice"), reason)
        self.assertTrue(is_study_question(item, "multiple_choice"))

    def test_same_answer_on_independent_material_is_allowed(self):
        prior = {"question": "What powers photosynthesis?", "answer": "Light",
                 "source_refs": ["00:20"], "source_evidence": "Light supplies the energy for photosynthesis."}
        new = dict(prior, question="Which stimulus triggers pupil constriction?",
                   source_evidence="Light entering the eye triggers pupil constriction.")
        self.assertEqual(main.add_unique_items([prior], [new], 2, video=True), 1)

    def test_same_label_qualified_differently_is_one_fact(self):
        first = dict(question="What is the James Webb Space Telescope shown orbiting in the closer view relative to the Sun and Earth?",
                     answer="L2", source_refs=["00:12"], source_evidence="The telescope orbits the L2 point.")
        second = dict(first, answer="The L2 point",
                      question="In the closer view of the James Webb Space Telescope, what is the specific reference point that the telescope orbits relative to the Sun and Earth?",
                      source_evidence="Webb orbits L2 beyond Earth.")
        self.assertEqual(main.add_unique_items([first], [second], 2, video=True), 0)
        self.assertFalse(is_study_question(dict(first, explanation="The closer view demonstrates the telescope orbiting L2 relative to the Sun and Earth."), "multiple_choice"))

    def test_clip_start_and_undefined_middle_are_not_physical_phases(self):
        item = {"answer": "A thin crescent", "source_evidence": "The visible fraction shrinks until only a thin crescent remains.",
                "explanation": "Less than half the disk is illuminated during the crescent phase."}
        for stem in ("What is the initial state of the lunar phase transition depicted?",
                     "What is the intermediary state of the lunar cycle described in the sequence?",
                     "What is shown in the opening frame?",
                     "In the closer view of the telescope, what does it orbit?"):
            self.assertFalse(is_study_question(dict(item, question=stem), "multiple_choice"))
        self.assertTrue(is_study_question(dict(item, question="Which lunar phase follows the last quarter as the illuminated area shrinks?"), "multiple_choice"))

    def test_live_video_questions_need_context_for_cycles_and_observations(self):
        card = {"answer": "Full moon", "source_evidence": "The illuminated fraction increases toward a full moon.",
                "explanation": "At full moon the entire near side is illuminated."}
        for stem in ("What specific lunar phase is observed during the documented segments?",
                     "What state does the moon reach at the conclusion of its cycle according to the provided observations?",
                     "What is the status of the lunar surface when the moon completes a cycle at the full moon phase?",
                     "What is the last phase of the lunar cycle?",
                     "Which color is seen during the clip?"):
            self.assertFalse(is_study_question(dict(card, question=stem), "multiple_choice"), stem)
        for stem in ("Which phase follows a waxing gibbous moon as illumination increases?",
                     "Starting at a full moon, which phase returns after one complete lunar cycle?",
                     "What phase is reached when the moon's entire near side is illuminated?"):
            self.assertTrue(is_study_question(dict(card, question=stem), "multiple_choice"), stem)

    def test_silent_visual_properties_need_a_reference_and_a_real_explanation(self):
        card = dict(question="What property of the moon remains relatively constant while its visible illuminated area increases and decreases?",
                    answer="Overall size and orientation", source_refs=["AI-extracted YouTube notes \u00b7 Note 2"],
                    source_evidence="The size and orientation appear relatively constant as illumination changes.",
                    explanation="Apparent diameter depends on the distance to the observer.")
        self.assertFalse(is_study_question(card, "multiple_choice"))
        sweep = dict(card, question="What demonstrates the changing angle of illumination across the lunar surface?",
                     answer="Shadows and lighting sweep repeatedly from right to left and left to right",
                     source_evidence="Lighting appears to sweep along the lunar surface.")
        self.assertFalse(is_study_question(sweep, "multiple_choice"))
        framed = dict(card, question="What stays fixed relative to the Sun as a spacecraft turns?",
                      answer="The orientation of the shield", explanation="The sunward shield keeps the instruments in shadow.",
                      source_evidence="The shield remains facing the Sun during the turn.")
        self.assertTrue(is_study_question(framed, "multiple_choice"))
        echo = dict(framed, explanation="The orientation of the shield remains fixed relative to the sun.")
        self.assertFalse(is_study_question(echo, "multiple_choice"))
        reading = dict(card, question="In which direction is English typically read?", answer="Left to right",
                       explanation="A line starts at its left margin and finishes at its right margin.",
                       source_evidence="English text is read from left to right.")
        self.assertTrue(is_study_question(reading, "multiple_choice"))

    def test_video_choice_rejects_unsupported_absence_and_list_keys(self):
        item = {"question": "What phases does the moon transition between?",
                "answer": "New moon, crescent, quarter, gibbous, and full moon phases",
                "source_evidence": "Illumination changes from new to full and back, passing through the crescent, quarter and gibbous phases.",
                "explanation": "The fraction illuminated increases on the way to full moon."}
        self.assertFalse(is_study_question(item, "multiple_choice"))
        for stem in ("Which of the following is incorrect?", "All are lunar phases EXCEPT which one?",
                     "Which phase isn’t included?", "Which phase does the Moon not enter?"):
            self.assertFalse(is_study_question(dict(item, question=stem, answer="New moon"), "multiple_choice"))

    def test_reversed_question_does_not_turn_observation_into_cause(self):
        card = dict(question="What specific phenomenon causes the visible illuminated fraction of the moon to fluctuate over time?",
                    answer="The lunar phase cycle", source_refs=["AI-extracted YouTube notes · 00:00"],
                    source_evidence="The moon's visible illuminated fraction changes during the lunar phase cycle.",
                    explanation="The visible fraction is determined by the progression of the lunar phase cycle.")
        self.assertFalse(is_study_question(card, "multiple_choice"))
        reverse = dict(card, question="What observable change characterizes the lunar phase cycle?",
                       answer="The visible illuminated fraction of the moon")
        self.assertEqual(main.add_unique_items([reverse], [card], 2, video=True), 0)
        self.assertTrue(is_study_question(dict(card, question="Why do plants need light?",
                                               source_evidence="Light drives photosynthesis in plants.",
                                               answer="To supply energy", explanation="Light powers the production of sugars."), "multiple_choice"))
