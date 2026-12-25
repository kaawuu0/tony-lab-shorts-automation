"""Hardening tests for client render engine (lib.js, kit.js, main.js, capture.mjs) and audio mix (mix.py)."""
from __future__ import annotations

import json
import math
import py_compile
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

import numpy as np
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parent.parent
EXAMPLE = ROOT / ".agents" / "skills" / "faceless-shorts" / "styles" / "inside-out" / "example"
LIB_JS = EXAMPLE / "src" / "core" / "lib.js"
KIT_JS = EXAMPLE / "src" / "core" / "kit.js"
MAIN_JS = EXAMPLE / "src" / "main.js"
CAPTURE_MJS = EXAMPLE / "tools" / "capture.mjs"
MIX_PY = EXAMPLE / "tools" / "mix.py"

sys.path.insert(0, str(EXAMPLE / "tools"))
sys.path.insert(0, str(ROOT / "scripts"))

import mix as mix_mod
import qa_gate


def _run_node_esm(code: str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["node", "--input-type=module", "-e", code],
        cwd=str(cwd or EXAMPLE),
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )


class TestEngineSyntax(unittest.TestCase):
    def test_js_files_pass_node_check(self) -> None:
        for p in (LIB_JS, KIT_JS, MAIN_JS, CAPTURE_MJS):
            res = subprocess.run(["node", "--check", str(p)], capture_output=True, text=True, check=False)
            self.assertEqual(res.returncode, 0, msg=f"node --check failed for {p}: {res.stderr}")

    def test_mix_py_passes_py_compile(self) -> None:
        py_compile.compile(str(MIX_PY), doraise=True)

    def test_capture_mjs_check_and_empty_sheet_guards(self) -> None:
        src = CAPTURE_MJS.read_text(encoding="utf-8")
        self.assertIn("bad || P.logs.length || shotErrs.length ? 'CHECK FAILED' : 'CHECK OK'", src)
        self.assertIn(
            "if (n === 0) { fs.writeFileSync(path.join(tmp, 'f0000.jpg'), imgBuf(await P.ev(FRAME(0, 0.8, '0.00')))); n = 1; }",
            src,
        )
        self.assertNotIn("), n = 1);", src)


class TestLibAndKitHardening(unittest.TestCase):
    def test_palette_proxy_and_gradient_guards_under_strict_canvas(self) -> None:
        script = textwrap.dedent(
            """
            import assert from 'node:assert/strict';
            import * as L from './src/core/lib.js';

            const isValidCssColor = (s) => {
              if (typeof s !== 'string') return false;
              const t = s.trim();
              if (!t || /undefined|nan|null/i.test(t)) return false;
              if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) return true;
              if (/^(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\\([^()]*\\)$/i.test(t)) return true;
              return /^[a-z]+$/i.test(t) && !['notacolor', 'bogus', 'foo'].includes(t.toLowerCase());
            };

            let depth = 0;
            const makeGrad = () => ({
              stops: [],
              addColorStop(off, col) {
                if (typeof off !== 'number' || !Number.isFinite(off) || off < 0 || off > 1) {
                  throw new RangeError(`Bad stop offset: ${off}`);
                }
                if (!isValidCssColor(col)) {
                  throw new SyntaxError(`Bad stop color: ${col}`);
                }
                this.stops.push([off, col]);
              },
            });

            const mockCtx = {
              save() { depth++; },
              restore() { depth--; if (depth < 0) throw new Error('restore underflow'); },
              translate(x, y) { assert(Number.isFinite(x) && Number.isFinite(y)); },
              rotate(a) { assert(Number.isFinite(a)); },
              scale(sx, sy) { assert(Number.isFinite(sx) && Number.isFinite(sy)); },
              beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
              rect() {}, fill() {}, stroke() {}, clip() {}, fillRect() {}, fillText() {}, strokeText() {},
              drawImage() {},
              measureText(t) { return { width: String(t ?? '').length * 20 }; },
              roundRect(x, y, w, h, r) {
                const rs = Array.isArray(r) ? r : [r];
                for (const v of rs) if (!Number.isFinite(v) || v < 0) throw new RangeError(`Bad roundRect r=${v}`);
              },
              arc(x, y, r) {
                if (!Number.isFinite(r) || r < 0) throw new RangeError(`Bad arc r=${r}`);
              },
              ellipse(x, y, rx, ry) {
                if (!Number.isFinite(rx) || rx < 0 || !Number.isFinite(ry) || ry < 0) throw new RangeError(`Bad ellipse ${rx},${ry}`);
              },
              createLinearGradient(x0, y0, x1, y1) {
                for (const v of [x0, y0, x1, y1]) if (!Number.isFinite(v)) throw new TypeError(`Non-finite linGrad ${v}`);
                return makeGrad();
              },
              createRadialGradient(x0, y0, r0, x1, y1, r1) {
                for (const v of [x0, y0, r0, x1, y1, r1]) if (!Number.isFinite(v)) throw new TypeError(`Non-finite radGrad ${v}`);
                if (r0 < 0 || r1 < 0) throw new RangeError(`Negative radGrad radius ${r0},${r1}`);
                return makeGrad();
              },
              set fillStyle(v) { if (v && typeof v === 'string' && !isValidCssColor(v)) throw new SyntaxError(`Bad fillStyle ${v}`); },
              set strokeStyle(v) { if (v && typeof v === 'string' && !isValidCssColor(v)) throw new SyntaxError(`Bad strokeStyle ${v}`); },
              set shadowColor(v) { if (v && typeof v === 'string' && !isValidCssColor(v)) throw new SyntaxError(`Bad shadowColor ${v}`); },
            };

            L.setCtx(mockCtx);

            // 1. Required aliases + unknown fallback
            const required = ['orange','ice','navy','blue','green','purple','gold','gray','grey','black','teal','coral','silver','bronze','cream'];
            for (const k of required) {
              assert.match(L.C[k], /^#[0-9a-f]{6}$/i, `C.${k} must be hex`);
            }
            assert.match(L.C.completelyUnknownKey, /^#[0-9a-f]{6}$/i);
            assert.match(L.C.molten_orange_glow, /^#[0-9a-f]{6}$/i);
            assert.match(L.C.pink_light, /^#[0-9a-f]{6}$/i);
            assert.equal(L.C.pink_light, L.C.pinkLight);
            assert.equal(typeof L.C.toString, 'function');
            assert.equal(L.C.then, undefined);
            assert.ok(Object.keys(L.C).includes('cyan'));

            // 2. Gradients reject undefined/NaN/bogus/out-of-range stops safely
            const lg = L.linGrad(NaN, undefined, Infinity, 100, [[NaN, undefined], [-2, 'undefined'], [0.5, L.C.unknownColor], [5, 'notAColor'], null, [0.8, 'rgba(NaN,0,0,1)']]);
            assert(lg.stops.length >= 2);
            const lgEmpty = L.linGrad(0, 0, 10, 10, null);
            assert(lgEmpty.stops.length >= 2);
            const rg = L.radGrad(NaN, 0, -50, 0, Infinity, -10, [[0, undefined], [1, 'NaN']]);
            assert(rg.stops.length >= 2);

            // 3. Primitives survive hostile values & keep save/restore depth balanced
            L.additiveGlow(undefined, -10, NaN, Infinity, NaN);
            L.vignette(NaN, 'undefined');
            L.fillAll(undefined);
            L.bigText('HI', NaN, Infinity, -12, undefined, NaN, NaN);
            L.circle(NaN, 0, -20, undefined);
            L.ell(0, NaN, -5, -10, 'undefined', NaN);
            L.rr(NaN, 0, 100, 100, [-5, NaN, 10, -2]);
            L.line([], undefined, NaN);
            L.line([null, [NaN, 10], [20, undefined]], 'undefined', -4);
            L.emitParticles(NaN, 1e9, NaN, () => {});
            L.particleField(NaN, { type: 'sparks', count: 1e9, color: undefined, seed: NaN });
            assert.throws(() => L.squash(0, 0, 1, 1, () => { throw new Error('boom'); }));
            assert.equal(depth, 0);
            assert.throws(() => L.glow(undefined, -3, () => { throw new Error('boom'); }));
            assert.equal(depth, 0);
            assert.throws(() => L.softShadow(0, 0, -2, 'undefined', () => { throw new Error('boom'); }));
            assert.equal(depth, 0);
            assert.throws(() => L.withClip(() => {}, () => { throw new Error('boom'); }));
            assert.equal(depth, 0);
            console.log('LIB_HARDENING_OK');
            """
        )
        res = _run_node_esm(script)
        self.assertEqual(res.returncode, 0, msg=f"stdout={res.stdout}\nstderr={res.stderr}")
        self.assertIn("LIB_HARDENING_OK", res.stdout)

    def test_kit_survives_hostile_inputs_with_balanced_ctx(self) -> None:
        script = textwrap.dedent(
            """
            import assert from 'node:assert/strict';
            import * as L from './src/core/lib.js';
            import * as K from './src/core/kit.js';

            let depth = 0;
            const makeGrad = () => ({
              addColorStop(off, col) {
                if (!Number.isFinite(off) || off < 0 || off > 1) throw new RangeError(`Bad off ${off}`);
                if (typeof col !== 'string' || !col || /undefined|nan/i.test(col)) throw new SyntaxError(`Bad col ${col}`);
              },
            });
            const mockCtx = {
              save() { depth++; },
              restore() { depth--; if (depth < 0) throw new Error('restore underflow'); },
              setTransform() {},
              translate(x, y) { if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError(`translate ${x},${y}`); },
              rotate(a) { if (!Number.isFinite(a)) throw new TypeError(`rotate ${a}`); },
              scale(x, y) { if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError(`scale ${x},${y}`); },
              beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
              rect() {}, fill() {}, stroke() {}, clip() {}, fillRect() {}, fillText() {}, strokeText() {}, setLineDash() {},
              drawImage(img) { if (!img || !img.naturalWidth) throw new Error('InvalidStateError drawImage'); },
              measureText(t) { return { width: String(t ?? '').length * 16 }; },
              roundRect(x, y, w, h, r) {
                const rs = Array.isArray(r) ? r : [r];
                for (const v of rs) if (!Number.isFinite(v) || v < 0) throw new RangeError(`roundRect ${v}`);
              },
              arc(x, y, r) { if (!Number.isFinite(r) || r < 0) throw new RangeError(`arc ${r}`); },
              ellipse(x, y, rx, ry) { if (!Number.isFinite(rx) || rx < 0 || !Number.isFinite(ry) || ry < 0) throw new RangeError(`ellipse ${rx},${ry}`); },
              createLinearGradient() { return makeGrad(); },
              createRadialGradient() { return makeGrad(); },
              set fillStyle(v) { if (typeof v === 'string' && /undefined|nan/i.test(v)) throw new SyntaxError(`fillStyle ${v}`); },
              set strokeStyle(v) { if (typeof v === 'string' && /undefined|nan/i.test(v)) throw new SyntaxError(`strokeStyle ${v}`); },
              set shadowColor(v) { if (typeof v === 'string' && /undefined|nan/i.test(v)) throw new SyntaxError(`shadowColor ${v}`); },
            };
            L.setCtx(mockCtx);

            // Register a broken image (naturalWidth=0) to verify drawImage guards
            K.registerSprites({ broken: { complete: true, naturalWidth: 0, naturalHeight: 0 } }, { aliasBroken: 'broken' });
            assert.equal(K.hasSprite('broken'), false);

            const calls = [
              () => K.springEase(NaN, { stiffness: NaN, damping: -5, mass: 0 }),
              () => K.fabrik([], null, null, -5),
              () => K.ikArmPose(undefined, NaN, -10, NaN),
              () => K.mocapPose(null, NaN, { speed: NaN }),
              () => K.mediaCard('broken', NaN, Infinity, -50, -50, { borderCol: undefined, t: NaN }),
              () => K.sprite('broken', NaN, NaN, -100, { rim: undefined, bob: true, t: NaN }),
              () => K.sprite('nonexistent_xyz', 100, 100, 200),
              () => K.backdropImg('broken', NaN),
              () => K.gum(NaN, 0, NaN, NaN, NaN, NaN),
              () => K.stomach(NaN, 0, 1, NaN),
              () => K.heart(0, NaN, 1, NaN),
              () => K.stopwatch(0, 0, 1, NaN),
              () => K.calendar(0, 0, 1, undefined, null, NaN),
              () => K.pill('SUPER LONG LABEL '.repeat(8), NaN, NaN, NaN, undefined, undefined, 2),
              () => K.tag('TAG', NaN, NaN, NaN, NaN, 60, 1),
              () => K.redX(NaN, 0, 99, 1),
              () => K.arrow(0, 0, 10, NaN, 1),
              () => K.warning(NaN, NaN, 99),
              () => K.warning(0, 0, NaN),
              () => K.chomper(0, 0, -20, NaN, true),
              () => K.burst(NaN, 0, 1, 1),
              () => K.speedLines(NaN, 0, 1),
              () => K.shockLines(0, 0, -50, 1),
              () => K.room(-5),
              () => K.xray(-5, null),
              () => K.insideStomach(-5, NaN),
              () => K.labScene(-5),
              () => K.skyScene(-5, { groundColor: undefined }),
              () => K.spaceScene(-5),
              () => K.oceanScene(-5, NaN),
              () => K.abyssScene(-5),
              () => K.bloodstreamScene(-5),
              () => K.blueprintScene(-5, undefined),
              () => K.macroBg(-5, undefined, 'undefined', null),
              () => K.splitScreen(undefined, 'undefined', NaN),
              () => K.dioramaScene(-5, { gridSpacing: 0, focusColor: undefined, secondColor: 'undefined' }),
              () => K.clayTownScene(-5, null),
              () => K.brain(NaN, 0, 1, NaN),
              () => K.cell(0, 0, -10, undefined, 'undefined', NaN),
              () => K.earth(0, 0, -10, NaN),
              () => K.gauge(NaN, 0, 5, NaN, 'LBL', undefined),
              () => K.barCompare(0, 0, -10, -10, NaN, Infinity, undefined, null, undefined, 'undefined'),
              () => K.bolt(0, 0, 1, L.C.yellow),
              () => K.flame(0, 0, 1, NaN),
              () => K.drop(0, 0, 1, undefined),
              () => K.dotGrid(0, 0, 0, -1, 100, NaN, { r: -4, gap: -1, fillCol: undefined, emptyCol: 'undefined' }),
              () => K.timelinePill(NaN, NaN, 20, NaN, undefined, null, ''),
              () => K.barChart(0, 0, -10, -10, [null, { label: null, value: NaN }, { label: 'OK', value: -5 }], NaN, { heroIdx: 99, deltaCol: undefined, deltaText: 'X' }),
              () => K.explodedLayers(0, 0, -10, [null, { label: 'A', color: undefined, thickness: -10 }], NaN),
              () => K.xrayHotspot(0, 0, -10, -2, undefined),
              () => { const g = K.makeGut({ rows: 0, r: -10 }); assert(g.at(NaN).length === 3); g.draw(); },
              () => K.gutTube(NaN, NaN, -20),
              () => K.armPose(undefined, { e: [1] }, NaN),
              () => K.man(null),
              () => K.man({ x: NaN, y: NaN, s: NaN, t: NaN, arm: K.ARM.nonexistent, armL: 'bogus', reachR: [100, 200], holding: () => { throw new Error('hold fail'); }, inside: [1] }),
              () => K.foodAt(NaN),
              () => K.loupe(0, 0, 5, () => { throw new Error('loupe fail'); }, { borderCol: undefined, label: 'TEST' }),
              () => K.counter(NaN, NaN, undefined, { col: undefined, size: -5, label: null }),
              () => K.compareCard(0, 0, -5, -5, null, { color: 'undefined', title: 'R', value: 12 }, NaN),
              () => K.progressRing(0, 0, -10, NaN, 'PCT', undefined),
              () => K.planet(0, 0, -10, 'sun', NaN),
              () => K.planet(0, 0, 100, 'saturn', NaN),
              () => K.planet(0, 0, 100, 'blackhole', NaN),
              () => K.dna(0, 0, -10, NaN),
              () => K.atom(0, 0, -10, NaN),
              () => K.thermometer(0, 0, -10, NaN, 'HOT'),
              () => K.satellite(0, 0, 1, NaN, true, NaN),
              () => K.circuitBoard(0, 0, -10, -10, 1, true),
              () => K.explosion(0, 0, -10, 0.5, undefined),
              () => K.lungs(0, 0, 1, NaN),
              () => K.bowlingBall(0, 0, -10),
              () => K.arrow3d(NaN, NaN, -5, NaN, { color: undefined, darkColor: 'undefined', t: NaN, scale: 1, alpha: 1 }),
              () => K.listX(0, 0, -5, { color: undefined }),
              () => K.pin3d(0, 0, -5, { color: undefined, t: NaN }),
              () => K.label3d('BOOM', 0, 0, 1e6, 'red3d', { color: undefined, angle: NaN }),
              () => K.label3d('TITLE', 0, 0, 52, 'title', { color: 'undefined', sub: 'sub' }),
              () => K.label3d('NEON', 0, 0, 72, 'neon', { color: undefined }),
              () => K.circleInset('broken', 0, 0, -5, { t: NaN }),
              () => K.splitHook(() => { throw new Error('top fail'); }, () => { throw new Error('bot fail'); }, { title: 'HOOK', splitY: NaN }),
              () => K.handleBadge('@thetonylab', NaN, NaN, NaN),
            ];

            for (let i = 0; i < calls.length; i++) {
              depth = 0;
              calls[i]();
              assert.equal(depth, 0, `Unbalanced ctx save/restore after call #${i}`);
            }
            console.log(`KIT_HARDENING_OK:${calls.length}`);
            """
        )
        res = _run_node_esm(script)
        self.assertEqual(res.returncode, 0, msg=f"stdout={res.stdout}\nstderr={res.stderr}")
        self.assertIn("KIT_HARDENING_OK:", res.stdout)

    def test_main_js_survives_throwing_shot_and_empty_shots(self) -> None:
        script = textwrap.dedent(
            """
            import assert from 'node:assert/strict';

            let depth = 0;
            const makeGrad = () => ({
              addColorStop(off, col) {
                if (!Number.isFinite(off) || off < 0 || off > 1) throw new RangeError('off');
                if (typeof col !== 'string' || !col || /undefined|nan/i.test(col)) throw new SyntaxError('col');
              },
            });
            const mockCtx = {
              save() { depth++; }, restore() { depth--; }, setTransform() {}, translate() {}, rotate() {}, scale() {},
              beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, rect() {}, arc() {}, clip() {}, fill() {}, stroke() {},
              fillRect() {}, fillText() {}, strokeText() {}, drawImage() {}, roundRect() {}, ellipse() {},
              createLinearGradient() { return makeGrad(); }, createRadialGradient() { return makeGrad(); },
              createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
              putImageData() {}, createPattern() { return null; },
              measureText() { return { width: 40 }; },
              set fillStyle(v) { if (typeof v === 'string' && /undefined|nan/i.test(v)) throw new SyntaxError(`fillStyle ${v}`); },
              set strokeStyle(v) { if (typeof v === 'string' && /undefined|nan/i.test(v)) throw new SyntaxError(`strokeStyle ${v}`); },
              set shadowColor(v) { if (typeof v === 'string' && /undefined|nan/i.test(v)) throw new SyntaxError(`shadowColor ${v}`); },
            };
            const mockCanvas = { width: 0, height: 0, getContext: () => mockCtx, toDataURL: () => 'data:image/jpeg;base64,AA==' };
            globalThis.window = globalThis;
            globalThis.location = { search: '?capture=1' };
            globalThis.document = {
              fonts: { load: async () => { throw new Error('offline font'); } },
              getElementById: () => mockCanvas,
              createElement: () => mockCanvas,
            };
            globalThis.fetch = async (url) => {
              if (String(url).includes('script.json')) return { ok: true, json: async () => ({ lines: [] }) };
              if (String(url).includes('lines.json')) return { ok: true, json: async () => ({ duration: 5.0, lines: [] }) };
              if (String(url).includes('words.json')) return { ok: true, json: async () => [] };
              if (String(url).includes('overlays.json')) return { ok: true, json: async () => ({ overlays: [{ type: 'label', t0: 0, t1: 2, x: NaN, y: NaN, size: NaN, text: 'TEST', color: undefined }] }) };
              return { ok: false };
            };

            // Import main.js indirectly by swapping shots.js with a temp wrapper
            import fs from 'node:fs';
            import os from 'node:os';
            import path from 'node:path';
            const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-main-test-'));
            const srcDst = path.join(tmp, 'src');
            fs.mkdirSync(path.join(srcDst, 'core'), { recursive: true });
            for (const f of ['lib.js', 'kit.js', 'captions.js', 'timing.js', 'svg_bank.js']) {
              fs.copyFileSync(path.join(process.cwd(), 'src', 'core', f), path.join(srcDst, 'core', f));
            }
            fs.copyFileSync(path.join(process.cwd(), 'src', 'main.js'), path.join(srcDst, 'main.js'));
            fs.writeFileSync(path.join(srcDst, 'shots.js'), `
              import { C } from './core/lib.js';
              export function buildShots() {
                return {
                  shots: [
                    { id: 'S01', at: 0, cam: 'bad', camFrom: null, camTo: [NaN], drawBg() { throw new Error('boom bg'); }, drawFg() { const x = C.unknownThing; void x; } },
                    { id: 'S02', at: 2, trans: 'irisWipe', draw() { throw new TypeError('boom draw'); } },
                  ],
                  cues: [{ type: 'pop', t: NaN, gain: undefined }],
                };
              }
            `);
            await import('file://' + path.join(srcDst, 'main.js').replace(/\\\\/g, '/'));
            await new Promise((r) => setTimeout(r, 100));
            assert.equal(window.OP.ready, true, window.OP.bootError || 'not ready');
            for (const t of [0, 0.5, 2.0, 2.1, 4.9]) {
              depth = 0;
              window.OP.draw(t);
              assert.equal(depth, 0, `Unbalanced ctx at t=${t}`);
            }
            assert.ok(window.OP.shotErrors().length >= 1, 'Expected shot errors to be recorded safely');
            assert.equal(typeof window.OP.frame(1.0), 'string');
            assert.equal(window.OP.cues().length, 1);
            assert.equal(Number.isFinite(window.OP.cues()[0].t), true);
            fs.rmSync(tmp, { recursive: true, force: true });
            console.log('MAIN_HARDENING_OK');
            """
        )
        res = _run_node_esm(script)
        self.assertEqual(res.returncode, 0, msg=f"stdout={res.stdout}\nstderr={res.stderr}")
        self.assertIn("MAIN_HARDENING_OK", res.stdout)


class TestMixAudioHardening(unittest.TestCase):
    def test_hot_sfx_overlay_and_loudnorm_stay_below_true_peak_ceiling(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            proj = Path(td)
            (proj / "data").mkdir()
            dur = 6.0
            sr = mix_mod.SR
            t = np.arange(int(dur * sr)) / sr
            # Hot voice-like harmonic signal with sharp transient bursts
            voice = (
                0.75 * np.sin(2 * np.pi * 160 * t)
                + 0.45 * np.sin(2 * np.pi * 480 * t)
                + 0.35 * np.sin(2 * np.pi * 2400 * t)
            )
            for bt in (0.5, 1.5, 2.5, 3.5, 4.5):
                idx = int(bt * sr)
                voice[idx:idx + 200] += 0.9
            voice = np.clip(voice, -0.99, 0.99)
            wavfile.write(proj / "data" / "narration.wav", sr, (voice * 32767).astype(np.int16))

            (proj / "script.json").write_text(json.dumps({"music": "epic"}), encoding="utf-8")
            (proj / "data" / "cues.json").write_text(
                json.dumps({
                    "duration": dur,
                    "transitions": [{"t": 2.0, "trans": "whip"}, {"t": 4.0, "trans": "xrayScan"}],
                    "cues": [
                        {"type": "slam", "t": 0.5, "gain": 2.5},
                        {"type": "thud", "t": 0.5, "gain": 2.5},
                        {"type": "subDrop", "t": 0.5, "gain": 2.0},
                        {"type": "pop", "t": 1.5, "gain": 2.5},
                        {"type": "crunch", "t": 1.5, "gain": 2.5},
                        {"type": "laser", "t": 2.5, "gain": 2.5, "dur": -1},
                        {"type": "whoosh", "t": "bad", "gain": "nan"},
                        {"type": "unknown_fx", "t": 3.0},
                        {"t": 3.1},
                    ],
                }),
                encoding="utf-8",
            )

            mix_mod.mix_project(proj)
            out_wav = proj / "data" / "mix.wav"
            self.assertTrue(out_wav.exists())
            loud = qa_gate._measure_loudness(out_wav)
            self.assertTrue(loud, "Failed to measure mix.wav loudness")
            self.assertLessEqual(loud["true_peak"], -1.0, msg=f"mix.wav clipped: {loud}")
            self.assertGreaterEqual(loud["lufs"], -18.0, msg=f"mix.wav too quiet: {loud}")
            self.assertLessEqual(loud["lufs"], -12.0, msg=f"mix.wav too loud: {loud}")

            # Verify AAC muxed MP4 also passes qa_gate true peak check with zero clipping warning
            mp4 = proj / "test.mp4"
            ff = subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-y",
                    "-f", "lavfi", "-i", f"color=c=#123456:s=1080x1920:r=30:d={dur}",
                    "-i", str(out_wav),
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
                    "-c:a", "aac", "-b:a", "192k", "-shortest", str(mp4),
                ],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(ff.returncode, 0, msg=ff.stderr)
            mp4_loud = qa_gate._measure_loudness(mp4)
            self.assertLessEqual(mp4_loud["true_peak"], -0.2, msg=f"AAC MP4 clipped: {mp4_loud}")

    def test_bumper_sting_and_oversampled_limiter_stay_below_ceiling(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sting = Path(td) / "sting.wav"
            mix_mod.render_bumper_sting(sting, dur=1.4)
            self.assertTrue(sting.exists())
            loud = qa_gate._measure_loudness(sting)
            self.assertLessEqual(loud["true_peak"], -1.0, msg=f"sting clipped: {loud}")

            # Direct inter-sample clipping signal (Nyquist/4 alternating ±1.0 reaches +3 dBTP between samples)
            sr = mix_mod.SR
            n = sr * 2
            hot = np.zeros((n, 2), dtype=np.float64)
            sig = np.tile(np.array([0.99, 0.99, -0.99, -0.99]), n // 4)
            hot[:, 0] = sig
            hot[:, 1] = sig
            raw = Path(td) / "hot.wav"
            out = Path(td) / "norm.wav"
            wavfile.write(raw, sr, (hot * 32767).astype(np.int16))
            mix_mod._normalize_2pass_lufs(raw, out, target_i=-14.0, target_tp=-1.5, target_lra=7.0)
            out_loud = qa_gate._measure_loudness(out)
            self.assertLessEqual(out_loud["true_peak"], -1.0, msg=f"intersample test clipped: {out_loud}")


if __name__ == "__main__":
    unittest.main()
