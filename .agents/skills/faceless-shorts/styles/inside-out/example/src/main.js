// Boot: fonts → script + timing → captions → shots. Then draw(t) renders film time t (pure function of t).
// window.OP is the API tools/capture.mjs drives: ready, bootError, duration(), draw(t), frame(t, q, fmt), cues(), shots().
import { W, H, IS_WIDE, SAFE, C, fin, setCtx, ctx, clamp, lerp, eo, eio, eob, vignette } from './core/lib.js';
import { T, L, Le, Wd, loadTiming } from './core/timing.js';
import { buildCaptions, drawCaption, captionList } from './core/captions.js';
import { registerSprites, registerMedia, arrow3d, listX, pin3d, label3d, circleInset, mediaCard, handleBadge } from './core/kit.js';
import { buildShots } from './shots.js';

function safePt(pt, fb = [SAFE.cx, SAFE.cy]) {
  if (Array.isArray(pt) && pt.length >= 2) return [fin(pt[0], fb[0]), fin(pt[1], fb[1])];
  return [fb[0], fb[1]];
}
function recordRenderErr(kind, id, err) {
  const msg = `${kind}:${id}: ${String((err && err.message) || err)}`;
  OP._shotErrors = OP._shotErrors || [];
  if (!OP._shotErrors.includes(msg) && OP._shotErrors.length < 64) {
    OP._shotErrors.push(msg);
    console.warn(`[main] ${msg}`);
  }
}

async function loadOverlaysDoc() {
  try {
    const r = await fetch('data/overlays.json', { cache: 'no-store' });
    if (!r.ok) return {};
    const doc = await r.json();
    return doc && typeof doc === 'object' ? doc : {};
  } catch {
    return {};
  }
}

function safeResolveTime(spec, fallback = 0) {
  const dur = Math.max(0.05, fin(T.dur, 10));
  const maxT = Math.max(0, dur - 0.05);
  if (spec == null) return fallback;
  if (typeof spec === 'number' && Number.isFinite(spec)) return clamp(spec, 0, maxT);
  if (typeof spec === 'object') {
    const lineCount = Array.isArray(T.lines) ? T.lines.length : 0;
    const rawLine = spec.line != null && lineCount > 0 ? Math.max(0, Math.min(lineCount - 1, Math.floor(fin(spec.line, 0)))) : null;
    const off = fin(spec.offset, 0);
    if (spec.word && rawLine != null) {
      try {
        return clamp(Wd(String(spec.word), rawLine) + off, 0, maxT);
      } catch {}
    }
    if (rawLine != null && lineCount > 0) {
      try {
        return clamp(L(rawLine) + off, 0, maxT);
      } catch {}
    }
  }
  return fallback;
}

function resolveOverlays(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const capMinY = IS_WIDE ? 785 : 1210;
  const nLines = Array.isArray(T.lines) ? T.lines.length : 0;
  const dur = Math.max(0.5, fin(T.dur, 10));
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object' || !raw.type) continue;
    const t0 = raw.t0 != null ? safeResolveTime(raw.t0, 0) : safeResolveTime(raw.at, 0);
    let t1;
    if (raw.t1 != null) {
      t1 = safeResolveTime(raw.t1, t0 + 1.8);
    } else if (raw.t1_line_end != null && nLines > 0) {
      const li = Math.max(0, Math.min(nLines - 1, Math.floor(fin(raw.t1_line_end, 0))));
      let le = t0 + 2.0;
      try { le = fin(Le(li), le); } catch {}
      t1 = clamp(le, t0 + 0.35, dur);
    } else {
      t1 = clamp(t0 + Math.max(0.2, fin(raw.dur, 2.0)), t0 + 0.35, dur);
    }
    if (t1 <= t0 + 0.1) continue;
    const x = clamp(fin(raw.x, SAFE.cx), 64, W - 64);
    const y = clamp(fin(raw.y, SAFE.cy), 70, raw.allowCaptionBand ? H - 64 : capMinY);
    out.push({ ...raw, t0: +t0.toFixed(3), t1: +t1.toFixed(3), x, y, z: fin(raw.z, 10) });
  }
  out.sort((a, b) => (a.z ?? 10) - (b.z ?? 10));
  return out;
}

function drawOverlays(t) {
  const ovs = OP._overlays || [];
  for (const o of ovs) {
    if (!o || t < o.t0 || t >= o.t1) continue;
    const a = t - o.t0, b = o.t1 - t;
    const pop = Math.max(0.01, fin(o.pop, 0.22));
    const inMode = o.in || 'pop';
    let sc = 1;
    if (inMode === 'pop' && a < pop) sc = Math.max(0.05, eob(clamp(a / pop)));
    let al = 1;
    if (inMode !== 'cut' && a < 0.08) al = clamp(a / 0.08);
    const outDur = Math.max(0.01, fin(o.out, 0.12));
    if (inMode !== 'cut' && b < outDur) al = Math.min(al, clamp(b / outDur));
    if (al <= 0.01) continue;

    const common = { scale: sc, alpha: al, t: a, bob: o.bob !== false, bobPx: fin(o.bob_px, 14), color: o.color };
    ctx.save();
    try {
      switch (o.type) {
        case 'arrow':
          arrow3d(o.x, o.y, fin(o.size, 145), fin(o.angle, 0), common);
          break;
        case 'x':
          listX(o.x, o.y, fin(o.size, 92), common);
          break;
        case 'question':
          label3d('?', o.x, o.y, fin(o.size, 240), 'question', { ...common, angle: fin(o.angle, 0) });
          break;
        case 'pin':
          pin3d(o.x, o.y, fin(o.size, 120), common);
          break;
        case 'label':
          label3d(o.text || '', o.x, o.y, fin(o.size, 88), o.style || 'red3d', { ...common, angle: fin(o.angle, 0), sub: o.sub || '' });
          break;
        case 'title':
          label3d(o.text || '', o.x, o.y, fin(o.size, 52), 'title', { ...common, sub: o.sub || '' });
          break;
        case 'circle':
          circleInset(o.img || o.name || '', o.x, o.y, fin(o.d ?? o.size, 220), common);
          break;
        case 'card':
          mediaCard(o.img || o.name || '', o.x, o.y, fin(o.w, 560), fin(o.h, 360), {
            ...common, label: o.label || '', credit: o.source || o.credit || '', borderCol: o.borderCol || 'cyan',
          });
          break;
        default:
          break;
      }
    } catch (err) {
      recordRenderErr('overlay', o.type, err);
    } finally {
      ctx.restore();
    }
  }
  const handle = typeof OP._handle === 'string' ? OP._handle : '';
  const handleFrom = fin(OP._handleFrom, 2.5);
  if (handle && t >= handleFrom) {
    try { handleBadge(handle, 34, 46, clamp((t - handleFrom) / 0.25) * 0.88); } catch {}
  }
}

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
      if (!man || typeof man !== 'object') continue;
      if (man.aliases && typeof man.aliases === 'object') Object.assign(aliases, man.aliases);
      const isMedia = manifestUrl.includes('/media/');
      if (isMedia && man.credits && typeof man.credits === 'object') Object.assign(mediaCredits, man.credits);
      const baseDir = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);
      const srcMap = man.props || man.media || man;
      const entries = srcMap && typeof srcMap === 'object' ? Object.entries(srcMap) : [];
      await Promise.all(entries.map(([key, file]) => new Promise((res) => {
        const srcPath = typeof file === 'string' ? file : (file && typeof file === 'object' && typeof file.file === 'string' ? file.file : '');
        if (!srcPath) return res();
        const img = new Image();
        img.onload = () => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            const nk = String(key).toLowerCase();
            if (isMedia) {
              mediaLoaded[nk] = img;
              if (file && typeof file === 'object' && file.credit) mediaCredits[nk] = file.credit;
            } else {
              loaded[nk] = img;
            }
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
  if (typeof document === 'undefined' || !ctx) return null;
  try {
    const gcv = document.createElement('canvas'); gcv.width = 256; gcv.height = 256;
    const gx = gcv.getContext('2d');
    if (!gx) return null;
    const img = gx.createImageData(256, 256), d = img.data;
    let s = 1337;
    for (let i = 0; i < d.length; i += 4) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const v = (s >>> 24);
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 7;
    }
    gx.putImageData(img, 0, 0);
    _grainPat = ctx.createPattern(gcv, 'repeat');
    return _grainPat;
  } catch {
    return null;
  }
}
const _urlParams = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const _chIdx = Math.max(0, parseInt(_urlParams.get('ch') || '0', 10) || 0);
const _chTotal = Math.max(0, parseInt(_urlParams.get('chs') || '0', 10) || 0);

function evalCamera(sh, lt, d, t) {
  const u = eio(clamp(fin(lt, 0) / Math.max(0.05, fin(d, 1))));
  const baseCam = safePt(sh && sh.cam);
  const [fx, fy] = safePt(sh && sh.camFrom, baseCam);
  const [tx, ty] = safePt(sh && sh.camTo, baseCam);
  const normZ = (v) => { const fv = fin(v, 1.0); return fv < 0.55 ? 1 + fv : fv; };
  const z0 = clamp(normZ(sh && sh.zoomFrom), 0.5, 4.0);
  const z1 = clamp((sh && sh.zoomTo != null) ? normZ(sh.zoomTo) : 1 + fin(sh && sh.zoom, 0.06), 0.5, 4.0);
  const r0 = fin(sh && sh.rotFrom, 0);
  const r1 = fin(sh && sh.rotTo, 0);
  const hh = fin(sh && sh.handheld, 0.16);
  const ft = fin(t, 0);
  return {
    cx: lerp(fx, tx, u),
    cy: lerp(fy, ty, u),
    zoom: lerp(z0, z1, u),
    rot: lerp(r0, r1, u),
    dx: hh * (Math.sin(ft * 1.1) * 4.2 + Math.cos(ft * 2.3) * 1.8),
    dy: hh * (Math.cos(ft * 0.9) * 3.2 + Math.sin(ft * 1.9) * 1.5),
  };
}

function renderShotLayer(sh, lt, d, t, cx, cy, punch, drift, scaleMul = 1, dx = 0, dy = 0, rot = 0) {
  if (!sh || typeof sh !== 'object') return;
  const fcx = fin(cx, SAFE.cx), fcy = fin(cy, SAFE.cy);
  const fdx = fin(dx, 0), fdy = fin(dy, 0), frot = fin(rot, 0);
  const runLayer = (name, fn, mult, useCam = true) => {
    if (typeof fn !== 'function') return;
    ctx.save();
    try {
      if (useCam) {
        const sc = clamp(1 + (fin(punch, 1) * fin(drift, 1) * fin(scaleMul, 1) - 1) * mult, 0.25, 4.0);
        ctx.translate(fcx + fdx * mult, fcy + fdy * mult);
        if (frot) ctx.rotate(frot * mult);
        ctx.scale(sc, sc);
        ctx.translate(-fcx, -fcy);
      }
      fn(lt, d, t);
    } catch (err) {
      recordRenderErr(name, sh.id || '?', err);
    } finally {
      ctx.restore();
    }
  };
  if (sh.drawBg || sh.drawMid || sh.drawFg || sh.drawOver) {
    runLayer('drawBg', sh.drawBg, 0.32);
    runLayer('drawMid', sh.drawMid, 0.68);
    runLayer('drawFg', sh.drawFg, 1.00);
    runLayer('drawOver', sh.drawOver, 1.18);
  } else if (sh.draw) {
    runLayer('draw', sh.draw, 1.00);
  }
  if (sh.drawHud) runLayer('drawHud', sh.drawHud, 1.0, false);
}

function computeImpulse(sh, lt) {
  if (!sh || !Array.isArray(sh.impulses) || !sh.impulses.length) return { dx: 0, dy: 0, sc: 1 };
  let dx = 0, dy = 0, sc = 1;
  const flt = fin(lt, 0);
  for (const imp of sh.impulses) {
    if (!imp || typeof imp !== 'object') continue;
    const dt = flt - fin(imp.at, 0), dur = Math.max(0.01, fin(imp.dur, 0.28));
    if (dt >= 0 && dt < dur) {
      const env = Math.pow(1 - dt / dur, 2), mag = fin(imp.mag, 16);
      dx += Math.sin(dt * 95) * mag * env;
      dy += Math.cos(dt * 123) * mag * 0.7 * env;
      sc = Math.max(sc, 1 + 0.03 * env);
    }
  }
  return { dx, dy, sc };
}

function draw(t) {
  const dur = Math.max(0.1, fin(T.dur, 10));
  t = clamp(fin(t, 0), 0, dur - 1e-4);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.letterSpacing = '0px';
  ctx.fillStyle = '#0E1A2B'; ctx.fillRect(0, 0, W, H);
  const S = Array.isArray(OP._shots) ? OP._shots : [];
  if (!S.length) {
    vignette(0.15, '#060A14');
    drawOverlays(t);
    try { drawCaption(t); } catch (err) { recordRenderErr('caption', 'empty', err); }
    return;
  }
  let i = S.length - 1; while (i > 0 && S[i].at > t) i--;
  const sh = S[i], end = i < S.length - 1 ? S[i + 1].at : dur, d = Math.max(0.05, end - sh.at), lt = Math.max(0, t - sh.at);
  const punch = 1 + 0.13 * (1 - eo(clamp(lt / 0.32)));
  const cam = evalCamera(sh, lt, d, t);
  const drift = cam.zoom;
  const [cx, cy] = [cam.cx, cam.cy];
  const imp = computeImpulse(sh, lt);
  const trans = sh.trans || 'whip';
  const prev = i > 0 ? S[i - 1] : null;
  const prevD = prev ? Math.max(0.05, sh.at - prev.at) : 0;

  if (prev && trans === 'xrayScan' && lt < 0.28) {
    const p = eio(clamp(lt / 0.28)), scanY = p * H;
    const pCam = evalCamera(prev, Math.max(0, t - prev.at), prevD, t);
    renderShotLayer(prev, Math.max(0, t - prev.at), prevD, t, pCam.cx, pCam.cy, 1, pCam.zoom, 1, pCam.dx, pCam.dy, pCam.rot);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, scanY); ctx.clip();
    renderShotLayer(sh, lt, d, t, cx, cy, punch, drift, imp.sc, cam.dx + imp.dx, cam.dy + imp.dy, cam.rot);
    ctx.restore();
    ctx.save(); ctx.shadowColor = C.cyan; ctx.shadowBlur = 24;
    ctx.fillStyle = C.cyan; ctx.fillRect(0, scanY - 5, W, 10);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, scanY - 2, W, 4);
    ctx.restore();
  } else if (prev && trans === 'zoomThrough' && lt < 0.24) {
    const p = eio(clamp(lt / 0.24));
    const [pcx, pcy] = safePt(prev.cam);
    renderShotLayer(prev, Math.max(0, t - prev.at), prevD, t, pcx, pcy, 1, 1 + 0.28 * p);
    ctx.save(); ctx.globalAlpha = p;
    renderShotLayer(sh, lt, d, t, cx, cy, 1, lerp(0.86, 1, p) * drift, imp.sc, cam.dx + imp.dx, cam.dy + imp.dy, cam.rot);
    ctx.restore();
  } else if (prev && trans === 'irisWipe' && lt < 0.26) {
    const p = eio(clamp(lt / 0.26)), rad = Math.max(0, p * Math.hypot(W, H) * 0.65);
    const [pcx, pcy] = safePt(prev.cam);
    renderShotLayer(prev, Math.max(0, t - prev.at), prevD, t, pcx, pcy, 1, 1);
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
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
  vignette(0.15, '#060A14');
  const grainPat = getGrainPattern();
  if (grainPat) {
    ctx.fillStyle = grainPat;
    ctx.fillRect(0, 0, W, H);
  }
  if (IS_WIDE && _chIdx > 0 && _chTotal > 0) {
    const chapFrac = (_chIdx - 1 + clamp(t / Math.max(0.1, dur))) / _chTotal;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(0, 0, W, 6);
    ctx.fillStyle = C.yellow;
    ctx.fillRect(0, 0, Math.max(4, W * chapFrac), 6);
  }

  ctx.globalAlpha = 1; ctx.letterSpacing = '0px';
  // Keep 9:16 Shorts at 100% brightness on Frame 0 (no black fade-in/out so Shorts don't get swiped and loop cleanly)
  if (IS_WIDE) {
    const fade = Math.min(clamp(t / 0.25), clamp((dur - t) / 0.35));
    if (fade < 1) { ctx.fillStyle = '#000'; ctx.globalAlpha = 1 - fade; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
  }
  drawOverlays(t);
  try { drawCaption(t); } catch (err) { recordRenderErr('caption', Math.round(t * 10), err); }
}

(async () => {
  try {
    try { await document.fonts.load('900 100px Inter'); } catch {}
    const [script, overlaysDoc] = await Promise.all([
      fetch('script.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ lines: [] })),
      loadOverlaysDoc(),
      loadTiming(),
      loadSprites(),
    ]);
    const safeScript = script && typeof script === 'object' ? script : { lines: [] };
    if (!Array.isArray(safeScript.lines)) safeScript.lines = [];
    if (!Array.isArray(T.lines)) T.lines = [];
    if (!Array.isArray(T.words)) T.words = [];
    if (!Number.isFinite(T.dur) || T.dur <= 0) T.dur = 10;
    try {
      if (safeScript.lines.length) buildCaptions(safeScript);
    } catch (err) {
      recordRenderErr('buildCaptions', 'boot', err);
    }
    const built = buildShots() || {};
    const shots = Array.isArray(built.shots)
      ? built.shots.filter((s) => s && typeof s === 'object').map((s, idx) => ({
          ...s,
          id: String(s.id || `S${String(idx + 1).padStart(2, '0')}`),
          at: Math.max(0, fin(s.at, 0)),
        }))
      : [];
    const rawCues = (Array.isArray(built.cues) ? built.cues : [])
      .filter((c) => c && typeof c === 'object' && c.type)
      .map((c) => ({ ...c, t: Math.max(0, fin(c.t, 0)), gain: fin(c.gain, 1.0) }));
    const resolvedOverlays = resolveOverlays([
      ...(Array.isArray(overlaysDoc.overlays) ? overlaysDoc.overlays : []),
      ...(Array.isArray(built.overlays) ? built.overlays : []),
    ]);
    for (const o of resolvedOverlays) {
      if (o.sfx && !rawCues.some((c) => Math.abs(c.t - o.t0) < 0.18 && c.type === o.sfx)) {
        rawCues.push({ t: +o.t0.toFixed(3), type: o.sfx, gain: fin(o.sfx_gain, 0.72) });
      }
    }
    shots.sort((a, b) => a.at - b.at);
    OP._shots = shots; OP.script = safeScript;
    OP._overlays = resolvedOverlays;
    OP._handle = overlaysDoc.handle ?? safeScript.handle ?? '';
    OP._handleFrom = fin(overlaysDoc.handle_from ?? safeScript.handle_from, 2.5);
    OP.duration = () => Math.max(0.1, fin(T.dur, 10));
    OP.draw = draw;
    OP.frame = (t, q = 0.92, fmt = 'image/jpeg') => { draw(t); return cv.toDataURL(fmt, clamp(fin(q, 0.92), 0.1, 1.0)); };
    OP.shots = () => shots.map((s, i) => {
      const end = i < shots.length - 1 ? shots[i + 1].at : OP.duration();
      return { id: String(s.id), at: +fin(s.at, 0).toFixed(3), end: +Math.max(fin(s.at, 0), fin(end, OP.duration())).toFixed(3), note: s.note || '' };
    });
    OP.captions = () => {
      try {
        return captionList().map((c) => ({
          s: +fin(c.s, 0).toFixed(3),
          e: +fin(c.e, 0).toFixed(3),
          text: (Array.isArray(c.words) ? c.words : []).map((w) => (w.hi ? '*' : '') + (w.txt ?? '')).join(' '),
        }));
      } catch {
        return [];
      }
    };
    OP.overlays = () => resolvedOverlays.map((o) => ({ type: o.type, t0: o.t0, t1: o.t1, x: Math.round(o.x), y: Math.round(o.y), text: o.text || o.img || '' }));
    OP.cues = () => rawCues.slice().sort((a, b) => a.t - b.t);
    OP.transitions = () => shots.map((s) => ({ id: String(s.id), t: +fin(s.at, 0).toFixed(3), trans: s.trans || 'whip' }));
    OP.missingSprites = () => OP._missingSprites || [];
    OP.shotErrors = () => OP._shotErrors || [];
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
