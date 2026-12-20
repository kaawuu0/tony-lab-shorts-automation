// Boot: fonts → script + timing → captions → shots. Then draw(t) renders film time t (pure function of t).
// window.OP is the API tools/capture.mjs drives: ready, bootError, duration(), draw(t), frame(t, q, fmt), cues(), shots().
import { W, H, IS_WIDE, SAFE, C, setCtx, ctx, clamp, lerp, eo, eio, vignette } from './core/lib.js';
import { T, loadTiming } from './core/timing.js';
import { buildCaptions, drawCaption, captionList } from './core/captions.js';
import { registerSprites, registerMedia } from './core/kit.js';
import { buildShots } from './shots.js';

async function loadSprites() {
  const loaded = {};
  const aliases = {};
  const mediaLoaded = {};
  const mediaCredits = {};
  for (const manifestUrl of ['assets/props/manifest.json', 'data/props/manifest.json', 'data/media/manifest.json']) {
    try {
      const r = await fetch(manifestUrl, { cache: 'no-store' });
      if (!r.ok) continue;
      const man = await r.json();
      if (man.aliases && typeof man.aliases === 'object') Object.assign(aliases, man.aliases);
      const isMedia = manifestUrl.includes('/media/');
      if (isMedia && man.credits && typeof man.credits === 'object') Object.assign(mediaCredits, man.credits);
      const baseDir = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);
      const entries = Object.entries(man.props || man.media || man || {});
      await Promise.all(entries.map(([key, file]) => new Promise((res) => {
        const srcPath = typeof file === 'string' ? file : (file && file.file);
        if (!srcPath) return res();
        const img = new Image();
        img.onload = () => {
          const nk = String(key).toLowerCase();
          if (isMedia) {
            mediaLoaded[nk] = img;
            if (file && typeof file === 'object' && file.credit) mediaCredits[nk] = file.credit;
          } else {
            loaded[nk] = img;
          }
          res();
        };
        img.onerror = () => res();
        img.src = srcPath.startsWith('http') || srcPath.startsWith('/') ? srcPath : `${baseDir}${srcPath}`;
      })));
    } catch {}
  }
  registerSprites(loaded, aliases);
  if (Object.keys(mediaLoaded).length) registerMedia(mediaLoaded, mediaCredits);
  return [...Object.keys(loaded), ...Object.keys(mediaLoaded)];
}

const cv = document.getElementById('cv');
cv.width = W; cv.height = H;
setCtx(cv.getContext('2d'));
const OP = (window.OP = { ready: false });

// Lightweight tileable 256x256 pre-alpha film grain pattern created once at boot (fast source-over draw)
let _grainPat = null;
function getGrainPattern() {
  if (_grainPat) return _grainPat;
  const gcv = document.createElement('canvas'); gcv.width = 256; gcv.height = 256;
  const gx = gcv.getContext('2d'), img = gx.createImageData(256, 256), d = img.data;
  let s = 1337;
  for (let i = 0; i < d.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = (s >>> 24);
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 7;
  }
  gx.putImageData(img, 0, 0);
  _grainPat = ctx.createPattern(gcv, 'repeat');
  return _grainPat;
}
const _urlParams = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const _chIdx = Math.max(0, parseInt(_urlParams.get('ch') || '0', 10) || 0);
const _chTotal = Math.max(0, parseInt(_urlParams.get('chs') || '0', 10) || 0);

function evalCamera(sh, lt, d, t) {
  const u = eio(clamp(lt / Math.max(0.05, d)));
  const [fx, fy] = sh.camFrom || sh.cam || [SAFE.cx, SAFE.cy];
  const [tx, ty] = sh.camTo || sh.cam || [SAFE.cx, SAFE.cy];
  const z0 = sh.zoomFrom ?? 1.0;
  const z1 = sh.zoomTo ?? (1 + (sh.zoom ?? 0.06));
  const r0 = sh.rotFrom ?? 0;
  const r1 = sh.rotTo ?? 0;
  const hh = sh.handheld ?? 0.16;
  return {
    cx: lerp(fx, tx, u),
    cy: lerp(fy, ty, u),
    zoom: lerp(z0, z1, u),
    rot: lerp(r0, r1, u),
    dx: hh * (Math.sin(t * 1.1) * 4.2 + Math.cos(t * 2.3) * 1.8),
    dy: hh * (Math.cos(t * 0.9) * 3.2 + Math.sin(t * 1.9) * 1.5),
  };
}

function renderShotLayer(sh, lt, d, t, cx, cy, punch, drift, scaleMul = 1, dx = 0, dy = 0, rot = 0) {
  const applyCam = (mult) => {
    const sc = 1 + (punch * drift * scaleMul - 1) * mult;
    ctx.save();
    ctx.translate(cx + dx * mult, cy + dy * mult);
    if (rot) ctx.rotate(rot * mult);
    ctx.scale(sc, sc);
    ctx.translate(-cx, -cy);
  };
  if (sh.drawBg || sh.drawMid || sh.drawFg || sh.drawOver) {
    if (sh.drawBg) { applyCam(0.32); sh.drawBg(lt, d, t); ctx.restore(); }
    if (sh.drawMid) { applyCam(0.68); sh.drawMid(lt, d, t); ctx.restore(); }
    if (sh.drawFg) { applyCam(1.00); sh.drawFg(lt, d, t); ctx.restore(); }
    if (sh.drawOver) { applyCam(1.18); sh.drawOver(lt, d, t); ctx.restore(); }
  } else if (sh.draw) {
    applyCam(1.00);
    sh.draw(lt, d, t);
    ctx.restore();
  }
  if (sh.drawHud) {
    ctx.save();
    sh.drawHud(lt, d, t);
    ctx.restore();
  }
}

function computeImpulse(sh, lt) {
  if (!sh.impulses || !sh.impulses.length) return { dx: 0, dy: 0, sc: 1 };
  let dx = 0, dy = 0, sc = 1;
  for (const imp of sh.impulses) {
    const dt = lt - imp.at, dur = imp.dur || 0.28;
    if (dt >= 0 && dt < dur) {
      const env = Math.pow(1 - dt / dur, 2), mag = imp.mag ?? 16;
      dx += Math.sin(dt * 95) * mag * env;
      dy += Math.cos(dt * 123) * mag * 0.7 * env;
      sc = Math.max(sc, 1 + 0.03 * env);
    }
  }
  return { dx, dy, sc };
}

function draw(t) {
  t = clamp(t, 0, T.dur - 1e-4);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.letterSpacing = '0px';
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  const S = OP._shots; let i = S.length - 1; while (i > 0 && S[i].at > t) i--;
  const sh = S[i], end = i < S.length - 1 ? S[i + 1].at : T.dur, d = end - sh.at, lt = t - sh.at;
  const punch = 1 + 0.13 * (1 - eo(clamp(lt / 0.32)));
  const cam = evalCamera(sh, lt, d, t);
  const drift = cam.zoom;
  const [cx, cy] = [cam.cx, cam.cy];
  const imp = computeImpulse(sh, lt);
  const trans = sh.trans || 'whip';
  const prev = i > 0 ? S[i - 1] : null;
  const prevD = prev ? sh.at - prev.at : 0;

  if (prev && trans === 'xrayScan' && lt < 0.28) {
    const p = eio(clamp(lt / 0.28)), scanY = p * H;
    const pCam = evalCamera(prev, t - prev.at, prevD, t);
    renderShotLayer(prev, t - prev.at, prevD, t, pCam.cx, pCam.cy, 1, pCam.zoom, 1, pCam.dx, pCam.dy, pCam.rot);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, scanY); ctx.clip();
    renderShotLayer(sh, lt, d, t, cx, cy, punch, drift, imp.sc, cam.dx + imp.dx, cam.dy + imp.dy, cam.rot);
    ctx.restore();
    ctx.save(); ctx.shadowColor = C.cyan; ctx.shadowBlur = 24;
    ctx.fillStyle = C.cyan; ctx.fillRect(0, scanY - 5, W, 10);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, scanY - 2, W, 4);
    ctx.restore();
  } else if (prev && trans === 'zoomThrough' && lt < 0.24) {
    const p = eio(clamp(lt / 0.24));
    const [pcx, pcy] = prev.cam || [SAFE.cx, SAFE.cy];
    renderShotLayer(prev, t - prev.at, prevD, t, pcx, pcy, 1, 1 + 0.28 * p);
    ctx.save(); ctx.globalAlpha = p;
    renderShotLayer(sh, lt, d, t, cx, cy, 1, lerp(0.86, 1, p) * drift, imp.sc, cam.dx + imp.dx, cam.dy + imp.dy, cam.rot);
    ctx.restore();
  } else if (prev && trans === 'irisWipe' && lt < 0.26) {
    const p = eio(clamp(lt / 0.26)), rad = p * Math.hypot(W, H) * 0.65;
    const [pcx, pcy] = prev.cam || [SAFE.cx, SAFE.cy];
    renderShotLayer(prev, t - prev.at, prevD, t, pcx, pcy, 1, 1);
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.clip();
    renderShotLayer(sh, lt, d, t, cx, cy, punch, drift, imp.sc, cam.dx + imp.dx, cam.dy + imp.dy, cam.rot);
    ctx.restore();
  } else {
    const cutPunch = trans === 'cut' && lt < 0.08 ? 1 + 0.05 * (1 - lt / 0.08) : punch;
    const whipDx = trans === 'whip' && prev && lt < 0.14 ? (i % 2 ? 1 : -1) * 90 * (1 - eo(lt / 0.14)) : 0;
    renderShotLayer(sh, lt, d, t, cx, cy, cutPunch, drift, imp.sc, cam.dx + imp.dx + whipDx, cam.dy + imp.dy, cam.rot);
    if (prev && trans === 'whip' && lt < 0.12) {
      ctx.fillStyle = '#FFFFFF'; ctx.globalAlpha = 0.45 * (1 - lt / 0.12); ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
    }
  }

  // Subtle ambient vignette (cached offscreen) + pre-alpha filmic paper grain
  vignette(0.15, '#060A14');
  ctx.fillStyle = getGrainPattern();
  ctx.fillRect(0, 0, W, H);
  if (IS_WIDE && _chIdx > 0 && _chTotal > 0) {
    const chapFrac = (_chIdx - 1 + clamp(t / Math.max(0.1, T.dur))) / _chTotal;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(0, 0, W, 6);
    ctx.fillStyle = C.yellow;
    ctx.fillRect(0, 0, Math.max(4, W * chapFrac), 6);
  }

  ctx.globalAlpha = 1; ctx.letterSpacing = '0px';
  // Keep 9:16 Shorts at 100% brightness on Frame 0 (no black fade-in/out so Shorts don't get swiped and loop cleanly)
  if (IS_WIDE) {
    const fade = Math.min(clamp(t / 0.25), clamp((T.dur - t) / 0.35));
    if (fade < 1) { ctx.fillStyle = '#000'; ctx.globalAlpha = 1 - fade; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
  }
  drawCaption(t);
}

(async () => {
  try {
    await document.fonts.load('900 100px Inter');
    const script = await (await fetch('script.json', { cache: 'no-store' })).json();
    await Promise.all([loadTiming(), loadSprites()]);
    buildCaptions(script);
    const { shots, cues } = buildShots();
    shots.sort((a, b) => a.at - b.at);
    OP._shots = shots; OP.script = script;
    OP.duration = () => T.dur;
    OP.draw = draw;
    OP.frame = (t, q = 0.92, fmt = 'image/jpeg') => { draw(t); return cv.toDataURL(fmt, q); };
    OP.shots = () => shots.map((s, i) => ({ id: s.id, at: +s.at.toFixed(3), end: +(i < shots.length - 1 ? shots[i + 1].at : T.dur).toFixed(3), note: s.note || '' }));
    OP.captions = () => captionList().map((c) => ({ s: +c.s.toFixed(3), e: +c.e.toFixed(3), text: c.words.map((w) => (w.hi ? '*' : '') + w.txt).join(' ') }));
    OP.cues = () => cues.slice().sort((a, b) => a.t - b.t);
    OP.transitions = () => shots.map((s) => ({ id: s.id, t: +s.at.toFixed(3), trans: s.trans || 'whip' }));
    OP.missingSprites = () => OP._missingSprites || [];
    OP.ready = true;
    // preview mode (not capture): play in real time, ?t=12.3 to hold a frame
    const q = new URLSearchParams(location.search);
    if (!q.has('capture')) {
      if (q.has('t')) draw(+q.get('t'));
      else {
        const audio = new Audio('data/mix.wav'); let t0 = null;
        const btn = document.getElementById('play'); btn.hidden = false;
        btn.onclick = () => { btn.hidden = true; t0 = performance.now(); audio.currentTime = 0; audio.play().catch(() => {}); };
        const loop = (now) => { const t = t0 == null ? 0 : (now - t0) / 1000; draw(t0 == null ? 0 : t); if (t0 != null && t > T.dur) { t0 = null; btn.hidden = false; } requestAnimationFrame(loop); };
        requestAnimationFrame(loop);
      }
    }
  } catch (e) { OP.bootError = String(e && e.stack || e); console.error(e); }
})();
