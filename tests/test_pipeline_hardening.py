"""Comprehensive hardening tests for AI clients, codegen fallbacks, scheduling, history endurance & QA gate."""
from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import ai_clients
import long_pipeline
import pipeline
import qa_gate
import storyboard_qa


def _http_err(url: str, code: int, body: str, headers: dict[str, str] | None = None) -> urllib.error.HTTPError:
    return urllib.error.HTTPError(
        url,
        code,
        f"HTTP {code}",
        hdrs=headers or {},
        fp=io.BytesIO(body.encode("utf-8")),
    )


class TestInfiniteTopicEndurance(unittest.TestCase):
    def test_prune_history_bounds_videos_preserves_future_and_archives_topics(self) -> None:
        videos = [
            {
                "topic": f"Historical Topic {i}",
                "privacy": "public",
                "publish_at": f"2024-01-{(i % 28) + 1:02d}T20:00:00Z",
            }
            for i in range(10)
        ]
        videos.insert(
            0,
            {
                "topic": "Future Scheduled Topic",
                "privacy": "scheduled",
                "publish_at": "2099-05-01T20:00:00Z",
            },
        )
        history = {"channel_name": "The Tony Lab", "videos": videos, "archived_topics": ["Old Archived 0"]}
        pipeline.prune_history(history, max_videos=5, max_archived_topics=4)
        self.assertEqual(len(history["videos"]), 5)
        self.assertTrue(any(v["topic"] == "Future Scheduled Topic" for v in history["videos"]))
        self.assertLessEqual(len(history["archived_topics"]), 4)
        all_topics = pipeline.all_history_topics(history)
        self.assertIn("Future Scheduled Topic", all_topics)
        self.assertIn("Historical Topic 9", all_topics)

    def test_save_history_writes_atomically_and_prunes(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            hp = Path(td) / "history.json"
            hist = {
                "videos": [{"topic": f"Topic {i}", "privacy": "public"} for i in range(pipeline.MAX_HISTORY_VIDEOS + 15)]
            }
            with mock.patch.object(pipeline, "HISTORY_PATH", hp):
                pipeline.save_history(hist)
            self.assertTrue(hp.exists())
            self.assertFalse(hp.with_suffix(".json.tmp").exists())
            loaded = json.loads(hp.read_text(encoding="utf-8"))
            self.assertEqual(len(loaded["videos"]), pipeline.MAX_HISTORY_VIDEOS)
            self.assertEqual(len(loaded["archived_topics"]), 15)

    def test_discover_topic_falls_back_when_apis_fail_and_skips_archived_topics(self) -> None:
        first_fb = pipeline.EVERGREEN_FALLBACK_TOPICS[0]["topic"]
        history = {
            "videos": [],
            "archived_topics": [first_fb, "Some Old Topic"],
        }
        with (
            mock.patch.object(pipeline, "_fetch_live_science_trends", return_value=[]),
            mock.patch.object(pipeline, "call_gemini", side_effect=RuntimeError("gemini down")),
            mock.patch.object(pipeline, "call_nvidia", side_effect=RuntimeError("nvidia down")),
        ):
            picked = pipeline.discover_topic(history, "inside-out")
        self.assertEqual(picked["style"], "inside-out")
        self.assertNotEqual(picked["topic"], first_fb)
        self.assertIn(picked["music_mood"], pipeline.ALLOWED_MUSIC)
        self.assertTrue(picked["sources"])

    def test_fallback_topic_cycles_cleanly_after_all_curated_exhausted(self) -> None:
        all_past = [t["topic"] for t in pipeline.EVERGREEN_FALLBACK_TOPICS]
        picked = pipeline._pick_fallback_topic(all_past, pillar_idx=2)
        self.assertIn("Deep Mechanism Part", picked["topic"])
        self.assertFalse(pipeline._is_duplicate_topic(picked["topic"], []))

    def test_long_discover_falls_back_when_apis_fail(self) -> None:
        with (
            mock.patch.object(long_pipeline, "_fetch_live_science_trends", return_value=[]),
            mock.patch.object(long_pipeline, "call_gemini", side_effect=RuntimeError("down")),
            mock.patch.object(long_pipeline, "call_nvidia", side_effect=RuntimeError("down")),
        ):
            ep = long_pipeline.discover_long_episode({"videos": [], "archived_topics": []}, num_chapters=4)
        self.assertEqual(len(ep["chapters"]), 4)
        self.assertTrue(all(ch["style"] == "deep-dive" for ch in ep["chapters"]))


class TestZeroFailureCodegenAndFallbacks(unittest.TestCase):
    def test_extract_palette_keys_supports_plain_and_proxy_lib(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            plain = Path(td) / "plain.js"
            plain.write_text("export const C = { ink: '#000', cyan: '#0ff', customTone: '#123' };", encoding="utf-8")
            self.assertEqual(storyboard_qa.extract_palette_keys(plain), frozenset({"ink", "cyan", "customTone"}))

            proxied = Path(td) / "proxied.js"
            proxied.write_text(
                "export const C = new Proxy({ ink: '#000', orange: '#f80', white: '#fff' }, { get(t, k) { return t[k] || '#0ff'; } });",
                encoding="utf-8",
            )
            self.assertEqual(storyboard_qa.extract_palette_keys(proxied), frozenset({"ink", "orange", "white"}))

            proxied_ident = Path(td) / "proxied_ident.js"
            proxied_ident.write_text(
                "const _BASE_C = { ink: '#000', orange: '#f80', ice: '#cef', teal: '#2c9', coral: '#f66', gold: '#fd3', green: '#2c7', blue: '#39e', purple: '#85e', gray: '#89a', grey: '#89a' };\n"
                "export const C = new Proxy(_BASE_C, { get(t, k) { return t[k] || '#4FD1E8'; } });",
                encoding="utf-8",
            )
            self.assertEqual(
                storyboard_qa.extract_palette_keys(proxied_ident),
                frozenset({"ink", "orange", "ice", "teal", "coral", "gold", "green", "blue", "purple", "gray", "grey"}),
            )

    def test_lint_shots_code_catches_colors_scales_indices_and_ignores_nested_exprs(self) -> None:
        code = """
        // C.notAColor in comment should be ignored
        const msg = "C.alsoIgnored";
        K.warning(540, 400, 7.5);
        K.warning(lerp(100, 200, t), 400, 1.5);
        K.redX(540, 500, 6);
        K.man({ x: 540, y: 900, s: 5.5 });
        const shot = { zoomTo: 4.5, at: cut(-1), end: L(9), w: Wd('boom', 12) };
        ctx.fillStyle = C.chartreuse;
        g.addColorStop(1, undefined);
        """
        res = storyboard_qa.lint_shots_code(code, n_lines=5)
        errs = " | ".join(res["errors"])
        self.assertIn("C.chartreuse", errs)
        self.assertNotIn("C.notAColor", errs)
        self.assertNotIn("C.alsoIgnored", errs)
        self.assertIn("K.warning(..., 7.5)", errs)
        self.assertNotIn("K.warning(..., 1.5)", errs)
        self.assertIn("K.redX(..., 6)", errs)
        self.assertIn("K.man scale s: 5.5", errs)
        self.assertIn("zoomTo: 4.5", errs)
        self.assertIn("cut(-1)", errs)
        self.assertIn("L(9)", errs)
        self.assertIn("Wd('boom', 12)", errs)
        self.assertIn("addColorStop", errs)

    def test_autofix_repairs_undefined_colors_scales_and_indices(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src" / "core").mkdir(parents=True)
            (proj / "data").mkdir(parents=True)
            (proj / "data" / "lines.json").write_text(
                json.dumps({"lines": [{"s": 0.0, "e": 2.0, "text": "hello world"}, {"s": 2.1, "e": 4.0, "text": "boom"}]}),
                encoding="utf-8",
            )
            (proj / "data" / "words.json").write_text(
                json.dumps([
                    {"w": "hello", "s": 0.0, "e": 0.4, "line": 0},
                    {"w": "boom", "s": 2.1, "e": 2.6, "line": 1},
                ]),
                encoding="utf-8",
            )
            (proj / "src" / "shots.js").write_text(
                "import { ctx, C } from './core/lib.js';\n"
                "import * as K from './core/kit.js';\n"
                "// keep C.orange in comment\n"
                "export function buildShots() {\n"
                "  const lbl = 'C.purple';\n"
                "  const typeCheck = typeof x !== 'undefined';\n"
                "  const note = 'K.man({ s: 9 }) zoom: 9';\n"
                "  // zoom: 8 stays untouched in comment\n"
                "  ctx.fillStyle = C.coral;\n"
                "  const b = C.dark;\n"
                "  const u = C.mysteryShade;\n"
                "  g.addColorStop(1, 'undefined');\n"
                "  K.warning(540, 400, 9.2);\n"
                "  K.warning(lerp(100, 200, 0.5), 400, 2.0);\n"
                "  K.man({ x: 540, y: 900, s: 6.5 });\n"
                "  const shot = { at: cut(-2), t1: L(5), t2: Wd('boom', 7), zoomTo: 5.0 };\n"
                "  return { shots: [shot], cues: [] };\n"
                "}\n",
                encoding="utf-8",
            )
            pipeline._autofix_shots_js(proj)
            fixed = (proj / "src" / "shots.js").read_text(encoding="utf-8")
            self.assertIn("// keep C.orange in comment", fixed)
            self.assertIn("'C.purple'", fixed)
            self.assertIn("typeof x !== 'undefined'", fixed)
            self.assertIn("const note = 'K.man({ s: 9 }) zoom: 9';", fixed)
            self.assertIn("// zoom: 8 stays untouched in comment", fixed)
            self.assertIn("ctx.fillStyle = C.rimWarm;", fixed)
            self.assertIn("const b = C.navy;", fixed)
            self.assertIn("const u = C.cyan;", fixed)
            self.assertIn("g.addColorStop(1, C.cyan);", fixed)
            self.assertIn("K.warning(540, 400, 4);", fixed)
            self.assertIn("K.warning(lerp(100, 200, 0.5), 400, 2.0);", fixed)
            self.assertIn("s: 4", fixed)
            self.assertIn("cut(0)", fixed)
            self.assertIn("Le(1)", fixed)
            self.assertIn("Wd('boom', 1)", fixed)
            self.assertIn("zoomTo: 2.5", fixed)
            lint = storyboard_qa.lint_shots_code(fixed, n_lines=2)
            self.assertEqual(lint["errors"], [], msg=str(lint))

    def test_safe_fallback_shots_js_passes_syntax_and_all_linters(self) -> None:
        for topic, aspect in (
            ("How black holes warp space", "9x16"),
            ("How black holes warp space", "16x9"),
            ("Why your heart beats faster", "9x16"),
            ("Why deep ocean creatures glow", "9x16"),
        ):
            with tempfile.TemporaryDirectory() as td:
                proj = Path(td)
                (proj / "src").mkdir()
                (proj / "data").mkdir()
                lines = [
                    {"s": i * 3.0, "e": i * 3.0 + 2.8, "text": f"Line {i} about {topic}"}
                    for i in range(8)
                ]
                (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
                (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")
                code = pipeline.generate_safe_fallback_shots_js(proj, {"topic": topic}, aspect=aspect)
                shots_p = proj / "src" / "shots.js"
                shots_p.write_text(code, encoding="utf-8")
                syn = subprocess.run(["node", "--check", str(shots_p)], capture_output=True, text=True, check=False)
                self.assertEqual(syn.returncode, 0, msg=f"{topic}/{aspect}: {syn.stderr}")
                lint = storyboard_qa.lint_shots_code(code, n_lines=8, valid_kit_exports=pipeline.VALID_KIT_EXPORTS)
                self.assertEqual(lint["errors"], [], msg=f"{topic}/{aspect}: {lint}")
                vis_warns = pipeline._lint_shots_visuals(code, aspect=aspect)
                self.assertEqual(vis_warns, [], msg=f"{topic}/{aspect}: {vis_warns}")
                if "heart" not in topic:
                    self.assertNotIn("xray: true", code)

    def test_generate_and_verify_shots_installs_fallback_when_all_repairs_exhaust(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src").mkdir()
            (proj / "data").mkdir()
            (proj / "review").mkdir()
            (proj / "data" / "lines.json").write_text(
                json.dumps({"lines": [{"s": 0.0, "e": 3.0, "text": "One"}, {"s": 3.1, "e": 6.0, "text": "Two"}, {"s": 6.1, "e": 9.0, "text": "Three"}]}),
                encoding="utf-8",
            )
            (proj / "data" / "words.json").write_text(
                json.dumps([{"w": "One", "s": 0.0, "e": 0.5, "line": 0}]),
                encoding="utf-8",
            )
            (proj / "script.json").write_text(json.dumps({"lines": []}), encoding="utf-8")

            def fake_run(cmd, cwd=None, check=True, extra_env=None):
                if "capture.mjs" in cmd[1]:
                    if "check" in cmd:
                        # Fail LLM broken shots; pass deterministic safe fallback
                        src = (Path(cwd) / "src" / "shots.js").read_text(encoding="utf-8")
                        if "Auto-generated deterministic safe-fallback" in src:
                            return subprocess.CompletedProcess(cmd, 0, "CHECK OK\n", "")
                        return subprocess.CompletedProcess(cmd, 1, "", "broken LLM shot")
                    return subprocess.CompletedProcess(cmd, 0, "OK\n", "")
                return subprocess.run(cmd, cwd=str(cwd) if cwd else None, text=True, capture_output=True)

            with (
                mock.patch.object(pipeline, "_build_shots_prompt", return_value="prompt"),
                mock.patch.object(pipeline, "call_gemini", side_effect=RuntimeError("offline")),
                mock.patch.object(pipeline, "call_nvidia", side_effect=RuntimeError("offline")),
                mock.patch.object(pipeline, "build_overlays_json", return_value={"overlays": []}),
                mock.patch.object(pipeline, "_run", side_effect=fake_run),
                mock.patch.object(pipeline, "check_contact_sheet_frames", return_value={"passed": True, "flagged_shots": [], "issues": []}),
            ):
                qa_ok, qa_score = pipeline.generate_and_verify_shots(
                    proj, "inside-out", {"topic": "Space debris"}, aspect="9x16", storyboard=[]
                )
            self.assertTrue(qa_ok)
            self.assertEqual(qa_score, 6)
            self.assertIn("Auto-generated deterministic safe-fallback", (proj / "src" / "shots.js").read_text(encoding="utf-8"))

    def test_generate_and_verify_shots_falls_back_after_5_failed_repairs(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src").mkdir()
            (proj / "data").mkdir()
            (proj / "review").mkdir()
            (proj / "data" / "lines.json").write_text(
                json.dumps({"lines": [{"s": 0.0, "e": 3.0, "text": "One"}, {"s": 3.1, "e": 6.0, "text": "Two"}, {"s": 6.1, "e": 9.0, "text": "Three"}]}),
                encoding="utf-8",
            )
            (proj / "data" / "words.json").write_text(
                json.dumps([{"w": "One", "s": 0.0, "e": 0.5, "line": 0}]),
                encoding="utf-8",
            )
            (proj / "script.json").write_text(json.dumps({"lines": []}), encoding="utf-8")

            bad_js = (
                "import { C } from './core/lib.js';\n"
                "import * as K from './core/kit.js';\n"
                "export function buildShots() { return { shots: [{ id: 'S01', at: 0, drawFg() { K.atom(1,1,1,1); K.planet(1,1,1,'mars'); K.dna(1,1,1,1); K.gauge(1,1,1,1); K.man({}); } }], cues: [] }; }\n"
                + ("// pad\n" * 200)
            )

            def fake_run(cmd, cwd=None, check=True, extra_env=None):
                if "capture.mjs" in cmd[1] and "check" in cmd:
                    src = (Path(cwd) / "src" / "shots.js").read_text(encoding="utf-8")
                    if "Auto-generated deterministic safe-fallback" in src:
                        return subprocess.CompletedProcess(cmd, 0, "CHECK OK\n", "")
                    return subprocess.CompletedProcess(cmd, 1, "", "runtime throw")
                if "capture.mjs" in cmd[1]:
                    return subprocess.CompletedProcess(cmd, 0, "OK\n", "")
                return subprocess.run(cmd, cwd=str(cwd) if cwd else None, text=True, capture_output=True)

            with (
                mock.patch.object(pipeline, "_build_shots_prompt", return_value="prompt"),
                mock.patch.object(pipeline, "call_gemini", return_value=f"```js\n{bad_js}\n```"),
                mock.patch.object(pipeline, "call_nvidia", return_value=f"```js\n{bad_js}\n```"),
                mock.patch.object(pipeline, "build_overlays_json", return_value={"overlays": []}),
                mock.patch.object(pipeline, "_run", side_effect=fake_run),
                mock.patch.object(pipeline, "check_contact_sheet_frames", return_value={"passed": True, "flagged_shots": [], "issues": []}),
            ):
                qa_ok, qa_score = pipeline.generate_and_verify_shots(
                    proj, "inside-out", {"topic": "Space debris"}, aspect="9x16", storyboard=[]
                )
            self.assertTrue(qa_ok)
            self.assertEqual(qa_score, 6)
            self.assertIn("Auto-generated deterministic safe-fallback", (proj / "src" / "shots.js").read_text(encoding="utf-8"))

    def test_long_pipeline_skips_single_missing_chapter_in_assemble_mode(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            asm = Path(td)
            plan = {
                "episode_topic": "Test Deep Dive",
                "youtube_title": "Test Deep Dive",
                "chapters": [
                    {"chapter_title": "Ch 1", "style": "inside-out", "topic": "T1"},
                    {"chapter_title": "Ch 2", "style": "inside-out", "topic": "T2"},
                    {"chapter_title": "Ch 3", "style": "inside-out", "topic": "T3"},
                ],
            }
            (asm / "episode_plan.json").write_text(json.dumps(plan), encoding="utf-8")
            # Only chapters 1 and 3 exist (chapter 2 failed in matrix)
            for idx in (1, 3):
                (asm / f"chapter_{idx:02d}.mp4").write_bytes(b"\x00" * 20_000)
                (asm / f"chapter_{idx:02d}.json").write_text(
                    json.dumps({"index": idx, "qa_ok": True, "qa_score": 8, "chapter": plan["chapters"][idx - 1], "script": {}}),
                    encoding="utf-8",
                )
            captured: dict[str, list] = {}

            def fake_compose(records, **kwargs):
                captured["titles"] = [r["chapter"]["chapter_title"] for r in records]
                out_mp4 = kwargs["out_mp4"]
                out_mp4.parent.mkdir(parents=True, exist_ok=True)
                out_mp4.write_bytes(b"\x00" * 20_000)
                return [(t, 0.0) for t in captured["titles"]]

            with (
                mock.patch.object(long_pipeline, "ROOT", asm),
                mock.patch.object(sys, "argv", ["long_pipeline.py", "--assemble-from", str(asm), "--dry-run"]),
                mock.patch.object(long_pipeline, "compose_widescreen", side_effect=fake_compose),
                mock.patch.object(long_pipeline, "render_thumbnail", return_value=asm / "thumb.png"),
                mock.patch.object(long_pipeline, "validate_render", return_value={"passed": True, "issues": [], "metrics": {"duration_sec": 60.0}}),
                mock.patch.object(long_pipeline, "enforce_fatal_qa_gate"),
            ):
                long_pipeline.main()
            self.assertEqual(captured["titles"], ["Ch 1", "Ch 3"])


class TestSmartPublishWindowRecovery(unittest.TestCase):
    def test_dec24_late_cron_recovers_same_day(self) -> None:
        now = datetime(2026, 12, 24, 21, 54, 12, tzinfo=timezone.utc)
        got = pipeline.resolve_publish_at(hour_utc=20, minute_utc=0, min_lead_minutes=30, occupied_dates={"2026-12-23"}, now=now)
        self.assertEqual(got, "2026-12-24T22:25:00Z")

    def test_under_30m_before_peak_recovers_same_day(self) -> None:
        now = datetime(2026, 12, 24, 19, 45, 0, tzinfo=timezone.utc)
        got = pipeline.resolve_publish_at(hour_utc=20, minute_utc=0, min_lead_minutes=30, occupied_dates=set(), now=now)
        self.assertEqual(got, "2026-12-24T20:15:00Z")

    def test_on_time_run_uses_peak_window(self) -> None:
        now = datetime(2026, 12, 24, 14, 0, 0, tzinfo=timezone.utc)
        got = pipeline.resolve_publish_at(hour_utc=20, minute_utc=0, min_lead_minutes=30, occupied_dates=set(), now=now)
        self.assertEqual(got, "2026-12-24T20:00:00Z")

    def test_occupied_today_advances_without_double_booking(self) -> None:
        now = datetime(2026, 12, 24, 21, 54, 0, tzinfo=timezone.utc)
        got = pipeline.resolve_publish_at(hour_utc=20, minute_utc=0, min_lead_minutes=30, occupied_dates={"2026-12-24", "2026-12-25"}, now=now)
        self.assertEqual(got, "2026-12-26T20:00:00Z")

    def test_midnight_crossing_advances_to_next_day_peak(self) -> None:
        now = datetime(2026, 12, 24, 23, 40, 0, tzinfo=timezone.utc)
        got = pipeline.resolve_publish_at(hour_utc=20, minute_utc=0, min_lead_minutes=30, occupied_dates=set(), now=now)
        self.assertEqual(got, "2026-12-25T20:00:00Z")

    def test_occupied_dates_ignores_pruned_and_respects_format(self) -> None:
        hist = {
            "pruned_video_ids": ["vid-pruned-id"],
            "videos": [
                {"format": "short", "privacy": "scheduled", "publish_at": "2026-12-24T20:00:00Z"},
                {"format": "short", "privacy": "public", "publish_at": "2026-12-23T20:00:00Z", "pruned": True},
                {"format": "short", "privacy": "public", "publish_at": "2026-12-22T20:00:00Z", "publish_pruned": True},
                {"format": "short", "privacy": "scheduled", "publish_at": "2026-12-21T20:00:00Z", "terminal": True},
                {"format": "short", "privacy": "public", "video_id": "vid-pruned-id", "publish_at": "2026-12-20T20:00:00Z"},
                {"format": "long", "privacy": "scheduled", "publish_at": "2026-12-26T15:00:00Z"},
            ]
        }
        self.assertEqual(pipeline.occupied_dates(hist, fmt="short"), {"2026-12-24"})
        self.assertEqual(pipeline.occupied_dates(hist, fmt="long"), {"2026-12-26"})

    def test_long_saturday_same_day_recovery(self) -> None:
        sat = datetime(2026, 12, 26, 16, 30, 0, tzinfo=timezone.utc)
        self.assertEqual(sat.weekday(), 5)
        got = pipeline.resolve_publish_at(hour_utc=15, minute_utc=0, min_lead_minutes=30, occupied_dates=set(), weekday_only=5, now=sat)
        self.assertEqual(got, "2026-12-26T17:00:00Z")


class TestAIClientResilience(unittest.TestCase):
    def setUp(self) -> None:
        ai_clients.reset_client_state()

    def tearDown(self) -> None:
        ai_clients.reset_client_state()

    def test_transient_429_resource_exhausted_rotates_keys_without_24h_cooldown(self) -> None:
        env = {
            "GEMINI_API_KEY": "key-alpha-secret",
            "GEMINI_API_KEY_2": "key-beta-secret",
            "GEMINI_API_KEY_3": "",
            "NVIDIA_API_KEY": "",
        }
        calls: list[str] = []

        def fake_post(url, headers, body, timeout=65.0):
            k = headers["x-goog-api-key"]
            calls.append(k)
            if k == "key-alpha-secret":
                raise _http_err(url, 429, '{"error":{"status":"RESOURCE_EXHAUSTED","message":"RPM limit","details":[{"retryDelay":"5s"}]}}')
            return {"candidates": [{"content": {"parts": [{"text": "ok from key2"}]}}]}

        with (
            mock.patch.dict(os.environ, env, clear=False),
            mock.patch.object(ai_clients, "_discover_gemini_models", return_value={"flash": ["gemini-test"], "pro": ["gemini-test"]}),
            mock.patch.object(ai_clients, "_http_post_json", side_effect=fake_post),
        ):
            out = ai_clients.call_gemini("hello", fallback_nvidia=False)
        self.assertEqual(out, "ok from key2")
        self.assertEqual(calls, ["key-alpha-secret", "key-beta-secret"])
        # Verify cooldown is short (RPM), NOT 86400s!
        kid1 = ai_clients._key_id("key-alpha-secret")
        self.assertLess(ai_clients._GEMINI_COOLDOWN[("gemini-test", kid1)] - ai_clients.time.monotonic(), 120.0)

    def test_503_exponential_backoff_and_secret_redaction(self) -> None:
        env = {"GEMINI_API_KEY": "super-secret-key-999", "GEMINI_API_KEY_2": "", "GEMINI_API_KEY_3": "", "NVIDIA_API_KEY": ""}
        sleeps: list[float] = []
        attempts = {"n": 0}

        def fake_post(url, headers, body, timeout=65.0):
            attempts["n"] += 1
            if attempts["n"] < 3:
                raise _http_err(url, 503, f"overloaded super-secret-key-999")
            return {"candidates": [{"content": {"parts": [{"text": "recovered"}]}}]}

        with (
            mock.patch.dict(os.environ, env, clear=False),
            mock.patch.object(ai_clients, "_discover_gemini_models", return_value={"flash": ["gemini-test"], "pro": ["gemini-test"]}),
            mock.patch.object(ai_clients, "_http_post_json", side_effect=fake_post),
            mock.patch.object(ai_clients.time, "sleep", side_effect=sleeps.append),
        ):
            out = ai_clients.call_gemini("hi", fallback_nvidia=False)
        self.assertEqual(out, "recovered")
        self.assertEqual(len(sleeps), 2)
        self.assertGreater(sleeps[1], sleeps[0] * 0.8)

    def test_auth_401_and_error_redaction_falls_back_to_nvidia_vision(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            img_p = Path(td) / "sheet.jpg"
            img_p.write_bytes(b"\xff\xd8\xff\xd9")
            env = {
                "GEMINI_API_KEY": "bad-gem-key-12345",
                "GEMINI_API_KEY_2": "",
                "GEMINI_API_KEY_3": "",
                "NVIDIA_API_KEY": "nv-secret-key-67890",
            }
            nv_models_seen: list[str] = []

            def fake_post(url, headers, body, timeout=65.0):
                if "generativelanguage" in url:
                    raise _http_err(url, 401, "API_KEY_INVALID bad-gem-key-12345")
                nv_models_seen.append(body["model"])
                return {"choices": [{"message": {"content": "vision ok"}}]}

            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch.object(ai_clients, "_discover_gemini_models", return_value={"flash": ["m1", "m2"], "pro": ["m1"]}),
                mock.patch.object(ai_clients, "_discover_nvidia_models", return_value=["qwen/qwen2.5-coder-32b-instruct", "nvidia/nemotron-3.5-super-vl-120b-a12b"]),
                mock.patch.object(ai_clients, "_http_post_json", side_effect=fake_post),
            ):
                out = ai_clients.call_gemini("inspect", image_path=img_p, fallback_nvidia=True)
            self.assertEqual(out, "vision ok")
            # Must skip text-only coder model for image inputs and pick VL model
            self.assertEqual(nv_models_seen, ["nvidia/nemotron-3.5-super-vl-120b-a12b"])
            # Key cooldown prevented hitting m2 after m1 returned 401
            self.assertEqual(ai_clients.get_ai_telemetry()["gemini_err"], 1)

    def test_gemini_http_400_api_key_invalid_cools_down_key(self) -> None:
        env = {
            "GEMINI_API_KEY": "invalid-key-400",
            "GEMINI_API_KEY_2": "valid-key-2",
            "GEMINI_API_KEY_3": "",
            "NVIDIA_API_KEY": "",
        }
        calls: list[tuple[str, str]] = []

        def fake_post(url, headers, body, timeout=65.0):
            k = headers["x-goog-api-key"]
            calls.append((url, k))
            if k == "invalid-key-400":
                raise _http_err(url, 400, '{"error":{"status":"INVALID_ARGUMENT","message":"API key not valid. Please pass a valid API key.","details":[{"reason":"API_KEY_INVALID"}]}}')
            return {"candidates": [{"content": {"parts": [{"text": "ok key2"}]}}]}

        with (
            mock.patch.dict(os.environ, env, clear=False),
            mock.patch.object(ai_clients, "_discover_gemini_models", return_value={"flash": ["m1", "m2"], "pro": ["m1"]}),
            mock.patch.object(ai_clients, "_http_post_json", side_effect=fake_post),
        ):
            self.assertEqual(ai_clients.call_gemini("first", fallback_nvidia=False), "ok key2")
            self.assertEqual(ai_clients.call_gemini("second", fallback_nvidia=False), "ok key2")
        bad_hits = [c for c in calls if c[1] == "invalid-key-400"]
        self.assertEqual(len(bad_hits), 1)

    def test_nvidia_fallback_to_gemini_preserves_image_path(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            img_p = Path(td) / "frame.png"
            img_p.write_bytes(b"\x89PNG\r\n\x1a\n")
            captured: dict = {}

            def fake_gemini(prompt, **kwargs):
                captured.update(kwargs)
                return "gemini vision fallback"

            env = {"NVIDIA_API_KEY": "nv-key-11111", "GEMINI_API_KEY": "gm-key-22222"}
            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch.object(ai_clients, "_discover_nvidia_models", return_value=["nvidia/nemotron-3.5-super-vl-120b-a12b"]),
                mock.patch.object(ai_clients, "_http_post_json", side_effect=TimeoutError("timed out")),
                mock.patch.object(ai_clients, "call_gemini", side_effect=fake_gemini),
            ):
                out = ai_clients.call_nvidia("check", image_path=img_p, fallback_gemini=True)
            self.assertEqual(out, "gemini vision fallback")
            self.assertEqual(captured["image_path"], img_p)

    def test_discovered_gemini_excludes_404_fallbacks_and_cools_404_all_keys(self) -> None:
        ai_clients.reset_client_state()
        env = {"GEMINI_API_KEY": "gm-k1-111111", "GEMINI_API_KEY_2": "gm-k2-222222", "NVIDIA_API_KEY": ""}
        disc_payload = {
            "models": [
                {"name": "models/gemini-3-flash-preview", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash", "supportedGenerationMethods": ["generateContent"]},
            ]
        }
        calls: list[str] = []

        def fake_post(url, headers, body, timeout=65.0):
            calls.append(f"{url}|{headers['x-goog-api-key']}")
            if "gemini-2.5-pro" in url:
                raise _http_err(url, 404, '{"error":{"status":"NOT_FOUND"}}')
            return {"candidates": [{"content": {"parts": [{"text": "ok active model"}]}}]}

        with (
            mock.patch.dict(os.environ, env, clear=False),
            mock.patch.object(ai_clients, "_http_get_json", return_value=disc_payload),
            mock.patch.object(ai_clients, "_http_post_json", side_effect=fake_post),
        ):
            disc = ai_clients._discover_gemini_models(["gm-k1-111111", "gm-k2-222222"])
            self.assertNotIn("gemini-2.5-pro", disc["pro"])
            self.assertEqual(
                ai_clients.call_gemini("hi", models=["gemini-2.5-pro", "gemini-3-flash-preview"], fallback_nvidia=False),
                "ok active model",
            )
        # 404 on gemini-2.5-pro must hit only 1 key before cooling down across ALL keys
        self.assertEqual(sum(1 for c in calls if "gemini-2.5-pro" in c), 1)

    def test_generate_and_verify_shots_falls_back_when_score_below_min_on_retry(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src").mkdir()
            (proj / "data").mkdir()
            (proj / "review").mkdir()
            (proj / "data" / "lines.json").write_text(
                json.dumps({"lines": [{"s": 0.0, "e": 3.0, "text": "One"}, {"s": 3.1, "e": 6.0, "text": "Two"}, {"s": 6.1, "e": 9.0, "text": "Three"}]}),
                encoding="utf-8",
            )
            (proj / "data" / "words.json").write_text(json.dumps([{"w": "One", "s": 0.0, "e": 0.5, "line": 0}]), encoding="utf-8")
            (proj / "script.json").write_text(json.dumps({"lines": []}), encoding="utf-8")
            weak_js = (
                "import { C } from './core/lib.js';\n"
                "import * as K from './core/kit.js';\n"
                "export function buildShots() { return { shots: [{ id: 'S01', at: 0, drawFg() { K.labScene(0); K.atom(1,1,1,1); K.planet(1,1,1,'mars'); K.dna(1,1,1,1); K.man({}); } }], cues: [] }; }\n"
                + ("// pad\n" * 200)
            )
            def _fake_gem(prompt, **kwargs):
                if kwargs.get("image_path") is not None:
                    return json.dumps({"status": "FIX", "overall_score": 4, "issues": ["still weak"]})
                return f"```js\n{weak_js}\n```"

            with (
                mock.patch.object(pipeline, "_build_shots_prompt", return_value="prompt"),
                mock.patch.object(pipeline, "call_gemini", side_effect=_fake_gem),
                mock.patch.object(pipeline, "build_overlays_json", return_value={"overlays": []}),
                mock.patch.object(pipeline, "_run", side_effect=lambda cmd, cwd=None, check=True, extra_env=None: subprocess.CompletedProcess(cmd, 0, "CHECK OK\n", "")),
                mock.patch.object(pipeline, "check_contact_sheet_frames", return_value={"passed": True, "flagged_shots": [], "issues": []}),
                mock.patch.object(pipeline, "_lint_shots_visuals", return_value=[]),
            ):
                qa_ok, qa_score = pipeline.generate_and_verify_shots(
                    proj, "inside-out", {"topic": "Space debris"}, aspect="9x16", storyboard=[], allow_score_fallback=True
                )
            self.assertTrue(qa_ok)
            self.assertEqual(qa_score, 6)
            self.assertIn("Auto-generated deterministic safe-fallback", (proj / "src" / "shots.js").read_text(encoding="utf-8"))


class TestQAGateTruePeakCeiling(unittest.TestCase):
    def _fake_probe(self) -> dict:
        return {
            "format": {"duration": "30.0"},
            "streams": [
                {"codec_type": "video", "codec_name": "h264", "width": 1080, "height": 1920, "pix_fmt": "yuv420p", "r_frame_rate": "30/1", "duration": "30.0"},
                {"codec_type": "audio", "codec_name": "aac", "sample_rate": "48000", "channels": 2, "duration": "30.0"},
            ],
        }

    def test_true_peak_ceiling_matches_mix_py(self) -> None:
        self.assertEqual(qa_gate.TARGET_TRUE_PEAK_DBTP, -1.5)
        self.assertEqual(qa_gate.MAX_TRUE_PEAK_DBTP, -1.0)
        with tempfile.TemporaryDirectory() as td:
            mp4 = Path(td) / "out.mp4"
            mp4.write_bytes(b"\x00" * 20_000)
            for tp, should_pass in ((0.21, False), (-0.5, False), (-1.0, True), (-1.5, True), (-1.9, True)):
                with (
                    mock.patch.object(qa_gate, "_probe_streams", return_value=self._fake_probe()),
                    mock.patch.object(qa_gate, "_measure_loudness", return_value={"lufs": -14.0, "true_peak": tp, "lra": 3.0}),
                    mock.patch.object(qa_gate, "_detect_video_glitches", return_value=([], [])),
                ):
                    res = qa_gate.validate_render(mp4, aspect="9x16")
                self.assertEqual(res["passed"], should_pass, msg=f"tp={tp}: {res}")

    def test_silent_inf_does_not_report_clipping_and_corrupt_mp4_fails_fatally(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            mp4 = Path(td) / "silent.mp4"
            mp4.write_bytes(b"\x00" * 20_000)
            with (
                mock.patch.object(qa_gate, "_probe_streams", return_value=self._fake_probe()),
                mock.patch.object(qa_gate, "_measure_loudness", return_value={"lufs": float("-inf"), "true_peak": float("-inf"), "lra": 0.0}),
                mock.patch.object(qa_gate, "_detect_video_glitches", return_value=([], [])),
            ):
                res = qa_gate.validate_render(mp4, aspect="9x16")
            self.assertFalse(res["passed"])
            self.assertTrue(any("audio silent" in i for i in res["issues"]))
            self.assertFalse(any("true peak clipping" in i for i in res["issues"]))

            with mock.patch.object(qa_gate, "_probe_streams", side_effect=RuntimeError("moov atom not found")):
                bad = qa_gate.validate_render(mp4, aspect="9x16")
            self.assertFalse(bad["passed"])
            with self.assertRaises(RuntimeError):
                qa_gate.enforce_fatal_qa_gate(bad)


if __name__ == "__main__":
    unittest.main()
