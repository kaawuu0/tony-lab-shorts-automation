// Inside Out engine: canvas, palette, math and drawing primitives.
// Every drawing function in the kit uses the shared `ctx` exported here (set once by main.js).
const _is16x9 = typeof location !== 'undefined' && new URLSearchParams(location.search).get('aspect') === '16x9';
export const IS_WIDE = _is16x9;
export const W = _is16x9 ? 1920 : 1080, H = _is16x9 ? 1080 : 1920, FPS = 30;
export const SAFE = _is16x9
  ? { x0: 96, x1: 1824, y0: 132, y1: 795, cx: 960, cy: 465, pillY: 74, hostX: 380, stageX: 1240, manMinHeadY: 138 }
  : { x0: 76, x1: 1004, y0: 215, y1: 1170, cx: 540, cy: 690, pillY: 124, hostX: 540, stageX: 540, manMinHeadY: 205 };

/** Strip caption-only emphasis tokens (*, !, ~) and collapse whitespace for non-caption UI labels. */
export function cleanText(text) {
  if (text == null) return '';
  return String(text)
    .replace(/(^|\s)[*!~]+(?=[A-Za-z0-9"'(\[])/g, '$1')
    .replace(/(?<=[A-Za-z0-9])\*(?=\s|$|[.,!?])/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
export let ctx = null;
export function setCtx(c) { ctx = c; }

// The style sheet palette. Only these (plus the derived shades) appear on screen.
const _BASE_C = {
  skin: '#E8B89A', pink: '#E57A8A', red: '#D62839', cyan: '#4FD1E8', yellow: '#FFD43B', bg: '#F4F1EA',
  // derived shades (darker / lighter tones of the palette, used for flat shading)
  pinkLight: '#F29AA7', pinkDark: '#C9566E', skinShade: '#CF9678', skinHi: '#F2CBB0', navy: '#0E1A2B', xnavy: '#0B2238',
  hair: '#24150E', hairHi: '#5A3622', hairRim: '#F4C663', shirt: '#273547', shirtShade: '#1B2533', pants: '#1A2233', pantsShade: '#121826',
  ink: '#1A1A1E', mouth: '#6B2A2A', gum: '#F7F4EE', gumEdge: '#C9C2B5', white: '#FFFFFF',
  stomachBg: '#B83A55', stomachBgDark: '#A3304A', stomachFold: '#D4637C', floor: '#E4DCCB', sky: '#BFE3F2',
  leaf: '#5BAE6A', pot: '#C8734A', watch: '#1E2A44',
  rimCyan: '#7FE5F8', rimGold: '#FFE066', rimWarm: '#FF9E64', cardBg: '#162233', cardBorder: '#2C425E', inkSoft: '#232630',
  // extended safe aliases for generated shots (never undefined)
  orange: '#FF7A2F', orangeLight: '#FFA066', orangeDark: '#C84B11',
  ice: '#C8F0FF', iceBlue: '#BFE3F2',
  blue: '#3598E8', blueLight: '#78C2EA', blueDark: '#1F5E8C', darkBlue: '#0B1D33', deepBlue: '#091526',
  green: '#2ECC71', greenLight: '#69D896', greenDark: '#1B8A4B', emerald: '#148F55', lime: '#8BE04E',
  purple: '#8E5CE6', purpleLight: '#B592F5', purpleDark: '#5A32A3', violet: '#7C4DFF', magenta: '#D946EF',
  gold: '#FFD43B', amber: '#F59F00', yellowLight: '#FFF3BF', yellowDark: '#D99316',
  gray: '#8C97A8', grey: '#8C97A8', grayLight: '#C7CEDB', greyLight: '#C7CEDB', grayDark: '#3E4756', greyDark: '#3E4756',
  slate: '#5A6778', charcoal: '#1E242E',
  black: '#0A0D12', dark: '#0E1A2B', space: '#060B17',
  teal: '#20C997', aqua: '#4FD1E8', mint: '#63E6BE',
  coral: '#FF6B6B', salmon: '#FA8072', peach: '#FFC09F',
  silver: '#CBD5E1', steel: '#64748B', iron: '#475569',
  bronze: '#CD7F32', copper: '#C8734A', brown: '#6B4226', tan: '#D2B48C', sand: '#E8D8B8',
  cream: '#F4F1EA', ivory: '#FFFDF5', offWhite: '#F7F4EE',
  redLight: '#FF6B78', redDark: '#8F0B10', crimson: '#B81D34',
  cyanLight: '#B4F3FF', cyanDark: '#1C8EA6',
  bone: '#EDE8DC', blood: '#A31621', acid: '#C8F03A', rust: '#B84A27', lava: '#FF5414', plasma: '#B366FF', neon: '#39FF88',
};
const _C_NORM = Object.create(null);
for (const [k, v] of Object.entries(_BASE_C)) _C_NORM[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = v;
const _C_HEURISTICS = [
  [/red|crimson|blood|scarlet|maroon/, _BASE_C.red],
  [/orange|lava|magma|tangerine|ember|warm/, _BASE_C.orange],
  [/yellow|gold|amber|sun|honey|lemon/, _BASE_C.yellow],
  [/cyan|aqua|ice|frost|glacier|electric/, _BASE_C.cyan],
  [/teal|mint|turquoise/, _BASE_C.teal],
  [/green|emerald|leaf|lime|acid|forest|jade|moss/, _BASE_C.green],
  [/purple|violet|plasma|indigo|lavender|plum|magenta/, _BASE_C.purple],
  [/pink|rose|coral|salmon|peach|blush/, _BASE_C.pink],
  [/navy|deepblue|midnight|ocean|space/, _BASE_C.navy],
  [/blue|sky|azure|cobalt|sapphire/, _BASE_C.blue],
  [/silver|steel|iron|chrome|metal/, _BASE_C.silver],
  [/gray|grey|slate|ash|smoke|stone/, _BASE_C.gray],
  [/bronze|copper|rust|brown|wood|dirt|earth|mud|tan|sand/, _BASE_C.copper],
  [/white|cream|ivory|bone|snow|light/, _BASE_C.cream],
  [/black|dark|ink|night|shadow|obsidian|charcoal/, _BASE_C.black],
];
const _C_META = new Set(['then', 'toJSON', 'valueOf', 'toString', 'constructor', '__proto__', 'prototype', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__esModule', '$$typeof']);
const _C_WARNED = new Set();
const _C_DEFAULT = '#4FD1E8';

export const C = new Proxy(_BASE_C, {
  get(target, prop, receiver) {
    if (typeof prop === 'symbol' || _C_META.has(prop)) return Reflect.get(target, prop, receiver);
    if (Object.prototype.hasOwnProperty.call(target, prop)) return target[prop];
    const key = String(prop);
    const norm = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (norm && _C_NORM[norm]) return _C_NORM[norm];
    for (const [re, hex] of _C_HEURISTICS) {
      if (re.test(norm)) {
        if (!_C_WARNED.has(key) && _C_WARNED.size < 64) {
          _C_WARNED.add(key);
          console.warn(`[lib] Unknown palette key C.${key} -> mapped to ${hex}`);
        }
        return hex;
      }
    }
    if (!_C_WARNED.has(key) && _C_WARNED.size < 64) {
      _C_WARNED.add(key);
      console.warn(`[lib] Unknown palette key C.${key} -> fallback ${_C_DEFAULT}`);
    }
    return _C_DEFAULT;
  },
});

const _HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const _FUNC_COL_RE = /^(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\([^()]*\)$/i;
const _NAME_COL_RE = /^[a-z]{3,24}$/i;

/** Finite-number sanitizer; returns fallback for undefined, null, empty string, NaN, or ±Infinity. */
export function fin(v, fb = 0) {
  if (v == null || v === '') return fb;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fb;
}
/** Validate a CSS color string so Canvas APIs (especially addColorStop) never receive 'undefined'/NaN. */
export function safeColor(col, fallback = _C_DEFAULT) {
  const fb = typeof fallback === 'string' && fallback ? fallback : _C_DEFAULT;
  if (typeof col !== 'string') return fb;
  const s = col.trim();
  if (!s) return fb;
  const low = s.toLowerCase();
  if (low === 'undefined' || low === 'null' || low === 'nan' || low.includes('nan') || low.includes('undefined')) return fb;
  if (s[0] === '#') return _HEX_RE.test(s) ? s : fb;
  if (_FUNC_COL_RE.test(s)) return s;
  if (_NAME_COL_RE.test(s)) return s;
  return fb;
}
/** Like safeColor, but also allows CanvasGradient / CanvasPattern objects for fillStyle/strokeStyle. */
export function safePaint(paint, fallback = _BASE_C.navy) {
  if (paint && typeof paint === 'object') return paint;
  return safeColor(paint, fallback);
}
function _safeAddStop(grad, offset, color, fallback = _C_DEFAULT) {
  const off = clamp(fin(offset, 0), 0, 1);
  const col = safeColor(color, fallback);
  try {
    grad.addColorStop(off, col);
    return true;
  } catch {
    try {
      grad.addColorStop(off, safeColor(fallback, _C_DEFAULT));
      return true;
    } catch {
      return false;
    }
  }
}

// ---------- math ----------
export const clamp = (v, a = 0, b = 1) => {
  const fa = fin(a, 0), fb = fin(b, 1);
  const lo = Math.min(fa, fb), hi = Math.max(fa, fb);
  const fv = fin(v, lo);
  return Math.max(lo, Math.min(hi, fv));
};
export const lerp = (a, b, t) => { const fa = fin(a, 0); return fa + (fin(b, 0) - fa) * fin(t, 0); };
export const seg = (t, a, b) => {
  const fa = fin(a, 0), fb = fin(b, 1);
  return clamp((fin(t, fa) - fa) / ((fb - fa) || 1e-6));
};
export const eo = (t) => { const u = fin(t, 0); return 1 - Math.pow(1 - u, 3); };
export const eio = (t) => { const u = fin(t, 0); return (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2); };
export const eob = (t) => { const u = fin(t, 0), c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); };
export const rnd = (i) => { const x = Math.sin(fin(i, 0) * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
export const TAU = Math.PI * 2;
/** Damped harmonic overshoot for punchy prop entrances (0 at t<=0, converges to 1). */
export function spring(t, stiffness = 180, damping = 16) {
  const ft = fin(t, 0);
  if (ft <= 0) return 0;
  const k = Math.max(1e-4, fin(stiffness, 180)), c = Math.max(0, fin(damping, 16));
  const w0 = Math.sqrt(k), zeta = c / (2 * w0);
  if (zeta >= 1) return 1 - Math.exp(-w0 * ft) * (1 + w0 * ft);
  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w0 * ft) * (Math.cos(wd * ft) + (zeta * w0 / wd) * Math.sin(wd * ft));
}

// ---------- primitives ----------
export function squash(x, y, sx, sy, drawFn) {
  if (!ctx || typeof drawFn !== 'function') return;
  const fx = fin(x, 0), fy = fin(y, 0);
  ctx.save(); ctx.translate(fx, fy); ctx.scale(fin(sx, 1), fin(sy, 1)); ctx.translate(-fx, -fy);
  try { drawFn(); } finally { ctx.restore(); }
}
export function shadowPill(x, y, rx, ry, alpha = 0.22) {
  if (!ctx) return;
  ctx.save(); ctx.globalAlpha *= clamp(fin(alpha, 0.22));
  try { ell(x, y, rx, ry, C.ink); } finally { ctx.restore(); }
}
export function glow(color, blur, drawFn) {
  if (!ctx || typeof drawFn !== 'function') return;
  ctx.save(); ctx.shadowColor = safeColor(color, C.cyan); ctx.shadowBlur = Math.max(0, fin(blur, 0));
  try { drawFn(); } finally { ctx.restore(); }
}
export function emitParticles(t, count, seed, fn) {
  if (typeof fn !== 'function') return;
  const ft = fin(t, 0), fs = fin(seed, 0);
  const n = Math.min(500, Math.max(0, Math.floor(fin(count, 0))));
  for (let i = 0; i < n; i++) {
    const s = fs * 131 + i * 17.3;
    const p = (ft * (0.4 + rnd(s + 1) * 0.6) + rnd(s + 2)) % 1;
    fn(i, p < 0 ? p + 1 : p, s);
  }
}
export function rr(x, y, w, h, r = 0) {
  if (!ctx) return;
  const fx = fin(x, 0), fy = fin(y, 0), fw = fin(w, 0), fh = fin(h, 0);
  const rad = Array.isArray(r)
    ? r.slice(0, 4).map((v) => Math.max(0, fin(v, 0)))
    : Math.max(0, fin(r, 0));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(fx, fy, fw, fh, rad);
  else ctx.rect(fx, fy, fw, fh);
}
export function circle(x, y, r, fill) {
  if (!ctx) return;
  const rad = Math.max(0, fin(r, 0));
  if (rad <= 0) return;
  ctx.beginPath(); ctx.arc(fin(x, 0), fin(y, 0), rad, 0, TAU); ctx.fillStyle = safePaint(fill, C.cyan); ctx.fill();
}
export function ell(x, y, rx, ry, fill, rot = 0) {
  if (!ctx) return;
  const frx = Math.max(0, fin(rx, 0)), fry = Math.max(0, fin(ry, 0));
  if (frx <= 0 || fry <= 0) return;
  ctx.beginPath(); ctx.ellipse(fin(x, 0), fin(y, 0), frx, fry, fin(rot, 0), 0, TAU); ctx.fillStyle = safePaint(fill, C.cyan); ctx.fill();
}
export function line(pts, color, w = 2) {
  if (!ctx || !Array.isArray(pts) || pts.length < 2) return;
  const valid = pts.filter((p) => Array.isArray(p) && p.length >= 2);
  if (valid.length < 2) return;
  ctx.beginPath(); ctx.moveTo(fin(valid[0][0], 0), fin(valid[0][1], 0));
  for (let i = 1; i < valid.length; i++) ctx.lineTo(fin(valid[i][0], 0), fin(valid[i][1], 0));
  ctx.strokeStyle = safePaint(color, C.cyan); ctx.lineWidth = Math.max(0.5, fin(w, 2)); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
}
export function fillAll(color) {
  if (!ctx) return;
  ctx.fillStyle = safePaint(color, C.navy); ctx.fillRect(-300, -300, W + 600, H + 600);
}
/** outlined bold text (the caption look), centred at x, y */
export function bigText(text, x, y, size, fill = C.white, rot = 0, sc = 1) {
  if (!ctx) return;
  const lbl = cleanText(text);
  const sz = Math.max(1, fin(size, 48));
  const fsc = fin(sc, 1);
  if (!lbl || fsc <= 0) return;
  ctx.save(); ctx.translate(fin(x, 0), fin(y, 0)); ctx.rotate(fin(rot, 0)); ctx.scale(fsc, fsc);
  ctx.font = `900 ${sz}px Inter`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = sz * 0.2; ctx.strokeStyle = C.ink; ctx.strokeText(lbl, 0, 0); ctx.fillStyle = safePaint(fill, C.white); ctx.fillText(lbl, 0, 0);
  ctx.restore();
}
export function linGrad(x0, y0, x1, y1, stops) {
  if (!ctx) return _BASE_C.navy;
  const g = ctx.createLinearGradient(fin(x0, 0), fin(y0, 0), fin(x1, 0), fin(y1, 0));
  let added = 0;
  if (Array.isArray(stops)) {
    for (const entry of stops) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      if (_safeAddStop(g, entry[0], entry[1], _C_DEFAULT)) added++;
    }
  }
  if (!added) {
    _safeAddStop(g, 0, _BASE_C.navy, _BASE_C.navy);
    _safeAddStop(g, 1, _BASE_C.cardBg, _BASE_C.cardBg);
  }
  return g;
}
export function radGrad(x0, y0, r0, x1, y1, r1, stops) {
  if (!ctx) return _BASE_C.navy;
  const g = ctx.createRadialGradient(
    fin(x0, 0), fin(y0, 0), Math.max(0, fin(r0, 0)),
    fin(x1, 0), fin(y1, 0), Math.max(0, fin(r1, 1)),
  );
  let added = 0;
  if (Array.isArray(stops)) {
    for (const entry of stops) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      if (_safeAddStop(g, entry[0], entry[1], _C_DEFAULT)) added++;
    }
  }
  if (!added) {
    _safeAddStop(g, 0, _BASE_C.cyan, _BASE_C.cyan);
    _safeAddStop(g, 1, _BASE_C.navy, _BASE_C.navy);
  }
  return g;
}
const _vignetteCache = new Map();
export function vignette(strength = 0.36, tint = 'rgba(5, 9, 18, 1)') {
  if (!ctx) return;
  const col = safeColor(tint, 'rgba(5, 9, 18, 1)');
  const key = `${W}x${H}:${col}`;
  let off = _vignetteCache.get(key);
  if (!off && typeof document !== 'undefined') {
    off = document.createElement('canvas');
    off.width = W; off.height = H;
    const octx = off.getContext('2d');
    if (octx) {
      const rOut = Math.hypot(W, H) * 0.62;
      const g = octx.createRadialGradient(W * 0.5, H * 0.45, Math.min(W, H) * 0.22, W * 0.5, H * 0.5, rOut);
      _safeAddStop(g, 0, 'rgba(0,0,0,0)', 'rgba(0,0,0,0)');
      _safeAddStop(g, 1, col, 'rgba(5, 9, 18, 1)');
      octx.fillStyle = g;
      octx.fillRect(0, 0, W, H);
      _vignetteCache.set(key, off);
    }
  }
  ctx.save();
  ctx.globalAlpha *= clamp(fin(strength, 0.36));
  if (off) ctx.drawImage(off, 0, 0);
  ctx.restore();
}
export function softShadow(dx, dy, blur, col = 'rgba(6, 10, 18, 0.36)', drawFn) {
  if (!ctx || typeof drawFn !== 'function') return;
  ctx.save();
  ctx.shadowOffsetX = fin(dx, 0); ctx.shadowOffsetY = fin(dy, 0);
  ctx.shadowBlur = Math.max(0, fin(blur, 0)); ctx.shadowColor = safeColor(col, 'rgba(6, 10, 18, 0.36)');
  try { drawFn(); } finally { ctx.restore(); }
}
export function withClip(pathFn, drawFn) {
  if (!ctx || typeof pathFn !== 'function' || typeof drawFn !== 'function') return;
  ctx.save();
  try {
    pathFn();
    ctx.clip();
    drawFn();
  } finally {
    ctx.restore();
  }
}
/** Overshoot entrance scale starting at `delay` seconds (0 before delay, eases smoothly to 1). */
export function springPop(lt, delay = 0, stiffness = 220, damping = 15) {
  const dt = fin(lt, 0) - fin(delay, 0);
  return dt <= 0 ? 0 : spring(dt, stiffness, damping);
}
/** Fast volumetric bloom via additive gradient blend (much lighter than software shadowBlur). */
export function additiveGlow(color, radius, x, y, alpha = 0.55) {
  if (!ctx) return;
  const col = safeColor(color, C.cyan);
  const r = Math.max(4, fin(radius, 40));
  const fx = fin(x, 0), fy = fin(y, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= clamp(fin(alpha, 0.55));
  const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
  _safeAddStop(g, 0, col, C.cyan);
  _safeAddStop(g, 0.55, col, C.cyan);
  _safeAddStop(g, 1, 'rgba(0,0,0,0)', 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(fx, fy, r, 0, TAU); ctx.fill();
  ctx.restore();
}
/** Foreground/background ambient particle synthesizer ('dust'|'spores'|'sparks'|'bubbles'|'data'). */
export function particleField(t, opts = {}) {
  if (!ctx) return;
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const type = cfg.type || 'dust';
  const count = Math.min(500, Math.max(0, Math.floor(fin(cfg.count, 24))));
  const color = safeColor(cfg.color, C.cyan);
  const seed = fin(cfg.seed, 7);
  const ft = fin(t, 0);
  ctx.save();
  for (let i = 0; i < count; i++) {
    const s = seed * 131 + i * 29.7;
    const spd = 0.08 + rnd(s + 1) * 0.22;
    const p = ((ft * spd + rnd(s + 2)) % 1 + 1) % 1;
    const rx = rnd(s + 3) * W;
    const ry = type === 'bubbles' ? H * (1 - p) : type === 'sparks' ? H * (0.2 + 0.65 * (1 - p)) : (rnd(s + 4) * H + Math.sin(ft * 1.3 + i) * 28);
    const sz = type === 'data' ? 4 + rnd(s + 5) * 6 : 2.5 + rnd(s + 5) * 5.5;
    ctx.globalAlpha = 0.14 + 0.36 * Math.sin(p * Math.PI);
    if (type === 'spores' || type === 'bubbles') {
      ctx.beginPath(); ctx.arc(rx + Math.sin(ft * 2 + i) * 16, ry, sz, 0, TAU);
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
    } else if (type === 'sparks') {
      ctx.fillStyle = color; ctx.fillRect(rx, ry, sz * 1.8, 2.5);
    } else if (type === 'data') {
      ctx.fillStyle = color; ctx.fillRect(rx, ry, sz * 2.2, sz * 0.55);
    } else {
      ctx.beginPath(); ctx.arc(rx, ry, sz * 0.65, 0, TAU); ctx.fillStyle = color; ctx.fill();
    }
  }
  ctx.restore();
}
