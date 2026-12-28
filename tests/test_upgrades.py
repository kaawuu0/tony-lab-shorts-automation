"""Unit & integration tests for The Tony Lab Phase 1-3 clean-room upgrades."""
from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import backlot_viewer
import music_library
import open_archive
import pipeline
import reference_analyzer
import storyboard_qa
import style_bridge
import yt_quality


class TestPhase1StoryboardQA(unittest.TestCase):
    def test_lint_storyboard_flags_slideshow_and_domain_errors(self) -> None:
        bad_board = [
            {
                "line": 0,
                "literal_visual": "Tony standing alone",
                "environment": "labScene",
                "focal_layout": "Host Hook",
                "tony": "full",
                "organ": "none",
                "sprites_or_assets": [],
                "motion": "static",
                "header_pill": "SPACE HOOK",
            },
            {
                "line": 1,
                "literal_visual": "empty background",
                "environment": "labScene",
                "focal_layout": "Host Hook",
                "tony": "xray",
                "organ": "none",
                "sprites_or_assets": [],
                "motion": "none",
                "header_pill": "SPACE HOOK",
            },
        ]
        res = storyboard_qa.lint_storyboard(bad_board, topic="How black holes form", aspect="9x16")
        self.assertIn(res["verdict"], ("revise", "fail"))
        self.assertGreater(res["score"], 2.0)
        joined = " ".join(res["violations"])
        self.assertIn("repeat environment", joined)
        self.assertIn("missing sprites_or_assets", joined)
        self.assertIn("S01", joined)
        self.assertIn("anatomy/X-ray", joined)
        self.assertIn("repeats header_pill", joined)

    def test_lint_storyboard_passes_strong_plan(self) -> None:
        good_board = [
            {
                "line": 0,
                "literal_visual": "Glowing accretion disk swirling beside surprised Tony in lab.",
                "environment": "labScene",
                "focal_layout": "Host Hook",
                "tony": "full",
                "organ": "none",
                "sprites_or_assets": ["black_hole_accretion"],
                "motion": "spring pop-in and swirling rotation",
                "header_pill": "EVENT HORIZON",
            },
            {
                "line": 1,
                "literal_visual": "Detailed blueprint cross-section comparing light rays bending around mass.",
                "environment": "blueprintScene",
                "focal_layout": "Illustrated Mechanism",
                "tony": "none",
                "organ": "none",
                "sprites_or_assets": ["K.planet", "K.arrow"],
                "motion": "curved photon rays trace past sphere",
                "header_pill": "LIGHT BENDS",
            },
            {
                "line": 2,
                "literal_visual": "Deep space nebula with spinning neutron star pulsing cyan beams.",
                "environment": "spaceScene",
                "focal_layout": "Microscope Comparison",
                "tony": "none",
                "organ": "none",
                "sprites_or_assets": ["neutron_star_pulsar"],
                "motion": "slow camera push-in with polar beam sweep",
                "header_pill": "DEAD STAR",
            },
            {
                "line": 3,
                "literal_visual": "Tony pointing toward glowing Earth shield and aurora ribbons.",
                "environment": "skyScene",
                "focal_layout": "Twist Outro",
                "tony": "full",
                "organ": "none",
                "sprites_or_assets": ["aurora_magnetosphere"],
                "motion": "aurora ribbon wave drift and spring badge",
                "header_pill": "STAY SAFE",
            },
        ]
        res = storyboard_qa.lint_storyboard(
            good_board,
            topic="How black holes bend light",
            available_sprites=["black_hole_accretion", "neutron_star_pulsar", "aurora_magnetosphere"],
        )
        self.assertEqual(res["verdict"], "strong", msg=str(res))
        self.assertEqual(res["violations"], [])

    def test_validate_composition_inputs_detects_truncation_and_missing_sprite(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "data").mkdir()
            (proj / "src").mkdir()
            (proj / "data" / "lines.json").write_text(json.dumps({
                "lines": [{"s": 0.0, "e": 5.0, "text": "hello world"}, {"s": 5.1, "e": 10.0, "text": "second line"}]
            }), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([
                {"w": "hello", "s": 0.0, "e": 0.4, "line": 0},
                {"w": "world", "s": 0.4, "e": 0.9, "line": 0},
                {"w": "second", "s": 5.1, "e": 5.5, "line": 1},
            ]), encoding="utf-8")
            (proj / "data" / "cues.json").write_text(json.dumps({
                "duration": 7.0,
                "cues": [],
                "transitions": [],
            }), encoding="utf-8")
            (proj / "src" / "shots.js").write_text(
                "const x = Wd('missing', 0); K.sprite('nonexistent_unicorn', 100, 100, 200);",
                encoding="utf-8",
            )
            res = storyboard_qa.validate_composition_inputs(proj, aspect="9x16", curated_assets=["shark"])
            self.assertFalse(res["valid"])
            self.assertTrue(any("truncates narration" in e for e in res["errors"]))
            self.assertTrue(any("nonexistent_unicorn" in w for w in res["warnings"]))
            self.assertTrue(any("Wd('missing'" in w for w in res["warnings"]))

    def test_contact_sheet_detects_black_flat_dup_and_tony_only(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sheet_p = Path(td) / "all.jpg"
            # 2x2 grid for 4 shots @ 16:9 (tile=640x360, pad=6)
            w, h, pad = 640 * 2 + 6, 360 * 2 + 6, 6
            canvas = np.zeros((h, w, 3), dtype=np.uint8)
            # Tile 1 (S01): colorful noisy pattern (good)
            rng = np.random.default_rng(7)
            canvas[0:360, 0:640] = rng.integers(30, 240, size=(360, 640, 3), dtype=np.uint8)
            # Tile 2 (S02): nearly black blank frame
            canvas[0:360, 646:1286] = 4
            # Tile 3 (S03): flat solid teal frame
            canvas[366:726, 0:640] = (20, 90, 120)
            # Tile 4 (S04): identical copy of S03
            canvas[366:726, 646:1286] = (20, 90, 120)
            Image.fromarray(canvas).save(sheet_p, format="JPEG", quality=95)

            shots_code = """
            { id: 'S01', drawFg() { K.man({ x: 380, y: 780 }); K.planet(1200, 460, 160, 'mars'); } }
            { id: 'S02', drawFg() { K.man({ x: 380, y: 780 }); } }
            """
            res = storyboard_qa.check_contact_sheet_frames(sheet_p, 4, aspect="16x9", shots_code=shots_code)
            self.assertFalse(res["passed"])
            self.assertIn("S02", res["flagged_shots"])
            self.assertIn("S03", res["flagged_shots"])
            self.assertIn("S04", res["flagged_shots"])
            joined = " ".join(res["issues"])
            self.assertIn("blank/black", joined)
            self.assertIn("flat/empty", joined)
            self.assertIn("identical frame", joined)
            self.assertIn("Tony-only", joined)

    def test_pipeline_lint_flags_tony_only_shot(self) -> None:
        code = """
        import * as K from './core/kit.js';
        export function buildShots() {
          const S = [
            { id: 'S01', at: 0, drawFg(lt,d,t) { K.man({ x: 540, y: 900, t }); } },
            { id: 'S02', at: 2, drawFg(lt,d,t) { K.man({ x: 320, y: 900, t }); K.planet(740, 620, 160, 'earth'); } },
            { id: 'S03', at: 4, drawFg(lt,d,t) { K.atom(540, 650, 160, t); } },
            { id: 'S04', at: 6, drawFg(lt,d,t) { K.dna(540, 650, 320, t); } },
          ];
          return { shots: S, cues: [] };
        }
        """
        warns = pipeline._lint_shots_visuals(code, aspect="9x16")
        self.assertTrue(any("S01: Tony-only shot" in w for w in warns), msg=str(warns))
        self.assertFalse(any("S02:" in w for w in warns), msg=str(warns))


class TestPhase2OpenArchive(unittest.TestCase):
    def test_score_candidate_prefers_relevant_pd_high_res(self) -> None:
        hi = {
            "source": "nasa",
            "title": "Black Hole Accretion Disk Visualization",
            "description": "NASA supermassive black hole glowing disk",
            "width": 1280,
            "height": 720,
            "license": "Public Domain (NASA)",
        }
        lo = {
            "source": "openverse",
            "title": "Random Cat Photo",
            "description": "cute cat",
            "width": 320,
            "height": 200,
            "license": "CC-BY",
        }
        self.assertGreater(
            open_archive.score_candidate("black hole accretion disk", hi),
            open_archive.score_candidate("black hole accretion disk", lo),
        )

    def test_verify_and_save_image_rejects_tiny_and_saves_valid(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            tiny_buf = io.BytesIO()
            Image.new("RGB", (100, 100), (20, 40, 60)).save(tiny_buf, format="PNG")
            self.assertIsNone(open_archive._verify_and_save_image(tiny_buf.getvalue(), Path(td) / "tiny.jpg"))

            good_buf = io.BytesIO()
            Image.new("RGB", (1600, 900), (40, 120, 200)).save(good_buf, format="PNG")
            saved = open_archive._verify_and_save_image(good_buf.getvalue(), Path(td) / "good.jpg", max_side=1280)
            self.assertEqual(saved, (1280, 720))
            self.assertTrue((Path(td) / "good.jpg").exists())


class TestPhase3Tools(unittest.TestCase):
    def test_style_bridge_exports_tokens_and_css(self) -> None:
        pb = style_bridge.load_playbook()
        tokens = style_bridge.extract_theme_tokens(pb)
        css = style_bridge.to_css_vars(pb)
        self.assertEqual(tokens["cyan"], "#4FD1E8")
        self.assertEqual(tokens["gold"], "#FFD43B")
        self.assertIn("--tl-bg-dark", css)
        self.assertIn("Anti-Patterns", style_bridge.render_design_md(pb))

    def test_music_library_groups_and_picks_stems(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            (d / "tension_01.wav").write_bytes(b"RIFF")
            (d / "tension_02.wav").write_bytes(b"RIFF")
            (d / "wonder.mp3").write_bytes(b"ID3")
            grouped = music_library.list_stems(d)
            self.assertEqual(len(grouped["tension"]), 2)
            self.assertEqual(len(grouped["wonder"]), 1)
            picked = music_library.pick_stem("tension", seed="ep-123", music_dir=d)
            self.assertIsNotNone(picked)
            self.assertEqual(picked, music_library.pick_stem("tension", seed="ep-123", music_dir=d))

    def test_reference_analyzer_pacing_metrics(self) -> None:
        p = reference_analyzer._compute_pacing_metrics([2.0, 4.0, 6.5, 9.0, 11.0], 15.0)
        self.assertEqual(p["cut_count"], 5)
        self.assertGreater(p["cuts_per_10s"], 3.0)
        self.assertEqual(p["pace_band"], "fast")

    def test_backlot_viewer_discovers_workspace_runs(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            run_dir = work / "20261221-demo-short"
            (run_dir / "renders").mkdir(parents=True)
            (run_dir / "review").mkdir(parents=True)
            (run_dir / "stage").mkdir(parents=True)
            (run_dir / "renders" / "demo.mp4").write_bytes(b"mp4")
            (run_dir / "stage" / "bumper_02.mp4").write_bytes(b"bumper")
            (run_dir / "review" / "all.jpg").write_bytes(b"jpg")
            (run_dir / "review" / "vision_qa.json").write_text(
                json.dumps({"qa_ok": True, "qa_score": 8}),
                encoding="utf-8",
            )
            runs = backlot_viewer.discover_projects([work])
            self.assertEqual(len(runs), 1)
            self.assertEqual(runs[0]["id"], "20261221-demo-short")
            self.assertTrue(runs[0]["has_mp4"])
            self.assertEqual(runs[0]["qa_score"], 8)

    def test_requirements_covers_script_imports(self) -> None:
        import ast
        import re

        req_text = (ROOT / "requirements.txt").read_text(encoding="utf-8").lower()
        import_to_pkg = {
            "pil": "pillow",
            "yaml": "pyyaml",
            "numpy": "numpy",
            "scipy": "scipy",
        }
        optional_imports = {"youtube_transcript_api", "cv2"}
        stdlib = set(sys.stdlib_module_names)
        local = {p.stem for p in (ROOT / "scripts").glob("*.py")}
        missing: list[str] = []
        for p in sorted((ROOT / "scripts").glob("*.py")):
            tree = ast.parse(p.read_text(encoding="utf-8-sig"))
            for node in ast.walk(tree):
                mod = ""
                if isinstance(node, ast.Import) and node.names:
                    mod = node.names[0].name.split(".")[0]
                elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
                    mod = node.module.split(".")[0]
                if not mod or mod in stdlib or mod in local or mod in optional_imports:
                    continue
                pkg = import_to_pkg.get(mod.lower(), mod.lower())
                if not re.search(rf"^{re.escape(pkg)}\b", req_text, re.M):
                    missing.append(f"{p.name}:{mod}->{pkg}")
        self.assertEqual(missing, [], msg=f"Missing from requirements.txt: {missing}")

    def test_autofix_rewrites_hallucinated_kit_lib_calls(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "src").mkdir()
            (proj / "data").mkdir()
            (proj / "data" / "words.json").write_text(
                json.dumps([{"w": "hello", "s": 0.0, "e": 0.4, "line": 0}]),
                encoding="utf-8",
            )
            (proj / "src" / "shots.js").write_text(
                "import { ctx, C } from './core/lib.js';\n"
                "import * as K from './core/kit.js';\n"
                "export function buildShots() {\n"
                "  K.line([[0,0],[10,10]], C.cyan, 4);\n"
                "  K.circle(100, 100, 20, C.yellow);\n"
                "  K.gridScene(0);\n"
                "  return { shots: [], cues: [] };\n"
                "}\n",
                encoding="utf-8",
            )
            pipeline._autofix_shots_js(proj)
            fixed = (proj / "src" / "shots.js").read_text(encoding="utf-8")
            self.assertNotIn("K.line(", fixed)
            self.assertNotIn("K.circle(", fixed)
            self.assertNotIn("K.gridScene(", fixed)
            self.assertIn("K.blueprintScene(", fixed)
            self.assertIn("line", fixed.split("from './core/lib.js'")[0])
            self.assertIn("circle", fixed.split("from './core/lib.js'")[0])

    def test_macro_storyboard_lint_checks_line_coverage(self) -> None:
        macro_ok = [
            {
                "lines": [0, 1],
                "literal_visual": "Split hook showing orange fault tile over dark grid with Tony shocked.",
                "environment": "splitHook",
                "focal_layout": "Split Hook",
                "sprites_or_assets": ["tectonic_crust_slice"],
                "motion": "slow camera push-in on fault boundary",
                "header_pill": "MACH PULSE",
            },
            {
                "lines": [2, 3],
                "literal_visual": "Diorama map showing glowing crack drifting past clay blocks.",
                "environment": "dioramaScene",
                "focal_layout": "Diorama Drift",
                "sprites_or_assets": ["K.explosion"],
                "motion": "slow drift across saffron fault tile",
                "header_pill": "SONIC BOOM",
            },
            {
                "lines": [4, 5],
                "literal_visual": "Clay town streets shaking as red shockwave hits skyline.",
                "environment": "clayTownScene",
                "focal_layout": "Illustrated Mechanism",
                "sprites_or_assets": ["citySkyline"],
                "motion": "wide reveal pulling back over town",
                "header_pill": "STEEL SNAPS",
            },
        ]
        res_ok = storyboard_qa.lint_storyboard(
            macro_ok,
            topic="Mach pulse earthquakes",
            available_sprites=["tectonic_crust_slice"],
            curated_assets=["citySkyline"],
            expected_lines=6,
        )
        self.assertEqual(res_ok["verdict"], "strong", msg=str(res_ok))
        res_gap = storyboard_qa.lint_storyboard(
            macro_ok[:2],
            topic="Mach pulse earthquakes",
            available_sprites=["tectonic_crust_slice"],
            expected_lines=6,
        )
        self.assertTrue(any("uncovered" in v for v in res_gap["violations"]))

    def test_build_overlays_json_resolves_words_and_clamps_caption_band(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "data" / "media").mkdir(parents=True)
            (proj / "src").mkdir()
            (proj / "data" / "lines.json").write_text(json.dumps({
                "duration": 12.0,
                "lines": [
                    {"i": 0, "s": 0.0, "e": 2.5, "text": "Why does this earthquake snap 10 steel beams?"},
                    {"i": 1, "s": 2.6, "e": 5.2, "text": "Not slow waves, not weak tremors, not warning."},
                    {"i": 2, "s": 5.3, "e": 8.0, "text": "So why do buildings shatter like glass?"},
                ],
            }), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([
                {"w": "Why", "line": 0, "s": 0.0, "e": 0.3},
                {"w": "earthquake", "line": 0, "s": 0.35, "e": 0.9},
                {"w": "Not", "line": 1, "s": 2.6, "e": 2.9},
                {"w": "slow", "line": 1, "s": 2.95, "e": 3.3},
                {"w": "why", "line": 2, "s": 5.6, "e": 5.9},
                {"w": "shatter", "line": 2, "s": 6.4, "e": 6.9},
            ]), encoding="utf-8")
            (proj / "data" / "media" / "manifest.json").write_text(
                json.dumps({"media": {"fault_photo": {"file": "fault_photo.jpg"}}}),
                encoding="utf-8",
            )
            (proj / "src" / "shots.js").write_text("import * as K from './core/kit.js';", encoding="utf-8")
            board = [{
                "lines": [0, 2],
                "overlays": [
                    {"type": "arrow", "word": "earthquake", "line": 0, "placement": "top"},
                    {"type": "label", "word": "shatter", "line": 2, "text": "SUPERSHEAR", "style": "neon", "y": 1500},
                ],
            }]
            doc = pipeline.build_overlays_json(proj, board, aspect="9x16")
            self.assertEqual(doc["handle"], "@thetonylab")
            labels = [o for o in doc["overlays"] if o["type"] == "label"]
            self.assertTrue(labels and labels[0]["y"] <= 1200, msg=str(labels))
            types = {o["type"] for o in doc["overlays"]}
            self.assertTrue({"arrow", "label", "x", "question", "circle"}.issubset(types), msg=str(doc))
            val = storyboard_qa.validate_composition_inputs(proj, aspect="9x16", curated_assets=["shark"])
            self.assertTrue(val["valid"], msg=str(val))
            self.assertFalse(any("collides with caption band" in w for w in val["warnings"]), msg=str(val))

    def test_analyze_script_beats_scores_9_beat_flow(self) -> None:
        script = {
            "lines": [
                {"text": "Why does your body snap this 1 bone?"},
                {"text": "Not by accident, not by weakness."},
                {"text": "Sixty pounds of force hits your shoulder first."},
                {"text": "So why does your collarbone break before your spine?"},
                {"text": "Because one clean break saves three vital nerves."},
            ]
        }
        ev = yt_quality.analyze_script_beats(script)
        self.assertTrue(ev["beats"]["hook_strong"])
        self.assertTrue(ev["beats"]["has_x_contrast"])
        self.assertTrue(ev["beats"]["has_concrete_scale"])
        self.assertTrue(ev["beats"]["has_pivot_question"])
        self.assertEqual(ev["pivot_lines"], [3])

    def test_kaggle_build_prop_prompt_plate_and_character_sheet(self) -> None:
        sys.path.insert(0, str(ROOT / "kaggle" / "prop_gen"))
        import generate_props

        p_prop, n_prop = generate_props.build_prop_prompt({"name": "prism", "subject": "glass prism", "cutout": True})
        self.assertIn("pure solid flat stark white background", p_prop)
        self.assertIn("watermark", n_prop)

        p_plate, n_plate = generate_props.build_prop_prompt({"name": "fault_map", "subject": "extruded map", "mode": "plate", "cutout": False})
        self.assertIn("miniature tabletop diorama", p_plate)
        self.assertIn("arrows", n_plate)

        p_sheet, _ = generate_props.build_prop_prompt({"name": "tony_ref", "subject": "man in dark navy tee", "mode": "character_sheet"})
        self.assertIn("character turnaround reference sheet", p_sheet)


if __name__ == "__main__":
    unittest.main()
