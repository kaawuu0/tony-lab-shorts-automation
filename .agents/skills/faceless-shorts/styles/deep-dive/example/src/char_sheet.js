// Canonical 8-panel 2400x1500 3D Character Sheet rendered live from human.js -> branding/character_sheet_3d.png.
import * as THREE from 'three';
import { makeEngine, camera, lightRig } from './core/engine.js';
import { createTony, TONY_PALETTE } from './core/human.js';

await document.fonts.load('900 40px Inter').catch(() => {});
await document.fonts.load('800 40px Inter').catch(() => {});

const CV = document.getElementById('cv');
const ctx = CV.getContext('2d');
const GL2 = document.getElementById('gl2');
const E2 = makeEngine(GL2, { w: 1280, h: 860, samples: 0, shadowSize: 1024, envMood: 'tonyLab' });

ctx.fillStyle = '#09121F';
ctx.fillRect(0, 0, 2400, 1500);

// Top Brand Header + Live Palette Swatches
ctx.fillStyle = '#FFFFFF';
ctx.font = '900 40px Inter, sans-serif';
ctx.textAlign = 'left';
ctx.textBaseline = 'top';
ctx.fillText('THE TONY LAB', 32, 22);
ctx.fillStyle = '#4FD1E8';
ctx.font = '800 18px Inter, sans-serif';
ctx.fillText('STARK ATHLETIC 3D CHARACTER SHEET // @thetonylab // CEL-PBR LIKENESS LOCK', 32, 70);

const swatches = [
  ['HAIR', TONY_PALETTE.hair],
  ['HIGHLIGHT', TONY_PALETTE.hairHi],
  ['SKIN', TONY_PALETTE.skin],
  ['IRIS', TONY_PALETTE.iris],
  ['TEE CORE', TONY_PALETTE.shirt],
  ['TEE STEEL', TONY_PALETTE.shirtPanel],
  ['PANTS', TONY_PALETTE.pants],
];
swatches.forEach(([lbl, hex], i) => {
  const sx = 1230 + i * 162;
  ctx.fillStyle = hex;
  ctx.fillRect(sx, 26, 148, 30);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(sx, 26, 148, 30);
  ctx.fillStyle = '#D2DEEB';
  ctx.font = '800 13px Inter, sans-serif';
  ctx.fillText(`${lbl} ${hex}`, sx, 64);
});

function drawStudioBackdrop(scene, eng, showRing = true) {
  scene.background = new THREE.Color('#091321');
  scene.fog = new THREE.FogExp2('#091321', 0.055);
  scene.environment = eng.setEnvMood ? eng.setEnvMood('tonyLab') : eng.envMap;
  scene.environmentIntensity = 0.56;
  const fl = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshStandardMaterial({ color: '#142236', roughness: 0.42, metalness: 0.35 })
  );
  fl.rotation.x = -Math.PI / 2;
  fl.receiveShadow = true;
  scene.add(fl);
  if (showRing) {
    const r = new THREE.Mesh(
      new THREE.RingGeometry(0.36, 0.39, 48),
      new THREE.MeshBasicMaterial({ color: '#4FD1E8', transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    r.rotation.x = -Math.PI / 2;
    r.position.y = 0.004;
    scene.add(r);
  }
  lightRig(scene, {
    key: '#FFE8CE', keyI: 2.75, keyPos: [2.3, 2.9, 3.8],
    fillCol: '#B8D4F4', fillI: 1.38, fillPos: [-2.6, 1.9, 3.8],
    rimCol: '#52C4E0', rimI: 0.96, rimPos: [-2.5, 2.6, -2.5],
    accentCol: '#D4B488', accentI: 0.62, accentPos: [2.5, 2.9, -2.2],
    sky: '#92BCE0', ground: '#20324A', hemiI: 0.80, shadowBox: 3.4, target: [0, 1.15, 0],
  });
}

function drawPanelChrome(x, y, w, h, title, sub) {
  ctx.fillStyle = '#0B1626';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = '#2B425E';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#0D1C30';
  ctx.fillRect(x + 2, y + 2, w - 4, 58);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 22px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(title, x + 16, y + 10);
  ctx.fillStyle = '#8FA8C4';
  ctx.font = '700 14px Inter, sans-serif';
  ctx.fillText(sub, x + 16, y + 36);
}

function drawCover(src, box) {
  const sw = src.width, sh = src.height;
  const sAsp = sw / sh, dAsp = box.w / box.h;
  let cx = 0, cy = 0, cw = sw, ch = sh;
  if (sAsp > dAsp) { cw = sh * dAsp; cx = (sw - cw) * 0.5; }
  else { ch = sw / dAsp; cy = (sh - ch) * 0.5; }
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.drawImage(src, cx, cy, cw, ch, box.x, box.y, box.w, box.h);
  ctx.restore();
}

const scene = new THREE.Scene();
drawStudioBackdrop(scene, E2, true);
const tony = createTony({ scale: 0.96 });
scene.add(tony.group);

const pW = 568, pH = 684, gapX = 20, gapY = 20, x0 = 32, yTop = 104, yBot = yTop + pH + gapY;
const renderOpts = { aperture: 0, bloom: 0, exposure: 1.06, warm: 0.02, contrast: 1.05, shadowLift: 0.016, vignette: 0.16, t: 0.8 };

const drawPanelRender = (col, row, title, sub, setupFn, camPos, lookAt, fov = 32) => {
  const px = x0 + col * (pW + gapX);
  const py = (row === 0 ? yTop : yBot);
  drawPanelChrome(px, py, pW, pH, title, sub);
  setupFn();
  const c = new THREE.PerspectiveCamera(fov, 1280 / 860, 0.05, 40);
  c.position.set(...camPos);
  c.lookAt(...lookAt);
  E2.render(scene, c, renderOpts);
  drawCover(GL2, { x: px + 2, y: py + 60, w: pW - 4, h: pH - 62 });
};

// 01 Front Turnaround
drawPanelRender(0, 0, '01 // FRONT TURNAROUND', 'Compression tee · Steel panels · Straight trousers', () => {
  tony.group.rotation.y = 0;
  tony.act('idle', 0.4, { lipSync: false });
}, [0, 1.00, 3.20], [0, 0.94, 0], 34);

// 02 3/4 Hero + Point
drawPanelRender(1, 0, '02 // 3/4 HERO + POINT', 'Athletic proportions · Curled hands · Sleeve cuff', () => {
  tony.group.rotation.y = -0.34;
  tony.act('point', 0.6, { side: 'R', lipSync: false });
}, [0.18, 1.04, 3.15], [0, 0.94, 0], 34);

// 03 Side Profile
drawPanelRender(2, 0, '03 // SIDE PROFILE', 'Nose bridge · Jaw contour · Cropped Stark nape', () => {
  tony.group.rotation.y = Math.PI * 0.5;
  tony.act('idle', 0.4, { lipSync: false });
}, [0, 1.02, 3.20], [0, 0.94, 0], 34);

// 04 Back Turnaround
drawPanelRender(3, 0, '04 // BACK TURNAROUND', 'Shoulder yoke · Straight chinos · Clean silhouette', () => {
  tony.group.rotation.y = Math.PI;
  tony.act('idle', 0.4, { lipSync: false });
}, [0, 1.02, 3.20], [0, 0.94, 0], 34);

// 05 Hero Close-Up (4e575d07.jpg angle!)
drawPanelRender(0, 1, '05 // HERO CLOSE-UP', 'Spiky bangs · Almond eyes · Connected goatee', () => {
  tony.group.rotation.y = 0.08;
  tony.act('idle', 0.4, { lipSync: false });
}, [0.22, 1.56, 0.88], [0.0, 1.52, 0.03], 26);

// 06 Lip-Sync Shapes (2x3 grid inside panel 1, row 1)
{
  const px = x0 + 1 * (pW + gapX), py = yBot;
  drawPanelChrome(px, py, pW, pH, '06 // LIP-SYNC SHAPES (6)', 'Vertex-shader jaw drop · Matte teeth · Clean mustache', () => {});
  const shapes = ['closed', 'narrow', 'open', 'wide', 'o', 'grin'];
  const cellW = (pW - 24) / 2, cellH = (pH - 76) / 3;
  tony.group.rotation.y = 0;
  tony.act('idle', 0.4, { lipSync: false });
  const c = new THREE.PerspectiveCamera(24, 1280 / 860, 0.05, 40);
  c.position.set(0.02, 1.50, 0.72);
  c.lookAt(0, 1.49, 0.04);
  shapes.forEach((sh, idx) => {
    const cx = px + 8 + (idx % 2) * (cellW + 8);
    const cy = py + 66 + Math.floor(idx / 2) * (cellH + 4);
    tony.talkAt(0.5, () => sh, { headBob: false });
    E2.render(scene, c, renderOpts);
    drawCover(GL2, { x: cx, y: cy, w: cellW, h: cellH });
    ctx.fillStyle = '#0D1C30';
    ctx.fillRect(cx + 8, cy + 8, 92, 22);
    ctx.fillStyle = '#4FD1E8';
    ctx.font = '800 13px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(sh.toUpperCase(), cx + 14, cy + 12);
  });
}

// 07 Expressions & Compression Tee Macro
{
  const px = x0 + 2 * (pW + gapX), py = yBot;
  drawPanelChrome(px, py, pW, pH, '07 // EXPRESSIONS & OUTFIT MACRO', 'Shocked · Skeptical · Compression Tee + Arc Ring', () => {});
  const cw = pW - 16, ch = (pH - 80) / 3;
  const rows = [
    { lbl: 'SHOCKED // act("shock")', fn: () => { tony.group.rotation.y = 0; tony.act('shock', 0.4, { lipSync: false }); }, pos: [0.02, 1.58, 0.74], look: [0, 1.56, 0.03] },
    { lbl: 'SKEPTICAL // act("think")', fn: () => { tony.group.rotation.y = 0.06; tony.act('think', 0.6, { lipSync: false }); }, pos: [0.06, 1.58, 0.74], look: [0, 1.56, 0.03] },
    { lbl: 'COMPRESSION TEE & ARC RING', fn: () => { tony.group.rotation.y = 0; tony.act('idle', 0.4, { lipSync: false }); }, pos: [0, 1.32, 0.96], look: [0, 1.30, 0.04] },
  ];
  const c = new THREE.PerspectiveCamera(26, 1280 / 860, 0.05, 40);
  rows.forEach((r, idx) => {
    const ry = py + 66 + idx * (ch + 4);
    r.fn();
    c.position.set(...r.pos);
    c.lookAt(...r.look);
    E2.render(scene, c, renderOpts);
    drawCover(GL2, { x: px + 8, y: ry, w: cw, h: ch });
    ctx.fillStyle = '#0D1C30';
    ctx.fillRect(px + 16, ry + 8, 250, 22);
    ctx.fillStyle = '#FFD43B';
    ctx.font = '800 13px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(r.lbl, px + 22, ry + 12);
  });
}

// 08 Hero Action Pose + Outfit
drawPanelRender(3, 1, '08 // HERO ACTION POSE + OUTFIT', 'Two-tone steel compression tee · Tapered pants', () => {
  tony.group.rotation.y = -0.14;
  tony.act('present', 0.85, { lipSync: false });
}, [0.10, 1.05, 3.15], [0, 0.94, 0], 34);

window.CHAR_SHEET_READY = true;
