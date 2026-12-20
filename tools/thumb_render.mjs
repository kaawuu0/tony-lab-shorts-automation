// 1280x720 Studio Chromium Canvas Thumbnail Renderer for The Tony Lab
// Usage: node tools/thumb_render.mjs <out.png> <hookText> [badgeText] [propType] [mood]
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_PATH = path.join(ROOT, 'tools', 'theme_tokens.json');
let THEME = { bgDark: '#080E18', bgMid: '#112238', bgPanel: '#15253B', cyan: '#4FD1E8', gold: '#FFD43B' };
if (fs.existsSync(TOKENS_PATH)) {
  try { THEME = { ...THEME, ...JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8')) }; } catch {}
}
const KIT_DIR = path.join(ROOT, '.agents', 'skills', 'faceless-shorts', 'styles', 'inside-out', 'example');
const ASSETS_DIR = path.join(ROOT, 'assets');
const [outPng, hookText = 'WHAT HAPPENS?', badgeText = 'FULL BREAKDOWN', propType = 'brain', mood = 'shocked'] = process.argv.slice(2);
if (!outPng) throw new Error('Usage: node tools/thumb_render.mjs <out.png> <hookText> [badgeText] [propType] [mood]');

const CHROME = [
  process.env.CHROME,
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) throw new Error('Chrome not found');

const HTML = `<!doctype html><html><body style="margin:0;background:#000">
<canvas id="cv" width="1280" height="720"></canvas>
<script type="module">
import { setCtx, ctx, C, rr, circle, ell, glow, vignette } from '/src/core/lib.js';
import * as K from '/src/core/kit.js';
const cv = document.getElementById('cv');
setCtx(cv.getContext('2d'));

async function preloadThumbSprites() {
  const loaded = {};
  try {
    const r = await fetch('/assets/props/manifest.json', { cache: 'no-store' });
    if (r.ok) {
      const man = await r.json();
      await Promise.all(Object.entries(man.props || man || {}).map(([k, f]) => new Promise((res) => {
        const src = typeof f === 'string' ? f : f?.file;
        if (!src) return res();
        const img = new Image();
        img.onload = () => { loaded[k.toLowerCase()] = img; res(); };
        img.onerror = () => res();
        img.src = src.startsWith('/') ? src : '/assets/props/' + src;
      })));
    }
  } catch {}
  K.registerSprites(loaded);
}

window.renderThumb = async (hook, badge, prop, mood) => {
  await document.fonts.load('900 100px Inter').catch(() => {});
  await preloadThumbSprites();
  const W = 1280, H = 720;

  // Atmospheric radial backdrop + blueprint grid + subtle speedburst rays
  const bg = ctx.createRadialGradient(890, 360, 60, 740, 360, 960);
  bg.addColorStop(0, '#224770'); bg.addColorStop(0.55, ${JSON.stringify(THEME.bgMid)}); bg.addColorStop(1, ${JSON.stringify(THEME.bgDark)});
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(79,209,232,0.08)'; ctx.lineWidth = 2;
  for (let x = 0; x <= W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  // Comic radial action beams behind focal subject
  ctx.save(); ctx.translate(890, 380);
  for (let i = 0; i < 18; i++) {
    const a0 = (i / 18) * Math.PI * 2;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 980, a0, a0 + 0.085); ctx.closePath();
    ctx.fillStyle = 'rgba(79, 209, 232, 0.05)'; ctx.fill();
  }
  ctx.restore();

  // Diagonal split panel + glowing accent slash
  ctx.beginPath(); ctx.moveTo(760, 0); ctx.lineTo(1280, 0); ctx.lineTo(1280, 720); ctx.lineTo(630, 720); ctx.closePath();
  ctx.fillStyle = ${JSON.stringify(THEME.bgPanel)}; ctx.fill();
  glow(C.cyan, 24, () => {
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(760, 0); ctx.lineTo(630, 720); ctx.stroke();
  });

  // Hero prop with glowing rim halo beside Tony
  const pName = String(prop || 'brain').toLowerCase();
  ctx.save();
  const halo = ctx.createRadialGradient(690, 465, 20, 690, 465, 210);
  halo.addColorStop(0, 'rgba(79,209,232,0.42)'); halo.addColorStop(1, 'rgba(79,209,232,0)');
  ctx.fillStyle = halo; ctx.fillRect(460, 220, 470, 480);
  if (pName === 'heart') K.heart(690, 465, 1.4, 0.45);
  else if (pName === 'atom') K.atom(690, 465, 138, 0.4);
  else if (pName === 'earth' || pName === 'mars' || pName === 'sun' || pName === 'blackhole') K.planet(690, 465, 132, pName, 0.35);
  else if (pName === 'brain') K.brain(690, 465, 1.22, 0.35);
  else K.sprite(pName, 690, 465, 320, { rim: 'cyan', t: 0.5 });
  ctx.restore();

  // Tony in expressive close-up with directional rim light (armL down so hand never covers prop)
  const manOpts = mood === 'skeptical'
    ? { x: 1030, y: 695, s: 1.18, t: 0.5, arm: K.ARM.chin, armL: K.ARM.down, eyes: 'squint', mouth: 'smirk', brow: 0.7, rim: 'cyan' }
    : mood === 'excited'
    ? { x: 1030, y: 695, s: 1.18, t: 0.5, arm: K.ARM.point, armL: K.ARM.down, finger: -0.2, eyes: 'wide', mouth: 'grin', brow: 0.9, rim: 'gold' }
    : { x: 1030, y: 695, s: 1.18, t: 0.5, arm: K.ARM.shrug, armL: K.ARM.down, eyes: 'wide', mouth: 'o', brow: 1.0, rim: 'cyan' };
  K.man(manOpts);

  // Subtle top/edge vignette (keep text pop bright)
  vignette(0.28, '#050912');

  // Top-left gold pill badge
  rr(56, 52, 420, 68, 16); ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.font = '900 32px Inter, sans-serif'; ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(badge).slice(0, 18).toUpperCase(), 266, 87);

  // Bold tilted 2-3 word headline
  const words = String(hook).toUpperCase().trim().split(/\\s+/);
  const lines = [];
  for (let i = 0; i < words.length && lines.length < 3; i += 2) lines.push(words.slice(i, i + 2).join(' '));
  ctx.save(); ctx.translate(58, 188); ctx.rotate(-0.025);
  let fs = 108;
  ctx.font = \`900 \${fs}px Inter, sans-serif\`;
  while (fs > 54 && lines.some((l) => ctx.measureText(l).width > 590)) { fs -= 6; ctx.font = \`900 \${fs}px Inter, sans-serif\`; }
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
  lines.forEach((ln, idx) => {
    const yy = idx * (fs * 1.12);
    ctx.lineWidth = fs * 0.25; ctx.strokeStyle = '#060A12'; ctx.strokeText(ln, 6, yy + 9);
    ctx.strokeStyle = C.ink; ctx.strokeText(ln, 0, yy);
    ctx.fillStyle = idx === lines.length - 1 ? C.yellow : C.white;
    ctx.fillText(ln, 0, yy);
  });
  ctx.restore();
  return cv.toDataURL('image/png');
};
</script></body></html>`;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const srv = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/thumb.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(HTML); return; }
  const f = u.startsWith('/assets/') ? path.join(ROOT, u) : path.join(KIT_DIR, u);
  const rootAllowed = u.startsWith('/assets/') ? ASSETS_DIR : KIT_DIR;
  if (!f.startsWith(rootAllowed) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-thumb-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,720',
  '--disable-dev-shm-usage', '--disable-extensions', '--disable-sync', '--mute-audio',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  ...(process.env.SOFTWARE_GL || process.env.USE_GPU ? ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'] : ['--disable-gpu']),
  ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
  'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let dbg;
for (let i = 0; i < 150 && !dbg; i++) { try { dbg = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { await sleep(100); } }
const target = await (await fetch(`http://127.0.0.1:${dbg}/json/new?${encodeURIComponent(`http://127.0.0.1:${port}/thumb.html`)}`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
let dataUrl = '';
for (let i = 0; i < 60; i++) {
  const res = await send('Runtime.evaluate', { expression: `window.renderThumb ? window.renderThumb(${JSON.stringify(hookText)}, ${JSON.stringify(badgeText)}, ${JSON.stringify(propType)}, ${JSON.stringify(mood)}) : ''`, returnByValue: true, awaitPromise: true });
  if (res.result?.value) { dataUrl = res.result.value; break; }
  await sleep(100);
}
fs.mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
fs.writeFileSync(path.resolve(outPng), Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
try { ws.close(); } catch {}
chrome.kill('SIGKILL');
srv.close();
setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 200);
console.log(`Rendered thumbnail: ${outPng}`);
