// 1280x720 Studio 3D WebGL + 2D Thumbnail Renderer for The Tony Lab (@thetonylab)
// Renders canonical 3D Tony (`createTony`) inside `SETS.tonyLab(E)` with 3D `Props3D` hero rigs
// (`blackhole`, `earth`, `brain`, `heart`, `atom`, `dna`, `lightning`, `turbine`, or holographic plate).
// Usage: node tools/thumb_render.mjs <out.png> <hookText> [badgeText] [propType] [mood]
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_PATH = path.join(ROOT, 'tools', 'theme_tokens.json');
let THEME = { bgDark: '#0B1422', bgMid: '#10213A', bgPanel: '#15253B', cyan: '#4FD1E8', gold: '#FFD43B', ink: '#0E1A2B' };
if (fs.existsSync(TOKENS_PATH)) {
  try { THEME = { ...THEME, ...JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8')) }; } catch {}
}
const KIT_DIR = path.join(ROOT, '.agents', 'skills', 'faceless-shorts', 'styles', 'deep-dive', 'example');
const ASSETS_DIR = path.join(ROOT, 'assets');
const [outPng, hookText = 'WHAT HAPPENS?', badgeText = 'FULL BREAKDOWN', propType = 'blackhole', mood = 'shocked'] = process.argv.slice(2);
if (!outPng) throw new Error('Usage: node tools/thumb_render.mjs <out.png> <hookText> [badgeText] [propType] [mood]');

const CHROME = [
  process.env.CHROME,
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) throw new Error('Chrome not found');

const HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Inter'; font-weight: 900; src: url('/fonts/Inter-Black.otf'); }
@font-face { font-family: 'Inter'; font-weight: 800; src: url('/fonts/Inter-ExtraBold.otf'); }
html, body { margin: 0; background: #0B1422; }
#gl { display: none; }
</style></head><body>
<canvas id="cv" width="1280" height="720"></canvas>
<canvas id="gl" width="1280" height="720"></canvas>
<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/addons/":"/vendor/addons/"}}</script>
<script type="module">
import * as THREE from 'three';
import { makeEngine } from '/src/core/engine.js';
import { createTony } from '/src/core/human.js';
import * as SETS from '/src/core/sets.js';
import * as Props3D from '/src/core/props3d.js';
import { sssMaterial } from '/src/core/pbr.js';

const W = 1280, H = 720;
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const gl = document.getElementById('gl');

function buildBrainRig() {
  const grp = new THREE.Group();
  const lobeMat = sssMaterial('#E87A96', {
    sheenColor: '#FFD6E2',
    emissive: '#B83C68',
    emissiveIntensity: 0.28,
    roughness: 0.34,
    clearcoat: 0.55,
    transmission: 0.14,
    thickness: 0.28,
  });
  const nodeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(2.0) });
  for (const s of [-1, 1]) {
    const hemi = new THREE.Mesh(new THREE.SphereGeometry(0.18, 28, 22), lobeMat);
    hemi.scale.set(0.76, 0.92, 1.24);
    hemi.position.set(s * 0.115, 0.02, 0);
    grp.add(hemi);
    // Sculpted gyrus ridges wrapping each hemisphere for unmistakable brain silhouette
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 1.15 - 0.15;
      const ridge = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.026, 10, 22, Math.PI * 0.85), lobeMat);
      ridge.position.set(s * (0.115 + Math.sin(i * 1.3) * 0.015), 0.04 + Math.cos(a) * 0.06, (i - 2.5) * 0.055);
      ridge.rotation.set(0.25 * i, s * 0.35, s * 0.6);
      grp.add(ridge);
    }
  }
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.036, 0.16, 14), lobeMat);
  stem.position.set(0, -0.17, -0.04);
  stem.rotation.x = 0.25;
  grp.add(stem);
  // Neural cyan glow ring + synapse nodes
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.30, 0.008, 8, 56),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.75), transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  ring.rotation.set(1.15, 0.28, 0.15);
  grp.add(ring);
  for (let i = 0; i < 10; i++) {
    const t = (i / 10) * Math.PI * 2;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 8), nodeMat);
    dot.position.set(Math.cos(t) * 0.21, Math.sin(t * 2) * 0.12 + 0.02, Math.sin(t) * 0.16);
    grp.add(dot);
  }
  grp.rotation.y = -0.35;
  return { group: grp, update(t = 0) { grp.rotation.y = -0.35 + t * 0.25; ring.rotation.z = t * 0.8; } };
}

function buildAtomRig() {
  const grp = new THREE.Group();
  const protonM = new THREE.MeshPhysicalMaterial({ color: '#FFD43B', emissive: '#E09214', emissiveIntensity: 0.75, roughness: 0.2, clearcoat: 0.8 });
  const neutronM = new THREE.MeshPhysicalMaterial({ color: '#4FD1E8', emissive: '#1998C2', emissiveIntensity: 0.65, roughness: 0.22, clearcoat: 0.8 });
  const nucOffsets = [
    [0, 0, 0], [0.055, 0.025, 0.02], [-0.052, -0.02, 0.03], [0.01, -0.052, -0.025],
    [-0.028, 0.052, -0.02], [0.035, 0.015, -0.05], [-0.022, -0.018, -0.048],
  ];
  nucOffsets.forEach(([x, y, z], i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.048, 18, 14), i % 2 === 0 ? protonM : neutronM);
    m.position.set(x, y, z);
    grp.add(m);
  });
  const orbitM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.75), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
  const goldOrbitM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFD43B').multiplyScalar(1.65), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
  const elecM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFFFFF').multiplyScalar(2.2) });
  const tilts = [[1.15, 0.2, 0.0], [1.15, -0.95, 1.05], [1.15, 0.95, -1.05]];
  tilts.forEach((rot, i) => {
    const rg = new THREE.Group();
    rg.rotation.set(...rot);
    rg.add(new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.0085, 10, 64), i === 1 ? goldOrbitM : orbitM));
    const el = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 12), elecM);
    const a = i * 2.1 + 0.6;
    el.position.set(Math.cos(a) * 0.32, Math.sin(a) * 0.32, 0);
    rg.add(el);
    grp.add(rg);
  });
  return { group: grp, update() {} };
}

function buildHeartRig() {
  const grp = new THREE.Group();
  const ins = SETS.insides();
  const ht = ins.heart.clone();
  ht.scale.setScalar(4.8);
  ht.position.set(0, -0.02, 0);
  ht.rotation.set(0.08, -0.35, -0.22);
  grp.add(ht);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.31, 0.008, 8, 56),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.6), transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  ring.rotation.set(1.2, 0.15, -0.2);
  grp.add(ring);
  return { group: grp, update() {} };
}

function buildPropRig(rawProp) {
  const p = String(rawProp || 'blackhole').toLowerCase().trim();
  if (p === 'blackhole' || p === 'black_hole' || p === 'black_hole_accretion') {
    const r = Props3D.blackHoleCore({ radius: 0.27 });
    r.update(1.4);
    return { group: r.group, update: r.update, halo: '#FF9233', yOff: 1.42 };
  }
  if (p === 'earth' || p === 'mars' || p === 'ice' || p === 'sun') {
    const r = Props3D.planetOrb(p, { radius: 0.28, rings: p === 'mars' });
    r.update(0.85);
    return { group: r.group, update: r.update, halo: p === 'sun' ? '#FFB84D' : p === 'mars' ? '#FF784E' : '#4FD1E8', yOff: 1.42 };
  }
  if (p === 'dna' || p === 'dna_double_helix') {
    const r = Props3D.dnaHelix({ height: 0.78, radius: 0.145, turns: 2.1, pairs: 15 });
    r.update(0.8);
    return { group: r.group, update: r.update, halo: '#4FD1E8', yOff: 1.42 };
  }
  if (p === 'lightning' || p === 'lightning_supercell') {
    const r = Props3D.lightningArc({ from: [0, 0.44, 0], to: [0, -0.34, 0], color: '#6EEBFF', branches: 4, segments: 14, jitter: 0.11 });
    r.update(0.45, 1.15);
    return { group: r.group, update: r.update, halo: '#5EE8FF', yOff: 1.40 };
  }
  if (p === 'turbine' || p === 'turbine_cutaway') {
    const r = Props3D.turbineCutaway({ blades: 12, radius: 0.20 });
    r.group.rotation.set(0.18, -0.48, 0.08);
    r.group.scale.setScalar(0.95);
    r.update(0.9);
    return { group: r.group, update: r.update, halo: '#FF8A2B', yOff: 1.42 };
  }
  if (p === 'heart') {
    const r = buildHeartRig();
    return { group: r.group, update: r.update, halo: '#FF4D6A', yOff: 1.42 };
  }
  if (p === 'brain' || p === 'mri_brain_cutaway') {
    const r = buildBrainRig();
    return { group: r.group, update: r.update, halo: '#FF709A', yOff: 1.42 };
  }
  if (p === 'atom') {
    const r = buildAtomRig();
    return { group: r.group, update: r.update, halo: '#4FD1E8', yOff: 1.42 };
  }
  const bp = Props3D.billboardProp(p, { height: 0.62, pos: [0, 0, 0], rimCol: '#4FD1E8', accentCol: '#FFD43B', hologramFrame: true });
  if (bp.update) bp.update(0.6);
  return { group: bp, update: bp.update || (() => {}), halo: '#4FD1E8', yOff: 1.42 };
}

function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

window.renderThumb = async (hook, badge, prop, mood) => {
  await Promise.all([
    document.fonts.load('900 100px Inter').catch(() => {}),
    document.fonts.load('800 40px Inter').catch(() => {}),
  ]);
  await Props3D.preloadBackdropAndPropTextures(['/assets/props/manifest.json']).catch(() => {});

  const E = makeEngine(gl, { w: W, h: H, samples: 2, shadowSize: 1024, envMood: 'tonyLab' });
  const envScene = SETS.tonyLab(E);
  envScene.update(1.4);
  // Gently calm background oscWall & hide distracting flask behind Tony's shoulder for high-CTR hero separation
  if (envScene.oscWall) {
    envScene.oscWall.traverse((o) => {
      if (o.isMesh && o.material && o.material.isShaderMaterial) {
        o.material.transparent = true;
        if (o.material.uniforms?.uDeep) o.material.uniforms.uDeep.value.multiplyScalar(0.35);
      }
      if (o.isMesh && o.material && o.material.isMeshBasicMaterial) {
        o.material.color.multiplyScalar(0.55);
      }
    });
  }
  if (envScene.beakers) envScene.beakers.visible = false;

  // Soft dark studio radial backdrop disc right behind hero prop so glowing rigs pop like movie posters
  const scrimCv = document.createElement('canvas'); scrimCv.width = 256; scrimCv.height = 256;
  const sg = scrimCv.getContext('2d');
  const sr = sg.createRadialGradient(128, 128, 16, 128, 128, 128);
  sr.addColorStop(0.0, 'rgba(6, 12, 22, 0.88)');
  sr.addColorStop(0.55, 'rgba(6, 12, 22, 0.52)');
  sr.addColorStop(1.0, 'rgba(6, 12, 22, 0.0)');
  sg.fillStyle = sr; sg.fillRect(0, 0, 256, 256);
  const scrimTex = new THREE.CanvasTexture(scrimCv);
  const propRig = buildPropRig(prop);
  const propX = -0.06, propY = propRig.yOff, propZ = 0.34;
  const scrimPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.7, 1.7),
    new THREE.MeshBasicMaterial({ map: scrimTex, transparent: true, depthWrite: false }),
  );
  scrimPlane.position.set(propX - 0.08, propY + 0.02, propZ - 0.55);
  envScene.scene.add(scrimPlane);

  // Subtle dark cyan-gold studio mood rim light tucked beside hero prop (never washes out blackhole core)
  propRig.group.position.set(propX, propY, propZ);
  envScene.scene.add(propRig.group);
  const isBh = String(prop || '').toLowerCase().includes('black');
  if (!isBh) {
    const propGlow = new THREE.PointLight(propRig.halo || '#4FD1E8', 1.8, 2.2, 2.0);
    propGlow.position.set(propX - 0.15, propY + 0.12, propZ + 0.45);
    envScene.scene.add(propGlow);
  }

  // Canonical 3D Tony in expressive close-up on the right (matching branding/avatar.png identity)
  const tony = createTony({ scale: 1.04 });
  tony.group.position.set(0.75, -0.02, 0.22);
  tony.group.rotation.y = -0.32;
  if (mood === 'skeptical') {
    tony.act('think', 0.45);
    tony.pose({
      spine: [2, -6, -2], head: [2, 8, -4],
      shL: [10, 0, 12], elL: 22,
      shR: [58, -26, 4], elR: 118,
      handR: 'chin', wrR: [-14, 18, 0],
      brow: -0.05, frown: 0.35, smirk: 0.9, eyes: 'squint', mouth: 'smirk',
    });
  } else if (mood === 'excited') {
    tony.act('point', 0.45, { side: 'R' });
    tony.pose({
      spine: [2, -6, 0], head: [-2, 10, 2],
      shL: [10, 0, 12], elL: 22,
      shR: [44, -18, 42], elR: 80,
      handR: 'point', wrR: [-10, 0, 0],
      brow: 0.85, eyes: 'wide', mouth: 'grin',
    });
  } else {
    tony.pose({
      spine: [-2, -6, 0], head: [-2, 10, 0],
      shL: [8, 0, 11], elL: 20,
      shR: [20, -14, 28], elR: 60,
      handL: 'relax', handR: 'open', wrR: [-8, -22, -6],
      brow: 0.92, lid: -0.42, mouth: 'o',
    });
  }
  envScene.scene.add(tony.group);

  const cam = new THREE.PerspectiveCamera(31, W / H, 0.05, 160);
  cam.position.set(0.18, 1.56, 2.78);
  cam.lookAt(0.08, 1.40, 0.16);
  E.render(envScene.scene, cam, {
    focus: 2.58,
    aperture: 0.0010,
    maxblur: 0.005,
    bloom: 0.22,
    bloomThreshold: 0.78,
    warm: 0.02,
    contrast: 1.12,
    shadowLift: 0.0,
    exposure: 0.96,
    t: 1.4,
  });

  // Composite WebGL 3D render onto 1280x720 thumbnail canvas
  ctx.drawImage(gl, 0, 0, W, H);

  // Subtle left contrast ramp so bold hook typography pops razor-sharp over Tony Lab depth
  const leftShade = ctx.createLinearGradient(0, 0, 740, 0);
  leftShade.addColorStop(0.0, 'rgba(7, 13, 24, 0.86)');
  leftShade.addColorStop(0.58, 'rgba(7, 13, 24, 0.62)');
  leftShade.addColorStop(1.0, 'rgba(7, 13, 24, 0.0)');
  ctx.fillStyle = leftShade;
  ctx.fillRect(0, 0, 740, H);

  // Crisp cyan & gold studio frame border accent
  ctx.strokeStyle = 'rgba(79, 209, 232, 0.52)';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, W - 6, H - 6);
  ctx.strokeStyle = 'rgba(255, 212, 59, 0.85)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(22, 68); ctx.lineTo(22, 22); ctx.lineTo(68, 22);
  ctx.moveTo(W - 68, H - 22); ctx.lineTo(W - 22, H - 22); ctx.lineTo(W - 22, H - 68);
  ctx.stroke();

  // Top-left gold pill badge (cleanly fits up to 22 chars)
  const bTxt = String(badge || 'FULL BREAKDOWN').slice(0, 22).toUpperCase();
  ctx.font = '900 28px Inter, sans-serif';
  const bw = Math.min(480, Math.max(260, ctx.measureText(bTxt).width + 64));
  rr(52, 52, bw, 62, 14);
  ctx.fillStyle = ${JSON.stringify(THEME.gold || '#FFD43B')};
  ctx.fill();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = '#09111F';
  ctx.stroke();
  ctx.fillStyle = '#09111F';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(bTxt, 52 + bw * 0.5, 84);

  // Bold tilted headline (white top line(s), gold punchline bottom line)
  const words = String(hook || 'WHAT HAPPENS?').toUpperCase().trim().split(/\\s+/);
  const lines = [];
  for (let i = 0; i < words.length && lines.length < 3; i += 2) lines.push(words.slice(i, i + 2).join(' '));
  ctx.save();
  ctx.translate(54, 178);
  ctx.rotate(-0.025);
  let fs = 104;
  ctx.font = \`900 \${fs}px Inter, sans-serif\`;
  while (fs > 54 && lines.some((l) => ctx.measureText(l).width > 500)) {
    fs -= 5;
    ctx.font = \`900 \${fs}px Inter, sans-serif\`;
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  lines.forEach((ln, idx) => {
    const yy = idx * (fs * 1.12);
    ctx.lineWidth = fs * 0.25;
    ctx.strokeStyle = '#050912';
    ctx.strokeText(ln, 7, yy + 9);
    ctx.strokeStyle = '#0D1524';
    ctx.strokeText(ln, 0, yy);
    ctx.fillStyle = idx === lines.length - 1 ? ${JSON.stringify(THEME.gold || '#FFD43B')} : '#FFFFFF';
    ctx.fillText(ln, 0, yy);
  });
  ctx.restore();

  // Subtle @thetonylab brand mark bottom-left
  ctx.save();
  rr(52, H - 78, 224, 42, 10);
  ctx.fillStyle = 'rgba(11, 20, 34, 0.78)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(79, 209, 232, 0.55)';
  ctx.stroke();
  rr(64, H - 68, 30, 22, 5);
  ctx.fillStyle = '#E8141C';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(75, H - 63); ctx.lineTo(75, H - 51); ctx.lineTo(86, H - 57); ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.font = '800 22px Inter, sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('@thetonylab', 104, H - 56);
  ctx.restore();

  return cv.toDataURL('image/png');
};
</script></body></html>`;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff2': 'font/woff2',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};
const srv = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/thumb.html') { res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }); res.end(HTML); return; }
  const isAsset = u.startsWith('/assets/');
  const f = isAsset ? path.join(ROOT, u) : path.join(KIT_DIR, u);
  const rootAllowed = isAsset ? ASSETS_DIR : KIT_DIR;
  if (!f.startsWith(rootAllowed) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-thumb-3d-'));
const glArgs = process.env.SOFTWARE_GL ? ['--use-gl=angle', '--use-angle=swiftshader'] : [];
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,720',
  '--disable-dev-shm-usage', '--disable-extensions', '--disable-sync', '--mute-audio',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...glArgs,
  ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
  'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws = null;
const logs = [];
try {
  let dbg;
  for (let i = 0; i < 150 && !dbg; i++) {
    try { dbg = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { await sleep(100); }
  }
  if (!dbg) throw new Error('Chrome DevToolsActivePort timed out');
  const target = await (await fetch(`http://127.0.0.1:${dbg}/json/new?${encodeURIComponent(`http://127.0.0.1:${port}/thumb.html`)}`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) {
      const p = pend.get(m.id); pend.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      logs.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      logs.push('ERROR ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable');
  for (let i = 0; i < 120; i++) {
    const chk = await send('Runtime.evaluate', { expression: 'typeof window.renderThumb === "function"', returnByValue: true });
    if (chk.result?.value === true) break;
    await sleep(100);
  }
  const res = await send('Runtime.evaluate', {
    expression: `window.renderThumb(${JSON.stringify(hookText)}, ${JSON.stringify(badgeText)}, ${JSON.stringify(propType)}, ${JSON.stringify(mood)})`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  const dataUrl = res.result?.value || '';
  if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('Thumbnail render returned invalid image data. Logs: ' + logs.join('\n'));
  fs.mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
  fs.writeFileSync(path.resolve(outPng), Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  if (logs.length) throw new Error('Thumbnail render console errors:\n' + logs.join('\n'));
  console.log(`Rendered 3D thumbnail: ${outPng}`);
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 200);
}
