"""End-to-end YouTube job tests with real validation and simulated network responses."""
import json
import os
import unittest
from unittest.mock import Mock, patch

import test_generation_delivery as delivery
from test_youtube_material import CANONICAL, ID, LESSON, SHORT, track, video_response
from youtube_transcript_api import TranscriptsDisabled


def completion(*items, insufficient=False):
    response = Mock(ok=True, status_code=200)
    payload = {"title": "Photosynthesis", "items": items, "insufficient_source": insufficient}
    response.json.return_value = {"choices": [{"message": {"content": json.dumps(payload)}, "finish_reason": "stop"}]}
    return response


LIGHT = {
    "question": "Which pigment absorbs light for photosynthesis?", "answer": "Chlorophyll",
    "options": ["Chlorophyll", "Melanin", "Hemoglobin", "Bilirubin"],
    "explanation": "Chlorophyll absorbs the light energy the plant uses for photosynthesis.",
    "source_evidence": "Light absorbed by chlorophyll supplies energy for photosynthesis.",
    "source_refs": ["YouTube captions · 18:20"],
}
SUGARS = {
    "question": "Where do plants store chemical energy?", "answer": "Sugars",
    "options": ["Sugars", "Water", "Carbon dioxide", "Minerals"],
    "explanation": "Photosynthesis produces energy-rich sugars from carbon dioxide and water.",
    "source_evidence": "Plants store chemical energy in sugars",
}


class YouTubeDeliveryTests(unittest.TestCase):
    def setUp(self):
        import gemini_capacity
        self.enterContext(patch.object(gemini_capacity, "budget", gemini_capacity.Budget()))
        self.fixture = delivery.DeliveryTests(methodName="runTest")
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.enterContext(patch.dict(os.environ, {"GEMINI_API_KEY": "test", "YOUTUBE_GEMINI_MODEL": ""}))
        self.tracks = self.enterContext(patch("youtube_material.YouTubeTranscriptApi.list", side_effect=TranscriptsDisabled(ID)))
        self.reader = self.enterContext(patch("youtube_material.requests.post", return_value=video_response([
            {"start_seconds": 8, "notes": LESSON.split(". ")[0] + "."},
            {"start_seconds": 90, "notes": LESSON.split(". ")[1]},
        ])))
        self.enterContext(patch.object(delivery.main, "generate_with_provider", delivery.real_generate_with_provider))
        self.provider = self.enterContext(patch.object(delivery.main, "post_provider_json", return_value=completion(LIGHT)))
        self.enterContext(patch.object(delivery.main, "_fetch_public_material_url", side_effect=AssertionError("No page scraping")))

    def submit(self, count=1, **fields):
        response = self.fixture.client.post("/api/generation-jobs", data={
            "client_request_id": self.fixture.request_id, "format": "multiple_choice",
            "source_url": SHORT, "question_count": str(count), **fields})
        self.assertEqual(response.status_code, 202, response.text)
        return self.fixture.job()

    def test_captionless_public_video_reaches_saved_quiz_without_opt_in(self):
        self.provider.return_value = completion(LIGHT, SUGARS)
        job = self.submit(2)
        self.assertEqual(job["status"], "complete", job)
        self.assertFalse(job["result"]["incomplete"])
        self.reader.assert_called_once()
        self.assertEqual(self.reader.call_args.kwargs["json"]["input"][0]["uri"], CANONICAL)
        prompt = self.provider.call_args.kwargs["payload"]["messages"][0]["content"]
        self.assertIn(LESSON.split(". ")[0], prompt)
        self.assertNotIn("correct_answer", prompt)
        saved = self.fixture.fixture.sets[self.fixture.request_id]
        self.assertEqual(saved["source_url"], CANONICAL)
        self.assertEqual([item["source_refs"] for item in saved["items"]], [
            ["AI-extracted YouTube notes · Note 1"], ["AI-extracted YouTube notes · Note 2"]])
        for item in saved["items"]:
            self.assertEqual(len(set(item["options"])), 4)
            self.assertIn(item["answer"], item["options"])
            self.assertTrue(item["explanation"])
        self.assertFalse(delivery.ManualTimer.pending)

    def test_unavailable_video_stops_before_asking_quiz_provider(self):
        self.reader.return_value = video_response([])
        job = self.submit()
        self.assertEqual((job["status"], job["stage"], job["error_status"]), ("error", "extracting", 422))
        self.assertIn("transcript", job["message"])
        self.provider.assert_not_called()
        self.assertFalse(self.fixture.fixture.sets)

    def test_select_all_video_uses_one_consistent_answer_field(self):
        item = dict(SUGARS, question="Which inputs do plants use to make sugars?",
                    options=["Oxygen", "Water", "Salt", "Carbon dioxide"], answer="Carbon dioxide | Water",
                    source_evidence="Plants store chemical energy in sugars made from carbon dioxide and water.")
        self.provider.return_value = completion(item)
        self.enterContext(patch.dict(os.environ, {"OLLAMA_BASE_URL": "http://127.0.0.1:11434/v1"}))
        with patch.object(delivery.main, "configured_ai_models",
                          return_value=[("ollama:test", "ollama", "test", "test", "Local")]):
            job = self.submit(format="checkbox")
        self.assertEqual(job["status"], "complete", job)
        card = job["result"]["items"][0]
        self.assertEqual(set(card["correct_answer"].split(" | ")), {"Carbon dioxide", "Water"})
        body = self.provider.call_args.kwargs["payload"]
        prompt = body["messages"][0]["content"]
        self.assertNotIn("correct_answer", prompt)
        self.assertIn("all correct options", prompt)
        fields = body["response_format"]["json_schema"]["schema"]["properties"]["items"]["items"]
        self.assertNotIn("correct_answer", fields["properties"])
        self.assertEqual(fields["properties"]["options"]["minItems"], 4)

    def test_rephrased_questions_get_replaced_with_a_different_concept(self):
        first = dict(LIGHT, question="Which pigment is absorbing light energy for photosynthesis?")
        repeat = dict(LIGHT, question="What pigment does the course material identify as absorbing light energy for photosynthesis?")
        self.provider.side_effect = [completion(first, repeat), completion(SUGARS)]
        job = self.submit(2)
        self.assertEqual([i["question"] for i in job["result"]["items"]], [first["question"], SUGARS["question"]])

    def test_captionless_job_retries_429_and_reuses_notes_through_question_cooldown(self):
        self.reader.side_effect = [Mock(status_code=429, headers={"Retry-After": "120"}), self.reader.return_value]
        self.provider.side_effect = [completion(LIGHT),
            Mock(ok=False, status_code=429, headers={"Retry-After": "90"}), completion(SUGARS)]
        job = self.submit(2)
        self.assertEqual(job["stage"], "waiting")
        self.assertEqual(delivery.ManualTimer.pending[-1].seconds, 120)
        self.provider.assert_not_called()
        delivery.ManualTimer.pending[-1].fire()
        waiting = self.fixture.job()
        self.assertEqual(waiting["stage"], "waiting", waiting)
        self.assertEqual(waiting["completed"], 1)
        first = waiting["checkpoint"]["items"][0]
        self.assertEqual(first["source_refs"], ["AI-extracted YouTube notes · Note 1"])
        delivery.ManualTimer.pending[-1].fire()
        result = self.fixture.job()["result"]
        self.assertEqual(self.reader.call_count, 2)
        self.assertEqual(len(result["items"]), 2)
        self.assertEqual(result["items"][0]["card_id"], first["card_id"])

    def test_captioned_job_rejects_trivia_unsupported_answers_and_missing_explanation(self):
        self.tracks.side_effect = None
        self.tracks.return_value = [track((25, LESSON))]
        web_quote = "Some unrelated text on the web."
        self.provider.side_effect = [
            completion({**LIGHT, "question": "What does the ending card say?"},
                       {**LIGHT, "explanation": ""},
                       {**LIGHT, "question": "What else is true?", "source_evidence": web_quote},
                       {**LIGHT, "correct_answer": "Melanin"}, {**LIGHT, "source_evidence": "YouTube captions · 00:25"}),
            completion(LIGHT)]
        with patch.object(delivery.main, "search_web", return_value=(web_quote, [])):
            job = self.submit(use_web="true")
        self.assertEqual(job["status"], "complete", job)
        self.assertEqual(self.provider.call_count, 2)
        self.assertEqual(job["result"]["items"][0]["source_refs"], ["YouTube captions · 00:25"])
        self.reader.assert_not_called()

    def test_one_spare_can_replace_a_rejected_card_in_the_same_call(self):
        choices = [("gemini:gemini-3.1-flash-lite", "gemini", "gemini-3.1-flash-lite", "test", "Lite")]
        response = Mock(ok=True, status_code=200)
        text = json.dumps({"title": "Photosynthesis", "items": [
            LIGHT, dict(LIGHT, question="Which pigment enables photosynthesis in the plant?"), SUGARS]})
        response.json.return_value = {"candidates": [{"content": {"parts": [{"text": text}]}}]}
        self.provider.return_value = response
        with patch.object(delivery.main, "configured_ai_models", return_value=choices):
            job = self.submit(2)
        self.assertEqual(job["status"], "complete", job)
        self.assertEqual([item["question"] for item in job["result"]["items"]],
                         [LIGHT["question"], SUGARS["question"]])
        self.provider.assert_called_once()
        config = self.provider.call_args.kwargs["payload"]["generationConfig"]
        self.assertEqual(config["responseFormat"]["text"]["schema"]["properties"]["items"]["maxItems"], 3)

    def test_repeated_answer_and_fact_are_replaced_across_batches(self):
        repeat = dict(LIGHT, question="What substance captures energy for plants to produce sugars?",
                      answer="The chlorophyll", options=["The chlorophyll", "Melanin", "Hemoglobin", "Bilirubin"])
        self.provider.side_effect = [completion(LIGHT), completion(repeat), completion(SUGARS)]
        job = self.submit(2)
        self.assertEqual(job["status"], "complete", job)
        self.assertEqual([item["question"] for item in job["result"]["items"]],
                         [LIGHT["question"], SUGARS["question"]])
        self.assertEqual(self.provider.call_count, 3)

    def test_matching_quote_cannot_validate_an_inverted_key(self):
        evidence = "The moon progresses through new, crescent, quarter, gibbous and full phases as illumination changes."
        self.reader.return_value = video_response([{"start_seconds": 0, "notes": evidence}])
        bad = dict(question="Which phase does the moon NOT transition through during its waxing and waning cycle?",
                   answer="New moon", options=["Quarter", "Crescent", "New moon", "Full"],
                   explanation="The moon moves through all these phases and never skips the new moon stage.",
                   source_evidence=evidence)
        good = dict(bad, question="Which phase comes after a waxing crescent as illumination increases?",
                    answer="Quarter", explanation="A quarter falls between the crescent and the gibbous phases.")
        self.provider.side_effect = [completion(bad), completion(good)]
        job = self.submit()
        self.assertEqual(job["status"], "complete", job)
        self.assertEqual(job["result"]["items"][0]["question"], good["question"])
        self.assertEqual(self.provider.call_count, 2)
        self.reader.assert_called_once()

    def test_recall_of_lecture_order_is_replaced_while_good_cards_survive(self):
        trivia = dict(LIGHT, question="What is the initial step performed on R1 after introducing "
                                     "the network topology in the CCNA 200–301 lab series?")
        self.provider.side_effect = [completion(trivia, SUGARS), completion(LIGHT)]
        job = self.submit(2)
        self.assertEqual(job["status"], "complete", job)
        self.assertEqual([item["question"] for item in job["result"]["items"]],
                         [SUGARS["question"], LIGHT["question"]])
        self.assertEqual(self.reader.call_count, 1)
        self.assertEqual(self.provider.call_count, 2)
        self.assertIn("up to 1 distinct", self.provider.call_args.kwargs["payload"]["messages"][0]["content"])

    def test_timeout_revisits_video_evidence_and_finds_another_distinct_card(self):
        self.provider.side_effect = [completion(LIGHT), completion(insufficient=True), completion(insufficient=True),
                                     completion(LIGHT, SUGARS)]
        job = self.submit(2, source_choice="true")
        self.assertEqual(job["stage"], "source_choice")
        delivery.ManualTimer.pending[0].fire()
        result = self.fixture.job()["result"]
        self.assertEqual([card["question"] for card in result["items"]], [LIGHT["question"], SUGARS["question"]])
        self.assertFalse(any(card.get("practice_repeat") for card in result["items"]))
        self.reader.assert_called_once()
        prompt = self.provider.call_args.kwargs["payload"]["messages"][0]["content"]
        self.assertIn("Find overlooked facts", prompt)
        self.assertIn(LIGHT["source_evidence"], prompt)
        self.assertIn(SUGARS["source_evidence"], prompt)

    def test_short_captionless_quiz_uses_one_read_and_repeats_only_the_verified_card(self):
        self.reader.return_value = video_response([{"start_seconds": 8, "notes": LIGHT["source_evidence"]}])
        job = self.submit(95, source_choice="true")
        self.assertEqual(job["stage"], "source_choice", job)
        self.assertEqual(job["completed"], 1)
        self.reader.assert_called_once()
        self.assertIn("95 questions", self.reader.call_args.kwargs["json"]["input"][1]["text"])
        delivery.ManualTimer.pending[0].fire()
        cards = self.fixture.job()["result"]["items"]
        self.assertEqual(len(cards), 95)
        self.assertEqual(len({card["card_id"] for card in cards}), 95)
        self.assertEqual(self.provider.call_count, 3)
        self.reader.assert_called_once()
        for card in cards:
            self.assertEqual(card["correct_answer"], LIGHT["answer"])
            self.assertCountEqual(card["options"], LIGHT["options"])
            self.assertEqual(card["explanation"], LIGHT["explanation"])
            self.assertEqual(card["source_refs"], ["AI-extracted YouTube notes · Note 1"])

    def test_silent_moon_quiz_only_repeats_the_grounded_phase_transition(self):
        phase = dict(question="What phase immediately follows the waxing crescent during the cyclical change of moon phases?",
                     answer="First quarter", options=["Third quarter", "Full moon", "First quarter", "Waning gibbous"],
                     explanation="The sequence progresses from waxing crescent to first quarter before moving to waxing gibbous.",
                     source_evidence="The waxing crescent grows to first quarter, then waxing gibbous.")
        size = dict(question="What property of the moon remains relatively constant while its visible illuminated area increases and decreases?",
                    answer="Overall size and orientation", options=["Surface color", "Surface temperature", "Orbital speed", "Overall size and orientation"],
                    explanation="The size and orientation stay relatively constant while illumination changes.",
                    source_evidence="The moon's size and orientation appear relatively constant as illumination changes.")
        direction = "Shadows and lighting sweep repeatedly from right to left and left to right"
        sweep = dict(question="What demonstrates the changing angle of illumination across the lunar surface?",
                     answer=direction, options=[direction, "The visible illuminated area remains completely static",
                         "The moon alters its orbital distance rapidly", "The moon changes its overall physical size"],
                     explanation="Shadows and lighting sweeping across the surface demonstrate the changing angle of illumination.",
                     source_evidence=direction + ".")
        self.reader.return_value = video_response([{"start_seconds": i, "notes": card["source_evidence"]}
                                                   for i, card in enumerate([phase, size, sweep])])
        self.provider.side_effect = [completion(phase, size, sweep)] + [completion(insufficient=True)] * 4
        job = self.submit(3, source_choice="true")
        self.assertEqual(job["stage"], "source_choice", job)
        self.assertEqual(job["completed"], 1)
        delivery.ManualTimer.pending[0].fire()
        cards = self.fixture.job()["result"]["items"]
        self.assertEqual([item["answer"] for item in cards], ["First quarter"] * 3)
        self.assertEqual([bool(item.get("practice_repeat")) for item in cards], [False, True, True])
        self.reader.assert_called_once()
        self.assertEqual(self.provider.call_count, 5)

    def test_footage_recall_only_refills_do_not_spin_or_become_repeats(self):
        trivia = dict(SUGARS, question="What specific product is observed during the documented segments?")
        self.provider.side_effect = [completion(LIGHT)] + [completion(trivia)] * 6
        job = self.submit(10, source_choice="true")
        self.assertEqual(job["stage"], "source_choice", job)
        self.assertEqual(job["completed"], 1)
        delivery.ManualTimer.pending[0].fire()
        result = self.fixture.job()["result"]
        self.assertEqual(len(result["items"]), 10)
        self.assertEqual({card["question"] for card in result["items"]}, {LIGHT["question"]})
        self.reader.assert_called_once()
        self.assertEqual(self.provider.call_count, 7)

    def test_insufficient_source_is_not_mistaken_for_a_quota_reset(self):
        self.provider.side_effect = [completion(LIGHT)] + [completion(insufficient=True)] * 10
        job = self.submit(3)
        self.assertEqual(job["status"], "complete", job)
        result = job["result"]
        self.assertTrue(result["incomplete"])
        self.assertEqual(self.provider.call_count, 3)
        self.assertEqual(len(result["items"]), 1)
        self.assertEqual(result["requested_count"], 3)
        self.assertIn("distinct questions", " ".join(result["notices"]))
        self.assertFalse(delivery.ManualTimer.pending)

    def test_all_sections_get_a_second_check_before_reporting_exhaustion(self):
        self.reader.return_value = video_response([
            {"start_seconds": 60*i, "notes": f"Subject {i} " + "Long introductory remarks. " * 115}
            for i in range(5)])
        self.provider.return_value = completion(insufficient=True)
        job = self.submit(2)
        self.assertEqual(job["status"], "error", job)
        self.assertEqual(job["error_status"], 422)
        self.assertEqual(self.provider.call_count, 10)
        self.assertFalse(delivery.ManualTimer.pending)

    def test_spent_sentence_removed_without_reading_video_or_retrying_again(self):
        self.reader.return_value = video_response([{"start_seconds": 2, "notes": LESSON}])
        self.provider.side_effect = [completion(LIGHT), completion(dict(SUGARS, source_evidence=LESSON.split(". ")[1]))]
        job = self.submit(3)
        self.assertEqual(job["status"], "complete", job)
        self.assertTrue(job["result"]["incomplete"])
        self.assertEqual(len(job["result"]["items"]), 2)
        self.assertEqual(self.provider.call_count, 2)
        self.reader.assert_called_once()
        prompt = self.provider.call_args.kwargs["payload"]["messages"][0]["content"]
        self.assertNotIn(LIGHT["source_evidence"], prompt)
        self.assertIn(SUGARS["source_evidence"], prompt)

    def test_later_source_section_is_tried_when_first_cannot_support_questions(self):
        self.reader.return_value = video_response([
            {"start_seconds": 0, "notes": "Introduction to plant biology and energy. " * 85},
            {"start_seconds": 210, "notes": "Comparison of several types of plants. " * 85},
            {"start_seconds": 420, "notes": LESSON + " " + "Plants store sugars. " * 80}])
        def reply(*_args, **kwargs):
            prompt = kwargs["payload"]["messages"][0]["content"]
            return completion(SUGARS) if LESSON in prompt else completion(insufficient=True)
        self.provider.side_effect = reply
        job = self.submit()
        self.assertEqual(job["status"], "complete", job)
        self.assertEqual(job["result"]["items"][0]["source_refs"], ["AI-extracted YouTube notes · Note 3"])
        self.assertGreater(self.provider.call_count, 1)
