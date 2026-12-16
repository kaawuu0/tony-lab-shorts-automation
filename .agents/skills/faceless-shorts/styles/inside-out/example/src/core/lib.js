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
export const C = {
  skin: '#E8B89A', pink: '#E57A8A', red: '#D62839', cyan: '#4FD1E8', yellow: '#FFD43B', bg: '#F4F1EA',
  // derived shades (darker / lighter tones of the palette, used for flat shading)
  pinkLight: '#F29AA7', pinkDark: '#C9566E', skinShade: '#CF9678', skinHi: '#F2CBB0', navy: '#0E1A2B', xnavy: '#0B2238',
  hair: '#24150E', hairHi: '#5A3622', hairRim: '#F4C663', shirt: '#273547', shirtShade: '#1B2533', pants: '#1A2233', pantsShade: '#121826',
  ink: '#1A1A1E', mouth: '#6B2A2A', gum: '#F7F4EE', gumEdge: '#C9C2B5', white: '#FFFFFF',
  stomachBg: '#B83A55', stomachBgDark: '#A3304A', stomachFold: '#D4637C', floor: '#E4DCCB', sky: '#BFE3F2',
  leaf: '#5BAE6A', pot: '#C8734A', watch: '#1E2A44',
  rimCyan: '#7FE5F8', rimGold: '#FFE066', rimWarm: '#FF9E64', cardBg: '#162233', cardBorder: '#2C425E', inkSoft: '#232630',
};

// ---------- math ----------
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const seg = (t, a, b) => clamp((t - a) / ((b - a) || 1e-6));
export const eo = (t) => 1 - Math.pow(1 - t, 3);
export const eio = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const eob = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
export const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
export const TAU = Math.PI * 2;
/** Damped harmonic overshoot for punchy prop entrances (0 at t<=0, converges to 1). */
export function spring(t, stiffness = 180, damping = 16) {
  if (t <= 0) return 0;
  const w0 = Math.sqrt(stiffness), zeta = damping / (2 * w0);
  if (zeta >= 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + (zeta * w0 / wd) * Math.sin(wd * t));
}

// ---------- primitives ----------
export function squash(x, y, sx, sy, drawFn) {
  ctx.save(); ctx.translate(x, y); ctx.scale(sx, sy); ctx.translate(-x, -y);
  drawFn();
  ctx.restore();
}
export function shadowPill(x, y, rx, ry, alpha = 0.22) {
  ctx.save(); ctx.globalAlpha *= alpha; ell(x, y, rx, ry, C.ink); ctx.restore();
}
export function glow(color, blur, drawFn) {
  ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = blur; drawFn(); ctx.restore();
}
export function emitParticles(t, count, seed, fn) {
  for (let i = 0; i < count; i++) {
    const s = seed * 131 + i * 17.3;
    const p = (t * (0.4 + rnd(s + 1) * 0.6) + rnd(s + 2)) % 1;
    fn(i, p < 0 ? p + 1 : p, s);
  }
}
export function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
export function circle(x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = fill; ctx.fill(); }
export function ell(x, y, rx, ry, fill, rot = 0) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot, 0, TAU); ctx.fillStyle = fill; ctx.fill(); }
export function line(pts, color, w) {
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
}
export function fillAll(color) { ctx.fillStyle = color; ctx.fillRect(-300, -300, W + 600, H + 600); }
/** outlined bold text (the caption look), centred at x, y */
export function bigText(text, x, y, size, fill = C.white, rot = 0, sc = 1) {
  const lbl = cleanText(text);
  if (!lbl) return;
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(sc, sc);
  ctx.font = `900 ${size}px Inter`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.2; ctx.strokeStyle = C.ink; ctx.strokeText(lbl, 0, 0); ctx.fillStyle = fill; ctx.fillText(lbl, 0, 0);
  ctx.restore();
}
export function linGrad(x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  return g;
}
export function radGrad(x0, y0, r0, x1, y1, r1, stops) {
  const g = ctx.createRadialGradient(x0, y0, r0, x1, y1, r1);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  return g;
}
const _vignetteCache = new Map();
export function vignette(strength = 0.36, tint = 'rgba(5, 9, 18, 1)') {
  const key = `${W}x${H}:${tint}`;
  let off = _vignetteCache.get(key);
  if (!off && typeof document !== 'undefined') {
    off = document.createElement('canvas');
    off.width = W; off.height = H;
    const octx = off.getContext('2d');
    const rOut = Math.hypot(W, H) * 0.62;
    const g = octx.createRadialGradient(W * 0.5, H * 0.45, Math.min(W, H) * 0.22, W * 0.5, H * 0.5, rOut);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, tint);
    octx.fillStyle = g;
    octx.fillRect(0, 0, W, H);
    _vignetteCache.set(key, off);
  }
  ctx.save();
  ctx.globalAlpha *= clamp(strength);
  if (off) {
    ctx.drawImage(off, 0, 0);
  }
  ctx.restore();
}
export function softShadow(dx, dy, blur, col = 'rgba(6, 10, 18, 0.36)', drawFn) {
  ctx.save();
  ctx.shadowOffsetX = dx; ctx.shadowOffsetY = dy; ctx.shadowBlur = blur; ctx.shadowColor = col;
  drawFn();
  ctx.restore();
}
export function withClip(pathFn, drawFn) {
  ctx.save();
  pathFn();
  ctx.clip();
  drawFn();
  ctx.restore();
}
/** Overshoot entrance scale starting at `delay` seconds (0 before delay, eases smoothly to 1). */
export function springPop(lt, delay = 0, stiffness = 220, damping = 15) {
  const dt = lt - delay;
  return dt <= 0 ? 0 : spring(dt, stiffness, damping);
}
/** Fast volumetric bloom via additive gradient blend (much lighter than software shadowBlur). */
export function additiveGlow(color, radius, x, y, alpha = 0.55) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= clamp(alpha);
  const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(4, radius));
  g.addColorStop(0, color);
  g.addColorStop(0.55, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, Math.max(4, radius), 0, TAU); ctx.fill();
  ctx.restore();
}
/** Foreground/background ambient particle synthesizer ('dust'|'spores'|'sparks'|'bubbles'|'data'). */
export function particleField(t, { type = 'dust', count = 24, color = C.cyan, seed = 7 } = {}) {
  ctx.save();
  for (let i = 0; i < count; i++) {
    const s = seed * 131 + i * 29.7;
    const spd = 0.08 + rnd(s + 1) * 0.22;
    const p = ((t * spd + rnd(s + 2)) % 1 + 1) % 1;
    const rx = rnd(s + 3) * W;
    const ry = type === 'bubbles' ? H * (1 - p) : type === 'sparks' ? H * (0.2 + 0.65 * (1 - p)) : (rnd(s + 4) * H + Math.sin(t * 1.3 + i) * 28);
    const sz = type === 'data' ? 4 + rnd(s + 5) * 6 : 2.5 + rnd(s + 5) * 5.5;
    ctx.globalAlpha = 0.14 + 0.36 * Math.sin(p * Math.PI);
    if (type === 'spores' || type === 'bubbles') {
      ctx.beginPath(); ctx.arc(rx + Math.sin(t * 2 + i) * 16, ry, sz, 0, TAU);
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
