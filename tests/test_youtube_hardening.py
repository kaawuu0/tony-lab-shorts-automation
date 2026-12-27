"""Hardening tests for YouTube OAuth, uploads, pruning, state merging, comments, and asset caches."""
from __future__ import annotations

import email.message
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import history_merge
import open_archive
import prop_bank_manager
import publish_unlisted
import reply_comments
import youtube_oauth
import youtube_upload


def _http_error(code: int, body: str = "", url: str = "https://example.test", headers: dict[str, str] | None = None) -> urllib.error.HTTPError:
    msg = email.message.Message()
    for k, v in (headers or {}).items():
        msg[k] = v
    return urllib.error.HTTPError(url, code, f"HTTP {code}", msg, io.BytesIO(body.encode("utf-8")))


class _FakeResp:
    def __init__(self, body: bytes | str, status: int = 200, headers: dict[str, str] | None = None) -> None:
        self._data = body.encode("utf-8") if isinstance(body, str) else body
        self._pos = 0
        self.status = status
        self.headers = headers or {}

    def read(self, n: int = -1) -> bytes:
        if n < 0:
            chunk = self._data[self._pos:]
            self._pos = len(self._data)
            return chunk
        chunk = self._data[self._pos: self._pos + n]
        self._pos += len(chunk)
        return chunk

    def __enter__(self) -> _FakeResp:
        return self

    def __exit__(self, *args: object) -> None:
        return None


class TestYouTubeOAuthHardening(unittest.TestCase):
    def test_missing_credentials_raises_permanent(self) -> None:
        with self.assertRaises(youtube_oauth.YouTubeAuthError) as ctx:
            youtube_oauth.refresh_access_token("", "sec", "tok")
        self.assertTrue(ctx.exception.permanent)
        self.assertEqual(ctx.exception.error_reason, "missing_credentials")

    def test_invalid_grant_is_permanent_and_does_not_leak_secret(self) -> None:
        err = _http_error(400, json.dumps({"error": "invalid_grant", "error_description": "Token has been revoked."}))
        with mock.patch("urllib.request.urlopen", side_effect=err):
            with self.assertRaises(youtube_oauth.YouTubeAuthError) as ctx:
                youtube_oauth.refresh_access_token("cid", "SUPER_SECRET_VALUE", "SUPER_REFRESH_TOKEN")
        self.assertTrue(ctx.exception.permanent)
        self.assertEqual(ctx.exception.error_reason, "invalid_grant")
        msg = str(ctx.exception)
        self.assertIn("revoked", msg.lower())
        self.assertNotIn("SUPER_SECRET_VALUE", msg)
        self.assertNotIn("SUPER_REFRESH_TOKEN", msg)

    def test_transient_errors_429_503_network_and_bad_json(self) -> None:
        for side_eff in (
            _http_error(429, '{"error":"rate_limit"}'),
            _http_error(503, "unavailable"),
            urllib.error.URLError("dns down"),
            _FakeResp("not-json"),
        ):
            with mock.patch("urllib.request.urlopen", side_effect=[side_eff] if isinstance(side_eff, Exception) else None, return_value=None if isinstance(side_eff, Exception) else side_eff):
                with self.assertRaises(youtube_oauth.YouTubeTransientAuthError) as ctx:
                    youtube_oauth.refresh_access_token("cid", "sec", "rtok")
                self.assertFalse(ctx.exception.permanent)

    def test_fetch_channel_info_distinguishes_401_vs_503(self) -> None:
        with mock.patch("urllib.request.urlopen", side_effect=_http_error(401, '{"error":{"message":"bad token"}}')):
            with self.assertRaises(youtube_oauth.YouTubeAuthError) as ctx:
                youtube_oauth.fetch_channel_info("bad")
            self.assertTrue(ctx.exception.permanent)
        with mock.patch("urllib.request.urlopen", side_effect=_http_error(503, "backend")):
            with self.assertRaises(youtube_oauth.YouTubeTransientAuthError):
                youtube_oauth.fetch_channel_info("tok")


class TestYouTubeUploadHardening(unittest.TestCase):
    def test_error_classifiers(self) -> None:
        quota_body = json.dumps({"error": {"errors": [{"reason": "quotaExceeded"}], "message": "Quota exceeded"}})
        upload_limit_body = json.dumps({"error": {"errors": [{"reason": "uploadLimitExceeded"}]}})
        perm_body = json.dumps({"error": {"errors": [{"reason": "insufficientPermissions"}]}})
        rate_body = json.dumps({"error": {"errors": [{"reason": "rateLimitExceeded"}]}})
        forbidden_body = json.dumps({"error": {"errors": [{"reason": "forbidden"}]}})

        self.assertTrue(youtube_upload.is_quota_or_limit_error(403, quota_body))
        self.assertTrue(youtube_upload.is_quota_or_limit_error(403, upload_limit_body))
        self.assertFalse(youtube_upload.is_quota_or_limit_error(403, rate_body))
        self.assertTrue(youtube_upload.is_transient_rate_limit(429, ""))
        self.assertTrue(youtube_upload.is_transient_rate_limit(403, rate_body))
        self.assertTrue(youtube_upload.is_permission_error(403, perm_body))

        self.assertEqual(youtube_upload.is_terminal_video_error(400, "")[0], True)
        self.assertEqual(youtube_upload.is_terminal_video_error(404, "")[0], True)
        self.assertEqual(youtube_upload.is_terminal_video_error(410, "")[0], True)
        self.assertEqual(youtube_upload.is_terminal_video_error(403, forbidden_body)[0], True)
        self.assertEqual(youtube_upload.is_terminal_video_error(403, quota_body)[0], False)
        self.assertEqual(youtube_upload.is_terminal_video_error(403, perm_body)[0], False)
        self.assertEqual(youtube_upload.is_terminal_video_error(403, rate_body)[0], False)
        self.assertEqual(youtube_upload.is_terminal_video_error(503, "")[0], False)

    def test_parse_retry_after_handles_numbers_dates_and_garbage(self) -> None:
        self.assertEqual(youtube_upload.parse_retry_after({"Retry-After": "12"}), 12.0)
        self.assertEqual(youtube_upload.parse_retry_after({"Retry-After": "999"}, cap=60.0), 60.0)
        self.assertEqual(youtube_upload.parse_retry_after({"Retry-After": "garbage"}, default=2.0), 2.0)
        future = (datetime.now(timezone.utc) + timedelta(seconds=10)).strftime("%a, %d %b %Y %H:%M:%S GMT")
        val = youtube_upload.parse_retry_after({"Retry-After": future})
        self.assertGreater(val, 0.0)
        self.assertLessEqual(val, 12.0)

    def test_get_access_token_skips_retry_on_permanent_auth_error(self) -> None:
        env = {"YOUTUBE_CLIENT_ID": "a", "YOUTUBE_CLIENT_SECRET": "b", "YOUTUBE_REFRESH_TOKEN": "c"}
        with mock.patch.dict(os.environ, env, clear=False):
            with mock.patch.object(
                youtube_upload,
                "refresh_access_token",
                side_effect=youtube_oauth.YouTubeAuthError("revoked", code=400, error_reason="invalid_grant", permanent=True),
            ) as m_ref:
                with self.assertRaises(youtube_oauth.YouTubeAuthError):
                    youtube_upload._get_access_token()
                self.assertEqual(m_ref.call_count, 1)

            with mock.patch.object(
                youtube_upload,
                "refresh_access_token",
                side_effect=[youtube_oauth.YouTubeTransientAuthError("503", code=503), "fresh_tok"],
            ) as m_ref2, mock.patch("time.sleep"):
                self.assertEqual(youtube_upload._get_access_token(), "fresh_tok")
                self.assertEqual(m_ref2.call_count, 2)

    def test_upload_video_dedups_active_and_ignores_pruned(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            mp4 = d / "episode-123.mp4"
            mp4.write_bytes(b"X" * 2048)
            hist = d / "history.json"
            ledger = d / "ledger.json"

            hist.write_text(json.dumps({
                "videos": [
                    {"video_id": "active1", "title": "Why Sharks Never Sleep!", "privacy": "scheduled"},
                    {"video_id": "dead1", "title": "Old Deleted Video", "privacy": "pruned", "publish_pruned": True},
                ],
                "pruned_video_ids": ["dead_ledger"],
            }), encoding="utf-8")
            ledger.write_text(json.dumps({
                "uploads": [
                    {"video_id": "dead_ledger", "title": "Retry Me", "title_norm": "retry me", "slug": "episode-123", "file_sig": "x", "dedup_key": "k1"}
                ]
            }), encoding="utf-8")

            with mock.patch.object(youtube_upload, "_get_access_token", side_effect=AssertionError("should not auth")):
                res = youtube_upload.upload_video(
                    mp4,
                    title="Why sharks never sleep",
                    description="desc",
                    tags=["science"],
                    history_path=hist,
                    ledger_path=ledger,
                )
            self.assertEqual(res["id"], "active1")
            self.assertTrue(res["deduplicated"])

            # Pruned entry must NOT block a fresh upload.
            init_resp = _FakeResp("", status=200, headers={"Location": "https://upload.test/sess1"})
            put_resp = _FakeResp(json.dumps({"id": "new_vid"}), status=200)
            with mock.patch.object(youtube_upload, "_get_access_token", return_value="tok"), \
                 mock.patch("urllib.request.urlopen", side_effect=[init_resp, put_resp]):
                res2 = youtube_upload.upload_video(
                    mp4,
                    title="Old Deleted Video",
                    description="desc",
                    tags=["science"],
                    history_path=hist,
                    ledger_path=ledger,
                )
            self.assertEqual(res2["id"], "new_vid")

            # Repeating with same file+slug (even slightly different title) or dedup_key hits ledger.
            with mock.patch.object(youtube_upload, "_get_access_token", side_effect=AssertionError("should dedup")):
                res3 = youtube_upload.upload_video(
                    mp4,
                    title="Different Title Same File",
                    description="desc",
                    tags=["science"],
                    history_path=hist,
                    ledger_path=ledger,
                )
            self.assertEqual(res3["id"], "new_vid")
            self.assertTrue(res3["deduplicated"])

    def test_upload_video_recovers_completed_status_and_handles_quota_and_429(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            mp4_a = d / "clip1.mp4"
            mp4_b = d / "clip2.mp4"
            mp4_c = d / "clip3.mp4"
            mp4_a.write_bytes(b"A" * 4096)
            mp4_b.write_bytes(b"B" * 4096)
            mp4_c.write_bytes(b"C" * 4096)
            hist = d / "history.json"
            ledger = d / "ledger.json"

            # 1) Dropped PUT where server already finalized video -> recover id via _query_resumable_status!
            init_resp = _FakeResp("", status=200, headers={"Location": "https://upload.test/sess"})
            status_done = _FakeResp(json.dumps({"id": "recovered99"}), status=200)
            with mock.patch.object(youtube_upload, "_get_access_token", return_value="tok"), \
                 mock.patch("time.sleep"), \
                 mock.patch("urllib.request.urlopen", side_effect=[init_resp, urllib.error.URLError("reset"), status_done]):
                res = youtube_upload.upload_video(
                    mp4_a, title="Drop Recovery Test", description="d", tags=[], history_path=hist, ledger_path=ledger,
                )
            self.assertEqual(res["id"], "recovered99")

            # 2) quotaExceeded stops cleanly without adding to ledger.
            quota_body = json.dumps({"error": {"errors": [{"reason": "quotaExceeded"}]}})
            with mock.patch.object(youtube_upload, "_get_access_token", return_value="tok"), \
                 mock.patch("urllib.request.urlopen", side_effect=_http_error(403, quota_body)):
                with self.assertRaises(youtube_upload.YouTubeQuotaExceededError):
                    youtube_upload.upload_video(
                        mp4_b, title="Quota Video", description="d", tags=[], history_path=hist, ledger_path=ledger,
                    )
            saved_ledger = json.loads(ledger.read_text(encoding="utf-8"))
            self.assertEqual([u["video_id"] for u in saved_ledger["uploads"]], ["recovered99"])

            # 3) 429 retry on init + 401 token refresh on chunk PUT.
            init_429 = _http_error(429, "", headers={"Retry-After": "1"})
            init_ok = _FakeResp("", status=200, headers={"Location": "https://upload.test/sess2"})
            put_401 = _http_error(401, "expired")
            put_ok = _FakeResp(json.dumps({"id": "retried429"}), status=200)
            with mock.patch.object(youtube_upload, "_get_access_token", side_effect=["t1", "t2"]) as m_tok, \
                 mock.patch("time.sleep"), \
                 mock.patch("urllib.request.urlopen", side_effect=[init_429, init_ok, put_401, put_ok]):
                res2 = youtube_upload.upload_video(
                    mp4_c, title="Retry 429 Test", description="d", tags=[], history_path=hist, ledger_path=ledger,
                )
            self.assertEqual(res2["id"], "retried429")
            self.assertEqual(m_tok.call_count, 2)

    def test_update_video_schedule_classifies_terminal_quota_perm_and_retries(self) -> None:
        with mock.patch.object(youtube_upload, "_get_access_token", return_value="tok"):
            with mock.patch("urllib.request.urlopen", side_effect=_http_error(400, "bad")):
                with self.assertRaises(youtube_upload.YouTubeTerminalVideoError) as ctx:
                    youtube_upload.update_video_schedule("fQGHl-vbs4Y", publish_at="2026-12-30T20:00:00Z")
                self.assertEqual(ctx.exception.status_code, 400)

            with mock.patch("urllib.request.urlopen", side_effect=_http_error(404, "not found")):
                with self.assertRaises(youtube_upload.YouTubeTerminalVideoError) as ctx404:
                    youtube_upload.update_video_schedule("vlf9uLltRyU", publish_at="2026-12-30T20:00:00Z")
                self.assertEqual(ctx404.exception.status_code, 404)

            rate_body = json.dumps({"error": {"errors": [{"reason": "rateLimitExceeded"}]}})
            with mock.patch("time.sleep"), \
                 mock.patch("urllib.request.urlopen", side_effect=[_http_error(403, rate_body), _FakeResp(json.dumps({"id": "ok1"}))]):
                out = youtube_upload.update_video_schedule("ok1", publish_at="2026-12-30T20:00:00Z")
                self.assertEqual(out["id"], "ok1")

            perm_body = json.dumps({"error": {"errors": [{"reason": "insufficientPermissions"}]}})
            with mock.patch("urllib.request.urlopen", side_effect=_http_error(403, perm_body)):
                with self.assertRaises(PermissionError):
                    youtube_upload.update_video_schedule("ok2", publish_at="2026-12-30T20:00:00Z")


class TestPublishUnlistedHardening(unittest.TestCase):
    def test_prunes_dead_400_and_404_without_poisoning_occupied_dates(self) -> None:
        history = {
            "videos": [
                {"video_id": "fQGHl-vbs4Y", "title": "Sleep", "privacy": "unlisted"},
                {"video_id": "vlf9uLltRyU", "title": "Ocean", "privacy": "unlisted"},
                {"video_id": "healthy123", "title": "Healthy", "privacy": "unlisted"},
            ]
        }
        seen_dates: list[str] = []

        def fake_update(vid: str, *, privacy_status: str = "public", publish_at: str | None = None) -> dict:
            if vid == "fQGHl-vbs4Y":
                raise youtube_upload.YouTubeTerminalVideoError("bad request", status_code=400, reason="badRequest", video_id=vid)
            if vid == "vlf9uLltRyU":
                raise youtube_upload.YouTubeTerminalVideoError("not found", status_code=404, reason="notFound", video_id=vid)
            seen_dates.append(str(publish_at))
            return {"id": vid}

        expected_first = youtube_upload.next_peak_publish_at(hour_utc=20, minute_utc=0, min_lead_minutes=30, occupied_dates=set())
        with mock.patch.object(publish_unlisted, "update_video_schedule", side_effect=fake_update) as m_upd:
            stats = publish_unlisted.publish_unlisted_videos(history)
            self.assertEqual(stats["pruned"], 2)
            self.assertEqual(stats["scheduled"], 1)
            self.assertEqual(seen_dates, [expected_first])
            self.assertEqual(history["videos"][0]["privacy"], "pruned")
            self.assertTrue(history["videos"][0]["publish_pruned"])
            self.assertEqual(history["videos"][1]["privacy"], "pruned")
            self.assertEqual(history["videos"][2]["privacy"], "scheduled")
            self.assertCountEqual(history["pruned_video_ids"], ["fQGHl-vbs4Y", "vlf9uLltRyU"])

            # Second run must NOT retry pruned IDs.
            m_upd.reset_mock()
            stats2 = publish_unlisted.publish_unlisted_videos(history)
            self.assertEqual(m_upd.call_count, 0)
            self.assertEqual(stats2["scheduled"], 0)
            self.assertEqual(stats2["pruned"], 0)

    def test_quota_and_auth_stop_without_pruning_and_transient_retries_eventually_prune(self) -> None:
        hist_q = {"videos": [{"video_id": "v1", "privacy": "unlisted"}, {"video_id": "v2", "privacy": "unlisted"}]}
        with mock.patch.object(publish_unlisted, "update_video_schedule", side_effect=youtube_upload.YouTubeQuotaExceededError("quota")):
            st = publish_unlisted.publish_unlisted_videos(hist_q)
        self.assertEqual(st["quota_stopped"], 1)
        self.assertEqual(hist_q["videos"][0]["privacy"], "unlisted")
        self.assertEqual(hist_q["videos"][1]["privacy"], "unlisted")

        hist_t = {"videos": [{"video_id": "flaky", "privacy": "unlisted"}]}
        with mock.patch.object(publish_unlisted, "update_video_schedule", side_effect=RuntimeError("503 down")):
            for _ in range(2):
                st = publish_unlisted.publish_unlisted_videos(hist_t, max_consecutive_failures=3)
                self.assertEqual(st["deferred"], 1)
                self.assertEqual(hist_t["videos"][0]["privacy"], "unlisted")
            st3 = publish_unlisted.publish_unlisted_videos(hist_t, max_consecutive_failures=3)
        self.assertEqual(st3["pruned"], 1)
        self.assertEqual(hist_t["videos"][0]["privacy"], "pruned")

    def test_apply_publish_deltas_preserves_concurrent_uploads_and_public(self) -> None:
        before = {
            "v1": {"video_id": "v1", "privacy": "unlisted"},
            "v2": {"video_id": "v2", "privacy": "unlisted"},
            "v3": {"video_id": "v3", "privacy": "unlisted"},
        }
        after = {
            "videos": [
                {"video_id": "v1", "privacy": "scheduled", "publish_at": "2026-12-26T20:00:00Z"},
                {"video_id": "v2", "privacy": "pruned", "publish_pruned": True, "publish_error_code": 404},
                {"video_id": "v3", "privacy": "unlisted", "publish_retry_count": 1, "last_publish_error": "503"},
            ],
            "pruned_video_ids": ["v2"],
        }
        latest = {
            "videos": [
                {"video_id": "v1", "privacy": "public", "publish_retry_count": 2, "last_publish_error": "old"},
                {"video_id": "v2", "privacy": "unlisted"},
                {"video_id": "v3", "privacy": "scheduled"},
                {"video_id": "concurrent_new", "privacy": "scheduled"},
            ]
        }
        publish_unlisted._apply_publish_deltas(latest, before, after)
        by_id = {v["video_id"]: v for v in latest["videos"]}
        self.assertEqual(by_id["v1"]["privacy"], "public")
        self.assertNotIn("publish_retry_count", by_id["v1"])
        self.assertEqual(by_id["v2"]["privacy"], "pruned")
        self.assertEqual(by_id["v3"]["privacy"], "scheduled")
        self.assertNotIn("publish_retry_count", by_id["v3"])
        self.assertIn("concurrent_new", by_id)
        self.assertEqual(latest["pruned_video_ids"], ["v2"])


class TestHistoryMergeHardening(unittest.TestCase):
    def test_atomic_write_preserves_existing_on_error_and_file_lock_evicts_stale(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "state.json"
            history_merge.atomic_write_json(p, {"ok": 1})
            with self.assertRaises(TypeError):
                history_merge.atomic_write_json(p, {"bad": object()})
            self.assertEqual(json.loads(p.read_text(encoding="utf-8")), {"ok": 1})
            self.assertEqual([x.name for x in Path(td).iterdir()], ["state.json"])

            lock_p = Path(td) / ".state.json.lock"
            lock_p.write_text("stale", encoding="utf-8")
            old = time.time() - 120
            os.utime(lock_p, (old, old))
            with history_merge.file_lock(p, timeout=2.0, stale_after=30.0):
                self.assertTrue(lock_p.exists())
            self.assertFalse(lock_p.exists())

    def test_merge_histories_preserves_tombstones_metrics_and_bounds(self) -> None:
        base = {
            "channel_id": "UC1",
            "videos": [
                {"video_id": "dead1", "privacy": "pruned", "publish_pruned": True, "publish_error_code": 404, "published_at": "2026-01-01T00:00:00Z"},
                {"video_id": "pub1", "privacy": "scheduled", "publish_at": "2026-01-05T20:00:00Z", "published_at": "2026-01-02T00:00:00Z", "metrics": {"lufs": -14.0}},
                {"video_id": "", "topic": "", "published_at": ""},
            ],
            "pruned_video_ids": ["dead1"],
        }
        incoming = {
            "videos": [
                {"video_id": "dead1", "privacy": "unlisted", "published_at": "2026-01-01T00:00:00Z"},
                {"video_id": "pub1", "privacy": "unlisted", "published_at": "2026-01-02T00:00:00Z", "metrics": {"duration_sec": 30.0}},
                {"video_id": "new1", "privacy": "scheduled", "published_at": "2026-01-03T00:00:00Z", "metrics": {"ai_calls": {"ok": 1}, "props_used": ["x"]}},
            ],
        }
        merged = history_merge.merge_histories(base, incoming, compact_after=2, max_videos=10)
        by_id = {v["video_id"]: v for v in merged["videos"]}
        self.assertEqual(len(by_id), 3)
        self.assertEqual(by_id["dead1"]["privacy"], "pruned")
        self.assertTrue(by_id["dead1"]["publish_pruned"])
        self.assertEqual(by_id["pub1"]["privacy"], "scheduled")
        self.assertEqual(by_id["pub1"]["metrics"], {"lufs": -14.0, "duration_sec": 30.0})
        self.assertIn("dead1", merged["pruned_video_ids"])
        # Oldest compacted when > compact_after=2 (new1 stays full)
        self.assertIn("ai_calls", by_id["new1"]["metrics"])

    def test_merge_histories_clears_retry_fields_and_preserves_archived_topics(self) -> None:
        base = {
            "videos": [
                {
                    "video_id": "u1",
                    "topic": "Topic One",
                    "privacy": "unlisted",
                    "publish_retry_count": 4,
                    "last_publish_error": "503",
                    "last_publish_error_at": "2026-12-20T00:00:00Z",
                    "published_at": "2026-12-01T00:00:00Z",
                },
                {
                    "video_id": "old1",
                    "topic": "Evicted Topic",
                    "privacy": "public",
                    "published_at": "2025-01-01T00:00:00Z",
                },
            ],
            "archived_topics": ["Archived Base"],
        }
        inc = {
            "videos": [
                {
                    "video_id": "u1",
                    "topic": "Topic One",
                    "privacy": "scheduled",
                    "publish_at": "2026-12-26T20:00:00Z",
                    "published_at": "2026-12-01T00:00:00Z",
                },
                {
                    "video_id": "new2",
                    "topic": "Newer Topic",
                    "privacy": "public",
                    "published_at": "2026-12-24T00:00:00Z",
                },
            ],
            "archived_topics": ["Archived Inc", "Archived Base"],
        }
        merged = history_merge.merge_histories(base, inc, max_videos=2)
        by_id = {v["video_id"]: v for v in merged["videos"]}
        self.assertEqual(by_id["u1"]["privacy"], "scheduled")
        self.assertNotIn("publish_retry_count", by_id["u1"])
        self.assertNotIn("last_publish_error", by_id["u1"])
        self.assertNotIn("last_publish_error_at", by_id["u1"])
        self.assertEqual(merged["archived_topics"], ["Archived Base", "Archived Inc", "Evicted Topic"])

    def test_merge_replied_comments_bounds_and_prefers_real_replies(self) -> None:
        base = {
            "replied_ids": {
                "t1": {"status": "already_replied", "checked_at": "2026-12-01T00:00:00+00:00"},
                "t0": {"status": "already_replied", "checked_at": "2025-01-01T00:00:00+00:00"},
            },
            "question_ideas": [{"thread_id": "q1", "asked_at": "2026-12-01T00:00:00+00:00", "topic_idea": "Idea 1"}],
        }
        inc = {
            "replied_ids": {
                "t1": {"reply_id": "r1", "reply_text": "Actual reply", "replied_at": "2026-11-30T00:00:00+00:00"},
                "t2": {"reply_id": "r2", "reply_text": "Second reply", "replied_at": "2026-12-02T00:00:00+00:00"},
            },
            "question_ideas": [
                {"thread_id": "q1", "asked_at": "2026-12-01T00:00:00+00:00", "topic_idea": "Idea 1 updated"},
                {"thread_id": "q2", "asked_at": "2026-12-02T00:00:00+00:00", "topic_idea": "Idea 2"},
            ],
        }
        merged = history_merge.merge_replied_comments(base, inc, max_replied_ids=2, max_question_ideas=1)
        self.assertEqual(set(merged["replied_ids"].keys()), {"t1", "t2"})
        self.assertEqual(merged["replied_ids"]["t1"]["reply_id"], "r1")
        self.assertEqual(len(merged["question_ideas"]), 1)
        self.assertEqual(merged["question_ideas"][0]["thread_id"], "q2")

    def test_safe_git_sync_state_remerges_post_pull_and_retries_push(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            repo = Path(td)
            state = repo / "data" / "history.json"
            history_merge.atomic_write_json(state, {"videos": [{"video_id": "local1", "privacy": "scheduled", "published_at": "2026-12-02"}]})
            push_calls = {"n": 0}
            git_cmds: list[str] = []

            def fake_git(args: list[str], *, check: bool = False) -> subprocess.CompletedProcess[str]:
                cmd = args[0]
                git_cmds.append(" ".join(args[:3]))
                if cmd == "fetch":
                    return subprocess.CompletedProcess(args, 0, "", "")
                if cmd == "show":
                    return subprocess.CompletedProcess(args, 0, json.dumps({"videos": [{"video_id": "rem1", "privacy": "public", "published_at": "2026-12-01"}]}), "")
                if cmd == "pull":
                    # Simulate a concurrent commit landing between fetch and pull!
                    history_merge.atomic_write_json(state, {"videos": [{"video_id": "rem2", "privacy": "public", "published_at": "2026-12-01T12:00:00"}]})
                    return subprocess.CompletedProcess(args, 0, "", "")
                if cmd == "diff":
                    return subprocess.CompletedProcess(args, 1, "", "")
                if cmd == "push":
                    push_calls["n"] += 1
                    return subprocess.CompletedProcess(args, 0 if push_calls["n"] >= 2 else 1, "", "non-fast-forward")
                return subprocess.CompletedProcess(args, 0, "", "")

            with mock.patch.object(history_merge, "ROOT", repo), \
                 mock.patch.object(history_merge, "_run_git", side_effect=fake_git), \
                 mock.patch("time.sleep"):
                ok = history_merge.safe_git_sync_state(state, "msg", merge_fn=history_merge.merge_histories, max_attempts=3)
            self.assertTrue(ok)
            self.assertEqual(push_calls["n"], 2)
            self.assertIn("reset --mixed HEAD~1", git_cmds)
            ids = {v["video_id"] for v in json.loads(state.read_text(encoding="utf-8"))["videos"]}
            self.assertEqual(ids, {"local1", "rem2"})


class TestReplyCommentsHardening(unittest.TestCase):
    def test_prune_replied_state_drops_old_corrupt_and_bounds(self) -> None:
        now = datetime(2026, 12, 25, tzinfo=timezone.utc)
        doc = {
            "replied_ids": {
                "bad": "not-a-dict",
                "ancient": {"status": "already_replied", "checked_at": (now - timedelta(days=400)).isoformat()},
                "old_ok": {"reply_text": "x" * 400, "replied_at": (now - timedelta(days=10)).isoformat()},
                "new_ok": {"reply_text": "hi", "replied_at": (now - timedelta(days=1)).isoformat()},
            },
            "question_ideas": [
                {"thread_id": "q1", "asked_at": "2026-12-01"},
                {"thread_id": "q1", "asked_at": "2026-12-02"},
                {"thread_id": "q2", "asked_at": "2026-12-03"},
            ],
        }
        pruned = reply_comments.prune_replied_state(doc, max_ids=2, max_age_days=365, max_question_ideas=2, now=now)
        self.assertEqual(set(pruned["replied_ids"].keys()), {"old_ok", "new_ok"})
        self.assertEqual(len(pruned["replied_ids"]["old_ok"]["reply_text"]), 240)
        self.assertEqual([q["thread_id"] for q in pruned["question_ideas"]], ["q1", "q2"])

    def test_fetch_comment_threads_paginates_and_breaks_token_loop(self) -> None:
        pages = [
            {"items": [{"id": "t1"}], "nextPageToken": "p2"},
            {"items": [{"id": "t2"}], "nextPageToken": "p2"},  # repeated token!
        ]
        with mock.patch.object(reply_comments, "_api_get", side_effect=pages) as m_get:
            items = reply_comments.fetch_comment_threads(channel_id="UC1", access_token="tok", max_pages=5)
        self.assertEqual([x["id"] for x in items], ["t1", "t2"])
        self.assertEqual(m_get.call_count, 2)

    def test_api_request_retries_429_refreshes_401_and_skips_404(self) -> None:
        with mock.patch("time.sleep"), \
             mock.patch("urllib.request.urlopen", side_effect=[_http_error(429, ""), _http_error(401, ""), _FakeResp('{"ok":true}')]):
            res = reply_comments._api_get("https://api.test/x", {"a": 1}, "t1", token_refresher=lambda: "t2")
        self.assertEqual(res, {"ok": True})

        with mock.patch("urllib.request.urlopen", side_effect=_http_error(404, '{"error":{"errors":[{"reason":"commentNotFound"}]}}')):
            with self.assertRaises(reply_comments._SkipThreadError) as ctx:
                reply_comments._api_post("https://api.test/y", {"a": 1}, "tok")
            self.assertTrue(ctx.exception.permanent)

    def test_channel_already_replied_paginates_and_returns_none_on_error(self) -> None:
        thread = {"id": "th1", "snippet": {"totalReplyCount": 3}, "replies": {"comments": []}}
        pages = [
            {"items": [{"snippet": {"authorChannelId": {"value": "OTHER"}}}], "nextPageToken": "p2"},
            {"items": [{"snippet": {"authorChannelId": {"value": "MINE"}}}]},
        ]
        with mock.patch.object(reply_comments, "_api_get", side_effect=pages):
            self.assertIs(reply_comments._channel_already_replied(thread, "MINE", "tok"), True)

        with mock.patch.object(reply_comments, "_api_get", side_effect=RuntimeError("boom")):
            self.assertIsNone(reply_comments._channel_already_replied(thread, "MINE", "tok"))

    def test_main_stops_cleanly_on_quota_inside_already_replied_and_skips_clean_rewrite(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            replied_p = Path(td) / "replied_comments.json"
            replied_p.write_text(json.dumps({"replied_ids": {}, "question_ideas": []}), encoding="utf-8")
            thread = {
                "id": "th_q",
                "snippet": {
                    "canReply": True,
                    "videoId": "v1",
                    "topLevelComment": {"snippet": {"authorChannelId": {"value": "VIEWER"}, "textDisplay": "hi"}},
                },
            }
            with mock.patch.object(reply_comments, "REPLIED_FILE", replied_p), \
                 mock.patch.object(reply_comments, "_get_access_token", return_value="tok"), \
                 mock.patch.object(reply_comments, "fetch_channel_info", return_value={"items": [{"id": "MINE", "snippet": {"title": "Lab"}}]}), \
                 mock.patch.object(reply_comments, "fetch_comment_threads", return_value=[thread]), \
                 mock.patch.object(reply_comments, "_channel_already_replied", side_effect=reply_comments.YouTubeQuotaExceededError("quota")), \
                 mock.patch.object(reply_comments, "_save_replied") as m_save, \
                 mock.patch("sys.argv", ["reply_comments.py"]):
                reply_comments.main()
            self.assertEqual(m_save.call_count, 0)


class TestOpenArchiveHardening(unittest.TestCase):
    def test_rejects_bad_url_schemes_and_enforces_byte_cap(self) -> None:
        self.assertFalse(open_archive._is_valid_http_url("file:///etc/passwd"))
        self.assertFalse(open_archive._is_valid_http_url("ftp://example.com/a.jpg"))
        with self.assertRaises(ValueError):
            open_archive._download_bytes("file:///etc/passwd")

        with self.assertRaises(ValueError):
            open_archive._read_bounded(_FakeResp(b"A" * 100, headers={"Content-Length": "9999"}), max_bytes=1024, deadline=time.monotonic() + 5)
        with self.assertRaises(ValueError):
            open_archive._read_bounded(_FakeResp(b"A" * 2048), max_bytes=1024, deadline=time.monotonic() + 5)
        with self.assertRaises(TimeoutError):
            open_archive._read_bounded(_FakeResp(b"A" * 100), max_bytes=1024, deadline=time.monotonic() - 1)

    def test_verify_save_atomic_and_cleanup_corrupt_and_cache_bounds(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            self.assertIsNone(open_archive._verify_and_save_image(b"not-an-image", d / "bad.jpg"))
            self.assertFalse((d / "bad.jpg").exists())

            buf = io.BytesIO()
            Image.new("RGB", (800, 600), (10, 120, 220)).save(buf, format="PNG")
            raw = buf.getvalue()
            self.assertEqual(open_archive._verify_and_save_image(raw, d / "img1.jpg"), (800, 600))
            time.sleep(0.02)
            self.assertEqual(open_archive._verify_and_save_image(raw, d / "img2.jpg"), (800, 600))
            (d / "partial.jpg.part").write_bytes(b"123")
            (d / "corrupt.jpg").write_bytes(b"corrupt")
            manifest = {
                "schema_version": 1,
                "media": {"img1": {"file": "img1.jpg"}, "img2": {"file": "img2.jpg"}, "ghost": {"file": "ghost.jpg"}},
                "credits": {"img1": "c1", "img2": "c2", "ghost": "cg"},
            }
            stats = open_archive.cleanup_corrupt_or_stale_media(d, manifest, max_files=1, max_bytes=10_000_000)
            self.assertEqual(stats["removed_tmp"], 1)
            self.assertEqual(stats["removed_corrupt"], 1)
            self.assertEqual(stats["pruned_cache"], 1)
            self.assertEqual(set(manifest["media"].keys()), {"img2"})

    def test_fetch_media_uses_cache_and_survives_all_api_failures(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            buf = io.BytesIO()
            Image.new("RGB", (800, 600), (50, 90, 180)).save(buf, format="JPEG")
            (d / "cached_star.jpg").write_bytes(buf.getvalue())
            (d / "manifest.json").write_text(json.dumps({
                "schema_version": 1,
                "media": {"cached_star": {"file": "cached_star.jpg", "credit": "NASA"}},
                "credits": {"cached_star": "NASA"},
            }), encoding="utf-8")

            with mock.patch.object(open_archive, "search_open_archive", side_effect=RuntimeError("offline")) as m_search:
                added = open_archive.fetch_media_for_queries(
                    [{"name": "cached_star", "query": "star"}, {"name": "missing_obj", "query": "pulsar"}],
                    d,
                    max_items=2,
                )
            self.assertIn("cached_star", added)
            self.assertNotIn("missing_obj", added)
            self.assertEqual(m_search.call_count, 1)
            self.assertTrue((d / "manifest.json").exists())

            # Full cache (max_cache_files=1) must LRU-touch hit & never return evicted key in `added`.
            (d / "older_hit.jpg").write_bytes(buf.getvalue())
            old_ts = time.time() - 3600
            os.utime(d / "older_hit.jpg", (old_ts, old_ts))
            (d / "manifest.json").write_text(json.dumps({
                "schema_version": 1,
                "media": {
                    "cached_star": {"file": "cached_star.jpg", "credit": "NASA"},
                    "older_hit": {"file": "older_hit.jpg", "credit": "NASA"},
                },
                "credits": {"cached_star": "NASA", "older_hit": "NASA"},
            }), encoding="utf-8")
            # Re-downloading a brand-new image with max_cache_files=1 should evict older entry and filter `added`.
            png_buf = io.BytesIO()
            Image.new("RGB", (800, 600), (20, 160, 90)).save(png_buf, format="PNG")
            with mock.patch.object(open_archive, "search_open_archive", return_value=[{"url": "https://img.test/new.png", "source": "nasa", "license": "PD", "credit": "NASA", "title": "New", "score": 0.9}]), \
                 mock.patch.object(open_archive, "_download_bytes", return_value=png_buf.getvalue()):
                added2 = open_archive.fetch_media_for_queries(
                    [{"name": "older_hit", "query": "old"}, {"name": "fresh_item", "query": "fresh"}],
                    d,
                    max_items=2,
                    max_cache_files=1,
                )
            man2 = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
            self.assertTrue(set(added2.keys()).issubset(set(man2["media"].keys())))
            self.assertEqual(len(man2["media"]), 1)
            self.assertIn("fresh_item", added2)
            self.assertNotIn("older_hit", added2)


class TestPropBankManagerHardening(unittest.TestCase):
    def test_measure_prop_and_cleanup_handle_corrupt_and_empty_pngs(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            missing = prop_bank_manager.measure_prop(d / "nope.png")
            self.assertEqual(missing["status"], "missing")
            empty = d / "empty.png"
            empty.write_bytes(b"")
            self.assertEqual(prop_bank_manager.measure_prop(empty)["status"], "corrupt")
            corrupt = d / "corrupt.png"
            corrupt.write_bytes(b"not-a-png-at-all")
            self.assertEqual(prop_bank_manager.measure_prop(corrupt)["status"], "corrupt")
            (d / "half.png.part").write_bytes(b"123")
            good = d / "good.png"
            Image.new("RGBA", (64, 64), (0, 0, 0, 0)).save(good, format="PNG")
            removed = prop_bank_manager.cleanup_prop_temp_files(d)
            self.assertEqual(removed, 2)  # empty.png + half.png.part
            self.assertTrue(good.exists())
            self.assertTrue(corrupt.exists())

    def test_ledger_bounds_and_corrupt_manifest_and_bad_env_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            man_p = d / "manifest.json"
            led_p = d / "quota_ledger.json"
            man_p.write_text("{broken json", encoding="utf-8")
            iso_week = datetime.now(timezone.utc).strftime("%G-W%V")
            led_p.write_text(json.dumps({
                "iso_week": iso_week,
                "gpu_minutes_used": -5,
                "weekly_budget_minutes": "not-a-number",
                "runs": [{"i": i} for i in range(150)],
            }), encoding="utf-8")

            with mock.patch.object(prop_bank_manager, "REPO_PROPS_DIR", d), \
                 mock.patch.object(prop_bank_manager, "MANIFEST_PATH", man_p), \
                 mock.patch.object(prop_bank_manager, "QUOTA_LEDGER_PATH", led_p):
                loaded_man = prop_bank_manager._load_manifest()
                self.assertEqual(loaded_man["props"], {})
                led = prop_bank_manager.load_quota_ledger()
                self.assertEqual(led["gpu_minutes_used"], 0.0)
                self.assertEqual(led["weekly_budget_minutes"], 120.0)
                prop_bank_manager.save_quota_ledger(led)
                saved = json.loads(led_p.read_text(encoding="utf-8"))
                self.assertEqual(len(saved["runs"]), prop_bank_manager.MAX_LEDGER_RUNS)

                # Invalid KAGGLE_PROMPTS_JSON falls back cleanly to auto-plan.
                batch = prop_bank_manager._resolve_batch("{bad", max_props=2)
                self.assertEqual(len(batch), 2)

                # Cache bounds stop gap_pool growth.
                bounds = prop_bank_manager.check_prop_cache_bounds(d, max_files=0, max_bytes=10)
                self.assertFalse(bounds["within_bounds"])
                with mock.patch.object(prop_bank_manager, "check_prop_cache_bounds", return_value={"files": 250, "bytes": 0, "within_bounds": False}):
                    q = prop_bank_manager.plan_next_batch(max_props=5)
                self.assertEqual(q, [])

    def test_kaggle_queue_timeout_exits_zero_unless_strict_or_auth_error(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            led_p = d / "quota_ledger.json"
            with mock.patch.object(prop_bank_manager, "REPO_PROPS_DIR", d), \
                 mock.patch.object(prop_bank_manager, "MANIFEST_PATH", d / "manifest.json"), \
                 mock.patch.object(prop_bank_manager, "QUOTA_LEDGER_PATH", led_p), \
                 mock.patch.object(prop_bank_manager, "audit_prop_bank", return_value={"props": {}, "quality": {}}), \
                 mock.patch.object(prop_bank_manager, "_resolve_batch", return_value=[{"name": "p1", "subject": "p1"}]), \
                 mock.patch.object(prop_bank_manager, "run_prop_batch", return_value=[]):
                with mock.patch("sys.argv", ["prop_bank_manager.py", "--run"]):
                    prop_bank_manager.main()  # Transient empty/queue timeout must exit cleanly
                with mock.patch("sys.argv", ["prop_bank_manager.py", "--run", "--strict"]):
                    with self.assertRaises(SystemExit):
                        prop_bank_manager.main()
            with mock.patch.object(prop_bank_manager, "REPO_PROPS_DIR", d), \
                 mock.patch.object(prop_bank_manager, "MANIFEST_PATH", d / "manifest.json"), \
                 mock.patch.object(prop_bank_manager, "QUOTA_LEDGER_PATH", led_p), \
                 mock.patch.object(prop_bank_manager, "audit_prop_bank", return_value={"props": {}, "quality": {}}), \
                 mock.patch.object(prop_bank_manager, "_resolve_batch", return_value=[{"name": "p1", "subject": "p1"}]), \
                 mock.patch.object(prop_bank_manager, "run_prop_batch", side_effect=RuntimeError("401 Unauthorized")), \
                 mock.patch("sys.argv", ["prop_bank_manager.py", "--run"]):
                with self.assertRaises(SystemExit):
                    prop_bank_manager.main()


if __name__ == "__main__":
    unittest.main()
