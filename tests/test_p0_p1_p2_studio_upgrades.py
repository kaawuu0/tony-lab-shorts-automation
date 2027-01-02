"""Regression tests for P0/P1/P2 studio upgrades: visual declutter, domain locks, camera/acting polish, and word-synced Foley SFX."""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import sys

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import pipeline  # noqa: E402
import qa_gate  # noqa: E402
import yt_quality  # noqa: E402

LOOK2D_JS = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "look2d.js"
CAPTIONS_JS = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "captions.js"
MAIN_JS = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "main.js"
SETS_JS = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "sets.js"
HUMAN_JS = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "human.js"


class TestP0VisualDeclutterAndDomains(unittest.TestCase):
    """P0: clean 2D chrome, off-by-default beat HUD, and domain-locked 3D rig selection."""

    def test_main_js_hides_beat_hud_by_default(self):
        src = MAIN_JS.read_text(encoding="utf-8")
        self.assertIn("OP._showHud = script.stage_hud === true;", src)

    def test_captions_portrait_bounds_stay_below_character_knees(self):
        src = CAPTIONS_JS.read_text(encoding="utf-8")
        self.assertIn("size: 96", src)
        self.assertIn("minY: 1340", src)
        self.assertIn("y: 1495", src)

    def test_look2d_exports_keyword_counter_and_bare_callout3d(self):
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            (tdir / "lib.js").write_text((LOOK2D_JS.parent / "lib.js").read_text(encoding="utf-8"), encoding="utf-8")
            (tdir / "look2d.js").write_text(LOOK2D_JS.read_text(encoding="utf-8"), encoding="utf-8")
            (tdir / "engine.js").write_text(
                "export const W = 1080, H = 1920, IS_WIDE = false, SAFE = { cx: 540, cy: 680, pillY: 165 };\n",
                encoding="utf-8",
            )
            script = f"""
            import * as K2D from {json.dumps((tdir / 'look2d.js').as_uri())};
            import {{ setCtx }} from {json.dumps((tdir / 'lib.js').as_uri())};
            const ops = [];
            const stubCtx = {{
              save: () => ops.push('save'),
              restore: () => ops.push('restore'),
              translate: (x, y) => ops.push(['translate', x, y]),
              scale: () => {{}},
              beginPath: () => {{}},
              moveTo: () => {{}},
              lineTo: () => ops.push('lineTo'),
              closePath: () => {{}},
              arc: () => {{}},
              fill: () => ops.push('fill'),
              stroke: () => ops.push('stroke'),
              strokeText: (t, x, y) => ops.push(['strokeText', t, x, y, stubCtx.textAlign]),
              fillText: (t, x, y) => ops.push(['fillText', t, x, y, stubCtx.textAlign]),
              quadraticCurveTo: () => {{}},
              measureText: (t) => ({{ width: String(t || '').length * 18 }}),
              lineWidth: 2, strokeStyle: '#fff', fillStyle: '#fff', font: '',
              textAlign: 'center', textBaseline: 'middle', globalAlpha: 1,
              shadowColor: '', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
              lineCap: 'butt', lineJoin: 'miter',
            }};
            setCtx(stubCtx);
            K2D.keyword('OXYGEN DROP', 540, 80, 1);
            const kwPos = ops.find(o => Array.isArray(o) && o[0] === 'translate');
            if (!kwPos || kwPos[2] < 136) throw new Error('keyword top clamp failed: ' + JSON.stringify(kwPos));
            const firstFillText = ops.findIndex(o => Array.isArray(o) && o[0] === 'fillText');
            if (ops.slice(0, firstFillText).includes('fill')) throw new Error('keyword unexpectedly drew a background pill fill');
            K2D.counter('39 F', 'CORE TEMP', 540, 260, 1);
            if (!ops.some(o => Array.isArray(o) && o[0] === 'fillText' && o[1] === '39 F')) throw new Error('counter missing value');
            if (!ops.some(o => Array.isArray(o) && o[0] === 'fillText' && o[1] === 'CORE TEMP')) throw new Error('counter missing label');
            stubCtx.textAlign = 'left';
            const idMat = {{ elements: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,-3,1] }};
            const projMat = {{ elements: [2,0,0,0, 0,2,0,0, 0,0,-1,-1, 0,0,-1,0] }};
            K2D.callout3d({{ matrixWorldInverse: idMat, projectionMatrix: projMat, aspect: 9/16 }}, [0, 1.1, 0], 'LUNG VALVE', {{ ox: 120, oy: -80 }});
            const cStroke = ops.find(o => Array.isArray(o) && o[0] === 'strokeText' && o[1] === 'LUNG VALVE');
            const cFill = ops.find(o => Array.isArray(o) && o[0] === 'fillText' && o[1] === 'LUNG VALVE');
            if (!cFill || !cStroke || cStroke[4] !== 'center' || cFill[4] !== 'center') throw new Error('callout3d stroke/fill alignment mismatch: ' + JSON.stringify([cStroke, cFill]));
            """
            proc = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=False)
            self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)

    def test_diving_anatomy_topic_blocks_aerospace_ear_and_wave_spam(self):
        lines = [
            {"text": "Holding your breath underwater hides a deadly trap."},
            {"text": "Not panic, not cold water, not cramp stops you first."},
            {"text": "Rising blood carbon dioxide normally forces your gasp reflex."},
            {"text": "Deep pressure dissolves extra gas across your alveolar wall."},
            {"text": "So ascending makes oxygen plunge faster than your warning alarm."},
            {"text": "Think of it like emptying a pressurized bottle too suddenly."},
        ]
        code = pipeline._emit_unique_deep_dive_shots_js(
            topic_text="Shallow Water Blackout Diving Mechanics",
            lines_list=lines,
            line_ranges=[(i, i) for i in range(len(lines))],
            storyboard=[],
            avail_sprites=[],
            scope="torso",
            anatomy=True,
            is_torso_anatomy=True,
            is_eye=False,
            is_ear=False,
            is_brain=False,
            is_space=False,
            is_blackhole=False,
            is_aero=False,
            is_ocean=True,
        )
        self.assertNotIn("aerospaceCraft", code)
        self.assertNotIn("earCochleaRig", code)
        self.assertNotIn("blackHoleCore", code)
        # Strictly zero skeleton/X-ray anatomy scenes on generated videos
        self.assertNotIn("SETS.xrayStage", code)
        self.assertNotIn("SETS.insides", code)
        self.assertNotIn("SETS.xrayMaterial", code)
        # Multiple distinct populated worlds + 2-3 character scenes + 3+ pure element-focus scenes (no Tony in every shot)
        distinct_sets = set(re.findall(r"SETS\.(\w+)\(", code))
        self.assertGreaterEqual(len(distinct_sets), 5, f"Expected >=5 distinct worlds, got {distinct_sets}")
        tony_count = code.count("makeTony(")
        self.assertGreaterEqual(tony_count, 2, f"Expected at least 2 host acting shots, got {tony_count}")
        self.assertLess(tony_count, len(lines), f"Must NOT put character in every scene ({tony_count}/{len(lines)})")
        # Also verify full storyboard -> shots workflow produces 2 host shots (0, 3) + 4 pure element focus shots
        sb = pipeline._build_fallback_storyboard(
            lines, {"topic": "Why Free Divers Black Out Underwater", "style": "deep-dive"}
        )
        sb_hosts = sum(1 for s in sb if s.get("tony") == "full")
        self.assertGreaterEqual(sb_hosts, 1)
        self.assertLessEqual(sb_hosts, 3)
        # Strictly topic-relevant rigs: no generic lightningArc or pendulumClockwork on diving hypoxia beats
        self.assertNotIn("lightningArc(", code)
        self.assertNotIn("pendulumClockworkRig(", code)
        self.assertTrue(
            "Props3D.diverAscentRig" in code or "Props3D.lungAlveoliRig" in code or "Props3D.oximeterMeterRig" in code,
            f"Expected topic-specific diving/respiratory rigs in:\n{code}",
        )
        self.assertIn("K2D.keyword", code)
        self.assertIn("K2D.callout3d", code)
        # Non-wave diving beats should not plaster wavePulses on every shot
        self.assertLess(len(re.findall(r"FX3D\.wavePulses\(", code)), len(lines))
        self.assertEqual(pipeline._lint_shots_visuals(code, aspect="9x16", topic="Shallow Water Blackout"), [])


class TestP1BokehWindowsAndActing(unittest.TestCase):
    """P1: backlit windows wallStyle, populated comic-toon worlds, and energized acting dynamics."""

    def test_sets_supports_windows_bokeh_wallstyle_and_seven_populated_worlds(self):
        src = SETS_JS.read_text(encoding="utf-8")
        self.assertIn("wallStyle === 'windows'", src)
        self.assertIn("hazeOrbM", src)
        for fn in ("sunlitHall", "cozyLibrary", "modernLoftLab", "coastalPoolside", "rooftopTerrace", "underwaterGrotto", "observatoryDeck"):
            self.assertIn(f"export function {fn}(", src)
        # Live Node Three.js instantiation check across all 7 populated worlds (catches any ReferenceError!)
        dd_root = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example"
        node_script = """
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
        const stub2d = () => ({
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData() {},
          fillRect() {},
          clearRect() {},
          strokeRect() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          arc() {},
          ellipse() {},
          quadraticCurveTo() {},
          bezierCurveTo() {},
          fill() {},
          stroke() {},
          fillText() {},
          save() {},
          restore() {},
          translate() {},
          scale() {},
          setLineDash() {},
          createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} }),
        });
        globalThis.document = {
          createElement: () => ({ width: 256, height: 256, getContext: stub2d }),
        };
        const SETS = await import('./src/core/sets.js');
        const Props3D = await import('./src/core/props3d.js');
        const E = { envMap: null, setEnvMood: () => null };
        for (const name of ['sunlitHall', 'cozyLibrary', 'modernLoftLab', 'coastalPoolside', 'rooftopTerrace', 'underwaterGrotto', 'observatoryDeck']) {
          const st = SETS[name](E);
          if (!st || !st.scene) throw new Error(name + ' failed to return scene');
          st.update?.(0.5);
        }
        for (const rigName of ['lungAlveoliRig', 'diverAscentRig', 'oximeterMeterRig', 'thermoPistonRig', 'vaultShieldRig']) {
          const r = Props3D[rigName]();
          if (!r || !r.isObject3D || r.group !== r) throw new Error(rigName + ' invalid Object3D/group');
          r.update?.(0.6, 0.5);
        }
        """
        proc = subprocess.run(["node", "--input-type=module", "-e", node_script], cwd=dd_root, capture_output=True, text=True, check=False)
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)

    def test_human_acting_includes_energy_and_comic_wardrobe(self):
        src = HUMAN_JS.read_text(encoding="utf-8")
        self.assertIn("actEnergy", src)
        for preset in ("case 'leanIn':", "case 'wideArms':", "case 'warn':"):
            self.assertIn(preset, src)

    def test_engine_and_pbr_include_comic_ink_pipeline(self):
        eng = (ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "engine.js").read_text(encoding="utf-8")
        pbr = (ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "deep-dive" / "example" / "src" / "core" / "pbr.js").read_text(encoding="utf-8")
        self.assertIn("uInk", eng)
        self.assertIn("inkMask", eng)
        self.assertIn("export function stylizeComicGroup", pbr)


class TestP2StoryBudgetAndWordSyncedFoley(unittest.TestCase):
    """P2: 42-54s spoken budget validation and word-synced Foley SFX cue injection."""

    def test_yt_quality_accepts_45s_spoken_budget(self):
        script = {
            "lines": [
                {"text": "Holding your breath underwater hides a silent trap."},
                {"text": "Not lack of grit, not muscle fatigue, not cold water."},
                {"text": "Every ten seconds down there your body burns oxygen fast."},
                {"text": "But hyperventilating tricks your brain into staying calm underwater."},
                {"text": "Your lungs flush out the gas that normally screams breathe now."},
                {"text": "Think of it like unhooking your smoke detector before a fire."},
                {"text": "So why do divers black out right near the surface?"},
                {"text": "Until you swim upward, water pressure squeezes leftover oxygen into blood."},
                {"text": "Rising fast reverses that pressure in under two seconds flat."},
                {"text": "Your brain starves instantly without warning and flips off power."},
                {"text": "And that silent drop shows how shallow water hides extreme danger."},
            ]
        }
        rep = yt_quality.analyze_script_beats(script)
        self.assertGreaterEqual(rep["word_total"], 100)
        self.assertTrue(rep["beats"]["word_budget_ok"], f"Expected 110-140w script in budget: {rep}")
        self.assertTrue(rep["beats"]["has_x_contrast"])
        self.assertTrue(rep["beats"]["has_concrete_scale"])
        self.assertTrue(rep["beats"]["has_pivot_question"])

    def test_sanitize_cues_injects_word_synced_foley_sfx(self):
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp)
            data_dir = proj / "data"
            data_dir.mkdir()
            (data_dir / "cues.json").write_text(
                json.dumps({"cues": [{"t": 0.02, "type": "whoosh", "gain": 0.7}]}),
                encoding="utf-8",
            )
            (data_dir / "words.json").write_text(
                json.dumps([
                    {"w": "Cold", "s": 0.4, "e": 0.6},
                    {"w": "water", "s": 1.0, "e": 1.3},
                    {"w": "traps", "s": 3.2, "e": 3.5},
                    {"w": "nitrogen", "s": 5.4, "e": 5.8},
                    {"w": "bubbles", "s": 5.9, "e": 6.2},
                    {"w": "inside", "s": 7.0, "e": 7.3},
                    {"w": "your", "s": 8.0, "e": 8.2},
                    {"w": "heartbeat", "s": 8.4, "e": 8.8},
                    {"w": "and", "s": 10.2, "e": 10.4},
                    {"w": "every", "s": 11.0, "e": 11.2},
                    {"w": "second", "s": 11.3, "e": 11.6},
                ]),
                encoding="utf-8",
            )
            pipeline.sanitize_cues(proj)
            out = json.loads((data_dir / "cues.json").read_text(encoding="utf-8"))["cues"]
            types = [c["type"] for c in out]
            self.assertIn("splash", types)
            self.assertIn("bubbles", types)
            self.assertIn("heartbeat", types)
            self.assertIn("tock", types)
            # Sorted monotonically and preserves spacing
            ts = [c["t"] for c in out]
            self.assertEqual(ts, sorted(ts))

    def test_sanitize_cues_skips_foley_injection_when_rich_cues_present(self):
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp)
            data_dir = proj / "data"
            data_dir.mkdir()
            orig_cues = [
                {"t": 0.02, "type": "whoosh", "gain": 0.7},
                {"t": 1.0, "type": "pop", "gain": 0.6},
                {"t": 2.0, "type": "chime", "gain": 0.6},
                {"t": 3.0, "type": "slam", "gain": 0.6},
                {"t": 4.0, "type": "splash", "gain": 0.6},
                {"t": 5.0, "type": "tock", "gain": 0.6},
                {"t": 6.0, "type": "heartbeat", "gain": 0.6},
            ]
            (data_dir / "cues.json").write_text(json.dumps({"cues": orig_cues}), encoding="utf-8")
            (data_dir / "words.json").write_text(json.dumps([{"w": "water", "s": 9.0, "e": 9.3}]), encoding="utf-8")
            pipeline.sanitize_cues(proj)
            out = json.loads((data_dir / "cues.json").read_text(encoding="utf-8"))["cues"]
            self.assertEqual(len(out), len(orig_cues))


class TestWorkflowFailurePrevention(unittest.TestCase):
    """Regression tests for real GitHub Actions workflow failure root causes."""

    def test_read_lib_exports_parses_all_inside_out_exports_past_regex_literals(self):
        io_core = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "inside-out" / "example" / "src" / "core"
        lib_syms = pipeline._read_lib_exports(io_core / "lib.js")
        kit_syms = pipeline._read_lib_exports(io_core / "kit.js")
        for sym in ("ctx", "C", "clamp", "lerp", "seg", "eo", "eio", "eob", "rnd", "bigText", "springPop", "additiveGlow", "particleField"):
            self.assertIn(sym, lib_syms, f"inside-out lib.js missing parsed export: {sym}")
        self.assertIn("labScene", kit_syms)
        self.assertNotIn("C", kit_syms)

    def test_autofix_shots_js_migrates_misplaced_kit_imports_to_lib(self):
        io_core = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "inside-out" / "example" / "src" / "core"
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp)
            core = proj / "src" / "core"
            core.mkdir(parents=True)
            (proj / "data").mkdir()
            (proj / "data" / "lines.json").write_text(json.dumps({"lines": [{"text": "One"}]}), encoding="utf-8")
            (proj / "data" / "words.json").write_text(json.dumps([{"w": "One", "s": 0.0, "e": 0.5, "line": 0}]), encoding="utf-8")
            shutil.copy2(io_core / "lib.js", core / "lib.js")
            shutil.copy2(io_core / "kit.js", core / "kit.js")
            (proj / "src" / "shots.js").write_text(
                "import { C, clamp, labScene } from './core/kit.js';\n"
                "export function buildShots() { return { shots: [{ id: 'S01', at: 0, drawFg() { labScene(0); C.cyan; clamp(0.5); } }], cues: [] }; }\n",
                encoding="utf-8",
            )
            pipeline._autofix_shots_js(proj, "Test")
            fixed = (proj / "src" / "shots.js").read_text(encoding="utf-8")
            self.assertRegex(fixed, r"import\s*\{\s*labScene\s*\}\s*from\s*['\"]\./core/kit\.js['\"]")
            self.assertRegex(fixed, r"from\s*['\"]\./core/lib\.js['\"]")
            lib_imp_line = next(ln for ln in fixed.splitlines() if "./core/lib.js" in ln)
            self.assertIn("C", lib_imp_line)
            self.assertIn("clamp", lib_imp_line)

    def test_long_concat_with_xfade_normalizes_mixed_24fps_and_30fps_without_clipping(self):
        import long_pipeline

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            ch_24 = td / "chapter_24fps.mp4"
            bmp_30 = td / "bumper_30fps.mp4"
            out_mp4 = td / "joined.mp4"
            subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-y",
                    "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=2.0",
                    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2.0",
                    "-af", "volume=0.95,aformat=channel_layouts=stereo",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", str(ch_24),
                ],
                check=True,
            )
            subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-y",
                    "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=1.4",
                    "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=1.4",
                    "-af", "volume=0.95,aformat=channel_layouts=stereo",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", str(bmp_30),
                ],
                check=True,
            )
            ok = long_pipeline._concat_with_xfade([ch_24, bmp_30], [2.0, 1.4], out_mp4, fade_v=0.35, fade_a=0.35)
            self.assertTrue(ok, "Expected mixed 24fps/30fps xfade to succeed cleanly after timebase normalization")
            loud = qa_gate._measure_loudness(out_mp4)
            self.assertLessEqual(loud.get("true_peak", 0.0), qa_gate.MAX_TRUE_PEAK_DBTP)
            probe = qa_gate._probe_streams(out_mp4)
            v_stream = next(s for s in probe["streams"] if s["codec_type"] == "video")
            self.assertEqual(v_stream["r_frame_rate"], "30/1")


if __name__ == "__main__":
    unittest.main()
