// Frame-exact capture through headless Chrome. No npm packages (Node 22+). Run from the project folder.
//   node tools/capture.mjs check                         boot, list shots + captions, report errors
//   node tools/capture.mjs cues                          write data/cues.json (the sound cues, for tools/mix.py)
//   node tools/capture.mjs sheet review/all.jpg [step=0.5] [cols=9]   contact sheet, a frame every `step` s, time-stamped
//   node tools/capture.mjs frames review/full "1.2,8.4"  full-size JPEGs of those times
//   node tools/capture.mjs video renders/out.mp4 [start end] [--draft]   the film (30 fps) with data/mix.wav if it exists
//   node tools/capture.mjs preview                       serve the project and print a URL to watch it in a browser
// CHROME=/path/to/chrome overrides the browser.
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawArgs = process.argv.slice(2);
const fpsIdx = rawArgs.indexOf('--fps');
const aspIdx = rawArgs.indexOf('--aspect');
const wrkIdx = rawArgs.indexOf('--workers');
const FPS = +(fpsIdx >= 0 && rawArgs[fpsIdx + 1] ? rawArgs[fpsIdx + 1] : (process.env.FPS || 30));
const ASPECT = aspIdx >= 0 && rawArgs[aspIdx + 1] ? rawArgs[aspIdx + 1] : (process.env.ASPECT || '9x16');
const DEFAULT_WRK_CAP = process.env.SOFTWARE_GL ? 2 : 4;
const WORKERS = Math.max(1, +(wrkIdx >= 0 && rawArgs[wrkIdx + 1] ? rawArgs[wrkIdx + 1] : (process.env.CAPTURE_WORKERS || Math.min(DEFAULT_WRK_CAP, os.cpus().length))));
const IS_WIDE = ASPECT === '16x9';
const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
  '/usr/bin/chromium-browser', '/snap/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => p && fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const skipIdx = new Set([fpsIdx, fpsIdx >= 0 ? fpsIdx + 1 : -1, aspIdx, aspIdx >= 0 ? aspIdx + 1 : -1, wrkIdx, wrkIdx >= 0 ? wrkIdx + 1 : -1]);
const args = rawArgs.filter((a, i) => !skipIdx.has(i)), flags = new Set(args.filter((a) => a.startsWith('--')));
const [mode, ...rest] = args.filter((a) => !a.startsWith('--'));

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.otf': 'font/otf',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml' };
function serve(port = 0) {
  return new Promise((res) => {
    const srv = http.createServer((req, r) => {
      const u = decodeURIComponent(req.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
      r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(f).pipe(r);
    });
    srv.listen(port, '127.0.0.1', () => res(srv));
  });
}

async function openPage(port) {
  if (!CHROME) throw new Error('Chrome not found: install Google Chrome or set CHROME=/path/to/chrome');
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-chrome-'));
  const winSize = IS_WIDE ? '1920,1080' : '1080,1920';
  const chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--window-size=${winSize}`,
    '--disable-dev-shm-usage', '--disable-extensions', '--disable-sync', '--mute-audio',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-features=TranslateUI,BlinkGenPropertyTrees',
    ...(process.env.SOFTWARE_GL || process.env.USE_GPU ? ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'] : ['--disable-gpu']),
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    'about:blank',
  ], { stdio: 'ignore' });
  let dbg;
  for (let i = 0; i < 200 && !dbg; i++) { try { dbg = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { await sleep(100); } }
  if (!dbg) { try { chrome.kill('SIGKILL'); fs.rmSync(prof, { recursive: true, force: true }); } catch {} throw new Error('Chrome did not start'); }
  const qsAspect = IS_WIDE && !(process.env.QS || '').includes('aspect=') ? '&aspect=16x9' : '';
  const r = await fetch(`http://127.0.0.1:${dbg}/json/new?${encodeURIComponent(`http://127.0.0.1:${port}/index.html?capture=1${qsAspect}${process.env.QS || ''}`)}`, { method: 'PUT' });
  const target = await r.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map(), logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('ERROR ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const CDP_TIMEOUT_MS = Math.max(10000, +(process.env.CDP_TIMEOUT_MS || 60000));
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    const timer = setTimeout(() => {
      if (pend.has(i)) { pend.delete(i); rej(new Error(`CDP timeout (${CDP_TIMEOUT_MS}ms) on ${method}`)); }
    }, CDP_TIMEOUT_MS);
    pend.set(i, {
      res: (v) => { clearTimeout(timer); res(v); },
      rej: (e) => { clearTimeout(timer); rej(e); },
    });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => { const x = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (x.exceptionDetails) throw new Error(x.exceptionDetails.exception?.description || x.exceptionDetails.text); return x.result.value; };
  await send('Runtime.enable');
  for (let i = 0; ; i++) {
    const st = await ev('window.OP ? (OP.bootError ? "ERR:" + OP.bootError : OP.ready) : false').catch(() => false);
    if (st === true) break;
    if (typeof st === 'string') throw new Error('boot failed: ' + st + '\n' + logs.join('\n'));
    if (i > 30 && logs.length) throw new Error('boot failed (module/runtime error):\n' + logs.join('\n'));
    if (i > 300) throw new Error('boot timeout\n' + logs.join('\n'));
    await sleep(100);
  }
  const close = () => { try { ws.close(); } catch {} chrome.kill('SIGKILL'); setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 300); };
  return { ev, logs, close };
}
const imgBuf = (d) => Buffer.from(d.slice(d.indexOf(',') + 1), 'base64');
const FRAME = (t, q, label, fmt = 'image/jpeg') => `(() => { const d = OP.frame(${t}, ${q}, '${fmt}'); ${label ? `const cv = document.getElementById('cv'), c = cv.getContext('2d'); c.setTransform(1,0,0,1,0,0); c.fillStyle = '#000'; c.fillRect(0, 0, 320, 86); c.fillStyle = '#fff'; c.font = '700 52px sans-serif'; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(${JSON.stringify(String(label))}, 14, 62); return cv.toDataURL('${fmt}', ${q});` : 'return d;'} })()`;

const srv = await serve(mode === 'preview' ? 8765 : 0), port = srv.address().port;
if (mode === 'preview') { console.log(`open http://127.0.0.1:${port}/  (Ctrl+C to stop)`); }
else {
  const P = await openPage(port);
  try {
    const dur = await P.ev('OP.duration()');
    if (mode === 'check') {
      console.log(`duration ${dur.toFixed(2)} s`);
      for (const s of await P.ev('OP.shots()')) console.log(`${s.id.padEnd(5)} ${s.at.toFixed(2).padStart(6)} → ${s.end.toFixed(2).padStart(6)}  (${(s.end - s.at).toFixed(2)} s)  ${s.note}`);
      console.log('captions:'); for (const c of await P.ev('OP.captions()')) console.log(`  ${c.s.toFixed(2).padStart(6)}–${c.e.toFixed(2).padEnd(6)} ${c.text}`);
      const ovs = await P.ev('OP.overlays ? OP.overlays() : []').catch(() => []);
      if (ovs.length) { console.log('overlays:'); for (const o of ovs) console.log(`  ${o.t0.toFixed(2).padStart(6)}–${o.t1.toFixed(2).padEnd(6)} ${o.type.padEnd(8)} (${o.x},${o.y}) ${o.text}`); }
      let bad = 0; for (let t = 0; t < dur; t += 0.25) { try { await P.ev(`OP.draw(${t})`); } catch (e) { bad++; console.log(`ERROR at ${t.toFixed(2)}: ${e.message.split('\n')[0]}`); } }
      const missing = await P.ev('OP.missingSprites ? OP.missingSprites() : []').catch(() => []);
      if (missing.length) console.log('MISSING SPRITES:', missing.join(', '));
      const shotErrs = await P.ev('OP.shotErrors ? OP.shotErrors() : []').catch(() => []);
      if (shotErrs.length) console.log('SHOT ERRORS:', shotErrs.join(' | '));
      if (P.logs.length) console.log(P.logs.join('\n'));
      console.log(bad || P.logs.length || shotErrs.length ? 'CHECK FAILED' : 'CHECK OK');
      if (!(bad || P.logs.length || shotErrs.length) && flags.has('--write-cues')) {
        const cues = await P.ev('OP.cues()');
        const transitions = await P.ev('OP.transitions ? OP.transitions() : []').catch(() => []);
        fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
        fs.writeFileSync(path.join(ROOT, 'data/cues.json'), JSON.stringify({ duration: dur, cues, transitions }, null, 1));
        console.log(`data/cues.json: ${cues.length} cues, ${transitions.length} transitions, ${dur.toFixed(2)} s`);
      }
    } else if (mode === 'cues') {
      const cues = await P.ev('OP.cues()');
      const transitions = await P.ev('OP.transitions ? OP.transitions() : []').catch(() => []);
      fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
      fs.writeFileSync(path.join(ROOT, 'data/cues.json'), JSON.stringify({ duration: dur, cues, transitions }, null, 1));
      console.log(`data/cues.json: ${cues.length} cues, ${transitions.length} transitions, ${dur.toFixed(2)} s`);
    } else if (mode === 'frames') {
      const dir = path.resolve(ROOT, rest[0] || 'review/frames'); fs.mkdirSync(dir, { recursive: true });
      const ts = (rest[1] || '0').split(',').map(Number).filter(Number.isFinite);
      for (const t of (ts.length ? ts : [0])) { fs.writeFileSync(path.join(dir, `t${t.toFixed(2)}.jpg`), imgBuf(await P.ev(FRAME(t, 0.92)))); }
      console.log(dir);
    } else if (mode === 'sheet') {
      const out = path.resolve(ROOT, rest[0] || 'review/all.jpg'), step = Math.max(0.05, +(rest[1] || 0.5) || 0.5), cols = Math.max(1, Math.floor(+(rest[2] || (IS_WIDE ? 4 : 9)) || 1));
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-sheet-')); let n = 0;
      for (let t = step / 2; t < dur; t += step) fs.writeFileSync(path.join(tmp, `f${String(n++).padStart(4, '0')}.jpg`), imgBuf(await P.ev(FRAME(t, 0.8, t.toFixed(2)))));
      if (n === 0) { fs.writeFileSync(path.join(tmp, 'f0000.jpg'), imgBuf(await P.ev(FRAME(0, 0.8, '0.00')))); n = 1; }
      const rows = Math.max(1, Math.ceil(n / cols)); fs.mkdirSync(path.dirname(out), { recursive: true });
      const tileScale = IS_WIDE ? '384:216' : '216:384';
      const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '1', '-i', path.join(tmp, 'f%04d.jpg'), '-vf', `scale=${tileScale},tile=${cols}x${rows}:padding=4:color=black`, '-frames:v', '1', '-q:v', '3', out]);
      fs.rmSync(tmp, { recursive: true, force: true });
      if (r.status) throw new Error('ffmpeg: ' + r.stderr); console.log(`${out} (${n} frames, every ${step} s)`);
    } else if (mode === 'sheet-shots') {
      const out = path.resolve(ROOT, rest[0] || 'review/shots.jpg'), cols = Math.max(1, Math.floor(+(rest[1] || (IS_WIDE ? 2 : 4)) || 1));
      const rawShots = await P.ev('OP.shots()');
      const shots = Array.isArray(rawShots) && rawShots.length ? rawShots : [{ id: 'S01', at: 0, end: dur }];
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-shots-')); let n = 0;
      for (const s of shots) {
        const d = Math.max(0.1, Number(s.end) - Number(s.at)), t = Math.min(Math.max(0, dur - 0.05), Number(s.at || 0) + Math.min(d * 0.55, 1.2));
        fs.writeFileSync(path.join(tmp, `f${String(n++).padStart(4, '0')}.jpg`), imgBuf(await P.ev(FRAME(t, 0.88, `${s.id} ${t.toFixed(2)}s`))));
      }
      const rows = Math.max(1, Math.ceil(n / cols)); fs.mkdirSync(path.dirname(out), { recursive: true });
      const tileScale = IS_WIDE ? '640:360' : '360:640';
      const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '1', '-i', path.join(tmp, 'f%04d.jpg'), '-vf', `scale=${tileScale},tile=${cols}x${rows}:padding=6:color=black`, '-frames:v', '1', '-q:v', '2', out]);
      fs.rmSync(tmp, { recursive: true, force: true });
      if (r.status) throw new Error('ffmpeg: ' + r.stderr); console.log(`${out} (${n} shot keyframes)`);
    } else if (mode === 'video') {
      const out = path.resolve(ROOT, rest[0] || 'renders/video.mp4'); fs.mkdirSync(path.dirname(out), { recursive: true });
      const mix = path.join(ROOT, 'data/mix.wav'), hasMix = fs.existsSync(mix);
      const a0 = Math.max(0, rest[1] ? (+rest[1] || 0) : 0);
      const a1 = Math.max(a0 + 1 / FPS, rest[2] ? Math.min(+rest[2] || dur, dur) : dur);
      const n = Math.max(1, Math.round((a1 - a0) * FPS));
      const isDraft = flags.has('--draft'), useLossless = flags.has('--lossless-png') && !isDraft;
      const fmt = useLossless ? 'image/png' : 'image/jpeg', q = isDraft ? 0.8 : (useLossless ? 1.0 : 0.96);
      const preset = isDraft ? 'ultrafast' : 'veryfast', crf = isDraft ? '28' : '16';
      const x264Flags = ['-vf', 'scale=in_range=full:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', preset, '-crf', crf, ...(!isDraft ? ['-profile:v', 'high', '-level', '4.2'] : []),
        '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
      const t0 = Date.now();
      const useWorkers = n >= 120 ? Math.min(WORKERS, Math.max(1, Math.floor(n / 30))) : 1;
      if (useWorkers <= 1) {
        const ffArgs = ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
          ...(hasMix ? ['-ss', String(a0), '-t', String(a1 - a0), '-i', mix] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
          '-map', '0:v', '-map', '1:a', ...x264Flags, '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out];
        const ff = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'inherit', 'inherit'] });
        for (let i = 0; i < n; i++) {
          const b = imgBuf(await P.ev(FRAME(a0 + i / FPS, q, false, fmt)));
          if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r));
          if (i % 150 === 0) process.stdout.write(`\r${i}/${n} frames`);
        }
        ff.stdin.end();
        const code = await new Promise((r) => ff.on('close', r));
        if (code) throw new Error(`ffmpeg exited with code ${code}`);
      } else {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-vid-'));
        const extraPages = [];
        try {
          const chunkSize = Math.ceil(n / useWorkers);
          const jobs = [];
          for (let w = 0; w < useWorkers; w++) {
            const s0 = w * chunkSize, s1 = Math.min(n, (w + 1) * chunkSize);
            if (s0 >= s1) continue;
            const page = w === 0 ? P : await openPage(port);
            if (w > 0) extraPages.push(page);
            const chunkPath = path.join(tmp, `c${String(w).padStart(2, '0')}.mp4`);
            jobs.push((async () => {
              const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-an', ...x264Flags, chunkPath],
                { stdio: ['pipe', 'inherit', 'inherit'] });
              for (let i = s0; i < s1; i++) {
                const b = imgBuf(await page.ev(FRAME(a0 + i / FPS, q, false, fmt)));
                if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r));
              }
              ff.stdin.end();
              const code = await new Promise((r) => ff.on('close', r));
              if (code) throw new Error(`chunk ${w} ffmpeg exited with code ${code}`);
              return chunkPath;
            })());
          }
          const chunkPaths = await Promise.all(jobs);
          const listPath = path.join(tmp, 'chunks.txt');
          fs.writeFileSync(listPath, chunkPaths.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
          const mux = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath,
            ...(hasMix ? ['-ss', String(a0), '-t', String(a1 - a0), '-i', mix] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
            '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out],
            { encoding: 'utf8' });
          if (mux.status) throw new Error('ffmpeg concat/mux: ' + mux.stderr);
        } finally {
          for (const ep of extraPages) ep.close();
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      }
      const modeTag = useLossless ? 'lossless-png' : (isDraft ? 'draft-jpg' : 'fast-jpg');
      console.log(`\r${out} (${n} frames @ ${FPS}fps ${modeTag} x${useWorkers}w, ${hasMix ? 'with data/mix.wav' : 'SILENT: no data/mix.wav'}, ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    } else console.log('modes: check · cues · sheet · sheet-shots · frames · video · preview');
  } finally { P.close(); srv.close(); }
}
