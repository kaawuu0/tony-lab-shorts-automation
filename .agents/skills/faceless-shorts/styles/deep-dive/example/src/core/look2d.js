// Deep Dive V6 2D HUD & Overlay Layer (drawn crisp over the 3D WebGL frame).
// Includes labels, pills, reference top stage HUD (Ref 2 P1..P5 style), glossy 3D overlays, media/circle insets & @handle.
import { ctx, W, H, IS_WIDE, clamp, fin, safeColor, cleanText, rr, circle, ell, glow, softShadow, TAU } from './lib.js';

export const CAPLOOK = { size: 112, y: 1470, maxW: 880, fg: '#FFFFFF', hi: '#FFD43B', stroke: '#0D1017' };

const SPRITES = {};
const MEDIA_CREDITS = {};

export function registerSprites(map = {}, aliases = {}) {
  for (const [k, img] of Object.entries(map || {})) {
    const norm = String(k).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (norm && img) SPRITES[norm] = img;
  }
  for (const [alias, target] of Object.entries(aliases || {})) {
    const aNorm = String(alias).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const tNorm = String(target).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (aNorm && tNorm && SPRITES[tNorm]) SPRITES[aNorm] = SPRITES[tNorm];
  }
}
export function registerMedia(map = {}, credits = {}) {
  registerSprites(map);
  for (const [k, cr] of Object.entries(credits || {})) {
    const norm = String(k).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (norm && cr) MEDIA_CREDITS[norm] = String(cr);
  }
}

export function caption(words, x, y, sc = 1, look = CAPLOOK) {
  if (!ctx || !Array.isArray(words) || !words.length) return;
  ctx.save(); ctx.translate(fin(x), fin(y)); ctx.scale(fin(sc, 1), fin(sc, 1));
  ctx.font = `900 ${look.size}px Inter, sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineJoin = 'round';
  const sp = look.size * 0.25, ws = words.map((w) => ctx.measureText(cleanText(w.txt)).width);
  const tw = ws.reduce((a, b) => a + b, 0) + sp * Math.max(0, words.length - 1);
  let cx = -tw / 2;
  words.forEach((w, i) => {
    const t = cleanText(w.txt);
    ctx.lineWidth = look.size * 0.16; ctx.strokeStyle = look.stroke; ctx.strokeText(t, cx, 0);
    ctx.fillStyle = w.hi ? look.hi : look.fg; ctx.fillText(t, cx, 0); cx += ws[i] + sp;
  });
  ctx.restore();
}

export function label(text, x, y, tx, ty, sc = 1) {
  const s = fin(sc, 0);
  if (!ctx || s <= 0.01) return;
  const lbl = cleanText(text);
  ctx.save(); ctx.globalAlpha = clamp(s);
  ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 4.5;
  ctx.beginPath(); ctx.moveTo(fin(x), fin(y)); ctx.lineTo(fin(tx), fin(ty)); ctx.stroke();
  circle(fin(tx), fin(ty), 8, '#FFFFFF');
  ctx.translate(fin(x), fin(y)); ctx.scale(clamp(s, 0.05, 1.5), clamp(s, 0.05, 1.5));
  ctx.font = '800 48px Inter, sans-serif';
  const w = ctx.measureText(lbl).width + 48;
  softShadow(0, 6, 14, 'rgba(0,0,0,0.48)', () => {
    rr(-w / 2, -40, w, 80, 40); ctx.fillStyle = 'rgba(12, 16, 24, 0.86)'; ctx.fill();
  });
  ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.stroke();
  ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(lbl, 0, 2);
  ctx.restore();
}

export function pill(text, x, y, sc = 1, col = '#FFFFFF', bg = 'rgba(12,16,24,0.82)', size = 54) {
  const s = fin(sc, 0);
  if (!ctx || s <= 0.01) return;
  const lbl = cleanText(text);
  const sz = clamp(fin(size, 54), 16, 96);
  const rawX = fin(x, W * 0.5);
  let py = fin(y, H > W ? 165 : 92);
  if (Math.abs(rawX - W * 0.5) < W * 0.28 && py < 220) {
    py = Math.max(py, H > W ? 132 : 90);
  }
  ctx.save(); ctx.translate(rawX, py); ctx.scale(clamp(s, 0.05, 1.5), clamp(s, 0.05, 1.5));
  ctx.font = `900 ${sz}px Inter, sans-serif`;
  const w = Math.min(W - 64, ctx.measureText(lbl).width + sz * 1.15);
  softShadow(0, 6, 14, 'rgba(0,0,0,0.45)', () => {
    rr(-w / 2, -sz * 0.8, w, sz * 1.6, sz * 0.8); ctx.fillStyle = safeColor(bg, 'rgba(12,16,24,0.82)'); ctx.fill();
  });
  ctx.fillStyle = safeColor(col, '#FFFFFF'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(lbl, 0, sz * 0.04, w - sz * 0.35);
  ctx.restore();
}

export function keyword(text, x, y, sc = 1, col = '#FFD43B', size = 60, outline = '#0B1018') {
  const s = fin(sc, 0);
  if (!ctx || s <= 0.01) return;
  const lbl = cleanText(text);
  if (!lbl) return;
  const sz = clamp(fin(size, 60), 20, 108);
  const rawX = fin(x, W * 0.5);
  let py = fin(y, H > W ? 230 : 120);
  if (Math.abs(rawX - W * 0.5) < W * 0.32 && py < 220) {
    py = Math.max(py, H > W ? 136 : 92);
  }
  py = Math.min(py, H > W ? 1220 : H - 140);
  const padScale = clamp(s, 0.05, 1.5);
  const maxW = W - 76;
  ctx.save();
  ctx.translate(rawX, py);
  ctx.scale(padScale, padScale);
  ctx.font = `900 ${sz}px Inter, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = clamp(sz * 0.16, 4, 12);
  ctx.strokeStyle = safeColor(outline, '#0B1018');
  softShadow(0, 6, 16, 'rgba(0,0,0,0.62)', () => {
    ctx.strokeText(lbl, 0, 0, maxW);
  });
  ctx.fillStyle = safeColor(col, '#FFD43B');
  ctx.fillText(lbl, 0, 0, maxW);
  ctx.restore();
}

export function counter(valueText, labelText, x, y, sc = 1, col = '#FFD43B', size = 64) {
  const s = fin(sc, 0);
  if (!ctx || s <= 0.01) return;
  const valStr = cleanText(valueText);
  const subStr = cleanText(labelText);
  if (!valStr && !subStr) return;
  const sz = clamp(fin(size, 64), 22, 108);
  const rawX = fin(x, W * 0.5);
  let py = fin(y, H > W ? 260 : 140);
  if (Math.abs(rawX - W * 0.5) < W * 0.32 && py < 220) {
    py = Math.max(py, H > W ? 148 : 96);
  }
  py = Math.min(py, H > W ? 1200 : H - 150);
  const maxW = W * (H > W ? 0.82 : 0.48);
  ctx.save();
  ctx.translate(rawX, py);
  ctx.scale(clamp(s, 0.05, 1.45), clamp(s, 0.05, 1.45));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (valStr) {
    ctx.font = `900 ${sz}px Inter, sans-serif`;
    ctx.lineWidth = clamp(sz * 0.16, 4, 12);
    ctx.strokeStyle = 'rgba(10,14,22,0.92)';
    softShadow(0, 6, 16, 'rgba(0,0,0,0.6)', () => {
      ctx.strokeText(valStr, 0, subStr ? -sz * 0.24 : 0, maxW);
    });
    ctx.fillStyle = safeColor(col, '#FFD43B');
    ctx.fillText(valStr, 0, subStr ? -sz * 0.24 : 0, maxW);
  }
  if (subStr) {
    const subSz = clamp(Math.round(sz * 0.40), 16, 36);
    ctx.font = `800 ${subSz}px Inter, sans-serif`;
    ctx.lineWidth = clamp(subSz * 0.18, 3, 7);
    ctx.strokeStyle = 'rgba(10,14,22,0.92)';
    ctx.strokeText(subStr, 0, valStr ? sz * 0.46 : 0, maxW);
    ctx.fillStyle = '#E8F2FF';
    ctx.fillText(subStr, 0, valStr ? sz * 0.46 : 0, maxW);
  }
  ctx.restore();
}

export function warning(x, y, s = 1) {
  const sc = clamp(fin(s, 0), 0, 3.0);
  if (!ctx || sc <= 0.01) return;
  ctx.save(); ctx.translate(fin(x), fin(y)); ctx.scale(sc, sc);
  glow('#FF3B30', 22, () => {
    softShadow(0, 10, 18, 'rgba(0,0,0,0.55)', () => {
      ctx.beginPath(); ctx.moveTo(0, -130); ctx.lineTo(140, 110); ctx.lineTo(-140, 110); ctx.closePath();
      ctx.lineJoin = 'round'; ctx.lineWidth = 42; ctx.strokeStyle = '#7A0A0E'; ctx.stroke();
      ctx.lineWidth = 34; ctx.strokeStyle = '#E8141C'; ctx.stroke(); ctx.fillStyle = '#E8141C'; ctx.fill();
    });
  });
  rr(-14, -60, 28, 110, 14); ctx.fillStyle = '#FFFFFF'; ctx.fill(); circle(0, 82, 17, '#FFFFFF');
  ctx.restore();
}

export function blackout(k) {
  const val = clamp(k, 0, 1);
  if (!ctx || val <= 0) return;
  const g = ctx.createRadialGradient(W * 0.5, H * 0.45, 200 * (1 - val), W * 0.5, H * 0.5, Math.max(W, H) * 0.72 * (1 - val * 0.58));
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${Math.min(1, val * 1.4)})`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (val > 0.75) { ctx.fillStyle = `rgba(0,0,0,${(val - 0.75) * 4})`; ctx.fillRect(0, 0, W, H); }
}

/**
 * Ref 2 minimalist top stage HUD: crisp progress dots + compact telemetry tag (e.g. stage 1/5 + metric).
 */
export function stageHud(shotIdx = 0, totalShots = 5, opts = {}) {
  if (!ctx) return;
  const n = Math.max(1, Math.min(12, Math.round(fin(totalShots, 5))));
  const active = Math.max(0, Math.min(n - 1, Math.round(fin(shotIdx, 0))));
  const cx = W * 0.5, y = H > W ? 48 : 36;
  ctx.save();
  ctx.font = '800 22px Inter, sans-serif';
  const tag = cleanText(opts.tag || `STAGE ${active + 1}`);
  const metric = cleanText(opts.metric || '');
  const tw = ctx.measureText(tag).width;
  const mw = metric ? ctx.measureText(metric).width + 24 : 0;
  const dotsW = n * 24 - 8;
  const totalW = tw + 26 + dotsW + (mw ? mw + 16 : 0) + 28;

  rr(cx - totalW * 0.5, y - 22, totalW, 44, 22);
  ctx.fillStyle = 'rgba(8, 12, 20, 0.58)'; ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.stroke();

  let curX = cx - totalW * 0.5 + 18;
  ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(tag, curX, y + 1);
  curX += tw + 18;

  for (let i = 0; i < n; i++) {
    circle(curX + 8, y, i === active ? 7 : 5, i < active ? '#FF8A2B' : i === active ? '#FFD43B' : 'rgba(255,255,255,0.28)');
    curX += 24;
  }
  if (metric) {
    ctx.fillStyle = '#4FD1E8';
    ctx.fillText(metric, curX + 10, y + 1);
  }
  ctx.restore();
}

export function arrow3d(x, y, size = 145, ang = 0, opts = {}) {
  const sc = fin(opts.scale, 1), al = fin(opts.alpha, 1);
  if (!ctx || sc <= 0.01 || al <= 0.01) return;
  const col = safeColor(opts.color, '#E8141C');
  const w = size * 0.9, h = size * 1.1;
  const bob = opts.bob !== false && opts.t != null ? Math.sin(fin(opts.t) * Math.PI * 3.2) * (opts.bobPx ?? 14) : 0;
  const rad = ((fin(ang, 0)) * Math.PI) / 180;
  ctx.save(); ctx.globalAlpha *= clamp(al);
  ctx.translate(fin(x) - Math.sin(rad) * bob, fin(y) + Math.cos(rad) * bob);
  if (rad) ctx.rotate(rad);
  ctx.scale(sc, sc); ctx.translate(-w / 2, -h / 2);
  const sw = w * 0.42, hh = h * 0.48;
  const poly = (ox = 0, oy = 0) => {
    ctx.beginPath(); ctx.moveTo(w / 2 - sw / 2 + ox, oy); ctx.lineTo(w / 2 + sw / 2 + ox, oy);
    ctx.lineTo(w / 2 + sw / 2 + ox, hh + oy); ctx.lineTo(w + ox, hh + oy); ctx.lineTo(w / 2 + ox, h + oy);
    ctx.lineTo(ox, hh + oy); ctx.lineTo(w / 2 - sw / 2 + ox, hh + oy); ctx.closePath();
  };
  softShadow(0, 10, 16, 'rgba(0,0,0,0.52)', () => { poly(w * 0.06, h * 0.05); ctx.fillStyle = '#7E090E'; ctx.fill(); });
  poly(0, 0); ctx.fillStyle = col; ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.025); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.stroke();
  ctx.restore();
}

export function listX(x, y, size = 92, opts = {}) {
  const sc = fin(opts.scale, 1), al = fin(opts.alpha, 1);
  if (!ctx || sc <= 0.01 || al <= 0.01) return;
  const col = safeColor(opts.color, '#E8141C'), r = size * 0.36, sw = Math.max(8, size * 0.17);
  ctx.save(); ctx.globalAlpha *= clamp(al); ctx.translate(fin(x), fin(y)); ctx.scale(sc, sc); ctx.lineCap = 'round';
  softShadow(0, 6, 12, 'rgba(0,0,0,0.48)', () => {
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = sw * 1.42;
    ctx.beginPath(); ctx.moveTo(-r, -r); ctx.lineTo(r, r); ctx.moveTo(r, -r); ctx.lineTo(-r, r); ctx.stroke();
  });
  ctx.strokeStyle = col; ctx.lineWidth = sw;
  ctx.beginPath(); ctx.moveTo(-r, -r); ctx.lineTo(r, r); ctx.moveTo(r, -r); ctx.lineTo(-r, r); ctx.stroke();
  ctx.restore();
}

export function pin3d(x, y, size = 120, opts = {}) {
  const sc = fin(opts.scale, 1), al = fin(opts.alpha, 1);
  if (!ctx || sc <= 0.01 || al <= 0.01) return;
  const bob = opts.bob !== false && opts.t != null ? Math.sin(fin(opts.t) * Math.PI * 3.2) * (opts.bobPx ?? 12) : 0;
  const w = size * 0.75, h = size, r = w * 0.5;
  ctx.save(); ctx.globalAlpha *= clamp(al); ctx.translate(fin(x), fin(y) + bob); ctx.scale(sc, sc); ctx.translate(-w / 2, -h * 0.92);
  softShadow(0, 8, 14, 'rgba(0,0,0,0.45)', () => {
    ctx.beginPath(); ctx.moveTo(w * 0.1, r * 1.25); ctx.lineTo(w * 0.9, r * 1.25); ctx.lineTo(w / 2, h); ctx.closePath();
    ctx.fillStyle = '#8F0B10'; ctx.fill();
    circle(r, r, r, safeColor(opts.color, '#E8141C'));
  });
  circle(r, r, r * 0.4, '#FFFFFF');
  ell(w * 0.34, h * 0.2, w * 0.12, h * 0.07, 'rgba(255,255,255,0.34)', -0.45);
  ctx.restore();
}

export function label3d(text, x, y, size = 84, style = 'red3d', opts = {}) {
  const txt = style === 'question' ? '?' : cleanText(text);
  const sc = fin(opts.scale, 1), al = fin(opts.alpha, 1);
  if (!ctx || !txt || sc <= 0.01 || al <= 0.01) return;
  ctx.save(); ctx.globalAlpha *= clamp(al);
  ctx.font = `900 ${size}px Inter, sans-serif`;
  const estHalf = Math.min((W - 80) * 0.5, (ctx.measureText(txt).width * sc) * 0.5 + size * 0.25);
  const drawX = clamp(fin(x), estHalf + 24, W - estHalf - 24);
  ctx.translate(drawX, fin(y));
  if (opts.angle) ctx.rotate((fin(opts.angle) * Math.PI) / 180);
  ctx.scale(sc, sc); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  if (style === 'title') {
    const bw = Math.min(W - 80, ctx.measureText(txt).width + size * 1.25), bh = size * 1.6, rad = Math.min(18, bh * 0.24);
    softShadow(0, 10, 20, 'rgba(0,0,0,0.55)', () => { rr(-bw / 2, -bh / 2, bw, bh, rad); ctx.fillStyle = safeColor(opts.color, '#D9141C'); ctx.fill(); });
    rr(-bw / 2, -bh / 2, bw, bh, rad); ctx.lineWidth = Math.max(3, size * 0.065); ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
    ctx.fillStyle = '#FFFFFF'; ctx.fillText(txt, 0, size * 0.04, bw - size * 0.4);
    ctx.restore(); return;
  }
  if (style === 'neon') {
    const col = safeColor(opts.color, '#FF2E3B');
    glow(col, Math.max(16, size * 0.28), () => { ctx.lineWidth = Math.max(4, size * 0.14); ctx.strokeStyle = col; ctx.strokeText(txt, 0, 0); });
    ctx.fillStyle = '#FFEBEB'; ctx.fillText(txt, 0, 0); ctx.restore(); return;
  }
  const isWhite = style === 'white3d';
  const fillCol = safeColor(opts.color, isWhite ? '#FFFFFF' : '#E8141C');
  const extCol = isWhite ? '#282C36' : '#730A0E';
  const sw = Math.max(3, Math.round(size * 0.12));
  softShadow(0, 10, 18, 'rgba(0,0,0,0.52)', () => {
    for (let k = Math.max(4, Math.round(size * 0.08)); k >= 1; k--) {
      ctx.lineWidth = sw; ctx.strokeStyle = extCol; ctx.strokeText(txt, 0, k); ctx.fillStyle = extCol; ctx.fillText(txt, 0, k);
    }
  });
  ctx.lineWidth = sw; ctx.strokeStyle = isWhite ? '#1E222B' : '#FFFFFF'; ctx.strokeText(txt, 0, 0);
  ctx.fillStyle = fillCol; ctx.fillText(txt, 0, 0); ctx.restore();
}

export function circleInset(name, x, y, d = 220, opts = {}) {
  const sc = fin(opts.scale, 1), al = fin(opts.alpha, 1);
  if (!ctx || sc <= 0.01 || al <= 0.01) return;
  const raw = String(name || '').toLowerCase(), norm = raw.replace(/[^a-z0-9]/g, '');
  const img = SPRITES[raw] || SPRITES[norm];
  const r = d * 0.5;
  ctx.save(); ctx.globalAlpha *= clamp(al); ctx.translate(fin(x), fin(y)); ctx.scale(sc, sc);
  softShadow(0, 10, 18, 'rgba(0,0,0,0.5)', () => circle(0, 0, r + 6, '#FFFFFF'));
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.clip();
  ctx.fillStyle = '#0F1A2B'; ctx.fillRect(-r, -r, d, d);
  if (img && (img.naturalWidth || img.width)) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, k = Math.max(d / iw, d / ih);
    ctx.drawImage(img, (-iw * k) / 2, (-ih * k) / 2, iw * k, ih * k);
  } else {
    glow('#4FD1E8', 18, () => circle(0, 0, r * 0.45, '#4FD1E8'));
  }
  ctx.restore();
}

export function mediaCard(name, x, y, w = 540, h = 340, opts = {}) {
  const sc = fin(opts.scale, 1), al = fin(opts.alpha, 1);
  if (!ctx || sc <= 0.01 || al <= 0.01) return;
  const raw = String(name || '').toLowerCase(), norm = raw.replace(/[^a-z0-9]/g, '');
  const img = SPRITES[raw] || SPRITES[norm];
  ctx.save(); ctx.globalAlpha *= clamp(al); ctx.translate(fin(x), fin(y)); ctx.scale(sc, sc);
  softShadow(0, 14, 28, 'rgba(0,0,0,0.48)', () => { rr(-w / 2, -h / 2, w, h, 20); ctx.fillStyle = '#0D1726'; ctx.fill(); });
  ctx.save(); rr(-w / 2 + 4, -h / 2 + 4, w - 8, h - 8, 16); ctx.clip();
  if (img && (img.naturalWidth || img.width)) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, k = Math.max(w / iw, h / ih);
    ctx.drawImage(img, (-iw * k) / 2, (-ih * k) / 2, iw * k, ih * k);
  }
  ctx.restore();
  rr(-w / 2, -h / 2, w, h, 20); ctx.lineWidth = 5; ctx.strokeStyle = safeColor(opts.borderCol, '#4FD1E8'); ctx.stroke();
  ctx.restore();
}

export function handleBadge(text = '@thetonylab', x = 34, y = 46, alpha = 0.85) {
  const lbl = cleanText(text);
  if (!ctx || !lbl || alpha <= 0) return;
  ctx.save(); ctx.globalAlpha *= clamp(alpha);
  ctx.font = '800 22px Inter, sans-serif';
  const tw = ctx.measureText(lbl).width;
  rr(x, y - 18, tw + 52, 36, 10); ctx.fillStyle = 'rgba(10, 16, 28, 0.5)'; ctx.fill();
  rr(x + 8, y - 10, 28, 20, 5); ctx.fillStyle = '#E8141C'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + 18, y - 6); ctx.lineTo(x + 18, y + 6); ctx.lineTo(x + 28, y); ctx.closePath();
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(lbl, x + 44, y + 1);
  ctx.restore();
}

/** Project a 3D world position `[x, y, z]` to screen space and draw a crisp Zack D.-style leader callout clamped inside SAFE margins. */
export function callout3d(cam, worldPos, text, opts = {}) {
  const o = opts || {};
  const lbl = cleanText(text);
  if (!ctx || !cam || !lbl || !worldPos) return;
  const sc = fin(o.scale, 1), al = fin(o.alpha, 1);
  if (sc <= 0.01 || al <= 0.01) return;
  const v = Array.isArray(worldPos)
    ? { x: fin(worldPos[0]), y: fin(worldPos[1]), z: fin(worldPos[2]) }
    : { x: fin(worldPos.x), y: fin(worldPos.y), z: fin(worldPos.z) };
  // Manual view-projection using cam.matrixWorldInverse & cam.projectionMatrix (zero Three.js import needed)
  const e = cam.matrixWorldInverse?.elements;
  const p = cam.projectionMatrix?.elements;
  if (!e || !p) return;
  const vx = e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12];
  const vy = e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13];
  const vz = e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14];
  const vw = e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15];
  const cx = p[0] * vx + p[4] * vy + p[8] * vz + p[12] * vw;
  const cy = p[1] * vx + p[5] * vy + p[9] * vz + p[13] * vw;
  const cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15] * vw;
  if (cw <= 0.05) return;
  const sx = clamp(((cx / cw) * 0.5 + 0.5) * W, 54, W - 54);
  const maxSafeY = IS_WIDE ? 770 : 1160;
  const sy = clamp((-(cy / cw) * 0.5 + 0.5) * H, 130, maxSafeY);
  const col = safeColor(o.color, '#4FD1E8');
  const ox = o.ox != null ? fin(o.ox) : (sx > W * 0.54 ? -150 : 150);
  const oy = o.oy != null ? fin(o.oy) : (sy < 320 ? 90 : -95);
  const sz = clamp(fin(o.size, IS_WIDE ? 30 : 35), 22, 48);
  const styleMode = o.style || (o.bg ? 'pill' : 'bare');
  ctx.save(); ctx.globalAlpha *= clamp(al);
  ctx.font = `900 ${sz}px Inter, sans-serif`;
  const textW = Math.min(W * 0.44, ctx.measureText(lbl).width);
  const bw = textW + sz * 0.9;
  const bh = sz * 1.48;
  const tx = clamp(sx + ox, bw * 0.5 + 32, W - bw * 0.5 - 32);
  const ty = clamp(sy + oy, 118 + bh * 0.5, maxSafeY - bh * 0.5);
  ctx.strokeStyle = col; ctx.lineWidth = 3.0; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(sx, sy);
  if (styleMode === 'bare') {
    const dir = tx >= sx ? 1 : -1;
    const textEdgeX = tx - dir * (textW * 0.5 + 14);
    const hasHorizRoom = (dir > 0 && textEdgeX > sx + 26) || (dir < 0 && textEdgeX < sx - 26);
    if (hasHorizRoom) {
      const midX = (sx + textEdgeX) * 0.5;
      ctx.lineTo(midX, ty);
      ctx.lineTo(textEdgeX, ty);
    } else {
      const stemY = ty + (ty < sy ? bh * 0.42 : -bh * 0.42);
      ctx.lineTo(tx, stemY);
    }
    ctx.stroke();
    circle(sx, sy, 7.5, '#FFFFFF'); circle(sx, sy, 4.5, col);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = clamp(sz * 0.17, 5, 9);
    ctx.strokeStyle = 'rgba(10, 14, 22, 0.94)';
    softShadow(0, 4, 10, 'rgba(0,0,0,0.6)', () => {
      ctx.strokeText(lbl, tx, ty, W * 0.44);
    });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(lbl, tx, ty, W * 0.44);
  } else {
    ctx.lineTo((sx + tx) * 0.5, ty);
    ctx.lineTo(tx, ty); ctx.stroke();
    circle(sx, sy, 6.5, '#FFFFFF'); circle(sx, sy, 4, col);
    softShadow(0, 5, 12, 'rgba(0,0,0,0.48)', () => {
      rr(tx - bw * 0.5, ty - bh * 0.5, bw, bh, bh * 0.46);
      ctx.fillStyle = safeColor(o.bg, 'rgba(10, 16, 28, 0.78)'); ctx.fill();
    });
    rr(tx - bw * 0.5, ty - bh * 0.5, bw, bh, bh * 0.46);
    ctx.lineWidth = 1.8; ctx.strokeStyle = col; ctx.stroke();
    ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(lbl, tx, ty + 1, bw - sz * 0.45);
  }
  ctx.restore();
}
