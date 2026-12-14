// 1280x720 Chromium Canvas Thumbnail Renderer for The Tony Lab
// Usage: node tools/thumb_render.mjs <out.png> <hookText> [badgeText] [propType] [mood]
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT_DIR = path.join(ROOT, '.agents', 'skills', 'faceless-shorts', 'styles', 'inside-out', 'example');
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
import { setCtx, ctx, C, rr, circle, ell, glow } from '/src/core/lib.js';
import * as K from '/src/core/kit.js';
const cv = document.getElementById('cv');
setCtx(cv.getContext('2d'));
window.renderThumb = async (hook, badge, prop, mood) => {
  await document.fonts.load('900 100px Inter').catch(() => {});
  const W = 1280, H = 720;
  // Deep navy radial backdrop + blueprint grid + comic halftone dots
  const bg = ctx.createRadialGradient(930, 360, 60, 760, 360, 920);
  bg.addColorStop(0, '#1D3958'); bg.addColorStop(1, '#0C1420');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(79,209,232,0.09)'; ctx.lineWidth = 2;
  for (let x = 0; x <= W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.fillStyle = 'rgba(255,212,59,0.08)';
  for (let x = 680; x < W; x += 26) for (let y = 20; y < H; y += 26) circle(x, y, 4, 'rgba(79,209,232,0.09)');

  // Diagonal accent wedge + glowing cyan divider
  ctx.beginPath(); ctx.moveTo(760, 0); ctx.lineTo(1280, 0); ctx.lineTo(1280, 720); ctx.lineTo(640, 720); ctx.closePath();
  ctx.fillStyle = '#15253B'; ctx.fill();
  glow(C.cyan, 20, () => {
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(760, 0); ctx.lineTo(640, 720); ctx.stroke();
  });

  // Hero prop beside Tony
  ctx.save();
  if (prop === 'heart') K.heart(740, 460, 1.35, 0.4);
  else if (prop === 'atom') K.atom(740, 460, 130, 0.4);
  else if (prop === 'earth') K.planet(740, 460, 135, 'earth', 0.3);
  else if (prop === 'blackhole') K.planet(740, 460, 110, 'blackhole', 0.3);
  else K.brain(740, 460, 1.15, 0.35, true);
  ctx.restore();

  // Tony in expressive close-up with rim light
  const manOpts = mood === 'skeptical'
    ? { x: 1015, y: 690, s: 1.15, t: 0.5, arm: K.ARM.chin, eyes: 'squint', mouth: 'smirk', brow: 0.7, rim: 'cyan' }
    : mood === 'excited'
    ? { x: 1015, y: 690, s: 1.15, t: 0.5, arm: K.ARM.point, finger: -0.2, eyes: 'wide', mouth: 'grin', brow: 0.9, rim: 'gold' }
    : { x: 1015, y: 690, s: 1.15, t: 0.5, arm: K.ARM.shrug, eyes: 'wide', mouth: 'o', brow: 1.0, rim: 'cyan' };
  K.man(manOpts);

  // Top-left badge
  rr(56, 54, 410, 68, 16); ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.font = '900 32px Inter, sans-serif'; ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(badge).slice(0, 18).toUpperCase(), 261, 89);

  // Massive 2-3 word tilted headline
  const words = String(hook).toUpperCase().trim().split(/\\s+/);
  const lines = [];
  for (let i = 0; i < words.length && lines.length < 3; i += 2) lines.push(words.slice(i, i + 2).join(' '));
  ctx.save(); ctx.translate(58, 196); ctx.rotate(-0.025);
  let fs = 104;
  ctx.font = \`900 \${fs}px Inter, sans-serif\`;
  while (fs > 54 && lines.some((l) => ctx.measureText(l).width > 590)) { fs -= 6; ctx.font = \`900 \${fs}px Inter, sans-serif\`; }
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
  lines.forEach((ln, idx) => {
    const yy = idx * (fs * 1.12);
    ctx.lineWidth = fs * 0.24; ctx.strokeStyle = '#070B12'; ctx.strokeText(ln, 6, yy + 8);
    ctx.strokeStyle = C.ink; ctx.strokeText(ln, 0, yy);
    ctx.fillStyle = idx === lines.length - 1 ? C.yellow : C.white;
    ctx.fillText(ln, 0, yy);
  });
  ctx.restore();
  return cv.toDataURL('image/png');
};
</script></body></html>`;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const srv = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/thumb.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(HTML); return; }
  const f = path.join(KIT_DIR, u);
  if (!f.startsWith(KIT_DIR) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-thumb-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,720', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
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
