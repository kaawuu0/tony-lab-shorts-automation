"""Unit & integration tests for The Tony Lab V6 Real 3D PBR & REA-Video upgrades."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image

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

    def test_storyboard_qa_palette_aliases_include_deep_dive_lib_keys(self) -> None:
        expected = {
            "orange", "gold", "amber", "blue", "ice", "green", "teal",
            "purple", "gray", "grey", "black", "sky", "floor", "leaf", "pot", "watch",
        }
        self.assertTrue(expected.issubset(storyboard_qa.DEFAULT_PALETTE_KEYS))

    def test_storyboard_qa_3d_blit_and_k_guards(self) -> None:
        missing_blit = """
        import * as Props3D from './core/props3d.js';
        export function buildShots(E) {
          const st = Props3D.studioPlinth(E, {});
          return {
            shots: [{ id: 'S01', at: 0, draw(lt, d, t, blit) { E.render(st.scene, null, { t }); /* blit() forgotten */ } }],
            cues: [],
          };
        }
        """
        res_no_blit = storyboard_qa.lint_shots_code(missing_blit, n_lines=4)
        self.assertTrue(any("blit()" in e for e in res_no_blit["errors"]), msg=str(res_no_blit))

        accidental_k = """
        import * as Props3D from './core/props3d.js';
        import * as K2D from './core/look2d.js';
        export function buildShots(E) {
          const st = Props3D.studioPlinth(E, {});
          return {
            shots: [{
              id: 'S01',
              at: 0,
              draw(lt, d, t, blit) {
                E.render(st.scene, null, { t });
                blit();
                K2D.pill('OK', 540, 152);
                K.planet(540, 500, 120, 'mars');
                K.man({ x: 540, y: 900 });
              },
            }],
            cues: [],
          };
        }
        """
        res_k = storyboard_qa.lint_shots_code(accidental_k, n_lines=4)
        joined = " | ".join(res_k["errors"])
        self.assertIn("K.planet", joined)
        self.assertIn("K.man", joined)
        self.assertNotIn("K2D.", joined)
        k2d_only = accidental_k.replace("K.planet(540, 500, 120, 'mars');", "").replace("K.man({ x: 540, y: 900 });", "")
        self.assertEqual(storyboard_qa.lint_shots_code(k2d_only, n_lines=4)["errors"], [])

    def test_storyboard_qa_3d_domain_compliance_xraystage_and_vessel(self) -> None:
        for env in ("xrayStage", "SETS.xrayStage", "vessel", "SETS.vessel"):
            board = [{
                "line": 0,
                "literal_visual": "Glowing diagnostic chamber framing drifting metallic debris.",
                "environment": env,
                "focal_layout": "Center Hero",
                "tony": "full",
                "organ": "none",
                "sprites_or_assets": ["Props3D.scannerRig"],
                "motion": "slow orbital camera push-in around target",
                "header_pill": "ORBITAL TEST",
            }]
            res = storyboard_qa.lint_storyboard(board, topic="How black holes warp space")
            self.assertGreater(res["dimensions"]["domain_compliance"], 0.0, msg=f"{env}: {res}")
            self.assertTrue(any("anatomy/X-ray" in v for v in res["violations"]), msg=f"{env}: {res}")

            res_anat = storyboard_qa.lint_storyboard(board, topic="Why your heart slows underwater")
            self.assertEqual(res_anat["dimensions"]["domain_compliance"], 0.0, msg=f"{env}: {res_anat}")

    def test_contact_sheet_3d_tony_only_and_dark_tony_lab_frames(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sheet_p = Path(td) / "all.jpg"
            # 2x2 grid @ 16:9 (tile=640x360, pad=6)
            w, h, pad = 640 * 2 + 6, 360 * 2 + 6, 6
            canvas = np.zeros((h, w, 3), dtype=np.uint8)

            # S01: Dark Tony Lab #0B1422 studio frame with glowing cyan/gold grid & hero silhouette (should PASS)
            t1 = np.full((360, 640, 3), (11, 20, 34), dtype=np.uint8)
            t1[::24, :, :] = (40, 145, 175)
            t1[:, ::32, :] = (40, 145, 175)
            t1[90:270, 110:210] = (195, 145, 108)
            t1[110:250, 360:540] = (79, 209, 232)
            t1[145:215, 405:495] = (255, 212, 59)
            canvas[0:360, 0:640] = t1

            # S02: Heavily vignetted dark studio (>92% near-black) WITH crisp glowing wireframe detail (should NOT false-flag)
            t2 = np.full((360, 640, 3), (6, 9, 14), dtype=np.uint8)
            t2[80:280:8, 120:520] = (79, 209, 232)
            t2[80:280, 120:520:10] = (255, 212, 59)
            canvas[0:360, 646:1286] = t2

            # S03: True blank/black frame (should FLAG blank/black)
            canvas[366:726, 0:640] = 3

            # S04: Bright detailed textured frame to isolate 3D Tony-only code check
            rng = np.random.default_rng(19)
            canvas[366:726, 646:1286] = rng.integers(35, 235, size=(360, 640, 3), dtype=np.uint8)

            Image.fromarray(canvas).save(sheet_p, format="JPEG", quality=95)

            shots_code = """
            { id: 'S01', draw() { const t = createTony({}); const bh = Props3D.blackHoleCore(); E.render(s, c); blit(); } }
            { id: 'S02', draw() { const h = new Human({}); const st = SETS.spaceStage(E); E.render(st.scene, c); blit(); } }
            { id: 'S03', draw() { const h = new Tony({}); const g = dnaHelix(); E.render(s, c); blit(); } }
            { id: 'S04', draw() { const st = SETS.tonyLab(E); const t = createTony({}); E.render(st.scene, c); blit(); } }
            """
            res = storyboard_qa.check_contact_sheet_frames(sheet_p, 4, aspect="16x9", shots_code=shots_code)
            self.assertFalse(res["passed"])
            self.assertNotIn("S01", res["flagged_shots"], msg=str(res))
            self.assertNotIn("S02", res["flagged_shots"], msg=str(res))
            self.assertIn("S03", res["flagged_shots"], msg=str(res))
            self.assertIn("S04", res["flagged_shots"], msg=str(res))
            joined = " | ".join(res["issues"])
            self.assertIn("S03: blank/black", joined)
            self.assertIn("S04: 3D Tony-only", joined)

    def test_deep_dive_tony_rig_and_timing_exports(self) -> None:
        core_dir = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core"
        timing_js = core_dir / "timing.js"
        human_js = core_dir / "human.js"
        timing_src = timing_js.read_text(encoding="utf-8")
        human_src = human_js.read_text(encoding="utf-8")

        for fn in ("isSpeakingAt", "mouthShapeAt"):
            self.assertRegex(timing_src, rf"export\s+(?:const|function)\s+{fn}\b")
        for sym in ("createTony", "Tony", "TONY_PALETTE"):
            self.assertRegex(human_src, rf"export\s+(?:const|function|class)\s+{sym}\b")

        for js in (timing_js, human_js):
            syn = subprocess.run(["node", "--check", str(js)], capture_output=True, text=True, check=False)
            self.assertEqual(syn.returncode, 0, msg=f"{js}: {syn.stderr}")

    def test_deep_dive_sets_and_hero_props_exports(self) -> None:
        core_dir = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core"
        sets_js = core_dir / "sets.js"
        props_js = core_dir / "props3d.js"
        sets_src = sets_js.read_text(encoding="utf-8")
        props_src = props_js.read_text(encoding="utf-8")

        for fn in ("tonyLab", "spaceStage", "physicsLab", "oceanAbyss"):
            self.assertRegex(sets_src, rf"export\s+(?:const|function)\s+{fn}\b")
        for fn in ("dnaHelix", "blackHoleCore", "lightningArc"):
            self.assertRegex(props_src, rf"export\s+(?:const|function)\s+{fn}\b")

        for js in (sets_js, props_js):
            syn = subprocess.run(["node", "--check", str(js)], capture_output=True, text=True, check=False)
            self.assertEqual(syn.returncode, 0, msg=f"{js}: {syn.stderr}")

    def test_branding_profile_and_3d_character_sheet_match_default_style(self) -> None:
        profile_path = ROOT / "branding" / "channel_profile.json"
        sheet_3d_path = ROOT / "branding" / "character_sheet_3d.png"
        self.assertTrue(profile_path.exists(), msg="Missing branding/channel_profile.json")
        self.assertTrue(sheet_3d_path.exists(), msg="Missing branding/character_sheet_3d.png")
        profile = json.loads(profile_path.read_text(encoding="utf-8"))
        self.assertEqual(pipeline.DEFAULT_STYLE, "deep-dive")
        self.assertEqual(profile.get("primary_style"), pipeline.DEFAULT_STYLE)
        self.assertEqual(
            (profile.get("character_identity") or {}).get("character_sheet"),
            "branding/character_sheet_3d.png",
        )

    def test_autofix_deep_dive_ignores_object_keys_and_nonexistent_lib_exports(self) -> None:
        dd_lib = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "lib.js"
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src" / "core").mkdir(parents=True)
            (proj / "data").mkdir(parents=True)
            (proj / "src" / "core" / "lib.js").write_text(dd_lib.read_text(encoding="utf-8"), encoding="utf-8")
            lines = [{"s": i * 3.0, "e": i * 3.0 + 2.8, "text": f"Line {i} about Project Orion atomic propulsion"} for i in range(6)]
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")

            # Fallback code uses `vignette: 0.20` inside E.render(...) — _autofix must NOT import `vignette` from lib.js
            fb_code = pipeline.generate_safe_fallback_deep_dive_shots_js(
                proj,
                {"topic": "Project Orion's Atomic Propulsion"},
                aspect="9x16",
            )
            shots_p = proj / "src" / "shots.js"
            shots_p.write_text(fb_code, encoding="utf-8")
            pipeline._autofix_shots_js(proj, "Project Orion's Atomic Propulsion")
            fixed = shots_p.read_text(encoding="utf-8")
            imp_header = fixed.split("from './core/lib.js'")[0]
            self.assertNotIn("vignette", imp_header)
            for req in ("C", "IS_WIDE", "SAFE", "clamp", "seg"):
                self.assertIn(req, imp_header)

            # Even if bad imports from ./core/lib.js are already present, _autofix strips missing exports
            bad_code = fb_code.replace(
                "import { C, IS_WIDE, SAFE, clamp, seg } from './core/lib.js';",
                "import { C, IS_WIDE, SAFE, clamp, seg, vignette } from './core/lib.js';",
            )
            shots_p.write_text(bad_code, encoding="utf-8")
            pipeline._autofix_shots_js(proj, "Project Orion's Atomic Propulsion")
            cleaned = shots_p.read_text(encoding="utf-8")
            cleaned_header = cleaned.split("from './core/lib.js'")[0]
            self.assertNotIn("vignette", cleaned_header)
            for req in ("C", "IS_WIDE", "SAFE", "clamp", "seg"):
                self.assertIn(req, cleaned_header)

    def test_overlays_clear_tony_face_and_selective_fallback_stages(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "data").mkdir(parents=True)
            lines = [
                {"s": 0.0, "e": 3.0, "text": "Why does Project Orion use nuclear bombs?"},
                {"s": 3.1, "e": 6.0, "text": "It is not ordinary rocket fuel."},
                {"s": 6.1, "e": 9.0, "text": "Shockwaves hit the pusher plate."},
            ]
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([
                {"w": "orion", "s": 0.5, "e": 1.0, "line": 0},
                {"w": "not", "s": 3.5, "e": 3.8, "line": 1},
                {"w": "plate", "s": 7.0, "e": 7.5, "line": 2},
            ]), encoding="utf-8")
            sb = [
                {
                    "id": "S01",
                    "lines": [0, 0],
                    "overlays": [{"type": "question", "line": 0, "word": "orion", "placement": "top"}],
                }
            ]
            doc = pipeline.build_overlays_json(proj, sb, aspect="9x16")
            q_ovs = [o for o in doc["overlays"] if o["type"] == "question"]
            self.assertTrue(q_ovs)
            # Must clear centered Tony head (x near 540, y near 310..500)
            self.assertGreaterEqual(q_ovs[0]["x"], 760)

            fb_space = pipeline.generate_safe_fallback_deep_dive_shots_js(
                proj, {"topic": "Project Orion Space Craft"}, aspect="9x16"
            )
            self.assertIn("stSpace", fb_space)
            self.assertNotIn("SETS.xrayStage(E)", fb_space)
            self.assertNotIn("SETS.vessel(E)", fb_space)

    def test_capture_and_workflow_force_nodof_on_cpu_gl(self) -> None:
        dd_cap = (ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "tools" / "capture.mjs").read_text(encoding="utf-8")
        self.assertIn("--write-cues", dd_cap)
        self.assertIn("nodof=1", dd_cap)
        for wf in ("weekly-shorts.yml", "weekly-long.yml"):
            txt = (ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8")
            self.assertIn("nodof=1", txt)

    def test_qa_gate_accepts_24fps_and_30fps_and_rejects_low_fps(self) -> None:
        import qa_gate
        from unittest import mock

        with tempfile.TemporaryDirectory() as td:
            mp4 = Path(td) / "sample.mp4"
            mp4.write_bytes(b"\x00" * 20_000)

            for rate, expect_ok in (("24/1", True), ("30/1", True), ("24000/1001", True), ("12/1", False)):
                probe_doc = {
                    "format": {"duration": "30.0"},
                    "streams": [
                        {"codec_type": "video", "codec_name": "h264", "width": 1080, "height": 1920, "pix_fmt": "yuv420p", "r_frame_rate": rate, "duration": "30.0"},
                        {"codec_type": "audio", "sample_rate": "48000", "channels": 2, "duration": "30.0"},
                    ],
                }
                with (
                    mock.patch.object(qa_gate, "_probe_streams", return_value=probe_doc),
                    mock.patch.object(qa_gate, "_measure_loudness", return_value={"lufs": -14.1, "true_peak": -1.8, "lra": 1.3}),
                    mock.patch.object(qa_gate, "_detect_video_glitches", return_value=([], [])),
                ):
                    res = qa_gate.validate_render(mp4, aspect="9x16")
                self.assertEqual(res["passed"], expect_ok, msg=f"rate={rate}: {res}")

    def test_zack_d_3d_rigs_acting_cam_sweep_and_no_billboards(self) -> None:
        dd_core = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core"
        props_src = (dd_core / "props3d.js").read_text(encoding="utf-8")
        for fn in ("aerospaceCraft", "shockwaveBlast", "brainNeuralRig", "submarineRig", "cutawayChamber"):
            self.assertRegex(props_src, rf"export\s+function\s+{fn}\b")
        eng_src = (dd_core / "engine.js").read_text(encoding="utf-8")
        self.assertRegex(eng_src, r"export\s+function\s+camSweep\b")
        l2d_src = (dd_core / "look2d.js").read_text(encoding="utf-8")
        self.assertRegex(l2d_src, r"export\s+function\s+callout3d\b")
        self.assertIn("drawX = clamp(", l2d_src)
        hum_src = (dd_core / "human.js").read_text(encoding="utf-8")
        for preset in ("demonstrate", "brace", "recoil", "float", "inspect"):
            self.assertIn(f"'{preset}'", hum_src)
        self.assertIn("actBlend(", hum_src)

        # Functional Node test constructing aerospace, shockwave, cutaway, submarine & camSweep cleanly
        node_test = """
        import { registerHooks } from 'node:module';
        import path from 'node:path';
        import { pathToFileURL } from 'node:url';
        const root = process.cwd();
        registerHooks({
          resolve(specifier, context, next) {
            if (specifier === 'three') return next(pathToFileURL(path.join(root, 'vendor/three.module.js')).href, context);
            if (specifier.startsWith('three/addons/')) {
              return next(pathToFileURL(path.join(root, 'vendor/addons', specifier.slice('three/addons/'.length))).href, context);
            }
            return next(specifier, context);
          },
        });
        const dummyCtx = {
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData() {}, createLinearGradient: () => ({ addColorStop() {} }),
          fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {},
          quadraticCurveTo() {}, bezierCurveTo() {}, fill() {}, stroke() {}, save() {}, restore() {},
        };
        globalThis.document = { createElement: () => ({ width: 256, height: 256, getContext: () => dummyCtx }) };
        const { aerospaceCraft, shockwaveBlast, cutawayChamber, submarineRig, studioPlinth, monochromeDiorama } = await import('./src/core/props3d.js');
        const { camera, camSweep } = await import('./src/core/engine.js');
        const K2D = await import('./src/core/look2d.js');
        const c = camera(30);
        c.updateMatrixWorld();
        camSweep(c, [0.4, 1.5, 2.5], [0.1, 1.3, 2.1], [0, 1.2, 0], [0, 1.2, 0], 0.5, { shakeAmp: 0.01, t: 1.2 });
        if (!Number.isFinite(c.position.x)) throw new Error('bad cam');
        K2D.callout3d(c, [0, 1.2, 0], 'TEST NODE');
        const mockE = { envMap: null, setEnvMood: () => null };
        studioPlinth(mockE).update(1.2);
        monochromeDiorama(mockE).update(1.2);
        for (const k of ['satellite', 'capsule', 'aircraft', 'rocket']) {
          const r = aerospaceCraft(k);
          r.update(1.2, 0.7);
          if (!r.group) throw new Error('missing group ' + k);
        }
        shockwaveBlast().update(1.2, 0.5);
        cutawayChamber().update(1.2, 0.6, 0.8);
        submarineRig().update(1.2);
        console.log('ZACKD_3D_RIGS_OK');
        """
        r = subprocess.run(
            ["node", "--input-type=module", "-e", node_test],
            cwd=str(dd_core.parent.parent),
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        self.assertEqual(r.returncode, 0, msg=f"{r.stdout}\n{r.stderr}")
        self.assertIn("ZACKD_3D_RIGS_OK", r.stdout)

        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src").mkdir()
            (proj / "data").mkdir()
            lines = [
                {"s": 0.0, "e": 3.0, "text": "Spy satellites dropped film capsules from space."},
                {"s": 3.1, "e": 6.0, "text": "A parachute slowed the descent through thin air."},
                {"s": 6.1, "e": 9.0, "text": "Twin-engine aircraft snagged the steel hook midair."},
            ]
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([
                {"w": "snagged", "s": 6.5, "e": 7.0, "line": 2}
            ]), encoding="utf-8")
            fb_aero = pipeline.generate_safe_fallback_deep_dive_shots_js(
                proj, {"topic": "Project Corona Mid-Air Catch"}, aspect="9x16"
            )
            self.assertNotIn("billboardProp", fb_aero)
            self.assertIn("aerospaceCraft", fb_aero)
            self.assertIn("camSweep", fb_aero)
            self.assertEqual(pipeline._lint_shots_visuals(fb_aero, aspect="9x16"), [])

            # Long right-placed label must clamp inward cleanly inside 1080 width
            sb = [{"id": "S03", "lines": [2, 2], "overlays": [{"type": "label", "line": 2, "word": "snagged", "text": "STEEL GRAPPLE HOOK", "placement": "right"}]}]
            ov = pipeline.build_overlays_json(proj, sb, aspect="9x16")
            lbls = [o for o in ov["overlays"] if o["type"] == "label"]
            self.assertTrue(lbls)
            self.assertLess(lbls[0]["x"], 760)

    def test_deep_baritone_voice_blend_and_warm_mastering(self) -> None:
        import importlib.util

        voice_py = ROOT / ".agents" / "skills" / "faceless-shorts" / "scripts" / "voice.py"
        spec = importlib.util.spec_from_file_location("fs_voice_mod", str(voice_py))
        self.assertIsNotNone(spec)
        vmod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(vmod)

        self.assertEqual(vmod.DEFAULT_VOICE, "0.75*am_onyx+0.25*am_echo")
        self.assertEqual(vmod.parse_voice_spec("tony_deep"), [(0.75, "am_onyx"), (0.25, "am_echo")])
        self.assertEqual(vmod.parse_voice_spec("am_onyx"), [(1.0, "am_onyx")])

        class FakeKokoro:
            def get_voice_style(self, name: str):
                return np.full((1, 4), 2.0 if name == "am_onyx" else 6.0, dtype=np.float32)

        blended = vmod.resolve_voice_style(FakeKokoro(), "0.75*am_onyx+0.25*am_echo")
        self.assertTrue(np.allclose(blended, 3.0), msg=f"Unexpected blend vector: {blended}")

        mix_dd_py = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "tools" / "mix.py"
        mspec = importlib.util.spec_from_file_location("dd_mix_mod", str(mix_dd_py))
        mmod = importlib.util.module_from_spec(mspec)
        mspec.loader.exec_module(mmod)

        # Synthetic 93 Hz baritone chest voice + harmonics -> verify finite output & -16.2 dBFS RMS
        sr = mmod.SR
        t = np.arange(int(1.5 * sr)) / sr
        sig = 0.25 * (np.sin(2 * np.pi * 93.0 * t) + 0.55 * np.sin(2 * np.pi * 186.0 * t) + 0.2 * np.sin(2 * np.pi * 2400.0 * t))
        st = np.stack([sig, sig], axis=1)
        out = mmod.master_voice(st)
        self.assertTrue(np.isfinite(out).all())
        rms_db = 20.0 * np.log10(float(np.sqrt(np.mean(out ** 2))) + 1e-12)
        self.assertAlmostEqual(rms_db, -16.2, places=1)

    def test_autofix_inserts_missing_lib_imports_and_handles_templates(self) -> None:
        dd_lib = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "lib.js"
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src" / "core").mkdir(parents=True)
            (proj / "data").mkdir(parents=True)
            (proj / "src" / "core" / "lib.js").write_text(dd_lib.read_text(encoding="utf-8"), encoding="utf-8")
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": [{"s": 0.0, "e": 2.0, "text": "Line 0"}]}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")

            # Case 1: Completely omitted ./core/lib.js import alongside multiline import + backtick `${IS_WIDE}` + quote
            omitted = (
                "import {\n  camera,\n  camSweep,\n} from './core/engine.js';\n"
                "export function buildShots(E) {\n"
                "  const msg = `don't fail ${IS_WIDE ? 46 : 50}`;\n"
                "  const px = SAFE.cx;\n"
                "  return { shots: [{ id: 'S01', at: 0, note: msg, draw() { return px; } }], cues: [] };\n"
                "}\n"
            )
            shots_p = proj / "src" / "shots.js"
            shots_p.write_text(omitted, encoding="utf-8")
            pipeline._autofix_shots_js(proj, "SR-71 Blackbird")
            fixed = shots_p.read_text(encoding="utf-8")
            self.assertIn("from './core/lib.js'", fixed)
            imp_line = [ln for ln in fixed.splitlines() if "from './core/lib.js'" in ln][0]
            self.assertIn("IS_WIDE", imp_line)
            self.assertIn("SAFE", imp_line)
            syn = subprocess.run(["node", "--check", str(shots_p)], capture_output=True, text=True, check=False)
            self.assertEqual(syn.returncode, 0, msg=f"Syntax broken after import synthesis:\n{fixed}\n{syn.stderr}")

    def test_non_anatomy_aerospace_topics_not_hijacked_by_titanium_skin(self) -> None:
        from storyboard_qa import _is_anatomy_topic

        sr71_blob = (
            "Why the SR-71 Leaked Fuel. The world's fastest plane leaked fuel on purpose. "
            "This heated the titanium skin to over six hundred degrees. "
            "If the joints were tight on the ground, the airframe would shatter."
        )
        self.assertFalse(_is_anatomy_topic(sr71_blob))
        self.assertFalse(_is_anatomy_topic("How Solar Cells and Liquid Oxygen Rocket Thrusters Handle EMP Pulses"))
        self.assertTrue(_is_anatomy_topic("How Your Skin Heals After a Burn"))
        self.assertTrue(_is_anatomy_topic("What Happens When You Hold Your Breath Underwater"))
        self.assertTrue(_is_anatomy_topic("Why Your Heart Races Before Sleep"))

        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src").mkdir()
            (proj / "data").mkdir()
            lines = [
                {"s": 0.0, "e": 3.0, "text": "The world's fastest plane leaked fuel on purpose."},
                {"s": 3.1, "e": 6.0, "text": "This heated the titanium skin to over six hundred degrees."},
                {"s": 6.1, "e": 9.0, "text": "If the joints were tight on the ground, the airframe would shatter."},
                {"s": 9.1, "e": 12.0, "text": "You let it drip until thermal expansion seals the gaps."},
            ]
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([{"w": "titanium", "s": 3.5, "e": 4.0, "line": 1}]), encoding="utf-8")
            fb_sr71 = pipeline.generate_safe_fallback_deep_dive_shots_js(
                proj, {"topic": "The SR-71's Thermal Expansion"}, aspect="9x16"
            )
            self.assertIn("const _IS_ANATOMY = false;", fb_sr71)
            self.assertIn("const _IS_AERO = true;", fb_sr71)
            self.assertNotIn("const mode = 'xrayStage'", fb_sr71)
            self.assertNotIn("const mode = 'vessel'", fb_sr71)
            self.assertNotIn("SETS.xrayStage(E)", fb_sr71)
            self.assertNotIn("SETS.vessel(E)", fb_sr71)
            self.assertIn("aerospaceCraft", fb_sr71)

    def test_publish_from_artifact_dir_dry_run_and_mocked_upload(self) -> None:
        import publish_artifact

        with tempfile.TemporaryDirectory() as td:
            art = Path(td) / "artifact_dl"
            (art / "artifacts_out").mkdir(parents=True)
            (art / "work" / "sample-short" / "review").mkdir(parents=True)
            mp4 = art / "artifacts_out" / "sample-short.mp4"
            mp4.write_bytes(b"\x00" * 50_000)
            (art / "artifacts_out" / "sample-short-meta.json").write_text(
                json.dumps({"title": "Sample Title", "description": "Sample Desc", "tags": ["science"]}),
                encoding="utf-8",
            )
            (art / "work" / "sample-short" / "script.json").write_text(
                json.dumps({"title": "Sample Topic", "music": "pulse", "sources": ["NASA"]}),
                encoding="utf-8",
            )
            (art / "work" / "sample-short" / "review" / "vision_qa.json").write_text(
                json.dumps({"qa_ok": True, "qa_score": 7}),
                encoding="utf-8",
            )
            hist_p = Path(td) / "history.json"
            hist_p.write_text(json.dumps({"videos": []}), encoding="utf-8")

            with (
                mock.patch.object(publish_artifact, "validate_render", return_value={"passed": True, "issues": [], "metrics": {"duration_sec": 31.7}}),
                mock.patch.object(publish_artifact, "upload_video", return_value={"id": "yt12345"}) as m_up,
                mock.patch.object(publish_artifact, "load_history", side_effect=lambda: json.loads(hist_p.read_text(encoding="utf-8"))),
                mock.patch.object(publish_artifact, "save_history", side_effect=lambda h: hist_p.write_text(json.dumps(h), encoding="utf-8")),
            ):
                res = publish_artifact.publish_from_artifact_dir(art, privacy="public", publish_mode="schedule", dry_run=False)
                self.assertEqual(res["video_id"], "yt12345")
                self.assertEqual(res["url"], "https://www.youtube.com/shorts/yt12345")
                self.assertTrue(m_up.called)
                saved = json.loads(hist_p.read_text(encoding="utf-8"))
                self.assertEqual(len(saved["videos"]), 1)
                self.assertTrue(saved["videos"][0]["metrics"]["uploaded_from_artifact"])

    def test_hook_fallback_caption_parity_label_wrap_and_hud_guards(self) -> None:
        from unittest import mock

        self.assertEqual(pipeline.MIN_PUBLISH_QA_SCORE, 7)

        # 1. _draft_best_line0_hook recovers via NVIDIA when Gemini truncates JSON
        with (
            mock.patch.object(pipeline, "call_gemini", return_value='[\n  "Why does', ),
            mock.patch.object(
                pipeline,
                "call_nvidia",
                return_value=json.dumps([
                    "Why does your own bone snap in forty milliseconds?",
                    "Did you know bones break?",
                ]),
            ),
        ):
            best = pipeline._draft_best_line0_hook({"topic": "Collarbone safety fuse"})
        self.assertIsNotNone(best)
        self.assertGreaterEqual(best["verdict"], 55)

        # 2. _sanitize_script_caps catches truncated tails & hallucinated unspoken words
        sc = {
            "music": "pulse",
            "lines": [
                {
                    "text": "But they feared a public panic, which is why they never did it.",
                    "caps": "Public *panic | which is *why",
                },
                {
                    "text": "It drains the container completely dry from the outside.",
                    "caps": "It *drains dry | from the *outside | leaving you *wondering",
                },
            ],
        }
        cleaned = pipeline._sanitize_script_caps(sc)
        self.assertIn("did", cleaned["lines"][0]["caps"].lower())
        self.assertNotIn("wondering", cleaned["lines"][1]["caps"].lower())

        # 3. _clip_label_words never chops mid-word, and deep-dive overlays skip unsolicited X/question stickers
        self.assertEqual(pipeline._clip_label_words("200,000 MILES TO MOON", max_chars=24), "200,000 MILES TO MOON")
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src").mkdir()
            (proj / "data").mkdir()
            (proj / "data" / "lines.json").write_text(
                json.dumps({
                    "lines": [
                        {"s": 0.0, "e": 2.5, "text": "Why does helium ignore gravity?"},
                        {"s": 2.6, "e": 5.0, "text": "Not slush, not ice, but a superfluid."},
                        {"s": 5.1, "e": 8.0, "text": "So why does it climb out?"},
                    ]
                }),
                encoding="utf-8",
            )
            (proj / "data" / "words.json").write_text(json.dumps([{"w": "not", "s": 2.6, "e": 2.9, "line": 1}]), encoding="utf-8")
            (proj / "src" / "shots.js").write_text("import * as SETS from './core/sets.js';\nE.render();", encoding="utf-8")
            ov = pipeline.build_overlays_json(proj, [], aspect="9x16", style="deep-dive")
            self.assertEqual([o for o in ov["overlays"] if o["type"] in ("x", "question")], [])

        # 4. Node checks: inside-out splitHook protects Tony head from top clip & deep-dive pill clears stageHud
        io_root = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "inside-out" / "example"
        io_test = """
        const ops = [];
        globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
        const lib = await import('./src/core/lib.js');
        const mockCtx = {
          save() {}, restore() {}, translate(x, y) { ops.push(['t', x, y]); }, scale(sx, sy) { ops.push(['s', sx, sy]); },
          rotate() {}, beginPath() {}, rect() {}, clip() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
          bezierCurveTo() {}, closePath() {}, arc() {}, ellipse() {}, fill() {}, stroke() {}, fillRect() {},
          strokeRect() {}, fillText() {}, createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} }),
          measureText: (t) => ({ width: String(t).length * 20 }),
          set letterSpacing(_) {}, set fillStyle(_) {}, set strokeStyle(_) {}, set lineWidth(_) {},
          set font(_) {}, set textAlign(_) {}, set textBaseline(_) {}, set globalAlpha(_) {},
          set shadowColor(_) {}, set shadowBlur(_) {}, set lineCap(_) {}, set lineJoin(_) {},
        };
        lib.setCtx(mockCtx);
        const K = await import('./src/core/kit.js');
        let minHeadTop = 9999;
        K.splitHook(() => {}, () => {
          // Track transform applied when K.man runs at naive y=950, s=1.1 inside bottom panel
          const before = ops.length;
          K.man({ x: 540, y: 950, s: 1.1 });
          const manT = ops.slice(before).find((x) => x[0] === 't');
          const manS = ops.slice(before).find((x) => x[0] === 's');
          minHeadTop = manT[2] - 528 * manS[2];
        }, { splitY: 880 });
        if (minHeadTop < 900) throw new Error('Tony head clipped by splitHook top border: headTop=' + minHeadTop);
        console.log('SPLIT_HOOK_SAFE_OK', Math.round(minHeadTop));
        """
        r_io = subprocess.run(["node", "--input-type=module", "-e", io_test], cwd=str(io_root), capture_output=True, text=True, timeout=30)
        self.assertEqual(r_io.returncode, 0, msg=f"{r_io.stdout}\n{r_io.stderr}")
        self.assertIn("SPLIT_HOOK_SAFE_OK", r_io.stdout)

        dd_root = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example"
        dd_test = """
        import { registerHooks } from 'node:module';
        import path from 'node:path';
        import { pathToFileURL } from 'node:url';
        const root = process.cwd();
        registerHooks({
          resolve(specifier, context, next) {
            if (specifier === 'three') return next(pathToFileURL(path.join(root, 'vendor/three.module.js')).href, context);
            if (specifier.startsWith('three/addons/')) {
              return next(pathToFileURL(path.join(root, 'vendor/addons', specifier.slice('three/addons/'.length))).href, context);
            }
            return next(specifier, context);
          },
        });
        const translates = [];
        globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
        const lib = await import('./src/core/lib.js');
        const mockCtx = {
          save() {}, restore() {}, translate(x, y) { translates.push([x, y]); }, scale() {},
          beginPath() {}, rect() {}, roundRect() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, arc() {}, fill() {}, stroke() {},
          fillRect() {}, strokeRect() {}, fillText() {},
          measureText: (t) => ({ width: String(t).length * 20 }),
          set letterSpacing(_) {}, set fillStyle(_) {}, set strokeStyle(_) {}, set lineWidth(_) {},
          set font(_) {}, set textAlign(_) {}, set textBaseline(_) {}, set globalAlpha(_) {},
          set shadowColor(_) {}, set shadowBlur(_) {}, set shadowOffsetX(_) {}, set shadowOffsetY(_) {},
        };
        lib.setCtx(mockCtx);
        const K2D = await import('./src/core/look2d.js');
        K2D.pill('TEST PILL', 540, 80, 1);
        if (!translates.length || translates[0][1] < 132) {
          throw new Error('pill collided with stageHud at y=' + (translates[0] && translates[0][1]));
        }
        console.log('PILL_SAFE_OK', translates[0][1]);
        """
        r_dd = subprocess.run(["node", "--input-type=module", "-e", dd_test], cwd=str(dd_root), capture_output=True, text=True, timeout=30)
        self.assertEqual(r_dd.returncode, 0, msg=f"{r_dd.stdout}\n{r_dd.stderr}")
        self.assertIn("PILL_SAFE_OK", r_dd.stdout)

    def test_workflow_resilience_chapter_qs_preservation_and_qa_fallback_threshold(self) -> None:
        from unittest import mock
        import yaml

        # 1. weekly-long.yml allows assemble-and-publish when partial chapters succeed and sets 120m chapter timeout
        long_wf = yaml.safe_load((ROOT / ".github" / "workflows" / "weekly-long.yml").read_text(encoding="utf-8"))
        rc = long_wf["jobs"]["render-chapter"]
        ap = long_wf["jobs"]["assemble-and-publish"]
        self.assertGreaterEqual(int(rc["timeout-minutes"]), 120)
        cond = str(ap.get("if", ""))
        self.assertIn("!cancelled()", cond)
        self.assertIn("needs.plan-episode.result == 'success'", cond)
        self.assertIn("needs.render-chapter.result", cond)

        # 2. reply-comments.yml uses history_merge.py for conflict-safe replied_comments.json sync
        reply_txt = (ROOT / ".github" / "workflows" / "reply-comments.yml").read_text(encoding="utf-8")
        self.assertIn("history_merge.py --state-file data/replied_comments.json", reply_txt)

        # 3. generate_and_verify_shots(..., allow_score_fallback=True) keeps 6/10 bespoke shots instead of template fallback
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
            bespoke_js = (
                "import { C } from './core/lib.js';\n"
                "import * as K from './core/kit.js';\n"
                "export function buildShots() { return { shots: [{ id: 'S01', at: 0, drawFg() { K.labScene(0); K.atom(1,1,1,1); K.planet(1,1,1,'mars'); K.dna(1,1,1,1); K.man({}); } }], cues: [] }; }\n"
                + ("// bespoke\n" * 200)
            )
            def _fake_gem(prompt, **kwargs):
                if kwargs.get("image_path") is not None:
                    return json.dumps({"status": "FIX", "overall_score": 6, "issues": ["minor"]})
                return f"```js\n{bespoke_js}\n```"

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
            self.assertFalse(qa_ok)
            self.assertEqual(qa_score, 6)
            self.assertNotIn("Auto-generated deterministic safe-fallback", (proj / "src" / "shots.js").read_text(encoding="utf-8"))

        # 4. produce_segment preserves existing QS env when appending ch/chs for 16:9 chapters
        with tempfile.TemporaryDirectory() as td:
            work_dir = Path(td)
            seen_envs: list[dict[str, str] | None] = []
            def _fake_new_video(cmd, cwd=None, check=True, extra_env=None):
                seen_envs.append(extra_env)
                if "new_video.sh" in " ".join(cmd):
                    p = Path(cmd[-1]) / cmd[-3]
                    (p / "data").mkdir(parents=True, exist_ok=True)
                    (p / "src").mkdir(parents=True, exist_ok=True)
                    (p / "renders").mkdir(parents=True, exist_ok=True)
                    (p / "review").mkdir(parents=True, exist_ok=True)
                    (p / "data" / "lines.json").write_text(json.dumps({"lines": [{"s": 0.0, "e": 2.0, "text": "Hi"}]}), encoding="utf-8")
                    (p / "renders" / f"{p.name}.mp4").write_bytes(b"mp4")
                return subprocess.CompletedProcess(cmd, 0, "OK\n", "")

            with (
                mock.patch.dict(os.environ, {"QS": "&res=0.60&aa=0&shadow=1024&nodof=1"}, clear=False),
                mock.patch.object(pipeline, "ROOT", work_dir),
                mock.patch.object(pipeline, "write_script", return_value={"lines": [{"text": "Hi"}]}),
                mock.patch.object(pipeline, "_copy_repo_assets"),
                mock.patch.object(pipeline, "generate_and_verify_shots", return_value=(True, 8)),
                mock.patch.object(pipeline, "sanitize_cues"),
                mock.patch.object(pipeline, "_run", side_effect=_fake_new_video),
            ):
                pipeline.produce_segment(
                    {"topic": "Test Chapter", "style": "deep-dive"},
                    no_voice=True,
                    aspect="16x9",
                    chapter_idx=2,
                    chapter_total=4,
                )
            qs_envs = [e for e in seen_envs if isinstance(e, dict) and "QS" in e]
            self.assertEqual(len(qs_envs), 1)
            self.assertEqual(qs_envs[0]["QS"], "&res=0.60&aa=0&shadow=1024&nodof=1&ch=2&chs=4")

    def test_eye_retina_rig_organ_anatomy_guard_and_qa_fastfail(self) -> None:
        from unittest import mock

        # 1. Anatomy scope classifier distinguishes eye/ear/brain vs torso vs tech
        self.assertEqual(storyboard_qa._classify_anatomy_scope("The Blue Field Entoptic Phenomenon"), "eye")
        self.assertEqual(
            storyboard_qa._classify_anatomy_scope("The Blue Field Entoptic Phenomenon white blood cells move in your retina"),
            "eye",
        )
        self.assertEqual(storyboard_qa._classify_anatomy_scope("What Are Those Floating Spots in Your Vision?"), "eye")
        self.assertEqual(storyboard_qa._classify_anatomy_scope("Why Your Ears Ring With Tinnitus"), "ear")
        self.assertEqual(storyboard_qa._classify_anatomy_scope("How Your Brain Clears Toxins During Sleep"), "brain")
        self.assertEqual(storyboard_qa._classify_anatomy_scope("Why your heart slows underwater"), "torso")
        self.assertEqual(storyboard_qa._classify_anatomy_scope("Why Your Heart Races Before Sleep"), "torso")
        self.assertEqual(storyboard_qa._classify_anatomy_scope("How Fiber Optic Cables Carry Light"), "none")
        self.assertEqual(storyboard_qa._classify_anatomy_scope("How Computer Vision Chips Work"), "none")

        # 2. Storyboard & 3D code linters block torso skeleton SETS.insides/xrayMaterial on eye/ear/brain topics
        bad_eye_board = [
            {
                "lines": [0, 1],
                "literal_visual": "Tony lab opening beside retinal capillary hologram.",
                "environment": "tonyLab",
                "focal_layout": "Tony Lab Hook",
                "motion": "push in",
                "sprites_or_assets": ["Props3D.eyeRetinaRig"],
                "header_pill": "RETINA DOTS",
            },
            {
                "lines": [2, 3],
                "literal_visual": "X-ray skeleton showing pelvis and ribs on eye topic.",
                "environment": "xrayStage",
                "focal_layout": "X-Ray Cutaway",
                "tony": "xray",
                "organ": "heart",
                "motion": "orbit scan",
                "sprites_or_assets": ["SETS.insides"],
                "header_pill": "RETINA VIEW",
            },
        ]
        sb_lint = storyboard_qa.lint_storyboard(bad_eye_board, topic="The Blue Field Entoptic Phenomenon", expected_lines=4)
        self.assertTrue(any("mismatched on eye" in v for v in sb_lint["violations"]), msg=str(sb_lint))

        bad_eye_code = """
        import * as Props3D from './core/props3d.js';
        import * as SETS from './core/sets.js';
        export function buildShots(E) {
          const st = SETS.xrayStage(E);
          const h = createTony();
          h.setBodyMaterial(SETS.xrayMaterial('#4FD1E8', 1.1));
          h.spine.add(SETS.insides().group);
          return { shots: [{ id: 'S01', at: 0, draw(lt, d, t, blit) { E.render(st.scene, null, { t }); blit(); } }], cues: [] };
        }
        """
        code_err = storyboard_qa.lint_shots_code(bad_eye_code, n_lines=4, topic="The Blue Field Entoptic Phenomenon")
        self.assertTrue(any("SETS.insides" in e for e in code_err["errors"]), msg=str(code_err))
        vis_warn = pipeline._lint_shots_visuals(bad_eye_code, aspect="9x16", topic="The Blue Field Entoptic Phenomenon")
        self.assertTrue(any("SETS.insides" in w for w in vis_warn), msg=str(vis_warn))

        good_eye_code = """
        import * as Props3D from './core/props3d.js';
        import * as FX3D from './core/fx3d.js';
        import * as K2D from './core/look2d.js';
        export function buildShots(E) {
          const st = Props3D.studioPlinth(E, {});
          const eye = Props3D.eyeRetinaRig({});
          const waves = FX3D.wavePulses({ count: 4 });
          st.scene.add(eye.group);
          st.scene.add(waves.group);
          return {
            shots: [
              { id: 'S01', at: 0, draw(lt, d, t, blit) { eye.update(t); E.render(st.scene, null, { t }); blit(); K2D.pill('RETINA VIEW', 540, 165); } },
              { id: 'S02', at: 2, draw(lt, d, t, blit) { eye.update(t); waves.update(t); E.render(st.scene, null, { t }); blit(); K2D.pill('OPTIC FLOW', 540, 165); } },
              { id: 'S03', at: 4, draw(lt, d, t, blit) { eye.update(t); E.render(st.scene, null, { t }); blit(); K2D.pill('CAPILLARY', 540, 165); } },
            ],
            cues: [],
          };
        }
        """
        self.assertEqual(storyboard_qa.lint_shots_code(good_eye_code, n_lines=4, topic="The Blue Field Entoptic Phenomenon")["errors"], [])
        self.assertEqual(pipeline._lint_shots_visuals(good_eye_code, aspect="9x16", topic="The Blue Field Entoptic Phenomenon"), [])

        # 3. Deterministic fallback on eye topic uses eyeRetinaRig instead of xrayStage torso skeleton
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src").mkdir()
            (proj / "data").mkdir()
            lines = [
                {"s": i * 3.0, "e": i * 3.0 + 2.8, "text": f"Look at the sky and white blood cells pulse across your retina beat {i}."}
                for i in range(6)
            ]
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")
            eye_fb = pipeline.generate_safe_fallback_deep_dive_shots_js(
                proj, {"topic": "The Blue Field Entoptic Phenomenon"}, aspect="9x16"
            )
            (proj / "src" / "shots.js").write_text(eye_fb, encoding="utf-8")
            syn = subprocess.run(["node", "--check", str(proj / "src" / "shots.js")], capture_output=True, text=True, check=False)
            self.assertEqual(syn.returncode, 0, msg=syn.stderr)
            self.assertIn("Props3D.eyeRetinaRig", eye_fb)
            self.assertIn("_IS_EYE = true", eye_fb)
            self.assertIn("_IS_TORSO_ANATOMY = false", eye_fb)
            self.assertNotIn("SETS.xrayStage(E)", eye_fb)
            self.assertEqual(pipeline._lint_shots_visuals(eye_fb, aspect="9x16", topic="The Blue Field Entoptic Phenomenon"), [])
            self.assertEqual(storyboard_qa.lint_shots_code(eye_fb, n_lines=6, topic="The Blue Field Entoptic Phenomenon")["errors"], [])

        # 4. Node Three.js check: Props3D.eyeRetinaRig constructs & animates cleanly
        dd_root = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example"
        eye_node = """
        import { registerHooks } from 'node:module';
        import path from 'node:path';
        import { pathToFileURL } from 'node:url';
        const root = process.cwd();
        registerHooks({
          resolve(specifier, context, next) {
            if (specifier === 'three') return next(pathToFileURL(path.join(root, 'vendor/three.module.js')).href, context);
            if (specifier.startsWith('three/addons/')) {
              return next(pathToFileURL(path.join(root, 'vendor/addons', specifier.slice('three/addons/'.length))).href, context);
            }
            return next(specifier, context);
          },
        });
        globalThis.document = {
          createElement: () => ({
            width: 256,
            height: 256,
            getContext: () => ({
              createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
              putImageData() {},
              fillRect() {},
            }),
          }),
        };
        const Props3D = await import('./src/core/props3d.js');
        const eye = Props3D.eyeRetinaRig({ scale: 1.1 });
        if (!eye.group || !eye.cornea || !eye.iris || !eye.pupil || !eye.retina || !eye.opticNerve) {
          throw new Error('eyeRetinaRig missing expected anatomy sub-objects');
        }
        eye.update(0.25, 1.2);
        eye.update(1.4, 1.2);
        if (!Number.isFinite(eye.pupil.scale.x) || eye.group.children.length < 4) {
          throw new Error('eyeRetinaRig invalid geometry or update');
        }
        console.log('EYE_RETINA_RIG_OK', eye.group.children.length);
        """
        r_eye = subprocess.run(["node", "--input-type=module", "-e", eye_node], cwd=str(dd_root), capture_output=True, text=True, timeout=30)
        self.assertEqual(r_eye.returncode, 0, msg=f"{r_eye.stdout}\n{r_eye.stderr}")
        self.assertIn("EYE_RETINA_RIG_OK", r_eye.stdout)

        # 5. Fast-fail Vision QA floor aborts BEFORE MP4 render on public runs, while dry-run (fail_below_qa_score=None) still renders
        for fastfail_thresh, should_abort in ((pipeline.MIN_PUBLISH_QA_SCORE, True), (None, False)):
            with tempfile.TemporaryDirectory() as td:
                work_dir = Path(td)
                cmds_run: list[list[str]] = []

                def _fake_run_fastfail(cmd, cwd=None, check=True, extra_env=None):
                    cmds_run.append([str(c) for c in cmd])
                    if "new_video.sh" in " ".join(str(c) for c in cmd):
                        p = Path(cmd[-1]) / cmd[-3]
                        (p / "data").mkdir(parents=True, exist_ok=True)
                        (p / "src").mkdir(parents=True, exist_ok=True)
                        (p / "renders").mkdir(parents=True, exist_ok=True)
                        (p / "review").mkdir(parents=True, exist_ok=True)
                        (p / "data" / "lines.json").write_text(
                            json.dumps({"lines": [{"s": 0.0, "e": 2.0, "text": "Look up at a bright blue sky."}]}),
                            encoding="utf-8",
                        )
                        (p / "renders" / f"{p.name}.mp4").write_bytes(b"mp4")
                    return subprocess.CompletedProcess(cmd, 0, "OK\n", "")

                with (
                    mock.patch.object(pipeline, "ROOT", work_dir),
                    mock.patch.object(pipeline, "write_script", return_value={"lines": [{"text": "Look up."}]}),
                    mock.patch.object(pipeline, "_copy_repo_assets"),
                    # Simulates [qa-fallback] scoring 6/10 (< MIN_PUBLISH_QA_SCORE=7) even with qa_ok=True
                    mock.patch.object(pipeline, "generate_and_verify_shots", return_value=(True, 6)),
                    mock.patch.object(pipeline, "sanitize_cues") as m_cues,
                    mock.patch.object(pipeline, "_run", side_effect=_fake_run_fastfail),
                ):
                    if should_abort:
                        with self.assertRaises(SystemExit) as ctx_exit:
                            pipeline.produce_segment(
                                {"topic": "The Blue Field Entoptic Phenomenon", "style": "deep-dive"},
                                no_voice=True,
                                aspect="9x16",
                                fail_below_qa_score=fastfail_thresh,
                            )
                        self.assertEqual(ctx_exit.exception.code, 1)
                        m_cues.assert_not_called()
                        rendered = [c for c in cmds_run if "tools/capture.mjs" in c and "video" in c]
                        self.assertEqual(rendered, [], msg=f"Should NOT render MP4 on fast-fail: {cmds_run}")
                        vqa_files = list((work_dir / "work").rglob("vision_qa.json"))
                        self.assertEqual(len(vqa_files), 1)
                        self.assertEqual(json.loads(vqa_files[0].read_text(encoding="utf-8"))["qa_score"], 6)
                    else:
                        pipeline.produce_segment(
                            {"topic": "The Blue Field Entoptic Phenomenon", "style": "deep-dive"},
                            no_voice=True,
                            aspect="9x16",
                            fail_below_qa_score=fastfail_thresh,
                        )
                        rendered = [c for c in cmds_run if "tools/capture.mjs" in c and "video" in c]
                        self.assertEqual(len(rendered), 1, msg=f"Dry-run must still render MP4: {cmds_run}")

    def test_unique_3d_scenes_transitions_studio_stage_and_decompression_guards(self) -> None:
        dd_root = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example"

        # 1. Node runtime verification: SETS.studioStage themes/walls, fitHero scaling, and all 6 new Props3D rigs
        node_check = """
        import { registerHooks } from 'node:module';
        import path from 'node:path';
        import { pathToFileURL } from 'node:url';
        import * as THREE from './vendor/three.module.js';
        const root = process.cwd();
        registerHooks({
          resolve(specifier, context, next) {
            if (specifier === 'three') return next(pathToFileURL(path.join(root, 'vendor/three.module.js')).href, context);
            if (specifier.startsWith('three/addons/')) {
              return next(pathToFileURL(path.join(root, 'vendor/addons', specifier.slice('three/addons/'.length))).href, context);
            }
            return next(specifier, context);
          },
        });
        const dummyCtx = {
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData() {}, createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} }),
          fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {},
          quadraticCurveTo() {}, bezierCurveTo() {}, fill() {}, stroke() {}, save() {}, restore() {},
        };
        globalThis.document = { createElement: () => ({ width: 256, height: 256, getContext: () => dummyCtx }) };
        const SETS = await import('./src/core/sets.js');
        const Props3D = await import('./src/core/props3d.js');
        const mockE = { envMap: null, setEnvMood: () => null };

        for (const [theme, wallStyle] of [
          ['cyberLab', 'columns'], ['thermalHeat', 'arches'], ['cryoIce', 'baffles'],
          ['deepSea', 'rings'], ['opticsPrism', 'truss'],
        ]) {
          const st = SETS.studioStage(mockE, { theme, wallStyle });
          if (!st.scene || typeof st.update !== 'function') throw new Error('bad studioStage ' + theme);
          st.update(1.1);
        }

        const rigs = [
          Props3D.pressureVesselRig({}),
          Props3D.opticalBenchRig({}),
          Props3D.molecularLatticeRig({}),
          Props3D.geoCoreCutaway({}),
          Props3D.pendulumClockworkRig({}),
          Props3D.earCochleaRig({}),
        ];
        for (const r of rigs) {
          if (!r.group || typeof r.update !== 'function') throw new Error('bad rig');
          r.update(0.8, 0.7, 1.05);
        }

        // fitHero must normalize oversized geometry (radius 1.8) below maxRadius=0.65
        const giant = new THREE.Mesh(new THREE.SphereGeometry(1.8, 12, 10), new THREE.MeshBasicMaterial());
        Props3D.fitHero(giant, { maxRadius: 0.65, centerY: 1.02 });
        giant.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(giant);
        const sz = new THREE.Vector3();
        box.getSize(sz);
        if (Math.max(sz.x, sz.y, sz.z) * 0.5 > 0.68) {
          throw new Error('fitHero failed to normalize sphere: ' + JSON.stringify(sz));
        }
        console.log('UNIQUE_3D_RIGS_AND_STAGES_OK');
        """
        r_node = subprocess.run(
            ["node", "--input-type=module", "-e", node_check],
            cwd=str(dd_root),
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        self.assertEqual(r_node.returncode, 0, msg=f"{r_node.stdout}\n{r_node.stderr}")
        self.assertIn("UNIQUE_3D_RIGS_AND_STAGES_OK", r_node.stdout)

        # Verify main.js includes real GPU compositor transition modes & syntax passes
        main_src = (dd_root / "src" / "main.js").read_text(encoding="utf-8")
        for tr in ("whip", "zoomThrough", "xrayScan", "irisWipe", "crossfade", "_applyStudioTransition"):
            self.assertIn(tr, main_src)
        self.assertEqual(
            subprocess.run(["node", "--check", str(dd_root / "src" / "main.js")], capture_output=True, text=True).returncode,
            0,
        )

        # 2. Physiology classification: "Biological Decompression Fizz" classifies as anatomy/torso while spacecraft decompression stays non-anatomy
        self.assertEqual(
            storyboard_qa._classify_anatomy_scope(
                "Biological Decompression Fizz Nitrogen bubbles form inside your blood vessels when pressure drops fast"
            ),
            "torso",
        )
        self.assertTrue(storyboard_qa._is_anatomy_topic("Biological Decompression Fizz"))
        self.assertFalse(storyboard_qa._is_anatomy_topic("Explosive Decompression in a Spacecraft"))

        decomp_3d = """
        import * as Props3D from './core/props3d.js';
        import * as SETS from './core/sets.js';
        export function buildShots(E) {
          const st = SETS.xrayStage(E);
          const v = SETS.vessel(E);
          return {
            shots: [
              { id: 'S01', at: 0, trans: 'cut', draw(lt, d, t, blit) { E.render(st.scene, null, { t }); blit(); } },
              { id: 'S02', at: 3, trans: 'zoomThrough', draw(lt, d, t, blit) { E.render(v.scene, null, { t }); blit(); } },
              { id: 'S03', at: 6, trans: 'whip', draw(lt, d, t, blit) { E.render(st.scene, null, { t }); blit(); } },
              { id: 'S04', at: 9, trans: 'xrayScan', draw(lt, d, t, blit) { E.render(v.scene, null, { t }); blit(); } },
            ],
            cues: [],
          };
        }
        """
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src" / "core").mkdir(parents=True)
            (proj / "data").mkdir(parents=True)
            (proj / "src" / "core" / "lib.js").write_text((dd_root / "src" / "core" / "lib.js").read_text(encoding="utf-8"), encoding="utf-8")
            (proj / "data" / "lines.json").write_text(
                json.dumps({"lines": [{"s": i * 3.0, "e": i * 3.0 + 2.8, "text": "Nitrogen gas bubbles expand in your veins."} for i in range(4)]}),
                encoding="utf-8",
            )
            (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")
            (proj / "data" / "cues.json").write_text(json.dumps({"duration": 12.0, "cues": [{"t": 0.1, "type": "whoosh"}], "transitions": []}), encoding="utf-8")
            (proj / "src" / "shots.js").write_text(decomp_3d, encoding="utf-8")
            val = storyboard_qa.validate_composition_inputs(proj, aspect="9x16")
            self.assertEqual(val["errors"], [], msg=str(val))

        # 3. Non-adjacent duplicate frames AND bright center foreground camera-clipping blocks caught by contact-sheet QA
        with tempfile.TemporaryDirectory() as td:
            sheet_p = Path(td) / "all.jpg"
            w, h = 360 * 4 + 6 * 3, 640
            canvas = np.zeros((h, w, 3), dtype=np.uint8)
            rng = np.random.default_rng(42)
            # S01: patterned frame A
            tile_a = rng.integers(25, 195, size=(640, 360, 3), dtype=np.uint8)
            # S02: patterned frame B (different)
            tile_b = rng.integers(40, 220, size=(640, 360, 3), dtype=np.uint8)
            # S03: bright white featureless blocking sphere in center (like oversized SphereGeometry clipping camera)
            tile_c = np.full((640, 360, 3), 24, dtype=np.uint8)
            tile_c[90:410, 40:320] = (232, 234, 236)
            # S04: non-adjacent exact clone of S01!
            canvas[:, 0:360] = tile_a
            canvas[:, 366:726] = tile_b
            canvas[:, 732:1092] = tile_c
            canvas[:, 1098:1458] = tile_a
            Image.fromarray(canvas).save(sheet_p, format="JPEG", quality=96)
            cs = storyboard_qa.check_contact_sheet_frames(sheet_p, 4, aspect="9x16")
            self.assertFalse(cs["passed"], msg=str(cs))
            self.assertIn("S03", cs["flagged_shots"], msg=str(cs))
            self.assertIn("S04", cs["flagged_shots"], msg=str(cs))
            joined = " | ".join(cs["issues"])
            self.assertIn("foreground obstruction", joined)
            self.assertIn("S01", joined)

        # 4. Storyboard & visual linters catch repeating tonyLab / uniform transitions / giant unscaled primitives
        rep_board = [
            {"lines": [0, 0], "literal_visual": "Tony lab hook next to turbine rig.", "environment": "tonyLab", "focal_layout": "A", "transition": "cut", "motion": "camera sweep", "sprites_or_assets": ["Props3D.turbineCutaway"], "header_pill": "ONE"},
            {"lines": [1, 1], "literal_visual": "Physics bay blast chamber view.", "environment": "physicsLab", "focal_layout": "B", "transition": "whip", "motion": "camera sweep", "sprites_or_assets": ["Props3D.shockwaveBlast"], "header_pill": "TWO"},
            {"lines": [2, 2], "literal_visual": "Space bay orbital ring telemetry.", "environment": "spaceStage", "focal_layout": "C", "transition": "whip", "motion": "camera sweep", "sprites_or_assets": ["Props3D.planetOrb"], "header_pill": "THREE"},
            {"lines": [3, 3], "literal_visual": "Second tony lab standing shot repeat.", "environment": "tonyLab", "focal_layout": "D", "transition": "whip", "motion": "camera sweep", "sprites_or_assets": ["Props3D.dnaHelix"], "header_pill": "FOUR"},
        ]
        rep_lint = storyboard_qa.lint_storyboard(rep_board, topic="How turbines compress air", expected_lines=4)
        self.assertGreater(rep_lint["dimensions"]["repetition"], 0.0, msg=str(rep_lint))
        self.assertTrue(any("tonylab" in v.lower() for v in rep_lint["violations"]), msg=str(rep_lint))
        self.assertTrue(any("transitions" in v.lower() for v in rep_lint["violations"]), msg=str(rep_lint))

        bad_giant_3d = """
        import * as THREE from 'three';
        import * as SETS from './core/sets.js';
        export function buildShots(E) {
          const s1 = SETS.tonyLab(E);
          const s2 = SETS.tonyLab(E);
          const giant = new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 16), new THREE.MeshStandardMaterial());
          s1.scene.add(giant);
          return {
            shots: [
              { id: 'S01', at: 0, trans: 'cut', draw(lt, d, t, blit) { E.render(s1.scene, null, { t }); blit(); } },
              { id: 'S02', at: 2, trans: 'whip', draw(lt, d, t, blit) { E.render(s2.scene, null, { t }); blit(); } },
              { id: 'S03', at: 4, trans: 'whip', draw(lt, d, t, blit) { E.render(s1.scene, null, { t }); blit(); } },
              { id: 'S04', at: 6, trans: 'whip', draw(lt, d, t, blit) { E.render(s2.scene, null, { t }); blit(); } },
            ],
            cues: [],
          };
        }
        """
        vis_warns = " | ".join(pipeline._lint_shots_visuals(bad_giant_3d, aspect="9x16", topic="How optics work"))
        self.assertIn("Multiple SETS.tonyLab", vis_warns)
        self.assertIn("fitHero", vis_warns)
        self.assertIn("Uniform 3D shot transitions", vis_warns)

        # 5. Deterministic generator builds non-repeating multi-theme studioStage scenes & distinct scenes across different topics
        with tempfile.TemporaryDirectory() as td:
            proj_a = Path(td) / "a"
            proj_b = Path(td) / "b"
            for p, texts in (
                (proj_a, ["Nitrogen gas bubbles expand in your veins.", "Deep diving pressure dissolves nitrogen.", "Rising fast releases painful fizz bubbles.", "Hyperbaric chambers recompress tissue safely."]),
                (proj_b, ["Roman harbor walls lasted two thousand years.", "Hot mixed lime clasts lock inside concrete.", "Cracks let seawater trigger mineral recrystallization.", "Self healing bridges seal themselves automatically."]),
            ):
                (p / "src").mkdir(parents=True)
                (p / "data").mkdir(parents=True)
                lines_json = [{"s": i * 3.0, "e": i * 3.0 + 2.8, "text": txt} for i, txt in enumerate(texts)]
                (p / "data" / "lines.json").write_text(json.dumps({"lines": lines_json}), encoding="utf-8")
                (p / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")

            code_a = pipeline.generate_safe_fallback_deep_dive_shots_js(proj_a, {"topic": "Biological Decompression Fizz"}, aspect="9x16")
            code_b = pipeline.generate_safe_fallback_deep_dive_shots_js(proj_b, {"topic": "Why Roman Concrete Heals Its Own Cracks"}, aspect="9x16")
            self.assertNotEqual(code_a, code_b)
            # Each video uses Props3D.fitHero, SETS.studioStage, and >2 distinct transitions
            for tag, cd, tp in (("decomp", code_a, "Biological Decompression Fizz"), ("roman", code_b, "Why Roman Concrete Heals Its Own Cracks")):
                self.assertIn("Props3D.fitHero", cd, msg=tag)
                self.assertIn("SETS.studioStage", cd, msg=tag)
                trans_set = set(re.findall(r"trans:\s*'([A-Za-z]+)'", cd))
                self.assertGreaterEqual(len(trans_set), 3, msg=f"{tag} transitions too uniform: {trans_set}")
                self.assertEqual(pipeline._lint_shots_visuals(cd, aspect="9x16", topic=tp), [], msg=tag)
                self.assertLessEqual(cd.count("SETS.tonyLab("), 1, msg=tag)
            themes_a = set(re.findall(r"theme:\s*'([A-Za-z]+)'", code_a))
            themes_b = set(re.findall(r"theme:\s*'([A-Za-z]+)'", code_b))
            self.assertTrue(themes_a != themes_b or re.findall(r"Props3D\.(\w+)", code_a) != re.findall(r"Props3D\.(\w+)", code_b))

        # 6. Recent scene history formatter tracks prior themes/rigs for prompt diversity
        hist_summary = pipeline._recent_scene_signatures({
            "videos": [{"topic": "Test Topic", "metrics": {"scenes_used": ["thermalHeat", "pressureVesselRig"], "props_used": ["turbine_cutaway"]}}]
        })
        self.assertIn("thermalHeat", hist_summary)
        self.assertIn("pressureVesselRig", hist_summary)

    def test_bulletproof_fallback_qa_grade_tts_duration_guard_and_resumable_reset(self) -> None:
        import io
        import urllib.error
        import yaml
        import youtube_upload
        from unittest import mock

        # 1. discover_topic skips exclude_topics & shifts pillar cleanly for recovery runs
        with (
            mock.patch.object(pipeline, "_fetch_live_science_trends", return_value=[]),
            mock.patch.object(pipeline, "call_gemini", side_effect=RuntimeError("offline")),
            mock.patch.object(pipeline, "call_nvidia", side_effect=RuntimeError("offline")),
        ):
            t1 = pipeline.discover_topic({"videos": []}, "deep-dive")
            t2 = pipeline.discover_topic({"videos": []}, "deep-dive", exclude_topics=[t1["topic"]])
        self.assertNotEqual(t1["topic"], t2["topic"])

        # 2. deep-dive fallback evaluates Vision QA when contact sheet passes, unlocking >=7/10 when clean
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src" / "core").mkdir(parents=True)
            (proj / "data").mkdir()
            (proj / "review").mkdir()
            (proj / "review" / "all.jpg").write_bytes(b"fakejpeg")
            dd_lib = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "lib.js"
            (proj / "src" / "core" / "lib.js").write_text(dd_lib.read_text(encoding="utf-8"), encoding="utf-8")
            lines = [{"s": i * 3.0, "e": i * 3.0 + 2.8, "text": f"Beat {i} science."} for i in range(4)]
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")
            (proj / "script.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")

            def _fake_gem(prompt, **kwargs):
                if kwargs.get("image_path") is not None:
                    return json.dumps({"status": "PASS", "overall_score": 8, "issues": []})
                raise RuntimeError("codegen offline")

            def _fake_run(cmd, cwd=None, check=True, extra_env=None):
                s = " ".join(str(x) for x in cmd)
                if "cues" in s and (Path(cwd) / "data" / "cues.json").exists() is False:
                    (Path(cwd) / "data" / "cues.json").write_text(
                        json.dumps({"duration": 12.0, "cues": [{"t": 0.1, "type": "whoosh"}], "transitions": []}),
                        encoding="utf-8",
                    )
                if "check" in s:
                    (Path(cwd) / "data" / "cues.json").write_text(
                        json.dumps({"duration": 12.0, "cues": [{"t": 0.1, "type": "whoosh"}], "transitions": []}),
                        encoding="utf-8",
                    )
                    return subprocess.CompletedProcess(cmd, 0, "CHECK OK\n", "")
                return subprocess.CompletedProcess(cmd, 0, "OK\n", "")

            with (
                mock.patch.object(pipeline, "_build_shots_prompt", return_value="prompt"),
                mock.patch.object(pipeline, "plan_storyboard", return_value=[]),
                mock.patch.object(pipeline, "call_gemini", side_effect=_fake_gem),
                mock.patch.object(pipeline, "build_overlays_json", return_value={"overlays": []}),
                mock.patch.object(pipeline, "_run", side_effect=_fake_run),
                mock.patch.object(pipeline, "check_contact_sheet_frames", return_value={"passed": True, "flagged_shots": [], "issues": []}),
            ):
                qa_ok, qa_score = pipeline.generate_and_verify_shots(
                    proj, "deep-dive", {"topic": "How lightning strikes"}, aspect="9x16", storyboard=[]
                )
            self.assertTrue(qa_ok)
            self.assertEqual(qa_score, 8)

        # 3. produce_segment runs [qa-retry] when Pass 1 returns (True, 6) AND auto-fits 9:16 TTS > 56.5s
        with tempfile.TemporaryDirectory() as td:
            work_dir = Path(td)
            voice_calls: list[float] = []

            def _fake_seg_run(cmd, cwd=None, check=True, extra_env=None):
                s = " ".join(str(x) for x in cmd)
                if "new_video.sh" in s:
                    p = Path(cmd[-1]) / cmd[-3]
                    (p / "data").mkdir(parents=True, exist_ok=True)
                    (p / "src").mkdir(parents=True, exist_ok=True)
                    (p / "renders").mkdir(parents=True, exist_ok=True)
                    (p / "review").mkdir(parents=True, exist_ok=True)
                    (p / "renders" / f"{p.name}.mp4").write_bytes(b"mp4")
                elif "voice.py" in s:
                    p = Path(cmd[-1])
                    sc = json.loads((p / "script.json").read_text(encoding="utf-8"))
                    spd = float(sc.get("speed") or 1.04)
                    voice_calls.append(spd)
                    (p / "data" / "narration.wav").write_bytes(b"0" * 20000)
                    dur = 61.5 if len(voice_calls) == 1 else 52.0
                    (p / "data" / "lines.json").write_text(
                        json.dumps({"duration": dur, "lines": [{"s": 0.0, "e": dur, "text": "Test."}]}),
                        encoding="utf-8",
                    )
                return subprocess.CompletedProcess(cmd, 0, "OK\n", "")

            with (
                mock.patch.object(pipeline, "ROOT", work_dir),
                mock.patch.object(pipeline, "write_script", return_value={"speed": 1.04, "lines": [{"text": "Test."}]}),
                mock.patch.object(pipeline, "_copy_repo_assets"),
                mock.patch.object(pipeline, "generate_and_verify_shots", side_effect=[(True, 6), (True, 8)]) as m_gen,
                mock.patch.object(pipeline, "sanitize_cues"),
                mock.patch.object(pipeline, "_run", side_effect=_fake_seg_run),
            ):
                pipeline.produce_segment(
                    {"topic": "Long Narration Auto Speed Fit", "style": "deep-dive"},
                    no_voice=False,
                    aspect="9x16",
                    fail_below_qa_score=pipeline.MIN_PUBLISH_QA_SCORE,
                )
            self.assertEqual(len(voice_calls), 2, msg=f"Should re-run voice.py when 9:16 duration > 56.5s: {voice_calls}")
            self.assertGreater(voice_calls[1], voice_calls[0])
            self.assertEqual(m_gen.call_count, 2, msg="Should trigger [qa-retry] when Pass 1 score < MIN_PUBLISH_QA_SCORE even if qa_ok=True")

        # 4. youtube_upload recovers cleanly from HTTP 410 resumable session expiry
        with tempfile.TemporaryDirectory() as td:
            mp4 = Path(td) / "short-episode.mp4"
            mp4.write_bytes(b"M" * 4096)
            init_count = {"n": 0}
            put_count = {"n": 0}

            class _FakeResp:
                def __init__(self, body: str = "{}", hdrs: dict[str, str] | None = None) -> None:
                    self._body = body.encode("utf-8")
                    self.headers = hdrs or {}
                def read(self) -> bytes:
                    return self._body
                def __enter__(self):
                    return self
                def __exit__(self, *args):
                    return False

            def _fake_urlopen(req, timeout=30):
                url = req.full_url if hasattr(req, "full_url") else str(req)
                if "uploadType=resumable" in url:
                    init_count["n"] += 1
                    return _FakeResp(hdrs={"Location": f"https://upload.example/sess-{init_count['n']}"})
                put_count["n"] += 1
                if put_count["n"] == 1:
                    raise urllib.error.HTTPError(url, 410, "Gone", {}, io.BytesIO(b'{"error":{"message":"Session expired"}}'))
                return _FakeResp(body='{"id":"vid410ok"}')

            with (
                mock.patch.object(youtube_upload, "find_existing_upload", return_value=None),
                mock.patch.object(youtube_upload, "_get_access_token", return_value="tok"),
                mock.patch.object(youtube_upload, "_backoff_sleep"),
                mock.patch("urllib.request.urlopen", side_effect=_fake_urlopen),
            ):
                up = youtube_upload.upload_video(
                    mp4,
                    title="Test 410 Recovery",
                    description="desc #shorts",
                    tags=["shorts"],
                    dedup=True,
                    ledger_path=Path(td) / "ledger.json",
                )
            self.assertEqual(up["id"], "vid410ok")
            self.assertEqual(init_count["n"], 2)
            self.assertEqual(put_count["n"], 2)

        # 5. Workflow structure guarantees: off-peak dual crons, stdlib guard, recovery retry, publish_unlisted backup, and 3 keys in reply-comments
        shorts_txt = (ROOT / ".github" / "workflows" / "weekly-shorts.yml").read_text(encoding="utf-8")
        shorts_wf = yaml.safe_load(shorts_txt)
        crons = [item["cron"] for item in (shorts_wf.get("on") or shorts_wf.get(True))["schedule"]]
        self.assertGreaterEqual(len(crons), 2)
        self.assertIn("--exclude-topics", shorts_txt)
        self.assertIn("publish_unlisted.py", shorts_txt)
        self.assertNotIn("from pipeline import", shorts_txt)

        reply_txt = (ROOT / ".github" / "workflows" / "reply-comments.yml").read_text(encoding="utf-8")
        self.assertIn("GEMINI_API_KEY_2", reply_txt)
        self.assertIn("GEMINI_API_KEY_3", reply_txt)

    def test_v6_bulletproof_3d_rig_polymorphism_scope_and_low_score_fallback(self) -> None:
        # 1. Node ESM runtime test: every Props3D, FX3D & SETS.insides() rig is a genuine Object3D with .group & .material
        dd_example = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example"
        three_url = (dd_example / "vendor" / "three.module.js").resolve().as_uri()
        addons_url = (dd_example / "vendor" / "addons").resolve().as_uri() + "/"
        props_url = (dd_example / "src" / "core" / "props3d.js").resolve().as_uri()
        fx_url = (dd_example / "src" / "core" / "fx3d.js").resolve().as_uri()
        sets_url = (dd_example / "src" / "core" / "sets.js").resolve().as_uri()

        mjs_code = f"""
import {{ register }} from 'node:module';
const loaderSrc = `export async function resolve(spec, ctx, next) {{
  if (spec === 'three') return {{ shortCircuit: true, url: {json.dumps(three_url)} }};
  if (spec.startsWith('three/addons/')) return {{ shortCircuit: true, url: {json.dumps(addons_url)} + spec.slice('three/addons/'.length) }};
  return next(spec, ctx);
}}`;
register('data:text/javascript;base64,' + Buffer.from(loaderSrc).toString('base64'));
const fakeCtx = new Proxy({{
  createLinearGradient() {{ return {{ addColorStop() {{}} }}; }},
  createRadialGradient() {{ return {{ addColorStop() {{}} }}; }},
  createImageData(w, h) {{ return {{ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }}; }},
  getImageData(x, y, w, h) {{ return {{ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }}; }},
  measureText() {{ return {{ width: 40 }}; }},
}}, {{ get(t, k) {{ return k in t ? t[k] : () => {{}}; }} }});
globalThis.document = {{ createElement: () => ({{ width: 256, height: 256, getContext: () => fakeCtx }}) }};

const THREE = await import('three');
const Props3D = await import({json.dumps(props_url)});
const FX3D = await import({json.dumps(fx_url)});
const SETS = await import({json.dumps(sets_url)});

const sc = new THREE.Scene();
const rigs = [
  Props3D.dnaHelix(), Props3D.blackHoleCore(), Props3D.lightningArc(), Props3D.scannerRig(),
  Props3D.turbineCutaway(), Props3D.planetOrb('earth'), Props3D.aerospaceCraft('capsule'),
  Props3D.aerospaceCraft('aircraft'), Props3D.aerospaceCraft('rocket'), Props3D.aerospaceCraft('satellite'),
  Props3D.shockwaveBlast(), Props3D.brainNeuralRig(), Props3D.submarineRig(), Props3D.cutawayChamber(),
  Props3D.eyeRetinaRig(), Props3D.pressureVesselRig(), Props3D.opticalBenchRig(), Props3D.molecularLatticeRig(),
  Props3D.geoCoreCutaway(), Props3D.pendulumClockworkRig(), Props3D.earCochleaRig(),
];
for (const r of rigs) {{
  if (!r.isObject3D || r.group !== r) throw new Error('Props3D rig must be Object3D with .group === self');
  sc.add(r);
  r.scale.setScalar(0.45);
  r.material.color.set('#ffffff');
  r.material.emissive.set('#44aaee');
  r.update(0.5, 0.7);
  if (Math.abs(r.scale.x - 0.45) > 1e-6) throw new Error('Rig .update() overwrote root scale: ' + r.scale.x);
}}
const arc = Props3D.lightningArc();
if (arc.children.length < 35) throw new Error('lightningArc missing pedestal/terminal apparatus: ' + arc.children.length);
const ins = SETS.insides();
if (!ins.isObject3D || ins.group !== ins) throw new Error('SETS.insides() must be Object3D with .group === self');
sc.add(ins);
const parts = FX3D.particleSystem({{ count: 20 }});
const waves = FX3D.wavePulses({{ count: 3 }});
for (const fx of [parts, waves]) {{
  if (!fx.isObject3D || !fx.group) throw new Error('FX3D output must be Object3D with .group');
  sc.add(fx);
  fx.scale.setScalar(0.9);
  fx.material.color.set('#ffffff');
  if (fx.material.emissive) fx.material.emissive.set('#2299ff');
  fx.update(0.5);
}}
sc.add(parts.points);
console.log('RIG_POLY_OK:' + rigs.length);
"""
        with tempfile.TemporaryDirectory() as td:
            mjs_path = Path(td) / "verify_rigs.mjs"
            mjs_path.write_text(mjs_code, encoding="utf-8")
            node_res = subprocess.run(["node", str(mjs_path)], capture_output=True, text=True, check=False)
            self.assertEqual(node_res.returncode, 0, msg=f"stderr={node_res.stderr}\nstdout={node_res.stdout}")
            self.assertIn("RIG_POLY_OK:21", node_res.stdout)

        # 2. Anatomy scope tie-breaker: brain + muscle (without primary torso organs) classifies as 'brain', not 'torso'
        self.assertEqual(
            storyboard_qa._classify_anatomy_scope("The Real Zombie Fungus Mechanism hijacks ant brain and muscle movement"),
            "brain",
        )
        self.assertEqual(
            storyboard_qa._classify_anatomy_scope("How your lungs and brain survive low oxygen"),
            "torso",
        )

        # 3. 9:16 fallback layout: xrayStage uses scannerRig around Tony (no behind-chest sphere) and 0.36 maxRadius
        with tempfile.TemporaryDirectory() as td:
            p_heart = Path(td) / "heart"
            p_brain = Path(td) / "brain"
            for p, texts in (
                (p_heart, ["Your lungs pull oxygen into your chest.", "Red blood cells transport oxygen fast.", "Arteries pulse under pressure.", "Your heart beats harder to compensate."]),
                (p_brain, ["The zombie fungus invades the brain.", "It hijacks muscle fibers from inside.", "Neurons misfire on command.", "The host climbs toward sunlight."]),
            ):
                (p / "data").mkdir(parents=True)
                lines = [{"s": i * 3.0, "e": i * 3.0 + 2.8, "text": txt} for i, txt in enumerate(texts)]
                (p / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
                (p / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")

            heart_js = pipeline.generate_safe_fallback_deep_dive_shots_js(p_heart, {"topic": "How lungs fuel the heart underwater"}, aspect="9x16")
            self.assertIn("Props3D.scannerRig({ ringCol: '#4FD1E8' })", heart_js)
            self.assertNotIn("0.95, -0.24", heart_js)
            self.assertIn("IS_WIDE ? 0.68 : 0.36", heart_js)
            self.assertIn("IS_WIDE ? 0.56 : 0.21", heart_js)
            self.assertIn("IS_WIDE ? 0.92 : 0.84", heart_js)

            brain_js = pipeline.generate_safe_fallback_deep_dive_shots_js(p_brain, {"topic": "The Real Zombie Fungus Mechanism"}, aspect="9x16")
            self.assertIn("_IS_TORSO_ANATOMY = false", brain_js)
            self.assertIn("Props3D.brainNeuralRig", brain_js)
            self.assertNotIn("SETS.xrayStage(E)", brain_js)

        # 4. Low-score Vision QA fallback path sets used_fallback=True and runs Vision QA grading on replacement sheet
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src" / "core").mkdir(parents=True)
            (proj / "data").mkdir()
            (proj / "review").mkdir()
            (proj / "review" / "all.jpg").write_bytes(b"fakejpeg")
            (proj / "src" / "core" / "lib.js").write_text(
                (dd_example / "src" / "core" / "lib.js").read_text(encoding="utf-8"),
                encoding="utf-8",
            )
            lines = [{"s": i * 3.0, "e": i * 3.0 + 2.8, "text": f"Beat {i} science."} for i in range(4)]
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")
            (proj / "script.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")

            valid_llm_js = pipeline.generate_safe_fallback_deep_dive_shots_js(proj, {"topic": "How lightning works"}, aspect="9x16")
            vqa_calls = {"n": 0}

            def _fake_gem(prompt, **kwargs):
                if kwargs.get("image_path") is not None:
                    vqa_calls["n"] += 1
                    if vqa_calls["n"] <= 4:
                        return json.dumps({"status": "FIX", "overall_score": 4, "issues": ["weak framing"]})
                    return json.dumps({"status": "PASS", "overall_score": 8, "issues": []})
                if "visual_patches" in prompt:
                    return json.dumps({"issues": [], "visual_patches": []})
                return f"```js\n{valid_llm_js}\n```"

            def _fake_run(cmd, cwd=None, check=True, extra_env=None):
                s = " ".join(str(x) for x in cmd)
                if "cues" in s or "check" in s:
                    (Path(cwd) / "data" / "cues.json").write_text(
                        json.dumps({"duration": 12.0, "cues": [{"t": 0.1, "type": "whoosh"}], "transitions": []}),
                        encoding="utf-8",
                    )
                    return subprocess.CompletedProcess(cmd, 0, "CHECK OK\n", "")
                return subprocess.CompletedProcess(cmd, 0, "OK\n", "")

            with (
                mock.patch.object(pipeline, "_build_shots_prompt", return_value="prompt"),
                mock.patch.object(pipeline, "plan_storyboard", return_value=[]),
                mock.patch.object(pipeline, "call_gemini", side_effect=_fake_gem),
                mock.patch.object(pipeline, "build_overlays_json", return_value={"overlays": []}),
                mock.patch.object(pipeline, "_run", side_effect=_fake_run),
                mock.patch.object(pipeline, "check_contact_sheet_frames", return_value={"passed": True, "flagged_shots": [], "issues": []}),
            ):
                qa_ok, qa_score = pipeline.generate_and_verify_shots(
                    proj, "deep-dive", {"topic": "How lightning works"}, aspect="9x16", storyboard=[], allow_score_fallback=True
                )
            self.assertTrue(qa_ok)
            self.assertEqual(qa_score, 8)
            self.assertEqual(vqa_calls["n"], 5, msg="Expected 4 initial QA rounds + 1 fallback sheet grading call")

    def test_v6_backup_plans_script_voice_words_render_history_and_upload(self) -> None:
        import urllib.error
        import yaml

        # 1. Corrupt history.json recovers cleanly instead of crashing pipeline startup
        with tempfile.TemporaryDirectory() as td:
            hist_p = Path(td) / "history.json"
            hist_p.write_text("{corrupt json", encoding="utf-8")
            with mock.patch.object(pipeline, "HISTORY_PATH", hist_p):
                recovered = pipeline.load_history()
            self.assertEqual(recovered.get("videos"), [])

        # 2. Emergency script fallback produces valid speakable script when Gemini + NVIDIA both fail
        with (
            mock.patch.object(pipeline, "research_topic_facts", side_effect=RuntimeError("offline")),
            mock.patch.object(pipeline, "_draft_best_line0_hook", return_value=None),
            mock.patch.object(pipeline, "call_gemini", side_effect=RuntimeError("gemini down")),
            mock.patch.object(pipeline, "call_nvidia", side_effect=RuntimeError("nvidia down")),
        ):
            sc = pipeline.write_script({"topic": "Why lightning strikes tall buildings", "style": "deep-dive"})
        self.assertGreaterEqual(len(sc.get("lines") or []), 6)
        self.assertTrue(all(ln.get("caps") for ln in sc["lines"]))

        # 3. produce_segment backups: voice sanitize+am_michael retry, 9:16 >57.5s trim, words.py inline backup, and single-worker render retry
        with tempfile.TemporaryDirectory() as td:
            work_dir = Path(td)
            voice_calls: list[dict] = []
            render_envs: list[dict | None] = []

            def _fake_backup_run(cmd, cwd=None, check=True, extra_env=None):
                s = " ".join(str(x) for x in cmd)
                if "new_video.sh" in s:
                    p = Path(cmd[-1]) / cmd[-3]
                    (p / "data").mkdir(parents=True, exist_ok=True)
                    (p / "src").mkdir(parents=True, exist_ok=True)
                    (p / "renders").mkdir(parents=True, exist_ok=True)
                    (p / "review").mkdir(parents=True, exist_ok=True)
                    (p / "renders" / f"{p.name}.mp4").write_bytes(b"mp4")
                    return subprocess.CompletedProcess(cmd, 0, "OK\n", "")
                if "voice.py" in s:
                    p = Path(cmd[-1])
                    sc_doc = json.loads((p / "script.json").read_text(encoding="utf-8"))
                    voice_calls.append({"voice": sc_doc.get("voice"), "speed": sc_doc.get("speed"), "n": len(sc_doc.get("lines") or [])})
                    if len(voice_calls) == 1:
                        raise RuntimeError("transient voice phonemizer crash on odd glyph")
                    # Call 2: long 62s narration triggers speed-fit; Call 3: still 58.2s triggers trim; Call 4: 48s clean!
                    dur = 62.0 if len(voice_calls) == 2 else (58.2 if len(voice_calls) == 3 else 48.0)
                    (p / "data" / "narration.wav").write_bytes(b"0" * 20000)
                    n_cur = len(sc_doc.get("lines") or [])
                    step = dur / max(1, n_cur)
                    lns = [
                        {"i": i, "text": ln["text"], "start": round(i * step, 2), "end": round((i + 0.9) * step, 2)}
                        for i, ln in enumerate(sc_doc.get("lines") or [])
                    ]
                    (p / "data" / "lines.json").write_text(json.dumps({"duration": dur, "lines": lns}), encoding="utf-8")
                    return subprocess.CompletedProcess(cmd, 0, "OK\n", "")
                if "words.py" in s:
                    raise RuntimeError("whisper segfault")
                if "capture.mjs" in s and "video" in s:
                    render_envs.append(extra_env)
                    if len(render_envs) == 1:
                        raise RuntimeError("parallel SwiftShader OOM")
                    return subprocess.CompletedProcess(cmd, 0, "OK\n", "")
                return subprocess.CompletedProcess(cmd, 0, "OK\n", "")

            long_script = {
                "voice": "0.75*am_onyx+0.25*am_echo",
                "speed": 1.04,
                "lines": [{"text": f"Beat {i} test words.", "caps": f"*BEAT {i}"} for i in range(10)],
            }
            with (
                mock.patch.object(pipeline, "ROOT", work_dir),
                mock.patch.object(pipeline, "write_script", return_value=long_script),
                mock.patch.object(pipeline, "_copy_repo_assets"),
                mock.patch.object(pipeline, "generate_and_verify_shots", return_value=(True, 8)),
                mock.patch.object(pipeline, "sanitize_cues"),
                mock.patch.object(pipeline, "_run", side_effect=_fake_backup_run),
            ):
                proj, _, _, _ = pipeline.produce_segment(
                    {"topic": "Backup Plan Verification", "style": "deep-dive"},
                    no_voice=False,
                    aspect="9x16",
                    fail_below_qa_score=7,
                )
            self.assertEqual(len(voice_calls), 4)
            self.assertEqual(voice_calls[1]["voice"], "am_michael")
            self.assertLess(voice_calls[3]["n"], 10)
            self.assertTrue((proj / "data" / "words.json").exists())
            self.assertEqual(len(render_envs), 2)
            self.assertEqual((render_envs[1] or {}).get("CAPTURE_WORKERS"), "1")

        # 4. Vision QA fallback grading offline does NOT abort an already chrome+sheet verified fallback
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src" / "core").mkdir(parents=True)
            (proj / "data").mkdir()
            (proj / "review").mkdir()
            (proj / "review" / "all.jpg").write_bytes(b"fakejpeg")
            (proj / "src" / "core" / "lib.js").write_text(
                (ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "lib.js").read_text(encoding="utf-8"),
                encoding="utf-8",
            )
            lines = [{"s": i * 3.0, "e": i * 3.0 + 2.8, "text": f"Beat {i} physics."} for i in range(4)]
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([]), encoding="utf-8")
            (proj / "script.json").write_text(json.dumps({"lines": lines}), encoding="utf-8")

            def _fake_offline_vqa_run(cmd, cwd=None, check=True, extra_env=None):
                if "cues" in cmd or "check" in cmd:
                    (Path(cwd) / "data" / "cues.json").write_text(
                        json.dumps({"duration": 12.0, "cues": [{"t": 0.1, "type": "whoosh"}], "transitions": []}),
                        encoding="utf-8",
                    )
                return subprocess.CompletedProcess(cmd, 0, "CHECK OK\n", "")

            with (
                mock.patch.object(pipeline, "_build_shots_prompt", return_value="prompt"),
                mock.patch.object(pipeline, "plan_storyboard", return_value=[]),
                mock.patch.object(pipeline, "call_gemini", side_effect=RuntimeError("all vision keys offline")),
                mock.patch.object(pipeline, "build_overlays_json", return_value={"overlays": []}),
                mock.patch.object(pipeline, "_run", side_effect=_fake_offline_vqa_run),
                mock.patch.object(pipeline, "check_contact_sheet_frames", return_value={"passed": True, "flagged_shots": [], "issues": []}),
            ):
                qa_ok, qa_score = pipeline.generate_and_verify_shots(
                    proj, "deep-dive", {"topic": "How lightning strikes"}, aspect="9x16", storyboard=[]
                )
            self.assertTrue(qa_ok)
            self.assertGreaterEqual(qa_score, pipeline.MIN_PUBLISH_QA_SCORE)

        # 5. Scheduled upload failure falls back cleanly to unlisted upload + Plan C exists in weekly-shorts.yml
        wf_txt = (ROOT / ".github" / "workflows" / "weekly-shorts.yml").read_text(encoding="utf-8")
        wf_obj = yaml.safe_load(wf_txt)
        self.assertIsInstance(wf_obj, dict)
        self.assertIn('[recovery-plan-c]', wf_txt)
        self.assertIn('--style "inside-out"', wf_txt)


if __name__ == "__main__":
    unittest.main()
