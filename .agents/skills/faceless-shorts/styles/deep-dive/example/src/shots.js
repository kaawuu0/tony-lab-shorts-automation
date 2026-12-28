// Deep Dive V7 Showcase: Canonical 3D Tony (@thetonylab) in Tony Lab (#0B1422), X-Ray CT Stage,
// Blood Vessel Tunnel, Neural Hologram Plinth, and Ocean Abyss — pure functions of (lt, d, t).
import { C, IS_WIDE, SAFE, clamp, lerp, seg, eo, eio, eob } from './core/lib.js';
import { camera } from './core/engine.js';
import * as FX3D from './core/fx3d.js';
import * as Props3D from './core/props3d.js';
import { createTony } from './core/human.js';
import * as SETS from './core/sets.js';
import * as K2D from './core/look2d.js';
import { L, Le, Wd } from './core/timing.js';

export function buildShots(E) {
  const S = [], CUES = [];
  const add = (o) => (S.push(o), o);
  const cue = (t, type, o = {}) => CUES.push({ t: +(Number(t) || 0).toFixed(3), type, ...o });
  const cut = (i) => (i <= 0 ? 0 : Math.max(0, L(i) - 0.08));
  const cam = camera(IS_WIDE ? 38 : 30);

  // ── 1. Flagship Tony Lab Studio (#0B1422) + Canonical 3D Tony ──
  const labObj = SETS.tonyLab(E);
  const hero = createTony({ scale: 0.96 });
  hero.group.position.set(0.0, 0.0, 0.04);
  labObj.scene.add(hero.group);

  // ── 2. X-Ray Diagnostic Stage + CT Scanner Ring + Insides (SSS Organs) ──
  const xObj = SETS.xrayStage(E);
  const xHuman = createTony({ scale: 0.96 });
  xHuman.setBodyMaterial(SETS.xrayMaterial('#4FD1E8', 1.15));
  const org = SETS.insides();
  xHuman.spine.add(org.group);
  xObj.scene.add(xHuman.group);
  const scanner = Props3D.scannerRig({ ringCol: '#38B8CE', beamCol: '#5AE8FF' });
  scanner.group.scale.setScalar(0.88);
  scanner.group.position.set(0, 0.16, -0.26);
  xObj.scene.add(scanner.group);

  // ── 3. Macro Blood Vessel Tunnel (PBR Organic Endothelium + Subsurface RBCs + CO2 Bubbles) ──
  const vObj = SETS.vessel(E);
  const vCellsParticles = FX3D.particleSystem({
    count: 100, mode: 'bubbles', color: '#8AE8FF', size: 0.022,
    spread: [2.2, 2.2, 16.0], center: [0, 0, -8.0], speed: 0.9,
  });
  vObj.scene.add(vCellsParticles.points);

  // ── 4. Dark Studio Plinth + Neural Shutdown + Holographic Neuron Backdrop ──
  const plObj = Props3D.studioPlinth(E, { color: '#08101C', floorPreset: 'labFloor', beamColor: '#FF4D5E' });
  const nHuman = createTony({ scale: 0.92 });
  nHuman.group.position.set(IS_WIDE ? -0.45 : -0.18, 0.14, 0.05);
  plObj.scene.add(nHuman.group);
  const neuronProp = Props3D.billboardProp('human_neuron_synapse', {
    height: IS_WIDE ? 1.05 : 0.86,
    pos: IS_WIDE ? [0.68, 1.32, 0.02] : [0.34, 1.48, -0.28],
    rimCol: '#FF5E78',
    accentCol: '#FFD43B',
    hologramFrame: true,
  });
  plObj.scene.add(neuronProp);
  const plSparks = FX3D.particleSystem({
    count: 110, mode: 'sparks', color: '#FF6B7D', size: 0.022,
    spread: [2.8, 2.2, 2.4], center: [0, 1.2, 0], speed: 0.85,
  });
  plObj.scene.add(plSparks.points);

  // ── 5. Deep Ocean Abyss Stage (Volumetric Caustic Shafts + Basalt Floor + Floating Tony) ──
  const ocObj = SETS.oceanAbyss(E);
  const uHuman = createTony({ scale: 0.90 });
  uHuman.group.position.set(0, 0.42, -0.08);
  ocObj.scene.add(uHuman.group);

  const lerpArr = (a, b, k) => a.map((v, i) => lerp(v, b[i] ?? v, k));
  const blinkAt = (t, period = 3.6, offset = 0.0, seed = 17) => {
    const slot = Math.floor((t + offset) / period);
    const local = (t + offset) - slot * period;
    const h = Math.sin(slot * 127.1 + seed * 311.7) * 43758.5453;
    const frac = h - Math.floor(h);
    const peak = 1.2 + frac * 1.4;
    const dt = local - peak;
    if (dt < -0.06 || dt > 0.11) return 0;
    return dt < 0 ? Math.pow(1 + dt / 0.06, 2) : Math.pow(1 - dt / 0.11, 2.2);
  };

  // ── Shot 1: Tony Lab Hook — Holding Your Breath (0.00 -> cut(2)) ──
  cue(0.02, 'whoosh', { gain: 0.74 });
  add({
    id: 'S01',
    at: 0,
    trans: 'cut',
    note: 'Tony Lab flagship studio — holding breath hook',
    draw(lt, d, t, blit) {
      const p = seg(lt, 0, d);
      const holding = t >= L(1);
      if (holding) {
        const hk = eio(seg(t, L(1), L(1) + 0.45));
        const inhale = eio(seg(t, L(1), L(1) + 0.68));
        const settle = Math.sin(Math.max(0, t - L(1) - 0.5) * 0.9);
        const browLift = Math.sin(seg(t, L(1), L(1) + 0.85) * Math.PI) * 0.16;
        const base = hero.act('present', t, { lipSync: false });
        const holdPose = {
          spine: [-1.8 + settle * 0.4, -3.5, 0.8],
          head: [-1.4 + settle * 0.4, 2.8, 0.6],
          shL: [10, 2, 10], elL: 24,
          shR: [28, -26, 13], elR: 72,
          wrL: [0, 36, 0], wrR: [-12, 18, 6],
          hipL: [0, 0, 2.4], knL: 3,
          hipR: [0, 0, 2.0], knR: 1.5,
          handL: 'relax',
          handR: hk > 0.35 ? 'relax' : (base.handR || 'open'),
          brow: 0.08 + browLift,
          smirk: 0.18,
          lid: blinkAt(t, 3.2, 0.4, 17),
          look: [Math.sin(t * 0.7) * 2.0, Math.cos(t * 0.55) * 1.2],
          mouth: 'closed',
        };
        hero.hips.position.y = lerp(hero.hips.position.y, 0.93 + inhale * 0.008 + settle * 0.0015, hk);
        hero.pose({
          spine: lerpArr(base.spine || [0, 0, 0], holdPose.spine, hk),
          head: lerpArr(base.head || [0, 0, 0], holdPose.head, hk),
          shL: lerpArr(base.shL || [8, 0, 10], holdPose.shL, hk),
          elL: lerp(base.elL ?? 18, holdPose.elL, hk),
          shR: lerpArr(base.shR || [8, 0, 10], holdPose.shR, hk),
          elR: lerp(base.elR ?? 18, holdPose.elR, hk),
          wrL: lerpArr(base.wrL || [0, 36, 0], holdPose.wrL, hk),
          wrR: lerpArr(base.wrR || [0, -36, 0], holdPose.wrR, hk),
          hipL: holdPose.hipL, knL: holdPose.knL,
          hipR: holdPose.hipR, knR: holdPose.knR,
          handL: holdPose.handL, handR: holdPose.handR,
          brow: lerp(base.brow ?? 0.12, holdPose.brow, hk),
          smirk: lerp(base.smirk ?? 0.3, holdPose.smirk, hk),
          lid: holdPose.lid,
          look: holdPose.look,
          mouth: 'closed',
        });
      } else {
        hero.act('present', t, { lipSync: true });
      }
      labObj.update(t);
      cam.position.set(0.38 - p * 0.28, 1.50 - p * 0.10, (IS_WIDE ? 2.86 : 3.42) - p * 0.42);
      cam.lookAt(0.0, 1.27, 0);
      E.render(labObj.scene, cam, { focus: 2.75, aperture: 0.0020, bloom: 0, exposure: 1.06, warm: 0.03, contrast: 1.05, shadowLift: 0.016, vignette: 0.20, t });
      blit();
      K2D.pill('HOLD BREATH', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), C.white, 'rgba(11,20,34,0.88)', IS_WIDE ? 44 : 48);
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
        const br = Math.sin(t * 1.15);
        xHuman.group.position.set(Math.sin(t * 0.45) * 0.012, 0, 0);
        xHuman.group.rotation.y = Math.sin(t * 0.48) * 0.10;
        xHuman.hips.position.y = 0.93 + br * 0.003;
        xHuman.pose({
          spine: [-0.8 - br * 1.1, Math.sin(t * 0.45) * 2.2, Math.sin(t * 0.38) * 1.1],
          head: [-1.2 + br * 0.6, Math.sin(t * 0.52) * 3.0, Math.sin(t * 0.4) * 1.0],
          shL: [5 + br * 0.8, 0, 11], elL: 16 + br * 1.2,
          shR: [5 + br * 0.8, 0, 11], elR: 16 + br * 1.2,
          handL: 'relax', handR: 'relax',
          wrL: [0, 38, 0], wrR: [0, -38, 0],
          hipL: [0, 0, 2.2], knL: 3, hipR: [0, 0, 2.2], knR: 1.5,
          look: [Math.sin(t * 0.65) * 2.5, 0.5],
          lid: blinkAt(t, 3.8, 0.7, 23),
          brow: 0.05,
          mouth: 'closed',
        });
        const pulse = 1 + Math.pow(Math.max(0, Math.sin(t * 4.2)), 6) * 0.08;
        org.heart.scale.setScalar(pulse);
        const breath = 1.07 + 0.045 * br;
        org.lungs.forEach((l) => l.scale.set(breath, 1 + 0.02 * br, breath));
        scanner.update(t);
        xObj.update(t);
        cam.position.set(-0.32 + p * 0.48, 1.42 - p * 0.08, (IS_WIDE ? 2.85 : 3.35) - p * 0.45);
        cam.lookAt(0, 1.24, 0);
        E.render(xObj.scene, cam, { focus: 2.9, aperture: 0.0022, bloom: 0, exposure: 1.06, warm: -0.02, contrast: 1.05, shadowLift: 0.016, vignette: 0.20, t });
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
        E.render(vObj.scene, cam, { focus: 2.2, aperture: 0.0026, bloom: 0, exposure: 1.06, warm: 0.06, contrast: 1.05, shadowLift: 0.016, vignette: 0.20, motionBlur: 0.35, t });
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
        const spasmEnv = t < L(6) ? Math.pow(Math.max(0, Math.sin((t - st) * 5.2)), 4) : 0;
        const twitch = spasmEnv * (1 + 0.35 * Math.sin(t * 23.0));
        const bpmPhase = t < L(6) ? t * 4.8 : t * 2.4;
        const hBeat = 1 + Math.pow(Math.max(0, Math.sin(bpmPhase)), 6) * 0.16;
        org.heart.scale.setScalar(hBeat);
        org.stomach.position.y = 0.14 + twitch * 0.032;
        const lPull = 1.04 - twitch * 0.08;
        org.lungs.forEach((l) => l.scale.set(lPull, 1 - twitch * 0.05, lPull));
        xHuman.group.position.set(0, -twitch * 0.014, 0);
        xHuman.group.rotation.y = Math.sin(t * 0.45) * 0.09;
        xHuman.hips.position.y = 0.93 - twitch * 0.008;
        xHuman.pose({
          spine: [4.5 + twitch * 8.5, Math.sin(t * 0.5) * 2.0, twitch * 1.6],
          head: [3.5 + twitch * 5.5, -Math.sin(t * 0.55) * 2.5, -1.5 - twitch * 1.5],
          shL: [14 + twitch * 10, -14, 13], elL: 42 + twitch * 18,
          shR: [16 + twitch * 11, -18, 13], elR: 48 + twitch * 20,
          handL: 'relax', handR: 'relax',
          wrL: [0, 32, 0], wrR: [0, -32, 0],
          hipL: [2, 0, 2.2], knL: 4 + twitch * 3,
          hipR: [1, 0, 2.2], knR: 3 + twitch * 3,
          eyes: 'squint',
          brow: -0.18,
          frown: 0.72,
          look: [0, -2],
          mouth: 'closed',
        });
        scanner.update(t);
        xObj.update(t);
        cam.position.set(0.68 - p * 0.14, 1.34 - p * 0.08, (IS_WIDE ? 2.15 : 2.45) - p * 0.25);
        cam.lookAt(0, 1.24, 0);
        E.render(xObj.scene, cam, { focus: 2.35, aperture: 0.0024, bloom: 0, exposure: 1.06, warm: -0.02, contrast: 1.05, shadowLift: 0.016, vignette: 0.20, t });
        blit();
        K2D.pill('DIAPHRAGM SPASM', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), '#FFD43B', 'rgba(10,16,28,0.86)', IS_WIDE ? 44 : 46);
      },
    });
  }

  // ── Shot 5: Studio Plinth Neural Shutoff + Hologram Frame Backdrop (cut(7) -> cut(8)) ──
  {
    const st = cut(7);
    cue(st, 'whoosh', { gain: 0.65 });
    cue(Wd('switches', 7), 'thud', { gain: 0.85 });
    add({
      id: 'S05',
      at: st,
      trans: 'whip',
      note: 'Studio plinth neural cutoff & holographic synapse plate',
      draw(lt, d, t, blit) {
        const p = seg(lt, 0, d);
        const drop = eio(seg(t, Wd('switches', 7) - 0.14, Le(7)));
        const tense = 1 - drop;
        const woozy = Math.sin(t * 2.1) * lerp(0.8, 3.2, clamp(drop * 1.8));
        const preBlink = drop < 0.15 ? blinkAt(t, 2.4, 0.2, 31) : 0;
        const lidVal = drop > 0.12 ? clamp(eio(seg(drop, 0.12, 0.85))) : preBlink;
        nHuman.group.position.y = 0.14 - drop * 0.025;
        nHuman.hips.position.y = 0.93 - drop * 0.012;
        nHuman.pose({
          spine: [lerp(1.5, 19, drop), lerp(-4, -9, drop), lerp(0, 4.5, drop) + woozy * 0.4],
          head: [lerp(-1.5, 25, eio(clamp(drop * 1.08))), lerp(3, -5, drop), lerp(0, -6.5, drop)],
          shL: [lerp(14, 6, drop), lerp(-10, 0, drop), lerp(11, 7, drop)], elL: lerp(38, 12, drop),
          shR: [lerp(16, 4, drop), lerp(-12, 0, drop), lerp(12, 8, drop)], elR: lerp(44, 14, drop),
          handL: 'relax', handR: 'relax',
          wrL: [0, 34, 0], wrR: [0, -34, 0],
          hipL: [0, 0, 2.2], knL: lerp(3, 14, drop),
          hipR: [0, 0, 2.0], knR: lerp(2, 10, drop),
          brow: lerp(0.32, -0.1, drop),
          frown: lerp(0.42, 0.1, drop),
          look: [Math.sin(t * 1.4) * 2 * tense, lerp(0, 6, drop)],
          lid: lidVal,
          mouth: 'closed',
        });
        neuronProp.rotation.y = Math.sin(t * 1.1) * 0.2;
        if (neuronProp.update) neuronProp.update(t);
        plSparks.update(t);
        cam.position.set(Math.sin(t * 0.4) * 0.28, 1.54 - p * 0.1, (IS_WIDE ? 2.8 : 3.35) - p * 0.35);
        cam.lookAt(0, 1.28, 0);
        E.render(plObj.scene, cam, { focus: 2.9, aperture: 0.0022, bloom: 0, exposure: 1.06, warm: 0.02, contrast: 1.05, shadowLift: 0.016, vignette: 0.20, t });
        blit();
        const irisK = seg(t, Wd('switches', 7) - 0.05, Le(7) + 0.05);
        if (irisK > 0.01) K2D.blackout(irisK * 0.92);
        K2D.pill('BRAIN SHUTOFF', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), C.white, 'rgba(30,10,16,0.88)', IS_WIDE ? 44 : 48);
      },
    });
  }

  // ── Shot 6: Recovery & Ocean Abyss Caution (cut(8) -> end) ──
  {
    const st = cut(8);
    cue(st, 'chime', { gain: 0.6 });
    cue(Wd('never', 9), 'subDrop', { gain: 0.78 });
    add({
      id: 'S06',
      at: st,
      trans: 'cut',
      note: 'Autonomous breathing reset & Ocean Abyss blackout danger',
      draw(lt, d, t, blit) {
        const isWarn = t >= L(9);
        if (!isWarn) {
          const p = seg(lt, 0, Math.max(0.5, L(9) - st));
          const wake = eio(clamp((t - st) / 0.55));
          const recBreath = Math.sin((t - st) * 2.8 - 0.6);
          const inhale = 1.04 + 0.14 * recBreath;
          org.lungs.forEach((l) => l.scale.set(inhale, 1 + 0.05 * recBreath, inhale));
          org.heart.scale.setScalar(1 + Math.pow(Math.max(0, Math.sin(t * 3.4)), 6) * 0.10);
          org.stomach.position.y = 0.14 + recBreath * 0.008;
          xHuman.group.position.set(Math.sin(t * 0.4) * 0.01, 0, 0);
          xHuman.group.rotation.y = Math.sin(t * 0.45) * 0.09;
          xHuman.hips.position.y = 0.93 + recBreath * 0.004;
          xHuman.pose({
            spine: [lerp(13, -1.0, wake) - recBreath * 1.4, Math.sin(t * 0.45) * 2.0, lerp(3, 0, wake)],
            head: [lerp(15, -1.5, wake) + recBreath * 1.2, Math.sin(t * 0.5) * 2.5, lerp(-4, 0, wake)],
            shL: [lerp(6, 7, wake), 0, lerp(8, 11, wake)], elL: lerp(14, 20, wake),
            shR: [lerp(5, 7, wake), 0, lerp(9, 11, wake)], elR: lerp(15, 22, wake),
            handL: 'relax', handR: 'relax',
            wrL: [0, 38, 0], wrR: [0, -38, 0],
            hipL: [0, 0, 2.2], knL: lerp(6, 2.5, wake),
            hipR: [0, 0, 2.0], knR: lerp(5, 2.0, wake),
            lid: lerp(0.92, blinkAt(t, 3.0, 0.8, 43), eio(seg(t, st + 0.15, st + 0.95))),
            brow: lerp(-0.08, 0.12, wake),
            look: [Math.sin(t * 0.6) * 2, 0],
            mouth: 'closed',
          });
          scanner.update(t);
          xObj.update(t);
          cam.position.set(-0.62 + p * 0.25, 1.38, (IS_WIDE ? 2.45 : 2.85) - p * 0.25);
          cam.lookAt(0, 1.24, 0);
          E.render(xObj.scene, cam, { focus: 2.7, aperture: 0.0022, bloom: 0, exposure: 1.06, warm: 0.0, contrast: 1.05, shadowLift: 0.016, vignette: 0.20, t });
          blit();
          if (wake < 1) K2D.blackout((1 - wake) * 0.85);
          K2D.pill('AUTO BREATHING', SAFE.cx, 152, clamp(lt / 0.22, 0.2, 1), '#5AE8FF', 'rgba(8,18,32,0.86)', IS_WIDE ? 44 : 46);
        } else {
          const wl = seg(t, L(9), Le(9));
          uHuman.group.position.set(Math.sin(t * 0.55) * 0.04, 0.24 + Math.sin(t * 1.35) * 0.045, -0.08);
          uHuman.group.rotation.z = Math.sin(t * 0.65) * 0.06;
          uHuman.pose({
            spine: [14 + Math.sin(t * 1.0) * 2.2, Math.sin(t * 0.72) * 7, 4 + Math.cos(t * 0.6) * 2],
            head: [18 + Math.sin(t * 0.9) * 2.5, Math.sin(t * 0.65) * 4, -5],
            shL: [-22 + Math.sin(t * 1.1) * 5, 6, 26 + Math.cos(t * 0.8) * 4], elL: 24 + Math.sin(t * 1.0) * 5,
            shR: [-16 + Math.cos(t * 0.95) * 5, -4, 22 + Math.sin(t * 0.85) * 4], elR: 30 + Math.cos(t * 1.05) * 5,
            handL: 'relax', handR: 'relax',
            wrL: [8, 22, 0], wrR: [10, -18, 0],
            hipL: [-10 + Math.sin(t * 0.8) * 4, 0, 7], knL: 26 + Math.sin(t * 0.9) * 5,
            hipR: [12 + Math.cos(t * 0.85) * 4, 0, 5], knR: 20 + Math.cos(t * 0.95) * 5,
            lid: 0.88,
            mouth: 'closed',
          });
          ocObj.update(t);
          cam.position.set(Math.sin(t * 0.5) * 0.42, 1.66 - wl * 0.08, (IS_WIDE ? 3.05 : 3.45) - wl * 0.35);
          cam.lookAt(0, 1.48, 0);
          E.render(ocObj.scene, cam, { focus: 3.1, aperture: 0.0024, bloom: 0, exposure: 1.06, warm: -0.04, contrast: 1.05, shadowLift: 0.016, vignette: 0.20, t });
          blit();
          const warnPop = eob(clamp((t - Wd('never', 9)) / 0.24));
          if (warnPop > 0.02) {
            K2D.warning(IS_WIDE ? SAFE.cx + 340 : SAFE.cx, IS_WIDE ? 420 : 385, lerp(0.2, IS_WIDE ? 0.88 : 0.84, warnPop));
          }
          K2D.pill('NEVER UNDERWATER', SAFE.cx, 152, 1, C.white, '#B81018', IS_WIDE ? 44 : 46);
        }
      },
    });
  }

  return { shots: S, cues: CUES };
}
