// 1920x1080 Animated Canvas Chapter Bumper Renderer (1.4s @ 30fps)
// Usage: node tools/bumper_render.mjs <out.mp4> <spec.json> [sting.wav]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));
const TOKENS_PATH = path.join(TOOLS_DIR, 'theme_tokens.json');
const DEFAULT_THEME = {
  bgDark: '#09111F', bgMid: '#10213A', surface: '#121E30', surfaceActive: '#1D324D',
  borderMuted: '#26384F', cyan: '#4FD1E8', gold: '#FFD43B', text: '#FFFFFF',
  textSoft: '#A8DFEA', muted: '#96ACC5', ink: '#0E1A2B',
  springStiffness: 240, springDamping: 15, bumperDuration: 1.4,
};
let theme = { ...DEFAULT_THEME };
if (fs.existsSync(TOKENS_PATH)) {
  try { theme = { ...theme, ...JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8')) }; } catch {}
}

const [outMp4, specJson, stingWav = ''] = process.argv.slice(2);
if (!outMp4 || !specJson) throw new Error('Usage: node tools/bumper_render.mjs <out.mp4> <spec.json> [sting.wav]');
const spec = JSON.parse(fs.readFileSync(specJson, 'utf8'));
if (spec.theme && typeof spec.theme === 'object') theme = { ...theme, ...spec.theme };

const CHROME = [
  process.env.CHROME,
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) throw new Error('Chrome not found for bumper_render.mjs');

const HTML = `<!doctype html><html><body style="margin:0;background:#08101C">
<canvas id="cv" width="1920" height="1080"></canvas>
<script>
const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
const SPEC = ${JSON.stringify(spec)};
const THEME = ${JSON.stringify(theme)};
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const eo = (t) => 1 - Math.pow(1 - t, 3);
function spring(t, st = 240, d = 16) {
  if (t <= 0) return 0;
  const w0 = Math.sqrt(st), z = d / (2 * w0);
  if (z >= 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const wd = w0 * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t));
}
function wrap(text, maxW, maxLines) {
  const words = String(text || '').split(/\\s+/).filter(Boolean), lines = [];
  let cur = '';
  for (const w of words) {
    const nxt = cur ? cur + ' ' + w : w;
    if (ctx.measureText(nxt).width > maxW && cur) { lines.push(cur); cur = w; }
    else cur = nxt;
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}
window.renderBumperFrame = (t, dur) => {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  const W = 1920, H = 1080, p = clamp(t / dur);
  const fade = Math.min(clamp(t / 0.14), clamp((dur - t) / 0.16));
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, THEME.bgDark); bg.addColorStop(1, THEME.bgMid);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  // Blueprint grid sweep
  ctx.save(); ctx.strokeStyle = 'rgba(79,209,232,0.08)'; ctx.lineWidth = 1.5;
  const drift = (t * 28) % 64;
  for (let x = -drift; x < W; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.restore();

  // Sweeping light flare
  const sweepX = -260 + p * (W + 520);
  const g = ctx.createRadialGradient(sweepX, H * 0.42, 0, sweepX, H * 0.42, 460);
  g.addColorStop(0, 'rgba(79,209,232,0.20)'); g.addColorStop(1, 'rgba(79,209,232,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  // Episode header
  ctx.font = '800 24px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.68)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(SPEC.episode_title || 'THE TONY LAB').toUpperCase(), W / 2, 118);

  // Chapter badge with spring entrance (playbook-driven stiffness/damping)
  const bSc = spring(t - 0.04, THEME.springStiffness || 240, THEME.springDamping || 15);
  const chs = SPEC.chapters || [], act = Math.max(0, SPEC.active_idx || 0);
  ctx.save(); ctx.translate(W / 2, 286); ctx.scale(bSc, bSc);
  ctx.fillStyle = THEME.gold; ctx.beginPath(); ctx.roundRect(-190, -34, 380, 68, 34); ctx.fill();
  ctx.font = '900 30px sans-serif'; ctx.fillStyle = THEME.ink;
  ctx.fillText('CHAPTER ' + String(act + 1).padStart(2, '0') + ' / ' + String(chs.length).padStart(2, '0'), 0, 2);
  ctx.restore();

  // Main title
  const ch = chs[act] || {};
  const tSc = spring(t - 0.12, 210, 16);
  ctx.save(); ctx.translate(W / 2, 470); ctx.scale(tSc, tSc);
  ctx.font = '900 72px sans-serif';
  const tLines = wrap(String(ch.chapter_title || '').toUpperCase(), 1520, 2);
  let ty = tLines.length === 2 ? -42 : 0;
  for (const ln of tLines) {
    ctx.lineWidth = 14; ctx.strokeStyle = '#08101C'; ctx.strokeText(ln, 0, ty);
    ctx.fillStyle = '#FFFFFF'; ctx.fillText(ln, 0, ty);
    ty += 86;
  }
  ctx.restore();

  // Word-wrapped key twist
  if (ch.key_twist) {
    ctx.save(); ctx.globalAlpha = eo(clamp((t - 0.22) / 0.25));
    ctx.font = '700 28px sans-serif'; ctx.fillStyle = '#A8DFEA';
    const kw = wrap(ch.key_twist, 1460, 2);
    let ky = kw.length === 2 ? 648 : 664;
    for (const kln of kw) { ctx.fillText(kln, W / 2, ky); ky += 38; }
    ctx.restore();
  }

  // Stepper progress cards
  const n = Math.max(1, chs.length), barW = 1360, sw = (barW - (n - 1) * 24) / n, by = 840;
  let sx = (W - barW) / 2;
  for (let i = 0; i < n; i++) {
    const isAct = i === act, isDone = i < act;
    ctx.fillStyle = isAct ? '#1D324D' : '#121E30';
    ctx.strokeStyle = isAct ? '#FFD43B' : (isDone ? '#4FD1E8' : '#26384F');
    ctx.lineWidth = isAct ? 4 : 2;
    ctx.beginPath(); ctx.roundRect(sx, by, sw, 92, 16); ctx.fill(); ctx.stroke();
    ctx.textAlign = 'left'; ctx.font = '900 22px sans-serif';
    ctx.fillStyle = isAct ? '#FFD43B' : (isDone ? '#4FD1E8' : '#6F88A6');
    ctx.fillText(String(i + 1).padStart(2, '0'), sx + 22, by + 28);
    ctx.font = '700 20px sans-serif'; ctx.fillStyle = isAct ? '#FFFFFF' : '#96ACC5';
    const cLines = wrap(String(chs[i]?.chapter_title || ('Ch ' + (i + 1))), sw - 44, 1);
    ctx.fillText(cLines[0] || '', sx + 22, by + 62);
    sx += sw + 24;
  }

  // Global top bar fill
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(0, 0, W, 6);
  ctx.fillStyle = THEME.gold; ctx.fillRect(0, 0, Math.max(4, W * ((act + eo(p) * 0.08) / n)), 6);

  if (fade < 1) { ctx.fillStyle = '#000'; ctx.globalAlpha = 1 - fade; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
  return cv.toDataURL('image/jpeg', 0.96);
};
// Seek-safe timeline hook compatible with automated scrubbers/HyperFrames-style tooling
window.__timelines = { bumper: { duration: Number(THEME.bumperDuration || 1.4), seek: (sec) => window.renderBumperFrame(sec, Number(THEME.bumperDuration || 1.4)) } };
</script></body></html>`;

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-bump-'));
const htmlPath = path.join(prof, 'bumper.html');
fs.writeFileSync(htmlPath, HTML);
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1920,1080',
  '--disable-dev-shm-usage', '--disable-extensions', '--mute-audio',
  ...(process.env.SOFTWARE_GL ? ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'] : ['--disable-gpu']),
  ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let dbg;
for (let i = 0; i < 150 && !dbg; i++) { try { dbg = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { await sleep(100); } }
if (!dbg) throw new Error('Chrome did not start for bumper_render.mjs');
const target = await (await fetch(`http://127.0.0.1:${dbg}/json/new?${encodeURIComponent('file://' + htmlPath.replace(/\\/g, '/'))}`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');

const dur = Number(spec.duration || theme.bumperDuration || 1.4), fps = 30, nFrames = Math.round(dur * fps);
const hasSting = stingWav && fs.existsSync(stingWav);
fs.mkdirSync(path.dirname(path.resolve(outMp4)), { recursive: true });
const ff = spawn('ffmpeg', [
  '-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
  ...(hasSting ? ['-i', stingWav] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
  '-map', '0:v', '-map', '1:a',
  '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-profile:v', 'high', '-level', '4.2',
  '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
  '-shortest', '-movflags', '+faststart', path.resolve(outMp4),
], { stdio: ['pipe', 'inherit', 'inherit'] });

try {
  for (let i = 0; i < nFrames; i++) {
    const res = await send('Runtime.evaluate', { expression: `window.renderBumperFrame(${(i / fps).toFixed(4)}, ${dur})`, returnByValue: true });
    const d = res.result.value;
    const b = Buffer.from(d.slice(d.indexOf(',') + 1), 'base64');
    if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  const code = await new Promise((r) => ff.on('close', r));
  if (code) throw new Error(`bumper ffmpeg exited ${code}`);
} finally {
  try { ws.close(); } catch {}
  chrome.kill('SIGKILL');
  setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 250);
}
