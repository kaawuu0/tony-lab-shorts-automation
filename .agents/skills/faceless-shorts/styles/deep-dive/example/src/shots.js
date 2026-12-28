// Deep Dive V6 Showcase: Real 3D Three.js PBR + 12-Pass Realism (HDRI, Procedural Normal/Roughness/AO,
// Volumetric Cones, Subsurface Organs, CT Scanner Rig, Acoustic Wave Pulses, ACES Grading & DOF).
// Pure time functions of (lt, d, t) so multi-worker headless Chrome renders are frame-exact.
import * as THREE from 'three';
import { C, IS_WIDE, SAFE, clamp, lerp, seg, eo, eob } from './core/lib.js';
import { camera } from './core/engine.js';
import * as PBR from './core/pbr.js';
import * as FX3D from './core/fx3d.js';
import * as Props3D from './core/props3d.js';
import { Human } from './core/human.js';
import * as SETS from './core/sets.js';
import * as K2D from './core/look2d.js';
import { L, Le, Wd } from './core/timing.js';

export function buildShots(E) {
  const S = [], CUES = [];
  const add = (o) => (S.push(o), o);
  const cue = (t, type, o = {}) => CUES.push({ t: +(Number(t) || 0).toFixed(3), type, ...o });
  const cut = (i) => (i <= 0 ? 0 : Math.max(0, L(i) - 0.08));
  const cam = camera(IS_WIDE ? 38 : 30);

  // ── 1. Warm Kitchen Scene + Hero ──
  const kObj = SETS.kitchen(E);
  const hero = new Human({ scale: 0.96 });
  hero.group.position.set(0.05, 0.0, 0.05);
  kObj.scene.add(hero.group);
  const kWaves = FX3D.wavePulses({ count: 3, color: '#FFD43B', maxRadius: 0.32, spreadZ: 0.48 });
  kWaves.group.position.set(0.05, 1.24, 0.16);
  kObj.scene.add(kWaves.group);

  // ── 2. X-Ray Diagnostic Stage + CT Scanner Ring + Insides (SSS Organs) ──
  const xObj = SETS.xrayStage(E);
  const xHuman = new Human({ scale: 0.96 });
  xHuman.setBodyMaterial(SETS.xrayMaterial('#4FD1E8', 1.15));
  const org = SETS.insides();
  xHuman.spine.add(org.group);
  xObj.scene.add(xHuman.group);
  const scanner = Props3D.scannerRig({ ringCol: '#38B8CE', beamCol: '#5AE8FF' });
  scanner.group.scale.setScalar(0.88);
  scanner.group.position.set(0, 0.16, -0.26);
  xObj.scene.add(scanner.group);
  const xWaves = FX3D.wavePulses({ count: 4, color: '#4FD1E8', maxRadius: 0.38, spreadZ: 0.56 });
  xWaves.group.position.set(0.02, 1.24, 0.1);
  xObj.scene.add(xWaves.group);

  // ── 3. Macro Blood Vessel Tunnel (PBR Organic Endothelium + Subsurface RBCs + CO2 Bubbles) ──
  const vObj = SETS.vessel(E);
  const vCellsParticles = FX3D.particleSystem({
    count: 100, mode: 'bubbles', color: '#8AE8FF', size: 0.022,
    spread: [2.2, 2.2, 16.0], center: [0, 0, -8.0], speed: 0.9,
  });
  vObj.scene.add(vCellsParticles.points);

  // ── 4. Dark Studio Plinth + Neural Shutdown + Synaptic Backdrop ──
  const plObj = Props3D.studioPlinth(E, { color: '#08101C', floorPreset: 'tarmac', beamColor: '#FF4D5E' });
  const nHuman = new Human({ scale: 0.92, shirt: '#2E4F7E' });
  nHuman.group.position.set(IS_WIDE ? -0.45 : -0.18, 0.18, 0.05);
  plObj.scene.add(nHuman.group);
  const neuronProp = Props3D.billboardProp('human_neuron_synapse', {
    height: IS_WIDE ? 1.1 : 0.88,
    pos: IS_WIDE ? [0.68, 1.32, 0.02] : [0.32, 1.48, -0.28],
    rimCol: '#FF5E78',
  });
  plObj.scene.add(neuronProp);
  const plSparks = FX3D.particleSystem({
    count: 110, mode: 'sparks', color: '#FF6B7D', size: 0.022,
    spread: [2.8, 2.2, 2.4], center: [0, 1.2, 0], speed: 0.85,
  });
  plObj.scene.add(plSparks.points);

  // ── 5. Deep Ocean Underwater Caution Stage (Volumetric Blue Shafts + Rising Bubbles + Floating Figure) ──
  const uScene = new THREE.Scene();
  uScene.environment = E.setEnvMood ? E.setEnvMood('ocean') : E.envMap;
  uScene.environmentIntensity = 0.65;
  uScene.background = new THREE.Color('#041828');
  uScene.fog = new THREE.FogExp2('#041828', 0.14);
  const uFloor = FX3D.texturedFloor({ preset: 'rock', color: '#1B4965', size: 20, repeat: [6, 6], roughness: 0.78, metalness: 0.05, clearcoat: 0.0 });
  uScene.add(uFloor);
  uScene.add(new THREE.HemisphereLight('#5AC8FA', '#020B14', 0.85));
  const uSun = new THREE.DirectionalLight('#84E2FF', 3.0);
  uSun.position.set(1.2, 5.0, 2.0);
  uSun.castShadow = true;
  uScene.add(uSun);
  const uShaft1 = FX3D.lightCone({ color: '#4FD1E8', radiusTop: 0.35, radiusBottom: 1.55, height: 4.5, opacity: 0.22, pos: [0.0, 3.8, -0.5], rot: [0.08, 0, 0.12] });
  const uShaft2 = FX3D.lightCone({ color: '#2B8BE8', radiusTop: 0.22, radiusBottom: 1.2, height: 4.2, opacity: 0.16, pos: [-0.9, 3.6, -1.2], rot: [0.1, 0, -0.15] });
  uScene.add(uShaft1, uShaft2);
  const uHuman = new Human({ scale: 0.9 });
  uHuman.group.position.set(0, 0.45, 0);
  uScene.add(uHuman.group);
  const uBubbles = FX3D.particleSystem({
    count: 160, mode: 'bubbles', color: '#8EE8FF', size: 0.025,
    spread: [3.2, 3.2, 3.0], center: [0, 1.35, 0], speed: 0.95,
  });
  uScene.add(uBubbles.points);

  // ── Shot 1: Kitchen Hook — Holding Your Breath (0.00 -> cut(2)) ──
  cue(0.02, 'whoosh', { gain: 0.74 });
  add({
    id: 'S01',
    at: 0,
    trans: 'cut',
    note: 'Warm kitchen volumetric shaft — holding breath',
    draw(lt, d, t, blit) {
      const p = seg(lt, 0, d);
      const blink = Math.exp(-Math.pow((t - 2.35) / 0.08, 2));
      hero.pose({
        spine: [2, -8, 0],
        head: [-3, 6, 0],
        shL: [14, 0, 10], elL: 24,
        shR: [62 * eo(seg(lt, 0.1, 0.7)), -22, 12], elR: 88 * eo(seg(lt, 0.1, 0.7)),
        lid: blink,
        look: [4 * Math.sin(t * 1.2), 2],
      });
      kWaves.group.visible = t < L(1);
      kWaves.update(t);
      kObj.update(t);
      cam.position.set(0.52 - p * 0.36, 1.54 - p * 0.12, (IS_WIDE ? 2.8 : 3.25) - p * 0.45);
      cam.lookAt(0.04, 1.28, 0);
      E.render(kObj.scene, cam, { focus: 2.8, aperture: 0.0022, bloom: 0.34, warm: 0.07, contrast: 1.08, t });
      blit();
      K2D.pill('HOLD BREATH', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), C.white, 'rgba(12,18,28,0.84)', IS_WIDE ? 44 : 48);
    },
  });
  cue(Wd('hold', 0), 'inhale', { gain: 0.65 });

  // ── Shot 2: X-Ray + CT Scanner Ring — Lungs Full of Oxygen (cut(2) -> cut(3)) ──
  {
    const st = cut(2);
    cue(st, 'laser', { gain: 0.68 });
    add({
      id: 'S02',
      at: st,
      trans: 'xrayScan',
      note: 'Diagnostic X-ray gantry & subsurface lungs full of oxygen',
      draw(lt, d, t, blit) {
        const p = seg(lt, 0, d);
        xHuman.group.rotation.y = Math.sin(t * 0.55) * 0.14;
        xHuman.pose({ spine: [3, -4, 0], shL: [12, 0, 14], elL: 24, shR: [14, 0, 14], elR: 26 });
        const pulse = 1 + Math.sin(t * 4.5) * 0.06;
        org.heart.scale.setScalar(pulse);
        const breath = 1.08 + Math.sin(t * 1.4) * 0.04;
        org.lungs.forEach((l) => l.scale.set(breath, 1, breath));
        scanner.update(t);
        xWaves.update(t);
        xObj.update(t);
        cam.position.set(-0.32 + p * 0.48, 1.42 - p * 0.08, (IS_WIDE ? 2.85 : 3.35) - p * 0.45);
        cam.lookAt(0, 1.24, 0);
        E.render(xObj.scene, cam, { focus: 2.9, aperture: 0.0022, bloom: 0.4, warm: -0.02, contrast: 1.09, t });
        blit();
        K2D.pill('LUNGS FULL', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), '#8CE8FF', 'rgba(8,18,32,0.86)', IS_WIDE ? 44 : 48);
      },
    });
  }

  // ── Shot 3: Macro Blood Vessel — CO2 Surge & Venous Darkening (cut(3) -> cut(5)) ──
  {
    const st = cut(3);
    cue(st, 'whoosh', { gain: 0.64 });
    cue(Wd('desperate', 4), 'heartbeat', { gain: 0.8 });
    add({
      id: 'S03',
      at: st,
      trans: 'zoomThrough',
      note: 'Blood vessel flythrough with rising CO2 bubbles',
      draw(lt, d, t, blit) {
        const flyZ = -lt * 1.65;
        const co2 = seg(t, L(3), Le(4));
        const dark = seg(t, L(3) + 0.6, Le(4));
        vObj.update(t, flyZ, co2, dark);
        vCellsParticles.points.position.z = flyZ;
        vCellsParticles.update(t);
        cam.position.set(Math.sin(t * 0.9) * 0.16, Math.cos(t * 0.7) * 0.1, flyZ);
        cam.lookAt(0, 0, flyZ - 3.0);
        E.render(vObj.scene, cam, { focus: 2.2, aperture: 0.0026, bloom: 0.4, warm: 0.06, contrast: 1.11, motionBlur: 0.35, t });
        blit();
        K2D.pill('CO2 RISES', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), '#FFD43B', 'rgba(32,10,14,0.86)', IS_WIDE ? 44 : 48);
      },
    });
  }

  // ── Shot 4: X-Ray Torso — Diaphragm Spasm & Slowing Heartbeat (cut(5) -> cut(7)) ──
  {
    const st = cut(5);
    cue(st, 'thud', { gain: 0.72 });
    cue(Wd('heart', 6), 'heartbeat', { gain: 0.75 });
    add({
      id: 'S04',
      at: st,
      trans: 'whip',
      note: 'Torso X-ray: diaphragm spasm and bradycardia reflex',
      draw(lt, d, t, blit) {
        const p = seg(lt, 0, d);
        const spasm = t < L(6) ? Math.sin(t * 16.0) * 0.04 : 0;
        const bpmPhase = t < L(6) ? t * 4.8 : t * 2.4;
        const hBeat = 1 + Math.pow(Math.max(0, Math.sin(bpmPhase)), 6) * 0.16;
        org.heart.scale.setScalar(hBeat);
        org.stomach.position.y = 0.14 + spasm;
        xHuman.group.rotation.y = Math.sin(t * 0.45) * 0.1;
        xHuman.pose({ spine: [4 + spasm * 90, 0, 0], shL: [18, 0, 12], elL: 34, shR: [18, 0, 12], elR: 34 });
        scanner.update(t);
        xWaves.update(t);
        xObj.update(t);
        cam.position.set(0.68 - p * 0.14, 1.34 - p * 0.08, (IS_WIDE ? 2.15 : 2.45) - p * 0.25);
        cam.lookAt(0, 1.24, 0);
        E.render(xObj.scene, cam, { focus: 2.35, aperture: 0.0024, bloom: 0.42, warm: -0.02, contrast: 1.09, t });
        blit();
        K2D.pill('DIAPHRAGM SPASM', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), '#FFD43B', 'rgba(10,16,28,0.86)', IS_WIDE ? 44 : 46);
      },
    });
  }

  // ── Shot 5: Studio Plinth Neural Shutoff + Blackout Transition (cut(7) -> cut(8)) ──
  {
    const st = cut(7);
    cue(st, 'whoosh', { gain: 0.65 });
    cue(Wd('switches', 7), 'thud', { gain: 0.85 });
    add({
      id: 'S05',
      at: st,
      trans: 'whip',
      note: 'Studio plinth neural cutoff & vision blackout',
      draw(lt, d, t, blit) {
        const p = seg(lt, 0, d);
        const drop = eob(seg(t, Wd('switches', 7) - 0.1, Le(7)));
        nHuman.pose({
          spine: [lerp(2, 16, drop), -6, 0],
          head: [lerp(-2, 22, drop), 4, 0],
          shL: [10, 0, 8], elL: 16,
          shR: [10, 0, 8], elR: 16,
          lid: drop,
        });
        neuronProp.rotation.y = Math.sin(t * 1.1) * 0.22;
        plSparks.update(t);
        cam.position.set(Math.sin(t * 0.4) * 0.28, 1.54 - p * 0.1, (IS_WIDE ? 2.8 : 3.35) - p * 0.35);
        cam.lookAt(0, 1.28, 0);
        E.render(plObj.scene, cam, { focus: 2.9, aperture: 0.0022, bloom: 0.4, warm: 0.02, contrast: 1.1, t });
        blit();
        const irisK = seg(t, Wd('switches', 7) - 0.05, Le(7) + 0.05);
        if (irisK > 0.01) K2D.blackout(irisK * 0.92);
        K2D.pill('BRAIN SHUTOFF', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), C.white, 'rgba(30,10,16,0.88)', IS_WIDE ? 44 : 48);
      },
    });
  }

  // ── Shot 6: Recovery & Never Underwater Caution (cut(8) -> end) ──
  {
    const st = cut(8);
    cue(st, 'chime', { gain: 0.6 });
    cue(Wd('never', 9), 'subDrop', { gain: 0.78 });
    add({
      id: 'S06',
      at: st,
      trans: 'cut',
      note: 'Autonomous breathing reset & deep ocean blackout danger',
      draw(lt, d, t, blit) {
        const isWarn = t >= L(9);
        if (!isWarn) {
          const p = seg(lt, 0, Math.max(0.5, L(9) - st));
          const wake = clamp((t - st) / 0.45);
          const inhale = 1.0 + 0.16 * Math.sin(t * 3.8);
          org.lungs.forEach((l) => l.scale.set(inhale, 1, inhale));
          xHuman.group.rotation.y = Math.sin(t * 0.5) * 0.12;
          xHuman.pose({ spine: [lerp(14, 0, wake), 0, 0], shL: [10, 0, 12], elL: 20, shR: [10, 0, 12], elR: 20 });
          scanner.update(t);
          xWaves.update(t);
          xObj.update(t);
          cam.position.set(-0.62 + p * 0.25, 1.38, (IS_WIDE ? 2.45 : 2.85) - p * 0.25);
          cam.lookAt(0, 1.24, 0);
          E.render(xObj.scene, cam, { focus: 2.7, aperture: 0.0022, bloom: 0.38, warm: 0.0, contrast: 1.08, t });
          blit();
          if (wake < 1) K2D.blackout((1 - wake) * 0.85);
          K2D.pill('AUTO BREATHING', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), '#5AE8FF', 'rgba(8,18,32,0.86)', IS_WIDE ? 44 : 46);
        } else {
          const wl = seg(t, L(9), Le(9));
          uHuman.group.position.y = 0.45 + Math.sin(t * 1.8) * 0.06;
          uHuman.pose({
            spine: [14, Math.sin(t * 0.9) * 8, 5],
            head: [18, 0, -4],
            shL: [-28, 0, 32], elL: 22,
            shR: [-22, 0, 28], elR: 28,
            hipL: [-12, 0, 8], knL: 25,
            hipR: [14, 0, 6], knR: 20,
            lid: 0.85,
          });
          uBubbles.update(t);
          cam.position.set(Math.sin(t * 0.5) * 0.45, 1.62 - wl * 0.14, (IS_WIDE ? 2.9 : 3.35) - wl * 0.45);
          cam.lookAt(0, 1.32, 0);
          E.render(uScene, cam, { focus: 3.0, aperture: 0.0024, bloom: 0.36, warm: -0.05, contrast: 1.1, t });
          blit();
          const warnPop = eob(clamp((t - Wd('never', 9)) / 0.24));
          if (warnPop > 0.02) {
            K2D.warning(SAFE.cx, IS_WIDE ? 420 : 520, lerp(0.2, IS_WIDE ? 0.92 : 1.05, warnPop));
          }
          K2D.pill('NEVER UNDERWATER', SAFE.cx, 152, 1, C.white, '#B81018', IS_WIDE ? 44 : 46);
        }
      },
    });
  }

  return { shots: S, cues: CUES };
}
