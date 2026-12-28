// The Deep Dive V7 style sheet: canonical 3D Tony (@thetonylab) & studio PBR pillar stages rendered live.
import * as THREE from 'three';
import { ctx } from './core/lib.js';
import { startBoard, panel, frame, small, swatches, rules } from './core/board.js';
import { makeEngine, camera, lightRig } from './core/engine.js';
import { createTony } from './core/human.js';
import * as SETS from './core/sets.js';
import * as Props3D from './core/props3d.js';
import { caption, label } from './core/look2d.js';

await document.fonts.load('900 40px Inter').catch(() => {});
await document.fonts.load('800 40px Inter').catch(() => {});

const GL = document.getElementById('gl'), GL2 = document.getElementById('gl2');
const E = makeEngine(GL, { w: 1080, h: 1920, samples: 2, shadowSize: 1024, envMood: 'tonyLab' });
const E2 = makeEngine(GL2, { w: 1280, h: 860, samples: 2, shadowSize: 1024, envMood: 'tonyLab' });
const cam = camera(30);
const B = startBoard(document.getElementById('cv'), {
  title: 'DEEP DIVE 3D: THE TONY LAB STYLE SHEET',
  author: '@thetonylab · 2026',
  bg: '#0B1422',
  line: '#2B425E',
  head: '#F4F7FA',
  accent: '#FFD43B',
});

const shot = (x, y, w, renderFn, over) => frame(x, y, w, () => {
  renderFn();
  ctx.drawImage(GL, 0, 0, 1080, 1920);
  if (over) over();
});

// Aspect-safe cover crop draw from GL2 (1280x860) into arbitrary board box without stretching
const drawCover = (src, box, radius = 10) => {
  const sw = src.width, sh = src.height;
  const sAsp = sw / sh, dAsp = box.w / box.h;
  let cx = 0, cy = 0, cw = sw, ch = sh;
  if (sAsp > dAsp) { cw = sh * dAsp; cx = (sw - cw) * 0.5; }
  else { ch = sw / dAsp; cy = (sh - ch) * 0.5; }
  B.save();
  B.beginPath();
  B.roundRect(box.x, box.y, box.w, box.h, radius);
  B.clip();
  B.drawImage(src, cx, cy, cw, ch, box.x, box.y, box.w, box.h);
  B.restore();
  B.strokeStyle = '#2B425E';
  B.lineWidth = 2;
  B.beginPath();
  B.roundRect(box.x, box.y, box.w, box.h, radius);
  B.stroke();
};

const wide = (box, renderFn, over) => {
  renderFn();
  drawCover(GL2, box, 12);
  if (over) over();
};

// Crisp dark pill label helper for overlays over bright 3D rigs
const tagPill = (text, cx, cy, color = '#CFEFFF', size = 11) => {
  B.save();
  B.font = `800 ${size}px Inter`;
  const w = B.measureText(text).width + 18;
  const h = size + 10;
  B.fillStyle = 'rgba(7, 14, 26, 0.86)';
  B.beginPath();
  B.roundRect(cx - w * 0.5, cy - h * 0.5, w, h, h * 0.5);
  B.fill();
  B.strokeStyle = 'rgba(79, 209, 232, 0.48)';
  B.lineWidth = 1.2;
  B.stroke();
  B.fillStyle = color;
  B.textAlign = 'center';
  B.textBaseline = 'middle';
  B.fillText(text, cx, cy + 0.5);
  B.restore();
};

// Reusable canonical 3D sets & Tony rigs
const labObj = SETS.tonyLab(E);
const heroTony = createTony({ scale: 0.96 });
heroTony.group.position.set(0.0, 0.0, -0.05);
labObj.scene.add(heroTony.group);

// 1 · Hero Frame (Canonical 3D Tony inside SETS.tonyLab)
let b = panel(20, 80, 560, 520, 1, 'HERO FRAME');
shot(b.x + 6, b.y, 232, () => {
  heroTony.group.position.set(0.0, 0.0, -0.05);
  heroTony.group.rotation.y = 0.06;
  heroTony.act('present', 0.8);
  heroTony.talkAt(0.5, () => 'open', { headBob: false });
  labObj.update(1.4);
  cam.position.set(0.28, 1.44, 3.05);
  cam.lookAt(0.0, 1.18, -0.10);
  E.render(labObj.scene, cam, {
    focus: 3.05, aperture: 0.0014, bloom: 0,
    warm: 0.02, contrast: 1.09, shadowLift: 0.012, exposure: 0.95, vignette: 0.24, t: 1.4,
  });
}, () => {
  caption([{ txt: 'What' }, { txt: 'if' }, { txt: 'you' }], 540, 1500);
  caption([{ txt: 'fell' }, { txt: 'inside?', hi: 1 }], 540, 1640);
});
small('CANONICAL 3D TONY\nIN TONY LAB (#0B1422)', b.x + 264, b.y + 42, 'left', 16, '#E6EEF8');
small('STUDIO PBR SETS:\nSPACE · PHYSICS · ABYSS', b.x + 264, b.y + 132, 'left', 16, '#A8DFEA');
small('X-RAY CUTAWAYS &\nMACRO VESSEL TUNNELS', b.x + 264, b.y + 222, 'left', 16, '#E6EEF8');
small('SHALLOW FOCUS, CYAN\n& WARM GOLD RIM LIGHT', b.x + 264, b.y + 312, 'left', 16, '#FFD43B');

// 2 · Palette & Canonical Host Modes (all 3 Tonys framed head-to-toe inside cropped wide box!)
b = panel(590, 80, 660, 520, 2, 'PALETTE & CAST');
const yy = swatches(b, [
  ['LAB BG', '#0B1422'], ['CYAN', '#4FD1E8'], ['GOLD', '#FFD43B'], ['TEE', '#273242'],
  ['SKIN', '#C98C6A'], ['HAIR', '#24150E'], ['ORGAN', '#E87A8C'], ['BLOOD', '#B8283A'],
]);
const castScene = new THREE.Scene();
castScene.background = new THREE.Color('#0B1422');
castScene.fog = new THREE.FogExp2('#0B1422', 0.065);
castScene.environment = E2.setEnvMood ? E2.setEnvMood('tonyLab') : E2.envMap;
castScene.environmentIntensity = 0.32;
{
  const fl = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshStandardMaterial({ color: '#142236', roughness: 0.36, metalness: 0.44 }),
  );
  fl.rotation.x = -Math.PI / 2;
  fl.receiveShadow = true;
  castScene.add(fl);
  const ringGeo = new THREE.RingGeometry(0.36, 0.395, 48);
  const ringMat = new THREE.MeshBasicMaterial({ color: '#4FD1E8', transparent: true, opacity: 0.45, side: THREE.DoubleSide });
  [-0.95, 0, 0.95].forEach((rx) => {
    const r = new THREE.Mesh(ringGeo, ringMat);
    r.rotation.x = -Math.PI / 2;
    r.position.set(rx, 0.006, 0);
    castScene.add(r);
  });
  lightRig(castScene, {
    key: '#FFE4C2', keyI: 1.85, keyPos: [2.2, 3.8, 3.8],
    fillCol: '#A8D2FF', fillI: 0.75, fillPos: [-2.4, 2.0, 3.8],
    rimCol: '#4FD1E8', rimI: 0.65, rimPos: [-2.5, 2.6, -2.5],
    accentCol: '#FFD480', accentI: 0.42, accentPos: [2.6, 2.8, -2.2],
    sky: '#88C4FF', ground: '#0E1A2A', hemiI: 0.50, shadowBox: 3.6,
  });
}
const cLeft = createTony({ scale: 0.96 });
cLeft.group.position.set(-0.95, 0, 0);
cLeft.group.rotation.y = 0.24;
cLeft.act('point', 0.6, { side: 'R' });
castScene.add(cLeft.group);

const cMid = createTony({ scale: 0.96 });
cMid.group.position.set(0, 0, 0.08);
cMid.act('present', 0.9);
cMid.talkAt(0.5, () => 'smile', { headBob: false });
castScene.add(cMid.group);

const cRight = createTony({ scale: 0.96 });
cRight.group.position.set(0.95, 0, 0);
cRight.group.rotation.y = -0.24;
cRight.setBodyMaterial(SETS.xrayMaterial('#4FD1E8', 1.15));
cRight.spine.add(SETS.insides().group);
cRight.act('think', 0.5);
castScene.add(cRight.group);

// GL2 is 1280x860 (1.488) cropped to 624x256 (2.438) -> middle 61% vertically kept.
// At fov=32, dist=6.0 -> visible cropped height = 0.61 * 2 * tan(16deg) * 6.0 = 2.10m (full head-to-toe headroom!)
const c2 = new THREE.PerspectiveCamera(32, 1280 / 860, 0.05, 100);
c2.position.set(0, 1.05, 6.05);
c2.lookAt(0, 0.90, 0);
wide({ x: b.x, y: yy + 6, w: b.w, h: 256 }, () => E2.render(castScene, c2, {
  aperture: 0, bloom: 0, exposure: 0.95, contrast: 1.09, shadowLift: 0.012, vignette: 0.24, t: 0.8,
}));
small('CANONICAL 3D TONY: POINT · PRESENT · X-RAY CUTAWAY', b.x + b.w / 2, yy + 294, 'center', 13, '#A8DFEA');

// 3 · Hero 3D Components (Black Hole, Turbine Cutaway, DNA Helix, CT Scanner Rig & Insides)
b = panel(1260, 80, 640, 520, 3, '3D HERO RIGS');
{
  const s = new THREE.Scene();
  s.background = new THREE.Color('#07101D');
  s.environment = E2.setEnvMood ? E2.setEnvMood('tonyLab') : E2.envMap;
  s.environmentIntensity = 0.34;
  lightRig(s, {
    key: '#FFE8CC', keyI: 1.75, keyPos: [2.8, 3.6, 4.0],
    fillCol: '#9CC8FF', fillI: 0.72, fillPos: [-2.8, 1.8, 3.5],
    rimCol: '#4FD1E8', rimI: 0.65, rimPos: [-2.0, 2.5, -2.5],
    sky: '#8AD0FF', ground: '#0A1424', hemiI: 0.48, shadowBox: 4, target: [0, 0, 0],
  });

  const bh = Props3D.blackHoleCore({ radius: 0.27 });
  bh.group.position.set(-0.74, 0.42, -0.08);
  bh.update(1.2);
  s.add(bh.group);

  const turb = Props3D.turbineCutaway({ blades: 12, radius: 0.20 });
  turb.group.position.set(0.68, 0.36, 0.0);
  turb.group.rotation.set(0.16, -0.46, 0.06);
  turb.update(1.1);
  s.add(turb.group);

  const dna = Props3D.dnaHelix({ height: 0.62, radius: 0.115, turns: 1.9, pairs: 12 });
  dna.group.position.set(-0.80, -0.40, 0.05);
  dna.update(0.8);
  s.add(dna.group);

  const scan = Props3D.scannerRig({ ringCol: '#3AC7D2', beamCol: '#58EAFF' });
  scan.group.scale.setScalar(0.30);
  scan.group.position.set(0.02, -0.66, 0.0);
  scan.update(0.2);
  s.add(scan.group);

  const ins = SETS.insides();
  const ht = ins.heart.clone();
  ht.position.set(0.80, -0.38, 0.12);
  ht.scale.setScalar(3.3);
  ht.rotation.y = -0.35;
  s.add(ht);

  const cc = new THREE.PerspectiveCamera(32, 1280 / 860, 0.05, 50);
  cc.position.set(0, 0.02, 3.05);
  cc.lookAt(0, -0.02, 0);
  wide({ x: b.x, y: b.y, w: b.w, h: b.h - 8 }, () => E2.render(s, cc, {
    aperture: 0, bloom: 0, shadowLift: 0.012, exposure: 0.95, contrast: 1.10, vignette: 0.22, t: 1.1,
  }), () => {
    tagPill('BLACK HOLE CORE', b.x + b.w * 0.22, b.y + b.h * 0.45, '#FFD43B', 11);
    tagPill('TURBINE CUTAWAY', b.x + b.w * 0.77, b.y + b.h * 0.45, '#4FD1E8', 11);
    tagPill('DNA HELIX', b.x + b.w * 0.20, b.y + b.h - 28, '#CFEFFF', 11);
    tagPill('CT SCANNER', b.x + b.w * 0.51, b.y + b.h - 28, '#CFEFFF', 11);
    tagPill('SSS HEART', b.x + b.w * 0.80, b.y + b.h - 28, '#FFD6DF', 11);
  });
}

// 4 · Pillar Scenes (Space + Black Hole, Physics + Turbine, X-Ray + Scanner, Vessel, Ocean Abyss)
b = panel(20, 610, 990, 456, 4, 'PILLAR SCENES');
const sw = 174;
const sx = (i) => b.x + i * (sw + 21);

// (A) Space Stage + Black Hole Core
const spObj = SETS.spaceStage(E);
const spBh = Props3D.blackHoleCore({ radius: 0.42 });
spBh.group.position.set(0.20, 1.56, -0.68);
spObj.scene.add(spBh.group);
const spTony = createTony({ scale: 0.88 });
spTony.group.position.set(-0.20, 0, 0.05);
spTony.group.rotation.y = 0.46;
spTony.act('shock', 0.4);
spObj.scene.add(spTony.group);
shot(sx(0), b.y, sw, () => {
  spBh.update(1.4);
  spObj.update(1.4);
  cam.position.set(0.06, 1.32, 3.85);
  cam.lookAt(0.0, 1.18, -0.30);
  E.render(spObj.scene, cam, {
    focus: 3.8, aperture: 0.0012, bloom: 0,
    shadowLift: 0.012, exposure: 0.95, contrast: 1.10, vignette: 0.24, t: 1.4,
  });
});

// (B) Physics Lab + Turbine Cutaway
const phObj = SETS.physicsLab(E);
const phTurb = Props3D.turbineCutaway({ blades: 12, radius: 0.28 });
phTurb.group.position.set(0.28, 1.06, -0.45);
phTurb.group.rotation.set(0.14, -0.48, 0.04);
phObj.scene.add(phTurb.group);
const phTony = createTony({ scale: 0.88 });
phTony.group.position.set(-0.24, 0, 0.08);
phTony.group.rotation.y = 0.36;
phTony.act('point', 0.5, { side: 'R' });
phObj.scene.add(phTony.group);
shot(sx(1), b.y, sw, () => {
  phTurb.update(1.1);
  phObj.update(1.1);
  cam.position.set(0.06, 1.36, 4.05);
  cam.lookAt(0.04, 1.04, -0.25);
  E.render(phObj.scene, cam, {
    focus: 4.0, aperture: 0.0010, bloom: 0,
    shadowLift: 0.012, exposure: 0.95, contrast: 1.09, vignette: 0.24, t: 1.1,
  });
});

// (C) X-Ray Stage + CT Scanner Rig + X-Ray Tony
const xObj = SETS.xrayStage(E);
const xTony = createTony({ scale: 0.94 });
xTony.setBodyMaterial(SETS.xrayMaterial('#4FD1E8', 1.1));
xTony.spine.add(SETS.insides().group);
xTony.pose({ head: [4, -8, 0], look: [6, 0], shL: [10, 0, 12], elL: 24, shR: [10, 0, 12], elR: 24 });
xObj.scene.add(xTony.group);
const xScan = Props3D.scannerRig({ ringCol: '#38B8CE', beamCol: '#5AE8FF' });
xScan.group.scale.setScalar(0.84);
xScan.group.position.set(0, 0.16, -0.32);
xObj.scene.add(xScan.group);
shot(sx(2), b.y, sw, () => {
  xScan.update(0.15);
  xObj.update(0.6);
  cam.position.set(0.24, 1.30, 3.05);
  cam.lookAt(0, 1.14, 0);
  E.render(xObj.scene, cam, {
    focus: 3.05, aperture: 0.0012, bloom: 0,
    shadowLift: 0.012, exposure: 0.95, contrast: 1.09, vignette: 0.24, t: 0.6,
  });
}, () => label('HEART', 340, 820, 520, 960));

// (D) Blood Vessel Tunnel
const vsObj = SETS.vessel(E);
shot(sx(3), b.y, sw, () => {
  vsObj.update(1.4, 0, 0.55, 0.2);
  cam.position.set(0, 0, 0);
  cam.lookAt(0.15, -0.08, -5);
  E.render(vsObj.scene, cam, { focus: 3.0, aperture: 0.0038, maxblur: 0.01, bloom: 0, exposure: 0.95, contrast: 1.09, shadowLift: 0.012, vignette: 0.24, t: 1.4 });
});

// (E) Ocean Abyss
const ocObj = SETS.oceanAbyss(E);
const ocTony = createTony({ scale: 0.90 });
ocTony.group.position.set(0, 0.36, -0.1);
ocTony.pose({
  spine: [12, 8, 4], head: [14, -4, -4],
  shL: [-24, 0, 28], elL: 22, shR: [-18, 0, 26], elR: 26,
  hipL: [-10, 0, 8], knL: 22, hipR: [12, 0, 6], knR: 18, lid: 0.72,
});
ocObj.scene.add(ocTony.group);
shot(sx(4), b.y, sw, () => {
  ocObj.update(1.6);
  cam.position.set(0.28, 1.50, 3.45);
  cam.lookAt(0, 1.16, -0.1);
  E.render(ocObj.scene, cam, { focus: 3.4, aperture: 0.0014, bloom: 0, exposure: 0.95, contrast: 1.09, shadowLift: 0.012, vignette: 0.24, t: 1.6 });
});

['(A) SPACE', '(B) PHYSICS', '(C) X-RAY', '(D) VESSEL', '(E) ABYSS'].forEach((t, i) => {
  small(t, sx(i) + sw / 2, b.y + (sw * 16) / 9 + 26, 'center', 13, '#A8DFEA');
});

// 5 · Captions (Tony Lab bokeh backdrop)
b = panel(1020, 610, 430, 456, 5, 'CAPTIONS');
wide({ x: b.x, y: b.y, w: b.w, h: b.h - 10 }, () => {
  heroTony.group.position.set(0.08, 0, -0.45);
  heroTony.act('explain', 0.9);
  const c3 = new THREE.PerspectiveCamera(30, 1280 / 860, 0.05, 100);
  c3.position.set(0.75, 1.44, 2.55);
  c3.lookAt(0.12, 1.24, -0.9);
  E2.render(labObj.scene, c3, {
    focus: 0.7, aperture: 0.014, maxblur: 0.016, bloom: 0, exposure: 0.95, contrast: 1.09, shadowLift: 0.012, vignette: 0.24, t: 0.9,
  });
}, () => {
  B.save();
  B.fillStyle = 'rgba(7, 13, 24, 0.34)';
  B.fillRect(b.x, b.y, b.w, b.h - 10);
  B.restore();
  const sc = 0.36, mid = b.x + b.w / 2;
  [
    [[{ txt: 'Your' }, { txt: 'lungs', hi: 1 }], 76],
    [[{ txt: 'hit' }, { txt: 'zero', hi: 1 }, { txt: 'oxygen' }], 168],
    [[{ txt: 'In' }, { txt: '3', hi: 1 }, { txt: 'minutes...' }], 260],
  ].forEach(([w, y]) => {
    B.save(); B.translate(mid, b.y + y); B.scale(sc, sc); caption(w, 0, 0); B.restore();
  });
  tagPill('1-3 WORDS · ONE GOLD HIGHLIGHT', mid, b.y + b.h - 32, '#FFFFFF', 11);
});

// 6 · Rules
b = panel(1460, 610, 440, 456, 6, 'RULES');
rules(b, [
  'OPEN ON THE HOOK IN TONY LAB.',
  'CAMERA MOVES; CUT EVERY 1-2 S.',
  'REAL SET -> X-RAY -> MACRO.',
  'DARK #0B1422, CYAN & GOLD RIM.',
  'USE createTony() + .talkAt(t).',
  'NO GORE: X-RAY OR GLOW ONLY.',
  'FACT-CHECKED & HIGH-RETENTION.',
], b.y + 24, 14, 46);

window.SHEET_READY = true;
