"""Unit & integration tests for The Tony Lab V6 Real 3D PBR & REA-Video upgrades."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import long_pipeline
import pipeline
import prop_bank_manager
import reference_analyzer
import storyboard_qa


class TestReaVideoAnalyzer(unittest.TestCase):
    def test_analyze_visual_frames_and_videomd_bundle(self) -> None:
        rng = np.random.default_rng(7)
        frames = []
        for idx in range(4):
            img = np.zeros((180, 320, 3), dtype=np.uint8)
            img[:, :, 0] = 18
            img[:, :, 1] = 28
            img[:, :, 2] = 44
            # Moving illuminated studio subject + subtle grain to mimic 3D PBR camera motion
            x0 = 60 + idx * 18
            img[45:135, x0 : x0 + 70] = [235, 195, 110]
            img[65:110, x0 + 15 : x0 + 55] = [255, 250, 240]
            noise = rng.integers(0, 6, size=img.shape, dtype=np.uint8)
            frames.append(np.clip(img.astype(np.int16) + noise, 0, 255).astype(np.uint8))

        vis = reference_analyzer.analyze_visual_frames(frames)
        self.assertIsInstance(vis, dict)
        self.assertIn("lighting", vis)
        self.assertIn("camera_motion", vis)
        self.assertIn("color_grade", vis)
        self.assertIn("deep_dive_look_preset", vis)
        self.assertGreater(len(vis["color_grade"]["swatches"]), 0)

        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td) / "videomd_bundle"
            brief = {
                "source": "sample_rea.mp4",
                "media": {"duration_sec": 12.5, "width": 1920, "height": 1080, "fps": 30},
                "visual": vis,
                "pacing": {"cut_count": 3, "cuts_per_10s": 2.4, "pace_band": "dynamic"},
                "audio": {"lufs": -14.1, "true_peak_dbtp": -1.5, "silence_ratio": 0.0},
            }
            md_path = reference_analyzer.write_videomd_bundle(brief, None, out_dir)
            self.assertTrue(md_path.exists(), msg="Expected VIDEO.md to be created")
            txt = md_path.read_text(encoding="utf-8")
            self.assertIn("sample_rea", txt)


class TestV6ThreeJSQAAndFallback(unittest.TestCase):
    def test_lint_shots_code_catches_missing_render_and_accepts_3d(self) -> None:
        bad_3d = """
        import * as Props3D from './core/props3d.js';
        import * as SETS from './core/sets.js';
        export function buildShots(E) {
          return { shots: [{ id: 'S01', at: 0, draw() { /* forgot E.render */ } }], cues: [] };
        }
        """
        res_bad = storyboard_qa.lint_shots_code(bad_3d, n_lines=4)
        self.assertTrue(any("E.render" in e for e in res_bad["errors"]), msg=str(res_bad))

        good_3d = """
        import * as Props3D from './core/props3d.js';
        import * as K2D from './core/look2d.js';
        export function buildShots(E) {
          const st = Props3D.studioPlinth(E, {});
          return {
            shots: [{ id: 'S01', at: 0, draw(lt, d, t, blit) { E.render(st.scene, null, { t }); blit(); K2D.pill('OK', 540, 152); } }],
            cues: [],
          };
        }
        """
        res_good = storyboard_qa.lint_shots_code(good_3d, n_lines=4)
        self.assertEqual(res_good["errors"], [], msg=str(res_good))

    def test_lint_storyboard_accepts_3d_rig_assets(self) -> None:
        board = [
            {
                "lines": [0, 1],
                "literal_visual": "Diagnostic studio plinth lit with cyan overhead beam rotating around crystal core.",
                "environment": "studioPlinth",
                "focal_layout": "Pedestal Hero",
                "motion": "orbital camera push-in with rising particle field",
                "sprites_or_assets": ["Props3D.scannerRig", "FX3D.wavePulses"],
                "header_pill": "SCANNER BEAM",
            },
            {
                "lines": [2, 3],
                "literal_visual": "Monochrome dark diorama featuring amber cutaway jet turbine spinning blades.",
                "environment": "monochromeDiorama",
                "focal_layout": "Turbine Cutaway",
                "motion": "smooth sweep across rotor and glowing exhaust cone",
                "sprites_or_assets": ["Props3D.turbineCutaway"],
                "header_pill": "TURBINE CORE",
            },
        ]
        res = storyboard_qa.lint_storyboard(board, topic="How jet turbines compress air", expected_lines=4)
        self.assertEqual(res["verdict"], "strong", msg=str(res))

    def test_deep_dive_fallback_shots_js_passes_all_validators(self) -> None:
        for topic, aspect in (
            ("How black holes trap light", "9x16"),
            ("How jet turbines compress air", "16x9"),
            ("Why your heart slows underwater", "9x16"),
        ):
            with tempfile.TemporaryDirectory() as td:
                proj = Path(td)
                (proj / "src").mkdir()
                (proj / "data").mkdir()
                lines = [{"s": i * 3.0, "e": i * 3.0 + 2.8, "text": f"Beat {i} explains {topic}"} for i in range(6)]
                (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
                (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")
                code = pipeline.generate_safe_fallback_deep_dive_shots_js(proj, {"topic": topic}, aspect=aspect)
                shots_p = proj / "src" / "shots.js"
                shots_p.write_text(code, encoding="utf-8")

                syn = subprocess.run(["node", "--check", str(shots_p)], capture_output=True, text=True, check=False)
                self.assertEqual(syn.returncode, 0, msg=f"{topic}/{aspect}: {syn.stderr}")
                self.assertTrue(pipeline._shots_has_visuals(code), msg=f"{topic}/{aspect}: failed _shots_has_visuals")
                self.assertEqual(pipeline._lint_shots_visuals(code, aspect=aspect), [], msg=f"{topic}/{aspect} warns")
                lint = storyboard_qa.lint_shots_code(code, n_lines=6)
                self.assertEqual(lint["errors"], [], msg=f"{topic}/{aspect}: {lint}")
                if "heart" in topic:
                    self.assertIn("_IS_ANATOMY = true", code)
                else:
                    self.assertIn("_IS_ANATOMY = false", code)

    def test_pipeline_style_routing_and_3d_prompt_builder(self) -> None:
        self.assertEqual(pipeline.DEFAULT_STYLE, "deep-dive")
        self.assertIn("deep-dive", pipeline.ALLOWED_STYLES)
        self.assertIn("inside-out", pipeline.ALLOWED_STYLES)
        with (
            mock.patch.object(pipeline, "_fetch_live_science_trends", return_value=[]),
            mock.patch.object(pipeline, "call_gemini", side_effect=RuntimeError("offline")),
            mock.patch.object(pipeline, "call_nvidia", side_effect=RuntimeError("offline")),
        ):
            picked_dd = pipeline.discover_topic({"videos": []}, "deep-dive")
            picked_io = pipeline.discover_topic({"videos": []}, "inside-out")
        self.assertEqual(picked_dd["style"], "deep-dive")
        self.assertEqual(picked_io["style"], "inside-out")

        dd_example = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example"
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src" / "core").mkdir(parents=True)
            (proj / "data").mkdir(parents=True)
            (proj / "src" / "core" / "lib.js").write_text(
                (dd_example / "src" / "core" / "lib.js").read_text(encoding="utf-8"),
                encoding="utf-8",
            )
            (proj / "script.json").write_text(json.dumps({"lines": [{"text": "One test sentence.", "caps": "*ONE"}]}), encoding="utf-8")
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": [{"s": 0.0, "e": 2.0, "text": "One test sentence."}]}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([{"w": "One", "s": 0.0, "e": 0.4, "line": 0}]), encoding="utf-8")
            p3d = pipeline._build_shots_prompt(proj, "deep-dive", [], aspect="9x16")
            self.assertIn("buildShots(E)", p3d)
            self.assertIn("Props3D", p3d)
            self.assertIn("FX3D", p3d)
            self.assertIn("E.render", p3d)

    def test_deep_dive_js_syntax_and_prop_bank_3d_pool(self) -> None:
        dd_dir = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example"
        js_files = [*sorted((dd_dir / "src" / "core").glob("*.js")), dd_dir / "src" / "main.js", dd_dir / "src" / "shots.js", dd_dir / "tools" / "capture.mjs"]
        for js in js_files:
            res = subprocess.run(["node", "--check", str(js)], capture_output=True, text=True, check=False)
            self.assertEqual(res.returncode, 0, msg=f"{js}: {res.stderr}")
        self.assertGreaterEqual(len(prop_bank_manager.CURATED_GAP_POOL), 12)
        self.assertEqual(long_pipeline._build_fallback_long_episode([], 2)["chapters"][0]["style"], "deep-dive")


if __name__ == "__main__":
    unittest.main()
