// Deep Dive V6 Boot: fonts -> script + overlays + timing + sprites/3D textures -> PBR 3D engine -> captions -> shots.
// Pure function of film time t; exposes full OP API matching capture.mjs & storyboard_qa.py across 9:16 and 16:9.
import { W, H, IS_WIDE, SAFE, setCtx, ctx, clamp, fin, eob } from './core/lib.js';
import { T, L, Le, Wd, loadTiming } from './core/timing.js';
import { buildCaptions, drawCaption, captionList } from './core/captions.js';
import { makeEngine, RES, AA } from './core/engine.js';
import { preloadBackdropAndPropTextures } from './core/props3d.js';
import { registerSprites, registerMedia, stageHud, arrow3d, listX, pin3d, label3d, circleInset, mediaCard, handleBadge } from './core/look2d.js';
import { buildShots } from './shots.js';

const cv = document.getElementById('cv'), GL = document.getElementById('gl');
cv.width = W; cv.height = H;
setCtx(cv.getContext('2d'));
const OP = (window.OP = { ready: false, _shotErrors: [] });

const _urlParams = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const _chIdx = Math.max(0, parseInt(_urlParams.get('ch') || '0', 10) || 0);
const _chTotal = Math.max(0, parseInt(_urlParams.get('chs') || '0', 10) || 0);

async function loadOverlaysDoc() {
  try {
    const r = await fetch('data/overlays.json', { cache: 'no-store' });
    if (!r.ok) return { overlays: [] };
    const doc = await r.json();
    return Array.isArray(doc) ? { overlays: doc } : (doc && typeof doc === 'object' ? doc : { overlays: [] });
  } catch {
    return { overlays: [] };
  }
}

async function loadSprites2D() {
  const loaded = {}, aliases = {}, mediaLoaded = {}, mediaCredits = {};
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
          if ((img.naturalWidth || img.width || 0) <= 0) return res();
          const nk = String(key).toLowerCase();
          if (isMedia) { mediaLoaded[nk] = img; if (file && typeof file === 'object' && file.credit) mediaCredits[nk] = file.credit; }
          else loaded[nk] = img;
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

function safeResolveTime(spec, fallback = 0) {
  if (typeof spec === 'number' && Number.isFinite(spec)) return clamp(spec, 0, Math.max(0, T.dur - 0.05));
  if (spec && typeof spec === 'object') {
    const nLines = T.lines.length;
    const rawLine = spec.line != null ? Math.max(0, Math.min(nLines - 1, Number(spec.line) || 0)) : null;
    const off = Number(spec.offset) || 0;
    if (spec.word && rawLine != null) {
      try { return clamp(Wd(String(spec.word), rawLine) + off, 0, Math.max(0, T.dur - 0.05)); }
      catch { try { return clamp(L(rawLine) + off, 0, Math.max(0, T.dur - 0.05)); } catch {} }
    }
    if (rawLine != null) {
      try { return clamp(L(rawLine) + off, 0, Math.max(0, T.dur - 0.05)); } catch {}
    }
  }
  return clamp(fallback, 0, Math.max(0, T.dur - 0.05));
}

function resolveOverlays(rawList) {
  const out = [], capMinY = IS_WIDE ? 785 : 1210, nLines = T.lines.length;
  for (const raw of rawList || []) {
    if (!raw || typeof raw !== 'object') continue;
    const t0 = safeResolveTime(raw.at ?? raw.t0 ?? 0, 0);
    let t1;
    if (raw.t1 != null) t1 = safeResolveTime(raw.t1, t0 + 1.8);
    else if (raw.t1_line_end != null && nLines > 0) {
      const li = Math.max(0, Math.min(nLines - 1, Number(raw.t1_line_end) || 0));
      t1 = clamp(Le(li), t0 + 0.35, T.dur);
    } else t1 = clamp(t0 + (Number(raw.dur) || 2.0), t0 + 0.35, T.dur);
    if (t1 <= t0 + 0.1) continue;
    const x = clamp(fin(raw.x, SAFE.cx), 64, W - 64);
    const y = clamp(fin(raw.y, SAFE.cy), 70, raw.allowCaptionBand ? H - 64 : capMinY);
    out.push({ ...raw, t0: +t0.toFixed(3), t1: +t1.toFixed(3), x, y });
  }
  out.sort((a, b) => (a.z ?? 10) - (b.z ?? 10));
  return out;
}

function drawOverlays(t) {
  const ovs = OP._overlays || [];
  for (const o of ovs) {
    if (t < o.t0 || t >= o.t1) continue;
    const a = t - o.t0, b = o.t1 - t, pop = o.pop ?? 0.22, inMode = o.in || 'pop';
    let sc = 1;
    if (inMode === 'pop' && a < pop) sc = Math.max(0.05, eob(clamp(a / pop)));
    let al = 1;
    if (inMode !== 'cut' && a < 0.08) al = clamp(a / 0.08);
    const outDur = o.out ?? 0.12;
    if (inMode !== 'cut' && b < outDur) al = Math.min(al, clamp(b / outDur));
    if (al <= 0.01) continue;
    const common = { scale: sc, alpha: al, t: a, bob: o.bob !== false, bobPx: o.bob_px ?? 14, color: o.color };
    try {
      switch (o.type) {
        case 'arrow': arrow3d(o.x, o.y, o.size ?? 145, o.angle ?? 0, common); break;
        case 'x': listX(o.x, o.y, o.size ?? 92, common); break;
        case 'question': label3d('?', o.x, o.y, o.size ?? 210, 'question', { ...common, angle: o.angle ?? 0 }); break;
        case 'pin': pin3d(o.x, o.y, o.size ?? 118, common); break;
        case 'label': label3d(o.text || '', o.x, o.y, o.size ?? 82, o.style || 'red3d', { ...common, angle: o.angle ?? 0 }); break;
        case 'title': label3d(o.text || '', o.x, o.y, o.size ?? 50, 'title', common); break;
        case 'circle': circleInset(o.img || o.name || '', o.x, o.y, o.d ?? o.size ?? 210, common); break;
        case 'card': mediaCard(o.img || o.name || '', o.x, o.y, o.w ?? 540, o.h ?? 340, { ...common, borderCol: o.borderCol || '#4FD1E8' }); break;
        default: break;
      }
    } catch {}
  }
  const handle = OP._handle, handleFrom = OP._handleFrom ?? 2.5;
  if (handle && t >= handleFrom) handleBadge(handle, 34, 46, clamp((t - handleFrom) / 0.25) * 0.86);
}

function draw(t) {
  const dur = Math.max(0.2, Number(T.dur) || 0.2);
  t = clamp(t, 0, dur - 1e-4);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.letterSpacing = '0px';
  ctx.fillStyle = '#070B12'; ctx.fillRect(0, 0, W, H);
  const S = OP._shots || [];
  if (!S.length) return;
  let i = S.length - 1; while (i > 0 && S[i].at > t) i--;
  const sh = S[i], end = i < S.length - 1 ? S[i + 1].at : dur, d = Math.max(0.05, end - sh.at), lt = Math.max(0, t - sh.at);
  const blit = () => ctx.drawImage(GL, 0, 0, W, H);
  ctx.save();
  try {
    if (typeof sh.draw === 'function') sh.draw(lt, d, t, blit);
  } catch (err) {
    const sid = sh.id || `S${i + 1}`;
    const msg = `${sid} @${t.toFixed(2)}: ${err && err.message ? err.message : String(err)}`;
    if (!OP._shotErrors.includes(msg)) { OP._shotErrors.push(msg); console.warn('[shot-error]', msg); }
  } finally {
    ctx.restore();
  }
  ctx.globalAlpha = 1; ctx.letterSpacing = '0px';
  // Clean 16:9 chapter progress bar & subtle top HUD (Shorts keep 100% Frame-0 brightness)
  if (IS_WIDE && _chIdx > 0 && _chTotal > 0) {
    const frac = (_chIdx - 1 + clamp(t / dur)) / _chTotal;
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(0, 0, W, 6);
    ctx.fillStyle = '#FFD43B'; ctx.fillRect(0, 0, Math.max(4, W * frac), 6);
  }
  if (OP._showHud !== false && S.length > 1 && t >= 2.2) {
    stageHud(i, S.length, { tag: `BEAT ${i + 1}/${S.length}` });
  }
  if (IS_WIDE) {
    const fade = Math.min(clamp(t / 0.25), clamp((dur - t) / 0.35));
    if (fade < 1) { ctx.fillStyle = '#000'; ctx.globalAlpha = 1 - fade; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
  }
  drawOverlays(t);
  drawCaption(t);
}

(async () => {
  try {
    await Promise.all([
      document.fonts.load('900 100px Inter').catch(() => {}),
      document.fonts.load('800 100px Inter').catch(() => {}),
    ]);
    const [script, overlaysDoc] = await Promise.all([
      fetch('script.json', { cache: 'no-store' }).then((r) => r.json()),
      loadOverlaysDoc(),
      loadTiming(),
      loadSprites2D(),
      preloadBackdropAndPropTextures(),
    ]);
    buildCaptions(script);
    GL.width = Math.round(W * RES);
    GL.height = Math.round(H * RES);
    const E = makeEngine(GL, { w: GL.width, h: GL.height, samples: AA });
    const built = buildShots(E) || {};
    const shots = built.shots || [];
    const rawCues = [...(built.cues || [])];
    const resolvedOverlays = resolveOverlays([...(overlaysDoc.overlays || []), ...(built.overlays || [])]);
    for (const o of resolvedOverlays) {
      if (o.sfx && !rawCues.some((c) => Math.abs(c.t - o.t0) < 0.18 && c.type === o.sfx)) {
        rawCues.push({ t: +o.t0.toFixed(3), type: o.sfx, gain: o.sfx_gain ?? 0.7 });
      }
    }
    shots.sort((a, b) => a.at - b.at);
    OP._shots = shots; OP.script = script;
    OP._overlays = resolvedOverlays;
    OP._handle = overlaysDoc.handle ?? script.handle ?? '';
    OP._handleFrom = overlaysDoc.handle_from ?? script.handle_from ?? 2.5;
    OP._showHud = script.stage_hud !== false;
    OP.duration = () => T.dur;
    OP.draw = draw;
    OP.frame = (t, q = 0.92, fmt = 'image/jpeg') => { draw(t); return cv.toDataURL(fmt, q); };
    OP.shots = () => shots.map((s, i) => ({ id: s.id, at: +s.at.toFixed(3), end: +(i < shots.length - 1 ? shots[i + 1].at : T.dur).toFixed(3), note: s.note || '' }));
    OP.captions = () => captionList().map((c) => ({ s: +c.s.toFixed(3), e: +c.e.toFixed(3), text: c.words.map((w) => (w.hi ? '*' : '') + w.txt).join(' ') }));
    OP.overlays = () => resolvedOverlays.map((o) => ({ type: o.type, t0: o.t0, t1: o.t1, x: Math.round(o.x), y: Math.round(o.y), text: o.text || o.img || '' }));
    OP.cues = () => rawCues.slice().sort((a, b) => a.t - b.t);
    OP.transitions = () => shots.map((s) => ({ id: s.id, t: +s.at.toFixed(3), trans: s.trans || 'whip' }));
    OP.shotErrors = () => OP._shotErrors.slice();
    OP.missingSprites = () => [];
    OP.ready = true;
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
