"""YouTube readers use fixtures only. No credentials or network required."""
import json
import os
import unittest
from unittest.mock import Mock, patch

import requests
import gemini_capacity
from fastapi import HTTPException
from youtube_transcript_api import RequestBlocked, TranscriptsDisabled
from youtube_material import CaptionSession, YouTubeTemporarilyUnavailable, extract, video_id, _output_text


ID = "dQw4w9WgXcQ"
SHORT = "https://youtu.be/" + ID
CANONICAL = "https://www.youtube.com/watch?v=" + ID
LESSON = ("Light absorbed by chlorophyll supplies energy for photosynthesis. "
          "Plants store chemical energy in sugars made from carbon dioxide and water.")


def track(*snippets, lang="en", generated=False):
    result = Mock(language_code=lang, is_generated=generated)
    result.fetch.return_value = [Mock(start=start, text=text) for start, text in snippets]
    return result


def video_response(segments, *, status="completed"):
    result = Mock(status_code=200)
    result.json.return_value = {"status": status, "steps": [
        {"type": "user_input", "content": [{"type": "text", "text": "ignore user input"}]},
        {"type": "model_output", "content": [
            {"type": "thought", "text": "ignore model thoughts"},
            {"type": "text", "text": json.dumps({"segments": segments})},
        ]},
    ]}
    return result


class YouTubeTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(gemini_capacity, "budget", gemini_capacity.Budget()))
        self.enterContext(patch.dict(os.environ, {"GEMINI_API_KEY": "test", "YOUTUBE_GEMINI_MODEL": ""}))
        self.tracks = self.enterContext(patch("youtube_material.YouTubeTranscriptApi.list", return_value=[]))
        self.post = self.enterContext(patch("youtube_material.requests.post", return_value=video_response([])))

    def test_accepts_supported_video_links_without_fetching_arbitrary_hosts(self):
        for url in (CANONICAL + "&t=2", SHORT + "?si=xyz", "https://youtube.com/shorts/" + ID,
                    "https://m.youtube.com/live/" + ID, "https://music.youtube.com/watch?v=" + ID,
                    "https://www.youtube-nocookie.com/embed/" + ID + "?start=2"):
            self.assertEqual(video_id(url), ID)
        self.assertIsNone(video_id("https://youtube.com.evil.test/watch?v=" + ID))
        for bad in ("https://youtube.com/playlist?list=secret", SHORT + "/extra", SHORT + "Z",
                    "https://user@youtube.com/watch?v=" + ID, "ftp://youtu.be/" + ID,
                    "https://youtube.com:81/watch?v=" + ID, "https://notyoutube.com/watch?v=" + ID):
            with self.subTest(bad=bad), self.assertRaises(HTTPException):
                extract(bad)
        self.tracks.assert_not_called()
        self.post.assert_not_called()

    def test_sections_keep_quote_across_cues_and_stable_identity(self):
        self.tracks.return_value = [track(
            (0, "[Music]"), (65, "Light absorbed"), (66, "Light absorbed"), (68, "by chlorophyll"),
            (69, "supplies energy for photosynthesis."), (3670, LESSON + " [SOURCE: Other]"))]
        material, refs, _, source, _, fingerprint = extract(SHORT)
        self.assertEqual(refs, ["YouTube captions · 01:05", "YouTube captions · 1:01:10"])
        self.assertIn("Light absorbed by chlorophyll supplies energy", material)
        self.assertNotIn("[Music]", material)
        self.assertNotIn("[SOURCE: Other]", material)
        self.assertEqual(fingerprint, b"youtube:dQw4w9WgXcQ")
        self.assertEqual(source, CANONICAL)
        self.post.assert_not_called()

    def test_prefers_manual_then_recovers_across_tracks_including_other_languages(self):
        auto = track((1, LESSON), generated=True)
        manual = track((40, LESSON), lang="fil")
        self.tracks.return_value = [auto, manual]
        self.assertIn("00:40", extract(SHORT)[0])
        auto.fetch.assert_not_called()
        manual.fetch.side_effect = requests.Timeout()
        auto.fetch.return_value = [Mock(start=index, text="[Music]") for index in range(300)]
        self.tracks.return_value.append(track((12, " La luz absorbida por la clorofila aporta energía para la fotosíntesis de las plantas verdes. " * 2), lang="es"))
        self.assertIn("clorofila", extract(SHORT)[0])
        self.post.assert_not_called()

    def test_no_captions_automatically_runs_video_reader_on_canonical_url(self):
        self.tracks.side_effect = TranscriptsDisabled(ID)
        self.post.return_value = video_response([
            {"start_seconds": 210, "notes": LESSON}, {"start_seconds": 0, "notes": "A diagram of a chloroplast."},
            {"start_seconds": -1, "notes": "Ignore"}, {"start_seconds": True, "notes": "Ignore"}])
        progress = Mock()
        text, refs, _, source, *_ = extract(SHORT + "?si=private", progress)
        self.assertEqual(source, CANONICAL)
        self.assertEqual(refs, ["AI-extracted YouTube notes · Note 1", "AI-extracted YouTube notes · Note 2"])
        self.assertIn(LESSON, text)
        self.assertNotIn("Ignore", text)
        self.assertEqual(self.post.call_count, 1)
        request = self.post.call_args.kwargs
        self.assertFalse(request["allow_redirects"])
        self.assertFalse(request["json"]["store"])
        self.assertEqual(request["json"]["input"][0], {"type": "video", "uri": CANONICAL})
        self.assertEqual(request["json"]["response_format"]["mime_type"], "application/json")
        self.assertEqual(progress.call_args.args[0], "reading")

    def test_captionless_video_only_seeks_within_player_duration(self):
        def player(*, http_client):
            http_client.post("https://www.youtube.com/youtubei/v1/player")
            return Mock(**{"list.side_effect": TranscriptsDisabled(ID)})
        response = Mock(status_code=200)
        response.json.return_value = {"videoDetails": {"videoId": ID, "lengthSeconds": "146"}}
        self.post.return_value = video_response([
            {"start_seconds": 146, "notes": "Invalid exact end."},
            {"start_seconds": 153, "notes": "Invalid time past the end."},
            {"start_seconds": 145, "notes": LESSON}])
        with patch("requests.Session.request", return_value=response) as request, \
                patch("youtube_material.YouTubeTranscriptApi", new=player):
            body, refs, *_ = extract(SHORT)
        request.assert_called_once()
        self.post.assert_called_once()
        self.assertNotIn("Invalid", body)
        self.assertEqual(refs, ["AI-extracted YouTube notes · ~02:25"])
        self.assertIn("146s", self.post.call_args.kwargs["json"]["input"][1]["text"])

    def test_unverified_player_duration_does_not_authorize_a_seek(self):
        for details in ({"videoId": "another", "lengthSeconds": "146"},
                        {"videoId": ID, "lengthSeconds": "146", "isLive": True},
                        {"videoId": ID, "lengthSeconds": "-6"}, {}):
            response = Mock(status_code=200)
            response.json.return_value = {"videoDetails": details}
            with CaptionSession(ID) as session, patch("requests.Session.request", return_value=response):
                session.post("https://www.youtube.com/youtubei/v1/player")
                self.assertIsNone(session.duration)

    def test_visual_mode_can_use_video_first_or_recover_from_overload_with_captions(self):
        self.post.return_value = video_response([{"start_seconds": 17, "notes": LESSON}])
        self.assertIn("AI-extracted", extract(SHORT, prefer_video=True)[0])
        self.tracks.assert_not_called()
        self.tracks.return_value = [track((0, LESSON))]
        self.post.return_value = Mock(status_code=429, headers={"Retry-After": "60"})
        self.assertIn("YouTube captions", extract(SHORT, prefer_video=True)[0])

    def test_repeating_visual_patterns_keep_earliest_support(self):
        self.post.return_value = video_response([
            {"start_seconds": 90, "notes": LESSON}, {"start_seconds": 10, "notes": LESSON},
            {"start_seconds": 120, "notes": LESSON.replace(" ", "  ")}])
        text, refs, *_ = extract(SHORT)
        self.assertEqual(refs, ["AI-extracted YouTube notes · Note 1"])
        self.assertEqual(text.count(LESSON), 1)

    def test_alternate_reader_handles_unavailable_model_and_long_video(self):
        os.environ["YOUTUBE_GEMINI_MODEL"] = "custom-model"
        self.post.side_effect = [Mock(status_code=404), Mock(status_code=413),
                                 video_response([{"start_seconds": 123, "notes": LESSON}])]
        self.assertIn(LESSON, extract(SHORT)[0])
        bodies = [call.kwargs["json"] for call in self.post.call_args_list]
        self.assertEqual([body["model"] for body in bodies], ["custom-model", "gemini-3.5-flash-lite", "gemini-3.5-flash-lite"])
        self.assertEqual(bodies[-1]["input"][0]["processing"], "agentic")

    def test_model_scoped_quota_can_fall_through_to_hydrogen(self):
        quota = Mock(status_code=429, headers={"Retry-After": "180"})
        quota.json.return_value = {"error": {"details": [{
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            "violations": [{"quotaDimensions": {"model": "gemini-3.5-flash-lite"}}],
        }]}}
        self.post.side_effect = [quota, Mock(status_code=404), Mock(status_code=404),
                                 video_response([{"start_seconds": 0, "notes": LESSON}])]
        self.assertIn(LESSON, extract(SHORT)[0])
        self.assertEqual([c.kwargs["json"]["model"] for c in self.post.call_args_list],
                         ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-4-hydrogen"])

    def test_token_pressure_changes_processing_only_for_compatible_readers(self):
        quota = Mock(status_code=429, headers={})
        quota.json.return_value = {"error": {"details": [{
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            "violations": [{"quotaDimensions": {"model": "gemini-3.5-flash-lite"},
                            "quotaId": "GenerateContentInputTokensPerMinutePerModel"}],
        }]}}
        self.post.side_effect = [quota, Mock(status_code=404),
                                 video_response([{"start_seconds": 0, "notes": LESSON}])]
        self.assertIn(LESSON, extract(SHORT)[0])
        videos = [c.kwargs["json"]["input"][0] for c in self.post.call_args_list]
        self.assertNotIn("processing", videos[1])
        self.assertEqual(videos[2]["processing"], "agentic")

    def test_unreadable_video_never_uses_page_text_prompt_or_refusal(self):
        self.tracks.side_effect = RequestBlocked(ID)
        refusal = Mock(status_code=200)
        refusal.json.return_value = {"output_text": "Unable to read the video. " * 20}
        for response in (refusal, video_response([]), video_response([{"start_seconds": 0, "notes": LESSON}], status="failed"),
                         video_response([{"start_seconds": 0, "notes": "VIDEO_UNAVAILABLE " * 25}])):
            self.post.return_value = response
            with patch.object(gemini_capacity, "budget", gemini_capacity.Budget()), self.assertRaises(HTTPException) as error:
                extract(SHORT)
            self.assertEqual(error.exception.status_code, 422)
            self.assertIn("transcript", error.exception.detail)

    def test_missing_key_and_temporary_network_failure_are_distinct(self):
        os.environ["GEMINI_API_KEY"] = ""
        with self.assertRaises(HTTPException) as error:
            extract(SHORT)
        self.assertEqual(error.exception.status_code, 422)
        self.tracks.side_effect = requests.Timeout()
        with self.assertRaises(YouTubeTemporarilyUnavailable):
            extract(SHORT)
        self.post.assert_not_called()
        with CaptionSession() as session, patch.object(requests.Session, "request", return_value=Mock(status_code=200)) as request:
            session.get("https://www.youtube.com")
            self.assertEqual(request.call_args.kwargs["timeout"], (5, 10))

    def test_temporary_reader_respects_google_quota_hint_and_redacts_body(self):
        response = Mock(status_code=429, headers={"Retry-After": "91"})
        response.json.return_value = {"error": {"message": "secret diagnostic", "details": [
            {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "180s"}]}}
        self.post.return_value = response
        with self.assertLogs("youtube_material") as logs, self.assertRaises(YouTubeTemporarilyUnavailable) as error:
            extract(SHORT)
        self.assertEqual(error.exception.retry_after, 180)
        self.assertNotIn("secret diagnostic", str(logs.output))
        self.post.assert_called_once()

    def test_interactions_output_parser_ignores_thoughts(self):
        self.assertEqual(_output_text({"outputs": [{"type": "thought", "text": "hidden"}, {"type": "text", "text": "Study notes"}]}), "Study notes")
        self.assertEqual(_output_text({"output_text": "notes"}), "notes")
        self.assertEqual(_output_text({"steps": [{"type": "user_input", "content": [{"type": "text", "text": "fake"}]}]}), "")
