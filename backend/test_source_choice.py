"""Source exhaustion, quota failures and final count selection through the job API."""
import copy
import json
from concurrent.futures import ThreadPoolExecutor
import threading
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

import test_generation_delivery as delivery

main = delivery.main
EMPTY = {"items": [], "insufficient_source": True}


class SourceChoiceTests(TestCase):
    def setUp(self):
        self.task = delivery.DeliveryTests(methodName="runTest")
        self.task.setUp()
        self.addCleanup(self.task.doCleanups)
        self.fixture = self.task.fixture
        self.provider = self.fixture.provider
        self.url = "/api/generation-jobs/" + self.task.request_id

    def offer(self, count=7):
        self.provider.side_effect = [self.fixture.provide(None, None, None, None,
            {"properties": {"items": {"maxItems": 2}}}, None), EMPTY, EMPTY, EMPTY, EMPTY]
        response = self.task.submit(count, source_choice="true")
        self.assertEqual(response.status_code, 202, response.text)
        job = self.task.job()
        self.assertEqual(job["stage"], "source_choice", job)
        self.assertTrue(0 < job["choice_remaining_ms"] <= 30000)
        self.assertEqual(job["completed"], 2)
        self.assertEqual(job["requested"], count)
        self.assertEqual(self.fixture.sets, {})
        self.assertNotIn(self.task.request_id, main._generation_inputs)
        self.assertEqual(delivery.ManualTimer.pending[0].seconds, 30)
        self.assertIn("insufficient_source", self.provider.call_args.args[3])
        self.assertIn("insufficient_source", self.provider.call_args.args[4]["properties"])
        return job

    def choose(self, choice):
        return self.task.client.post(self.url + "/count", params={"choice": choice})

    def test_no_keeps_only_distinct_without_retry_and_is_idempotent(self):
        initial = self.offer()
        self.assertEqual(self.choose("unique").json(), {"choice": "unique"})
        self.assertEqual(self.choose("full").json(), {"choice": "unique"})
        delivery.ManualTimer.pending[0].fire()
        result = self.task.job()["result"]
        self.assertEqual(result["requested_count"], 2)
        self.assertFalse(result["incomplete"])
        self.assertEqual(result["items"], initial["checkpoint"]["items"])
        self.assertEqual(self.provider.call_count, 3)

    def test_full_looks_for_new_questions_and_never_pads_a_successful_search(self):
        initial = self.offer(7)
        self.provider.side_effect = self.fixture.provide
        self.assertEqual(self.choose("full").json(), {"choice": "full"})
        result = self.task.job()["result"]
        self.assertEqual(result["items"][:2], initial["checkpoint"]["items"])
        self.assertEqual(len({card["question"] for card in result["items"]}), 7)
        self.assertFalse(any(card.get("practice_repeat") for card in result["items"]))
        self.assertFalse(result["notices"])
        calls = self.provider.call_args_list[3:]
        self.assertEqual([call.args[4]["properties"]["items"]["maxItems"] for call in calls], [2, 2, 1])
        self.assertIn("Find overlooked facts", calls[0].args[3])
        self.assertIn(initial["checkpoint"]["items"][0]["question"], calls[0].args[3])
        self.assertEqual(self.choose("unique").json(), {"choice": "full"})
        self.assertEqual(self.provider.call_count, 6)

    def test_timeout_keeps_every_new_card_and_repeats_only_remaining_gap(self):
        self.offer(5)
        new = self.fixture.provide(None, None, None, None, {"properties": {"items": {"maxItems": 2}}}, None)
        self.provider.side_effect = [EMPTY, new, EMPTY, EMPTY]
        delivery.ManualTimer.pending[0].fire()
        result = self.task.job()["result"]
        self.assertEqual(len(result["items"]), 5)
        self.assertEqual(len({card["question"] for card in result["items"]}), 4)
        self.assertEqual([bool(card.get("practice_repeat")) for card in result["items"]], [False]*4 + [True])
        self.assertIn("untested condition", self.provider.call_args_list[4].args[3])
        self.assertEqual(self.provider.call_count, 7)
        self.assertEqual(len(delivery.ManualTimer.pending), 1)

    def test_full_waits_for_capacity_instead_of_repeating_and_can_finish_early(self):
        self.offer()
        self.provider.side_effect = [main.ProviderError("groq", "test", 429, "temporary quota", retry_after=91)]
        self.choose("full")
        job = self.task.job()
        self.assertEqual((job["stage"], job["finish_count"]), ("waiting", 2))
        self.assertEqual(job["checkpoint"]["count_choice"], "full")
        self.assertFalse(self.fixture.sets)
        self.assertEqual(self.task.client.post(self.url + "/finish").status_code, 202)
        delivery.ManualTimer.pending[-1].fire()
        self.assertEqual(self.task.job()["completed"], 2)
        self.assertEqual(self.provider.call_count, 4)
        self.assertNotIn("count_choice", self.task.job()["result"])

    def test_restart_resumes_renewed_search_without_another_dialog(self):
        self.offer(4)
        self.provider.side_effect = [main.ProviderError("groq", "test", 429, "temporary quota", retry_after=91)]
        delivery.ManualTimer.pending[0].fire()
        checkpoint = self.task.job()["checkpoint"]
        self.assertEqual(checkpoint["count_choice"], "timeout")
        self.provider.side_effect = [EMPTY, EMPTY]
        with patch.object(main, "generation_jobs", main.GenerationJobs()):
            self.task.submit(4, source_choice="true", checkpoint_json=json.dumps(checkpoint))
            self.assertEqual(self.task.job()["status"], "complete")
            self.assertEqual(self.task.job()["completed"], 4)
            self.assertIn("Find overlooked facts", self.provider.call_args_list[-2].args[3])
            self.assertEqual(self.provider.call_count, 6)

    def test_full_prefers_a_fresh_available_model(self):
        self.offer(4)
        models = main.configured_ai_models() + [("groq:other", "groq", "other", "key", "Other")]
        self.provider.side_effect = self.fixture.provide
        with patch.object(main, "configured_ai_models", return_value=models):
            self.choose("full")
        self.assertEqual(self.provider.call_args.args[1], "other")
        self.assertEqual(len(self.fixture.sets[self.task.request_id]["items"]), 4)

    def test_yes_reaches_200_with_independent_ids_only_after_second_exhaustion(self):
        self.offer(200)
        self.assertEqual(self.choose("full").json(), {"choice": "full"})
        job = self.task.job()
        self.assertEqual(job["completed"], 200)
        self.assertFalse(job["result"]["incomplete"])
        saved = self.fixture.sets[self.task.request_id]
        cards = saved["items"]
        self.assertEqual(len({item["card_id"] for item in cards}), 200)
        self.assertEqual(sum(bool(item.get("practice_repeat")) for item in cards), 198)
        self.assertEqual([item["question"] for item in cards], [item["question"] for item in cards[:2]] * 100)
        self.assertEqual(self.provider.call_count, 5)
        self.assertTrue(delivery.ManualTimer.pending[0].cancelled)

    def test_timer_finishes_if_browser_never_polls_again(self):
        self.offer()
        delivery.ManualTimer.pending[0].fire()
        saved = self.fixture.sets[self.task.request_id]
        self.assertEqual(len(saved["items"]), 7)
        self.assertEqual(self.choose("unique").json(), {"choice": "timeout"})
        self.assertIn("repeat", " ".join(self.task.job()["result"]["notices"]))

    def test_owner_and_cancellation(self):
        self.offer()
        with patch.dict(self.fixture.user, {"user_id": "someone-else"}):
            self.assertEqual(self.choose("unique").status_code, 404)
        self.assertEqual(self.choose("timeout").status_code, 422)
        self.assertEqual(self.task.client.post(self.url + "/cancel").json()["status"], "cancelled")
        delivery.ManualTimer.pending[0].fire()
        self.assertEqual(self.choose("full").status_code, 409)
        self.assertFalse(self.fixture.sets)

    def test_deadline_enforced_even_if_timer_thread_is_late(self):
        now = [0]
        main.generation_jobs.clock = lambda: now[0]
        self.offer()
        now[0] = 26
        self.assertEqual(self.task.job()["choice_remaining_ms"], 4000)
        now[0] = 30
        self.assertEqual(self.choose("unique").json(), {"choice": "timeout"})
        self.assertEqual(len(self.task.job()["result"]["items"]), 7)

    def test_renewed_search_rejects_reversed_fact_but_keeps_independent_question(self):
        first = {"question": "Which pigment absorbs light?", "answer": "Chlorophyll",
                 "source_evidence": "Chlorophyll absorbs light"}
        reverse = dict(first, question="What does chlorophyll absorb?", answer="Light")
        different = {"question": "Which structures do chloroplasts contain?", "answer": "Thylakoids",
                     "source_evidence": "chloroplasts contain thylakoids."}
        self.provider.side_effect = [{"items": [first]}, EMPTY, EMPTY, {"items": [reverse, different]}]
        self.task.submit(2, source_choice="true")
        self.choose("full")
        cards = self.task.job()["result"]["items"]
        self.assertEqual([item["answer"] for item in cards], ["Chlorophyll", "Thylakoids"])
        self.assertFalse(any(card.get("practice_repeat") for card in cards))

    def test_prior_set_fact_cannot_fill_gap_as_a_paraphrase(self):
        card = {"question": "Which pigment absorbs light?", "answer": "Chlorophyll",
                "source_evidence": "Chlorophyll absorbs light"}
        paraphrase = dict(card, question="What substance captures energy for photosynthesis?")
        self.assertEqual(main.add_unique_items([], [paraphrase], 1, compare_facts=True, prior_cards=[card]), 0)

    def test_statement_reordering_is_not_a_distinct_question(self):
        from test_statement_combinations import raw_item
        first = raw_item()
        shuffled = raw_item(question="Which claims about plants are true?")
        shuffled["statements"].reverse()
        independent = raw_item(true_numbers=(2, 3, 4))
        cards = [main.build_statement_card(item, lambda _: True) for item in (first, shuffled, independent)]
        kept = [cards[0]]
        self.assertEqual(main.add_unique_items(kept, cards[1:], 3, compare_facts=True), 1)
        self.assertEqual(kept[-1], cards[-1])

    def test_duplicate_only_responses_exhaust_notes(self):
        self.provider.side_effect = lambda *args: {"items": [{"question": "What absorbs light?", "answer": "Chlorophyll"}]}
        self.task.submit(5, source_choice="true")
        self.assertEqual(self.task.job()["stage"], "source_choice")
        self.assertEqual(self.provider.call_count, 3)
        self.choose("full")
        self.assertEqual(self.task.job()["completed"], 5)

    def test_capacity_issue_is_not_insufficient_content(self):
        self.provider.side_effect = [self.fixture.provide(None, None, None, None,
            {"properties": {"items": {"maxItems": 2}}}, None),
            main.ProviderError("groq", "test", 429, "temporary quota", retry_after=91)]
        self.task.submit(5, source_choice="true")
        self.assertEqual(self.task.job()["stage"], "waiting")
        self.assertEqual(self.choose("full").status_code, 409)
        self.assertEqual(self.task.job()["completed"], 2)

    def test_no_verified_item_never_manufactures_a_set(self):
        self.provider.side_effect = [EMPTY, EMPTY]
        self.task.submit(5, source_choice="true")
        self.assertEqual(self.task.job()["error_status"], 422)
        self.assertFalse(self.fixture.sets)

    def test_choice_survives_temporary_storage_failure(self):
        self.offer()
        with patch.object(main, "extend_study_set", side_effect=main.HTTPException(503)):
            self.choose("full")
        self.assertEqual(self.task.job()["stage"], "waiting")
        self.assertTrue(self.task.job()["checkpoint"]["ready_to_save"])
        self.assertFalse(self.task.job()["can_finish"])
        self.assertFalse(self.task.job()["can_cancel"])
        before = self.task.job()["checkpoint"]["items"]
        delivery.ManualTimer.pending[-1].fire()
        self.assertEqual(self.task.job()["result"]["items"], before)
        self.assertEqual(self.provider.call_count, 5)

    def test_continuation_works_even_if_no_new_questions_remain(self):
        self.offer()
        self.choose("unique")
        saved = self.fixture.sets[self.task.request_id]
        saved.update(requested_count=9, incomplete=True)
        before = copy.deepcopy(saved["items"])
        self.task.request_id = str(uuid4())
        self.url = "/api/generation-jobs/" + self.task.request_id
        self.provider.side_effect = [EMPTY] * 4
        self.task.submit(7, source_choice="true", study_set_id=saved["id"])
        self.assertEqual(self.task.job()["requested"], 9)
        self.assertEqual(self.task.job()["completed"], 2)
        self.assertEqual(self.choose("full").status_code, 200)
        result = self.task.job()["result"]
        self.assertEqual(result["items"][:2], before)
        self.assertEqual(len(result["items"]), 9)
        self.assertEqual(saved["items"], result["items"])

    def test_tos_repeats_are_allocated_only_to_supported_topics(self):
        items = [{"question": topic, "answer": topic, "blueprint_topic": topic,
                  "statement_combinations": True, "explanation": "Reason"} for topic in ("t1", "t2")]
        result = {"requested_count": 7, "items": items, "notices": [], "type": "multiple_choice",
                  "blueprint_coverage": [{"topic_id": "t1", "requested": 5, "completed": 1},
                                         {"topic_id": "t2", "requested": 2, "completed": 1}]}
        main.fill_unavoidable_repeats(result)
        self.assertEqual([row["completed"] for row in result["blueprint_coverage"]], [5, 2])
        self.assertTrue(all(card["statement_combinations"] for card in result["items"]))
        self.assertEqual(len(result["items"]), 7)


    def test_finish_during_capacity_wait_keeps_progress_and_stops_retries(self):
        self.task.interrupt()
        self.assertTrue(self.task.job()["can_finish"])
        with patch.dict(self.fixture.user, {"user_id": "someone-else"}):
            self.assertEqual(self.task.client.post(self.url + "/finish").status_code, 404)
        response = self.task.client.post(self.url + "/finish")
        self.assertEqual(response.status_code, 202)
        delivery.ManualTimer.pending[0].fire()
        job = self.task.job()
        self.assertEqual(job["status"], "complete")
        self.assertFalse(job["result"]["incomplete"])
        self.assertEqual(job["requested"], 2)
        self.assertFalse(job["can_finish"])
        self.assertEqual(len(self.fixture.sets[self.task.request_id]["items"]), 2)
        self.assertEqual(self.task.client.post(self.url + "/finish").status_code, 202)
        self.assertEqual(self.provider.call_count, 2)

    def test_finish_does_not_wait_for_inflight_network_and_late_response_is_ignored(self):
        started, release = threading.Event(), threading.Event()
        def delayed(*args):
            if self.provider.call_count == 2:
                started.set()
                release.wait(timeout=10)
            return self.fixture.provide(*args)
        self.provider.side_effect = delayed
        with ThreadPoolExecutor(max_workers=1) as pool, patch.object(main, "_generation_workers", pool):
            try:
                self.task.submit(count=50)
                self.assertTrue(started.wait(timeout=5))
                self.assertEqual(self.task.job()["finish_count"], 2)
                self.assertEqual(self.task.client.post(self.url + "/finish").status_code, 202)
                self.assertEqual(self.task.job()["status"], "complete")
                self.assertEqual(self.task.client.post(self.url + "/cancel").json()["status"], "complete")
            finally:
                release.set()
        self.assertEqual(len(self.fixture.sets[self.task.request_id]["items"]), 2)
        self.assertEqual(self.provider.call_count, 2)
        self.assertEqual(self.task.job()["completed"], 2)
        self.assertFalse(delivery.ManualTimer.pending)

    def test_finish_save_retry_is_automatic_and_does_not_restart_generation(self):
        self.task.interrupt()
        with patch.object(main, "extend_study_set", side_effect=main.HTTPException(503)):
            self.assertEqual(self.task.client.post(self.url + "/finish").status_code, 202)
            self.assertEqual(self.task.job()["stage"], "saving")
            self.assertFalse(self.task.job()["can_cancel"])
            self.assertFalse(self.task.job()["can_finish"])
        delivery.ManualTimer.pending[-1].fire()
        self.assertEqual(self.task.job()["status"], "complete")
        self.assertEqual(self.provider.call_count, 2)

    def test_import_finish_omits_unverified_cards_and_preserves_original_choices(self):
        jobs = main.generation_jobs
        jobs.start(self.fixture.user["user_id"], 4, self.task.request_id)
        card = {"card_id": "first", "question": "As written?", "answer": "A",
                "options": ["A", "B", "C"], "imported": True, "explanation": "From the key."}
        pending = dict(card, card_id="second", explanation_pending=True)
        checkpoint = {"id": self.task.request_id, "title": "Exam", "type": "multiple_choice",
                      "items": [card, pending], "requested_count": 4, "incomplete": True}
        jobs.update(self.task.request_id, status="running", stage="generating")
        self.assertEqual(self.task.client.post(self.url + "/finish").status_code, 409)
        jobs.update(self.task.request_id, checkpoint=checkpoint, completed=1, _ready_count=1, _finishable=True)
        self.assertEqual(self.task.client.post(self.url + "/finish").status_code, 202)
        self.assertEqual(self.task.job()["result"]["items"], [card])

    def test_short_upload_can_still_yield_one_verified_question(self):
        self.fixture.material = b"Chlorophyll absorbs light for photosynthesis."
        self.provider.side_effect = [{"items": [{"question": "Which pigment absorbs light?",
            "answer": "Chlorophyll", "source_evidence": self.fixture.material.decode()}]}] + [EMPTY] * 4
        self.task.submit(count=15, source_choice="true")
        self.assertEqual(self.task.job()["stage"], "source_choice")
        self.choose("full")
        self.assertEqual(len(self.task.job()["result"]["items"]), 15)
