// Deep Dive V6 2D Overlay Runtime: canvas dimensions synced with engine.js (9:16 & 16:9),
// Proxy-guarded palette C, safe math & draw primitives.
import { W as ENG_W, H as ENG_H, IS_WIDE as ENG_WIDE, SAFE as ENG_SAFE } from './engine.js';

export const W = ENG_W, H = ENG_H, IS_WIDE = ENG_WIDE, SAFE = ENG_SAFE, FPS = 30;
export let ctx = null;
export function setCtx(c) { ctx = c; }

export const fin = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

const _BASE_C = {
  skin: '#E8B89A', pink: '#E57A8A', red: '#D62839', cyan: '#4FD1E8', yellow: '#FFD43B', bg: '#F4F1EA',
  pinkLight: '#F29AA7', pinkDark: '#C9566E', skinShade: '#D49C7E', navy: '#0E1A2B', xnavy: '#0B2238',
  hair: '#3B2A20', hairHi: '#5A4030', shirt: '#3A7BD5', shirtShade: '#2F67BE', pants: '#1F2A44', pantsShade: '#18213A',
  ink: '#1A1A1E', mouth: '#6B2A2A', gum: '#F7F4EE', gumEdge: '#C9C2B5', white: '#FFFFFF',
  orange: '#FF7A1A', gold: '#FFD43B', amber: '#F59F00', blue: '#3A7BD5', ice: '#C5F0FF',
  green: '#40C057', teal: '#20C997', purple: '#845EF7', gray: '#868E96', grey: '#868E96',
  black: '#0A0E17', rimCyan: '#4FD1E8', rimGold: '#FFD43B', rimWarm: '#FF9E64',
};

export function safeColor(c, fb = '#4FD1E8') {
  if (typeof c === 'string') {
    const t = c.trim();
    if (t && t !== 'undefined' && t !== 'null' && t !== 'NaN') return t;
  }
  return fb;
}

export const C = new Proxy(_BASE_C, {
  get(t, prop) {
    if (typeof prop !== 'string') return Reflect.get(t, prop);
    if (prop in t) return t[prop];
    const norm = prop.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const [k, v] of Object.entries(t)) {
      if (k.toLowerCase() === norm) return v;
    }
    return '#4FD1E8';
  },
});

export const clamp = (v, a = 0, b = 1) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fin(a, 0);
  const lo = Math.min(fin(a, 0), fin(b, 1)), hi = Math.max(fin(a, 0), fin(b, 1));
  return Math.max(lo, Math.min(hi, n));
};
export const lerp = (a, b, t) => fin(a, 0) + (fin(b, 0) - fin(a, 0)) * fin(t, 0);
export const seg = (t, a, b) => clamp((fin(t, 0) - fin(a, 0)) / ((fin(b, 1) - fin(a, 0)) || 1e-6));
export const eo = (t) => { const k = clamp(t); return 1 - Math.pow(1 - k, 3); };
export const eio = (t) => { const k = clamp(t); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
export const eob = (t) => { const k = clamp(t), c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); };
export const rnd = (i) => { const x = Math.sin(fin(i, 0) * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
export const TAU = Math.PI * 2;
export const spring = (t, stiffness = 190, damping = 16, mass = 1) => {
  const tt = Math.max(0, fin(t, 0));
  if (tt === 0) return 0;
  const w0 = Math.sqrt(stiffness / Math.max(0.05, mass));
  const z = damping / (2 * Math.sqrt(stiffness * Math.max(0.05, mass)));
  if (z >= 1) return 1 - Math.exp(-w0 * tt) * (1 + w0 * tt);
  const wd = w0 * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w0 * tt) * (Math.cos(wd * tt) + ((z * w0) / wd) * Math.sin(wd * tt));
};

export function rr(x, y, w, h, r = 0) {
  if (!ctx) return;
  const xx = fin(x), yy = fin(y), ww = Math.max(0, fin(w)), hh = Math.max(0, fin(h));
  const rad = Math.min(Math.max(0, fin(r)), ww * 0.5, hh * 0.5);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(xx, yy, ww, hh, rad);
  else ctx.rect(xx, yy, ww, hh);
}
export function circle(x, y, r, fill) {
  if (!ctx) return;
  const rrVal = Math.max(0, fin(r, 1));
  ctx.beginPath(); ctx.arc(fin(x), fin(y), rrVal, 0, TAU);
  if (fill !== undefined) { ctx.fillStyle = safeColor(fill); ctx.fill(); }
}
export function ell(x, y, rx, ry, fill, rot = 0) {
  if (!ctx) return;
  ctx.beginPath();
  ctx.ellipse(fin(x), fin(y), Math.max(0, fin(rx, 1)), Math.max(0, fin(ry, 1)), fin(rot), 0, TAU);
  if (fill !== undefined) { ctx.fillStyle = safeColor(fill); ctx.fill(); }
}
export function line(pts, color = '#FFFFFF', w = 4) {
  if (!ctx || !Array.isArray(pts) || pts.length < 2) return;
  ctx.beginPath(); ctx.moveTo(fin(pts[0][0]), fin(pts[0][1]));
  for (let i = 1; i < pts.length; i++) ctx.lineTo(fin(pts[i][0]), fin(pts[i][1]));
  ctx.strokeStyle = safeColor(color); ctx.lineWidth = Math.max(0.5, fin(w, 4));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
}
export function softShadow(dx, dy, blur, col, fn) {
  if (!ctx) return;
  ctx.save();
  try {
    ctx.shadowOffsetX = fin(dx); ctx.shadowOffsetY = fin(dy);
    ctx.shadowBlur = Math.max(0, fin(blur)); ctx.shadowColor = safeColor(col, 'rgba(0,0,0,0.45)');
    fn();
  } finally { ctx.restore(); }
}
export function glow(col, blur, fn) {
  if (!ctx) return;
  ctx.save();
  try {
    ctx.shadowColor = safeColor(col); ctx.shadowBlur = Math.max(0, fin(blur));
    fn();
  } finally { ctx.restore(); }
}
export function fillAll(color) {
  if (!ctx) return;
  ctx.fillStyle = safeColor(color, '#0A0E17');
  ctx.fillRect(-300, -300, W + 600, H + 600);
}
export function cleanText(v) { return String(v ?? '').replace(/[*!~]/g, ''); }
export function bigText(text, x, y, size = 64, fill = '#FFFFFF', rot = 0, sc = 1) {
  if (!ctx) return;
  const sz = Math.max(8, Math.min(480, fin(size, 64)));
  ctx.save();
  ctx.translate(fin(x), fin(y)); ctx.rotate(fin(rot)); ctx.scale(fin(sc, 1), fin(sc, 1));
  ctx.font = `900 ${sz}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = sz * 0.18; ctx.strokeStyle = '#0A0D14';
  const txt = cleanText(text);
  ctx.strokeText(txt, 0, 0); ctx.fillStyle = safeColor(fill, '#FFFFFF'); ctx.fillText(txt, 0, 0);
  ctx.restore();
}
