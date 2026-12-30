// Inside Out engine: the COMPONENT ZOO. Every reusable thing on screen lives here.
// All functions draw immediately with the shared ctx, in 1080x1920 canvas pixels unless a scale is given.
import { ctx, C, W, H, IS_WIDE, SAFE, TAU, fin, safeColor, safePaint, lerp, clamp, seg, eob, rnd, rr, circle, ell, line, fillAll, spring, springPop, squash, shadowPill, glow, emitParticles, particleField, additiveGlow, linGrad, radGrad, softShadow, cleanText } from './lib.js';
import { isSpeakingAt, mouthShapeAt } from './timing.js';
import { drawAsset, ASSET_NAMES } from './svg_bank.js';
export { drawAsset as asset, ASSET_NAMES, SAFE, IS_WIDE, spring, springPop, squash, shadowPill, glow, emitParticles, particleField, additiveGlow };

function isDrawableImg(img) {
  if (!img) return false;
  if (typeof img.complete === 'boolean' && !img.complete) return false;
  const iw = img.naturalWidth ?? img.width ?? 0;
  const ih = img.naturalHeight ?? img.height ?? 0;
  return iw > 0 && ih > 0;
}
function safeArmPose(p, fallback) {
  const fb = fallback || ARM.down;
  if (typeof p === 'string') return ARM[p] || fb;
  if (p && typeof p === 'object' && Array.isArray(p.e) && p.e.length >= 2 && Array.isArray(p.h) && p.h.length >= 2) {
    return {
      ...p,
      e: [fin(p.e[0], fb.e[0]), fin(p.e[1], fb.e[1])],
      h: [fin(p.h[0], fb.h[0]), fin(p.h[1], fb.h[1])],
    };
  }
  return fb;
}

// ═════════════════════════ CLOSED-FORM SPRINGS & 2D FABRIK IK ═════════════════════════
/**
 * Closed-form damped harmonic step response (pure function of progress p in 0..1+, seek-safe).
 * Maps p=0 -> 0, p=1 -> ~1 with controllable overshoot/settle.
 */
export function springEase(p, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const stiffness = fin(cfg.stiffness, 190), damping = fin(cfg.damping, 16), mass = fin(cfg.mass, 1);
  const t = Math.max(0, fin(p, 0));
  if (t === 0) return 0;
  const k = Math.max(1e-4, stiffness), m = Math.max(1e-4, mass), d = Math.max(0, damping);
  const w0 = Math.sqrt(k / m);
  const zeta = d / (2 * Math.sqrt(k * m));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  }
  if (zeta === 1) {
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  }
  const s = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - s), r2 = -w0 * (zeta + s);
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
}

/**
 * Deterministic 2D FABRIK inverse kinematics solver.
 * @param {number[]} lengths - bone segment lengths
 * @param {[number, number]} origin - root joint [x, y]
 * @param {[number, number]} target - desired end-effector [x, y]
 * @param {number} iters - relaxation iterations
 * @returns {Array<[number, number]>} joint positions [root, ..., end]
 */
export function fabrik(lengths, origin, target, iters = 10) {
  const lens = Array.isArray(lengths) && lengths.length
    ? lengths.slice(0, 16).map((l) => Math.max(1e-3, fin(l, 50)))
    : [100, 100];
  const ox = fin(origin?.[0], 0), oy = fin(origin?.[1], 0);
  const tx = fin(target?.[0], ox), ty = fin(target?.[1], oy);
  const n = lens.length;
  const maxIters = Math.min(64, Math.max(1, Math.floor(fin(iters, 10))));
  const pts = [[ox, oy]];
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += lens[i];
    pts.push([ox + total, oy]);
  }
  const dxT = tx - ox, dyT = ty - oy;
  const dist = Math.hypot(dxT, dyT);
  if (dist >= total - 1e-4) {
    const inv = dist > 1e-6 ? 1 / dist : 0;
    const ux = dist > 1e-6 ? dxT * inv : 1, uy = dist > 1e-6 ? dyT * inv : 0;
    let acc = 0;
    for (let i = 1; i <= n; i++) {
      acc += lens[i - 1];
      pts[i] = [ox + ux * acc, oy + uy * acc];
    }
    return pts;
  }
  for (let it = 0; it < maxIters; it++) {
    // Backward reaching
    pts[n] = [tx, ty];
    for (let i = n - 1; i >= 0; i--) {
      const dx = pts[i][0] - pts[i + 1][0], dy = pts[i][1] - pts[i + 1][1];
      const d = Math.hypot(dx, dy) || 1e-6;
      const r = lens[i] / d;
      pts[i] = [pts[i + 1][0] + dx * r, pts[i + 1][1] + dy * r];
    }
    // Forward reaching
    pts[0] = [ox, oy];
    for (let i = 0; i < n; i++) {
      const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1];
      const d = Math.hypot(dx, dy) || 1e-6;
      const r = lens[i] / d;
      pts[i + 1] = [pts[i][0] + dx * r, pts[i][1] + dy * r];
    }
    if (Math.hypot(pts[n][0] - tx, pts[n][1] - ty) < 0.5) break;
  }
  return pts;
}

/**
 * Solve a natural 2-bone arm pose in Tony's local coords (side: 1 right, -1 left)
 * returning { e: [ex, ey], h: [hx, hy], open } suitable for K.man / arm().
 */
export function ikArmPose(targetLocal, side = 1, upperLen = 112, lowerLen = 118, open = true) {
  const sd = fin(side, 1) < 0 ? -1 : 1;
  const tx = fin(targetLocal?.[0], 0) * sd;
  const ty = fin(targetLocal?.[1], 0);
  const origin = [126, -166];
  const joints = fabrik([Math.max(10, fin(upperLen, 112)), Math.max(10, fin(lowerLen, 118))], origin, [tx, ty], 12);
  let ex = joints[1][0], ey = joints[1][1];
  // Bias elbow gently outward for natural comic silhouette
  if (ex < origin[0] - 10 && ty > origin[1] - 90) {
    const mx = (origin[0] + joints[2][0]) * 0.5, my = (origin[1] + joints[2][1]) * 0.5;
    ex = mx + (mx - ex);
    ey = my + (my - ey) * 0.35;
  }
  return { e: [ex, ey], h: [joints[2][0], joints[2][1]], open: !!open };
}

/**
 * Declarative seek-safe acting clips (returns K.man partial props for time t).
 * Clips: 'idle' | 'wave' | 'point_bounce' | 'shrug_loop' | 'think' | 'celebrate' | 'present_sweep' | 'walk_bob'
 */
export function mocapPose(clipName, t = 0, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const tt = fin(t, 0) * fin(cfg.speed, 1);
  const w = Math.sin(tt * Math.PI * 2);
  const w2 = Math.cos(tt * Math.PI * 2);
  switch (String(clipName || 'idle').toLowerCase()) {
    case 'wave':
      return {
        arm: { e: [232 + 6 * w, -104 - 8 * Math.abs(w)], h: [268 + 38 * w, -292 + 16 * Math.abs(w)], open: true },
        armL: ARM.down,
        headTilt: 0.05 * w,
        lean: 0.02 * w,
      };
    case 'point_bounce':
      return {
        arm: { e: [228, -82 - 10 * Math.abs(w)], h: [204 + 12 * w2, -290 - 22 * Math.abs(w)] },
        finger: -0.15 + 0.14 * w,
        headTilt: -0.04 + 0.03 * w,
      };
    case 'shrug_loop': {
      const k = 0.5 + 0.5 * Math.sin(tt * 3.1);
      return {
        arm: armPose(ARM.down, ARM.shrug, 0.55 + 0.45 * k),
        armL: armPose(ARM.down, ARM.shrug, 0.55 + 0.45 * k),
        headTilt: 0.06 * Math.sin(tt * 1.55),
        brow: 0.55 + 0.35 * k,
      };
    }
    case 'think':
      return {
        arm: { e: [196 + 3 * w, -34], h: [34 + 4 * w, -228 + 3 * w2] },
        armL: ARM.crossed,
        headTilt: 0.08 + 0.03 * Math.sin(tt * 1.4),
        eyes: 'squint',
      };
    case 'celebrate':
      return {
        arm: { e: [222, -118 - 18 * Math.abs(w)], h: [252 + 20 * w, -330 - 30 * Math.abs(w)], open: true },
        armL: { e: [222, -118 - 18 * Math.abs(w2)], h: [252 + 20 * w2, -330 - 30 * Math.abs(w2)], open: true },
        lean: 0.035 * w,
        mouth: 'grin',
        eyes: 'wide',
      };
    case 'present_sweep': {
      const k = 0.5 + 0.5 * Math.sin(tt * 2.1);
      return {
        arm: armPose(ARM.hip, ARM.present, 0.45 + 0.55 * k),
        armL: ARM.down,
        lean: 0.025 * k,
        headTilt: -0.04 * k,
      };
    }
    case 'walk_bob':
      return {
        arm: { e: [176 + 34 * w, -12], h: [188 + 64 * w, 118 - 26 * Math.abs(w)] },
        armL: { e: [176 - 34 * w, -12], h: [188 - 64 * w, 118 - 26 * Math.abs(w)] },
        lean: 0.04 + 0.02 * Math.sin(tt * 4 * Math.PI),
        headTilt: 0.025 * w2,
      };
    default:
      return {
        arm: { e: [164 + 3 * w, 8], h: [168 + 4 * w, 158 + 3 * w2] },
        armL: ARM.down,
        headTilt: 0.02 * Math.sin(tt * 1.1),
      };
  }
}

// ═════════════════════════ OPEN-ARCHIVE MEDIA CARD ENGINE ═════════════════════════
const MEDIA_CREDITS = {};
export function registerMedia(map = {}, credits = {}) {
  registerSprites(map);
  if (!credits || typeof credits !== 'object') return;
  for (const [k, cr] of Object.entries(credits)) {
    const norm = String(k).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (norm && cr) MEDIA_CREDITS[norm] = String(cr);
  }
}
/**
 * Draw a framed real-archive photograph/diagram card (NASA/NOAA/Wikimedia) with
 * subtle Ken Burns motion, cel-shaded border, rim glow, and optional source pill.
 */
export function mediaCard(name, x, y, w = 640, h = 420, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const raw = String(name || '').toLowerCase();
  const norm = raw.replace(/[^a-z0-9]/g, '');
  const img = SPRITES[raw] || SPRITES[norm];
  const drawable = isDrawableImg(img);
  const t = fin(cfg.t, 0);
  const fw = Math.max(16, fin(w, 640));
  const fh = Math.max(16, fin(h, 420));
  const radius = Math.max(0, fin(cfg.radius, 22));
  const borderCol = cfg.borderCol === 'gold' ? C.yellow : cfg.borderCol === 'red' ? C.red : safeColor(cfg.borderCol, C.cyan);
  const label = cfg.label || '';
  const credit = cfg.credit || MEDIA_CREDITS[raw] || MEDIA_CREDITS[norm] || '';
  const sc = clamp(fin(cfg.scale, 1), 0, 8);
  if (sc <= 0.001) return false;

  ctx.save();
  ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  if (sc !== 1) ctx.scale(sc, sc);
  const rot = fin(cfg.rot, 0);
  if (rot) ctx.rotate(rot);
  if (cfg.alpha != null) ctx.globalAlpha = clamp(fin(cfg.alpha, 1));

  // Drop shadow & frame halo
  softShadow(0, 14, 28, 'rgba(0,0,0,0.45)', () => {
    rr(-fw / 2, -fh / 2, fw, fh, radius);
    ctx.fillStyle = '#0D1726';
    ctx.fill();
  });

  // Clipped cover-fit image with slow Ken Burns drift
  ctx.save();
  rr(-fw / 2 + 4, -fh / 2 + 4, Math.max(8, fw - 8), Math.max(8, fh - 8), Math.max(4, radius - 4));
  ctx.clip();
  let drewImg = false;
  if (drawable) {
    const iw = img.naturalWidth || img.width || fw;
    const ih = img.naturalHeight || img.height || fh;
    const kb = cfg.kenBurns === false ? 1 : (1.03 + 0.04 * (0.5 + 0.5 * Math.sin(t * 0.65)));
    const baseSc = Math.max(fw / iw, fh / ih) * kb;
    const dw = iw * baseSc, dh = ih * baseSc;
    const px = cfg.kenBurns === false ? 0 : Math.sin(t * 0.45) * (dw - fw) * 0.25;
    const py = cfg.kenBurns === false ? 0 : Math.cos(t * 0.35) * (dh - fh) * 0.25;
    try { ctx.drawImage(img, -dw / 2 + px, -dh / 2 + py, dw, dh); drewImg = true; } catch {}
  }
  if (!drewImg) {
    // Graceful fallback to vector asset inside dark studio frame
    ctx.fillStyle = '#13243B';
    ctx.fillRect(-fw / 2, -fh / 2, fw, fh);
    drawAsset(name, 0, 0, Math.min(fw, fh) / 360, 0, { t });
  }
  if (credit) {
    ctx.fillStyle = 'rgba(8,14,24,0.72)';
    ctx.fillRect(-fw / 2, fh / 2 - 34, fw, 34);
    ctx.font = '700 18px Inter, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(cleanText(credit).slice(0, 44), fw / 2 - 14, fh / 2 - 17);
  }
  ctx.restore();

  glow(borderCol, 14, () => {
    rr(-fw / 2, -fh / 2, fw, fh, radius);
    ctx.lineWidth = 6; ctx.strokeStyle = borderCol; ctx.stroke();
  });
  if (label) {
    pill(cleanText(label).toUpperCase(), 0, -fh / 2 - 6, 30, C.ink, C.yellow, 0.92);
  }
  ctx.restore();
  return drewImg;
}

// ═════════════════════════ STUDIO RASTER SPRITE ENGINE ═════════════════════════
const SPRITES = {};
export function registerSprites(map = {}, aliases = {}) {
  if (map && typeof map === 'object') {
    for (const [k, img] of Object.entries(map)) {
      const norm = String(k).toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (norm && img) SPRITES[norm] = img;
    }
  }
  if (aliases && typeof aliases === 'object') {
    for (const [alias, target] of Object.entries(aliases)) {
      const aNorm = String(alias).toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const tNorm = String(target).toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (aNorm && tNorm && SPRITES[tNorm]) SPRITES[aNorm] = SPRITES[tNorm];
    }
  }
}
export function hasSprite(name) {
  const raw = String(name || '').toLowerCase();
  return isDrawableImg(SPRITES[raw] || SPRITES[raw.replace(/[^a-z0-9]/g, '')]);
}
/**
 * Draw a preloaded PNG/SVG studio sprite (from assets/props/ or data/props/) centered at (x, y).
 * Falls back cleanly to drawAsset(name) if no raster file exists so shots never break.
 */
export function sprite(name, x, y, maxSize = 380, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const raw = String(name || '').toLowerCase();
  const norm = raw.replace(/[^a-z0-9]/g, '');
  const img = SPRITES[raw] || SPRITES[norm];
  const fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy);
  const mSz = Math.max(1, fin(maxSize, 380));
  const t = fin(cfg.t, 0);
  const bobAmt = cfg.bob === true ? 10 : fin(cfg.bob, 0);
  const bob = cfg.bob ? Math.sin(t * 2.4) * bobAmt : 0;
  const rot = fin(cfg.rot, 0);
  if (!isDrawableImg(img)) {
    const fallback = String(cfg.fallback || name || '').trim();
    if (typeof window !== 'undefined' && window.OP && fallback && !ASSET_NAMES.some((n) => n.toLowerCase() === fallback.toLowerCase())) {
      window.OP._missingSprites = window.OP._missingSprites || [];
      if (!window.OP._missingSprites.includes(name)) window.OP._missingSprites.push(name);
    }
    return drawAsset(fallback, fx, fy + bob, mSz / 300, rot, cfg);
  }
  const iw = img.naturalWidth || img.width || mSz;
  const ih = img.naturalHeight || img.height || mSz;
  const sc = mSz / Math.max(iw, ih, 1);
  const dw = iw * sc, dh = ih * sc;
  ctx.save();
  try {
    if (cfg.alpha != null) ctx.globalAlpha = clamp(fin(cfg.alpha, 1));
    if (cfg.shadow !== false) shadowPill(fx, fy + bob + dh * 0.46, dw * 0.34, Math.max(12, dh * 0.06), 0.25);
    ctx.translate(fx, fy + bob);
    if (rot) ctx.rotate(rot);
    if (cfg.flipX) ctx.scale(-1, 1);
    if (cfg.rim) {
      const rCol = cfg.rim === 'cyan' ? C.cyan : cfg.rim === 'gold' ? C.yellow : cfg.rim === 'red' ? C.red : safeColor(cfg.rim, C.cyan);
      ctx.shadowColor = rCol; ctx.shadowBlur = 24;
    }
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    return true;
  } catch {
    return drawAsset(String(cfg.fallback || name || ''), fx, fy + bob, mSz / 300, rot, cfg);
  } finally {
    ctx.restore();
  }
}
/** Draw a full-bleed background plate sprite if preloaded; returns true if drawn. */
export function backdropImg(name, alpha = 1) {
  const raw = String(name || '').toLowerCase();
  const img = SPRITES[raw] || SPRITES[raw.replace(/[^a-z0-9]/g, '')];
  if (!isDrawableImg(img)) return false;
  const iw = img.naturalWidth || img.width || W;
  const ih = img.naturalHeight || img.height || H;
  const sc = Math.max((W + 120) / iw, (H + 120) / ih);
  ctx.save();
  try {
    ctx.globalAlpha = clamp(fin(alpha, 1));
    ctx.drawImage(img, W / 2 - (iw * sc) / 2, H / 2 - (ih * sc) / 2, iw * sc, ih * sc);
    return true;
  } catch {
    return false;
  } finally {
    ctx.restore();
  }
}

// ═════════════════════════ PROPS ═════════════════════════
/** a piece of gum (pill shape). s = scale (1 = 80x52 px) */
export function gum(x, y, s = 1, rot = 0, sx = 1, sy = 1) {
  const fs = fin(s, 1);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, 0), fin(y, 0)); ctx.rotate(fin(rot, 0)); ctx.scale(fs * fin(sx, 1), fs * fin(sy, 1));
  rr(-40, -26, 80, 52, 24); ctx.fillStyle = C.gum; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.gumEdge; ctx.stroke();
  ell(-14, -11, 14, 6, C.white, -0.3);
  circle(14, 8, 4, '#E2DCD0'); circle(24, -4, 3, '#E2DCD0'); circle(-4, 10, 3, '#E2DCD0');
  ctx.restore();
}

/** the J-shaped stomach (flat, pink, highlight). s = scale; pulse 0..1 swells it */
function stomachPath() {
  ctx.beginPath(); ctx.moveTo(-30, -110);
  ctx.bezierCurveTo(-30, -40, -120, -20, -100, 50);
  ctx.bezierCurveTo(-80, 120, 40, 120, 90, 60);
  ctx.bezierCurveTo(120, 25, 110, -10, 95, -20);
}
export function stomach(x, y, s = 1, pulse = 0) {
  const fs = fin(s, 1), fp = clamp(fin(pulse, 0), -0.5, 2);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, 0), fin(y, 0)); ctx.scale(fs, fs); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  stomachPath(); ctx.strokeStyle = C.pinkDark; ctx.lineWidth = Math.max(4, 94 + fp * 14); ctx.stroke();
  stomachPath(); ctx.strokeStyle = C.pink; ctx.lineWidth = Math.max(4, 80 + fp * 14); ctx.stroke();
  ctx.save(); ctx.translate(-9, -9); stomachPath(); ctx.strokeStyle = C.pinkLight; ctx.globalAlpha = 0.78; ctx.lineWidth = 22; ctx.stroke(); ctx.restore();
  ctx.save(); ctx.translate(-14, -14); ctx.beginPath(); ctx.moveTo(-26, -72); ctx.quadraticCurveTo(-50, -18, -88, 12);
  ctx.strokeStyle = 'rgba(255,255,255,0.42)'; ctx.lineWidth = 10; ctx.stroke(); ctx.restore();
  ctx.restore();
}
/** the stomach's top opening in local units (where the esophagus joins), for a stomach drawn at (x, y, s) */
export const stomachTop = (x, y, s = 1) => [fin(x, 0) - 30 * fin(s, 1), fin(y, 0) - 110 * fin(s, 1)];

/** flat heart icon. beat 0..1 scales it up */
export function heart(x, y, s = 1, beat = 0) {
  const fs = fin(s, 1), fb = clamp(fin(beat, 0), -0.5, 2);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, 0), fin(y, 0)); ctx.scale(fs * (1 + fb * 0.12), fs * (1 + fb * 0.12));
  const p = () => { ctx.beginPath(); ctx.moveTo(0, 70); ctx.bezierCurveTo(-150, -20, -90, -130, 0, -60); ctx.bezierCurveTo(90, -130, 150, -20, 0, 70); };
  p(); ctx.fillStyle = C.pinkDark; ctx.fill(); ctx.save(); ctx.translate(-6, -6); ctx.scale(0.92, 0.92); p(); ctx.fillStyle = C.red; ctx.fill(); ctx.restore();
  ell(-48, -52, 22, 12, C.pinkLight, -0.6);
  ctx.restore();
}

/** stopwatch. ang = hand angle in radians */
export function stopwatch(x, y, s = 1, ang = 0) {
  const fs = fin(s, 1);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, 0), fin(y, 0)); ctx.scale(fs, fs);
  rr(-40, -330, 80, 60, 14); ctx.fillStyle = C.watch; ctx.fill();
  ctx.save(); ctx.rotate(0.75); rr(-22, -300, 44, 46, 10); ctx.fill(); ctx.restore();
  circle(0, 0, 280, C.watch); circle(0, 0, 240, C.white);
  for (let i = 0; i < 12; i++) { ctx.save(); ctx.rotate(i * Math.PI / 6); rr(-6, -226, 12, i % 3 === 0 ? 44 : 26, 6); ctx.fillStyle = C.watch; ctx.fill(); ctx.restore(); }
  ctx.save(); ctx.rotate(fin(ang, 0)); rr(-9, -200, 18, 220, 9); ctx.fillStyle = C.red; ctx.fill(); ctx.restore();
  circle(0, 0, 24, C.watch);
  ctx.restore();
}

/** tear-off calendar card: big number + word under it. Card is 600x680 at s = 1 */
export function calendar(x, y, s = 1, big = '', small = '', rot = 0) {
  const fs = fin(s, 1);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, 0), fin(y, 0)); ctx.rotate(fin(rot, 0)); ctx.scale(fs, fs);
  rr(-300, -340, 600, 680, 46); ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.stroke();
  rr(-300, -340, 600, 170, [46, 46, 0, 0]); ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 10; ctx.stroke();
  for (const bx of [-150, 150]) { rr(bx - 18, -390, 36, 100, 18); ctx.fillStyle = C.ink; ctx.fill(); }
  ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.font = '900 330px Inter'; ctx.fillText(cleanText(big ?? ''), 0, 170);
  ctx.font = '900 92px Inter'; ctx.letterSpacing = '4px'; ctx.fillText(cleanText(small ?? ''), 0, 285); ctx.letterSpacing = '0px';
  ctx.restore();
}

// ═════════════════════════ GRAPHICS ═════════════════════════
/** dark rounded label ("GUM BASE"). sc animates the pop */
export function pill(text, x, y, size = 50, bg = C.ink, fg = C.white, sc = 1) {
  const lbl = cleanText(text);
  const fsc = clamp(fin(sc, 1), 0, 4);
  if (!lbl || fsc <= 0) return;
  let sz = clamp(fin(size, 50), 38, 64);
  ctx.save();
  ctx.font = `900 ${sz}px Inter`; ctx.letterSpacing = '2px';
  let tw = ctx.measureText(lbl).width + sz * 1.1;
  if (tw > W - 120) {
    sz = Math.max(30, Math.floor(sz * ((W - 120) / tw)));
    ctx.font = `900 ${sz}px Inter`;
    tw = ctx.measureText(lbl).width + sz * 1.1;
  }
  const h = sz * 1.6;
  const minX = 60 + (tw * fsc) / 2, maxX = W - 60 - (tw * fsc) / 2;
  const cx = minX <= maxX ? clamp(fin(x, SAFE.cx), minX, maxX) : W / 2;
  const cy = clamp(fin(y, SAFE.pillY), 76, H - 76);
  ctx.translate(cx, cy); ctx.scale(fsc, fsc);
  rr(-tw / 2, -h / 2, tw, h, h / 2); ctx.fillStyle = safePaint(bg, C.ink); ctx.fill();
  ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.stroke();
  ctx.fillStyle = safePaint(fg, C.white); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(lbl, 0, sz * 0.05);
  ctx.letterSpacing = '0px'; ctx.restore();
}
/** label with a pointer line down to a target point */
export function tag(text, x, y, tx, ty, size = 60, sc = 1) {
  const fsc = fin(sc, 1);
  if (fsc <= 0) return;
  const cx = clamp(fin(x, SAFE.cx), 110, W - 110), cy = clamp(fin(y, SAFE.pillY), SAFE.pillY - 30, SAFE.y1);
  ctx.save(); ctx.globalAlpha = clamp(fsc); line([[cx, cy], [fin(tx, cx), fin(ty, cy)]], C.ink, 8); ctx.restore();
  pill(text, cx, cy, size, C.ink, C.white, fsc);
}
/** the danger X (red, ink outline). a = alpha */
export function redX(x, y, s = 1, a = 1) {
  const fa = clamp(fin(a, 1));
  if (fa <= 0) return;
  const cs = Math.min(Math.max(0, fin(s, 1)), 1.05);
  if (cs <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.scale(cs, cs); ctx.globalAlpha = fa; ctx.lineCap = 'round';
  for (const [w, c] of [[96, C.ink], [72, C.red]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(-230, -230); ctx.lineTo(230, 230); ctx.moveTo(230, -230); ctx.lineTo(-230, 230); ctx.stroke(); }
  ctx.restore();
}
/** flat red arrow pointing along ang (radians). len in px */
export function arrow(x, y, len = 260, ang = 0, a = 1) {
  const fa = clamp(fin(a, 1));
  if (fa <= 0) return;
  const flen = Math.max(40, fin(len, 260));
  const neckX = Math.max(flen / 2 - 110, -flen / 2 + 20);
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.rotate(fin(ang, 0)); ctx.globalAlpha = fa;
  ctx.beginPath(); ctx.moveTo(-flen / 2, -28); ctx.lineTo(neckX, -28); ctx.lineTo(neckX, -80); ctx.lineTo(flen / 2, 0);
  ctx.lineTo(neckX, 80); ctx.lineTo(neckX, 28); ctx.lineTo(-flen / 2, 28); ctx.closePath(); ctx.fillStyle = C.red; ctx.fill();
  ctx.restore();
}
/** red warning triangle with "!" (scaled around s = 1.0 -> ~280px) */
export function warning(x, y, s = 1) {
  const sc = Math.min(5.5, fin(s, 1));
  if (sc <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.scale(sc, sc);
  glow('#FF3B30', 22, () => {
    softShadow(0, 10, 18, 'rgba(0,0,0,0.52)', () => {
      ctx.beginPath(); ctx.moveTo(0, -130); ctx.lineTo(140, 110); ctx.lineTo(-140, 110); ctx.closePath();
      ctx.lineJoin = 'round'; ctx.lineWidth = 44; ctx.strokeStyle = '#7A0A0E'; ctx.stroke();
      ctx.lineWidth = 34; ctx.strokeStyle = '#E8141C'; ctx.stroke(); ctx.fillStyle = '#E8141C'; ctx.fill();
    });
  });
  ctx.beginPath(); ctx.moveTo(0, -126); ctx.lineTo(136, 106); ctx.lineTo(-136, 106); ctx.closePath();
  ctx.lineJoin = 'round'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,0.42)'; ctx.stroke();
  rr(-14, -60, 28, 110, 14); ctx.fillStyle = C.white; ctx.fill(); circle(0, 82, 17, C.white);
  ctx.restore();
}
/** "enzyme" chomper: pink pac-man. open = mouth angle (rad), flip = face left */
export function chomper(x, y, r = 60, open = 0.35, flip = false) {
  const fr = Math.max(0, fin(r, 60));
  if (fr <= 0) return;
  const fo = clamp(fin(open, 0.35), 0, Math.PI * 0.99);
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); if (flip) ctx.scale(-1, 1);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, fr, fo, TAU - fo); ctx.closePath(); ctx.fillStyle = C.pink; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = C.pinkDark; ctx.stroke(); circle(fr * 0.15, -fr * 0.5, fr * 0.13, C.ink);
  ctx.restore();
}
/** impact burst (yellow rays) */
export function burst(x, y, s = 1, a = 1) {
  const fa = clamp(fin(a, 1)), fs = fin(s, 1);
  if (fa <= 0 || fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.globalAlpha = fa; ctx.strokeStyle = C.yellow; ctx.lineCap = 'round'; ctx.lineWidth = 12;
  for (let i = 0; i < 8; i++) { const an = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(Math.cos(an) * 30 * fs, Math.sin(an) * 30 * fs); ctx.lineTo(Math.cos(an) * 80 * fs, Math.sin(an) * 80 * fs); ctx.stroke(); }
  ctx.restore();
}
/** horizontal speed lines trailing left of (x, y) */
export function speedLines(x, y, a = 1) {
  const fa = clamp(fin(a, 1));
  if (fa <= 0) return;
  const fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy);
  ctx.save(); ctx.globalAlpha = fa; for (let i = 0; i < 5; i++) line([[fx - 80 - i * 20, fy - 60 + i * 30], [fx - 260 - i * 40, fy - 60 + i * 30]], C.ink, 10); ctx.restore();
}
/** tapered shock rays around a point (head reaction) */
export function shockLines(x, y, r = 80, a = 1) {
  const fa = clamp(fin(a, 1)), fr = Math.max(0, fin(r, 80));
  if (fa <= 0) return;
  const fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy);
  ctx.save(); ctx.globalAlpha = fa; ctx.fillStyle = C.ink;
  for (const an of [-2.65, -2.15, -Math.PI / 2, -0.98, -0.48]) {
    const ux = Math.cos(an), uy = Math.sin(an), px = -uy, py = ux;
    const x0 = fx + ux * fr, y0 = fy + uy * fr;
    const x1 = fx + ux * (fr + 56), y1 = fy + uy * (fr + 56);
    ctx.beginPath();
    ctx.moveTo(x0 + px * 2.5, y0 + py * 2.5);
    ctx.lineTo(x1 + px * 6.5, y1 + py * 6.5);
    ctx.lineTo(x1 - px * 6.5, y1 - py * 6.5);
    ctx.lineTo(x0 - px * 2.5, y0 - py * 2.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// ═════════════════════════ BACKGROUNDS ═════════════════════════
/** (A) real world: a sunlit room with window, framed landscape, plant and floor (9:16 & 16:9 responsive) */
export function room(t = 0) {
  const ft = fin(t, 0);
  fillAll(C.bg);
  const floorY = IS_WIDE ? 860 : 1560;
  const winX = W - 460, winY = IS_WIDE ? 120 : 230;
  ctx.fillStyle = C.floor; ctx.fillRect(-300, floorY, W + 600, 700);
  ctx.fillStyle = '#D7CEBB'; ctx.fillRect(-300, floorY - 16, W + 600, 18);
  rr(winX, winY, 360, 440, 22); ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#DDD5C5'; ctx.stroke();
  rr(winX + 22, winY + 22, 316, 396, 12); ctx.fillStyle = C.sky; ctx.fill();
  ell(winX + 120, winY + 130, 70, 30, C.white); ell(winX + 170, winY + 115, 50, 34, C.white);
  ctx.fillStyle = C.white; ctx.fillRect(winX + 172, winY + 22, 14, 396); ctx.fillRect(winX + 22, winY + 212, 316, 14);
  ctx.save();
  const sunG = linGrad(winX + 180, winY + 20, winX - 380, floorY, [[0, 'rgba(255, 243, 196, 0.36)'], [1, 'rgba(255, 243, 196, 0.0)']]);
  ctx.fillStyle = sunG;
  ctx.beginPath(); ctx.moveTo(winX + 22, winY + 22); ctx.lineTo(winX + 338, winY + 22); ctx.lineTo(winX - 120, floorY); ctx.lineTo(winX - 540, floorY); ctx.closePath(); ctx.fill();
  for (let i = 0; i < 12; i++) {
    const mx = 160 + rnd(i * 7 + 1) * (W - 320) + Math.sin(ft * 0.9 + i) * 18;
    const span = Math.max(1, floorY - 300);
    const my = 220 + (((rnd(i * 11 + 3) * span + ft * 18) % span) + span) % span;
    ctx.globalAlpha = 0.35 + 0.25 * Math.sin(ft * 2 + i);
    circle(mx, my, 3 + rnd(i) * 3.5, '#FFF8D6');
  }
  ctx.restore();
  rr(110, IS_WIDE ? 150 : 330, 200, 150, 10); ctx.fillStyle = C.ink; ctx.fill();
  const picY = IS_WIDE ? 164 : 344;
  rr(124, picY, 172, 122, 4); ctx.fillStyle = '#F7D88A'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(124, picY + 122); ctx.lineTo(190, picY + 46); ctx.lineTo(240, picY + 96); ctx.lineTo(270, picY + 66); ctx.lineTo(296, picY + 122); ctx.fillStyle = '#E0956B'; ctx.fill();
  const sway = Math.sin(ft * 1.4) * 0.04;
  const py = floorY - 360;
  for (const [x, y, r] of [[130, py - 30, -0.5], [170, py - 60, 0], [210, py - 30, 0.5], [150, py - 90, -0.2], [195, py - 95, 0.25]]) ell(x, y, 26, 62, C.leaf, r + sway);
  rr(110, py, 120, 130, 14); ctx.fillStyle = C.pot; ctx.fill();
}
/** (B) x-ray: navy film with cyan grid, vignette, telemetry brackets & dual scan beam */
export function xray(t = 0, opts = {}) {
  const ft = fin(t, 0);
  const cfg = opts && typeof opts === 'object' ? opts : {};
  fillAll(C.navy);
  const vg = radGrad(W / 2, H / 2, 180, W / 2, H / 2, Math.max(W, H) * 0.65, [[0, 'rgba(18, 52, 82, 0.45)'], [1, 'rgba(5, 10, 18, 0.72)']]);
  ctx.fillStyle = vg; ctx.fillRect(-300, -300, W + 600, H + 600);
  ctx.strokeStyle = C.cyan; ctx.globalAlpha = 0.08; ctx.lineWidth = 2;
  for (let x = 0; x <= W; x += 90) { ctx.beginPath(); ctx.moveTo(x, -300); ctx.lineTo(x, H + 300); ctx.stroke(); }
  for (let y = 0; y <= H; y += 90) { ctx.beginPath(); ctx.moveTo(-300, y); ctx.lineTo(W + 300, y); ctx.stroke(); }
  if (cfg.hud !== false) {
    ctx.globalAlpha = 0.45; ctx.strokeStyle = C.cyan; ctx.lineWidth = 4;
    for (const [bx, by, sx, sy] of [[42, 90, 1, 1], [W - 42, 90, -1, 1], [42, H - 90, 1, -1], [W - 42, H - 90, -1, -1]]) {
      ctx.beginPath(); ctx.moveTo(bx, by + sy * 34); ctx.lineTo(bx, by); ctx.lineTo(bx + sx * 34, by); ctx.stroke();
    }
    ctx.font = '800 18px Inter'; ctx.fillStyle = C.cyan; ctx.textAlign = 'right'; ctx.fillText('SCAN // LIVE', W - 64, 118);
  }
  const sy = (((ft * 700) % (H + 400)) + (H + 400)) % (H + 400) - 200;
  ctx.globalAlpha = 0.12; ctx.fillStyle = C.cyan; ctx.fillRect(-300, sy, W + 600, 76);
  ctx.globalAlpha = 0.32; ctx.fillRect(-300, sy + 70, W + 600, 6); ctx.globalAlpha = 1;
}
/** (C) inside the stomach: wobbling pink wall, folds, acid pool (acid = 0..1 strength), rising bubbles */
export function insideStomach(t = 0, acid = 1) {
  const ft = fin(t, 0), fa = clamp(fin(acid, 1), 0, 2);
  fillAll(C.stomachBg);
  for (let i = 0; i < 7; i++) circle(rnd(i) * W + Math.sin(ft + i) * 20, rnd(i + 9) * H + Math.cos(ft * 0.8 + i) * 20, 120 + rnd(i + 3) * 140, C.stomachBgDark);
  ctx.beginPath();
  for (let a = 0; a <= TAU + 0.01; a += 0.05) {
    const r = 1 + 0.035 * Math.sin(3 * a + ft * 2) + 0.02 * Math.sin(5 * a - ft * 3);
    const x = W * 0.5 + W * 0.44 * r * Math.cos(a), y = H * 0.46 + H * 0.36 * r * Math.sin(a); a === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.fillStyle = C.pink; ctx.fill();
  ctx.save(); ctx.clip();
  ctx.strokeStyle = C.stomachFold; ctx.lineWidth = 20; ctx.lineCap = 'round';
  for (let i = 0; i < 5; i++) { const y0 = H * 0.18 + i * (H * 0.07); ctx.beginPath(); for (let x = 60; x <= W - 60; x += 20) { const y = y0 + Math.sin(x * 0.012 + ft * 1.5 + i) * 26; x === 60 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke(); }
  if (fa > 0) {
    const acidY = H * 0.62;
    ctx.beginPath(); ctx.moveTo(0, H); for (let x = 0; x <= W; x += 20) ctx.lineTo(x, acidY + Math.sin(x * 0.015 + ft * 3) * 18); ctx.lineTo(W, H); ctx.closePath();
    ctx.fillStyle = C.yellow; ctx.globalAlpha = clamp(0.55 * fa); ctx.fill(); ctx.globalAlpha = 1;
    for (let i = 0; i < 16; i++) {
      const ph = ((ft * 0.6 + rnd(i)) % 1 + 1) % 1; ctx.globalAlpha = clamp(0.85 * (1 - ph) * fa);
      ctx.beginPath(); ctx.arc(120 + rnd(i + 20) * (W - 240) + Math.sin(ft * 3 + i) * 12, H * 0.74 - ph * (H * 0.36), 10 + rnd(i + 5) * 18, 0, TAU);
      ctx.strokeStyle = C.yellow; ctx.lineWidth = 6; ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/** (D) Tony Lab studio backdrop: overhead spotlight, blueprint wall, oscilloscope, glowing flask, lab bench */
export function labScene(t = 0) {
  const ft = fin(t, 0);
  fillAll('#131D2B');
  const spot = radGrad(W * 0.5, H * 0.15, 80, W * 0.5, H * 0.42, Math.max(W, H) * 0.6, [[0, 'rgba(79, 209, 232, 0.18)'], [1, 'rgba(8, 13, 22, 0.58)']]);
  ctx.fillStyle = spot; ctx.fillRect(-300, -300, W + 600, H + 600);
  ctx.strokeStyle = 'rgba(79,209,232,0.08)'; ctx.lineWidth = 2;
  for (let x = -240; x <= W + 240; x += 64) { ctx.beginPath(); ctx.moveTo(x, -300); ctx.lineTo(x, H + 300); ctx.stroke(); }
  for (let y = -240; y <= H + 240; y += 64) { ctx.beginPath(); ctx.moveTo(-300, y); ctx.lineTo(W + 300, y); ctx.stroke(); }
  const monX = W - 460, monY = IS_WIDE ? 140 : 220;
  rr(monX, monY, 360, 240, 18); ctx.fillStyle = '#0D1520'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.cyan; ctx.stroke();
  glow(C.cyan, 12, () => {
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 4; ctx.beginPath();
    for (let x = monX + 26; x <= monX + 334; x += 12) {
      const yy = monY + 120 + Math.sin(x * 0.05 - ft * 4) * 28 * Math.sin((x - (monX + 26)) / 308 * Math.PI);
      x === monX + 26 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
    }
    ctx.stroke();
  });
  const shelfY = IS_WIDE ? 340 : 420;
  rr(100, shelfY, 260, 18, 8); ctx.fillStyle = '#2A3B52'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(190, shelfY - 100); ctx.lineTo(220, shelfY - 100); ctx.lineTo(246, shelfY); ctx.lineTo(164, shelfY); ctx.closePath();
  ctx.fillStyle = C.cyan; ctx.globalAlpha = 0.35; ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = 4; ctx.strokeStyle = C.cyan; ctx.stroke();
  for (let i = 0; i < 12; i++) {
    ctx.globalAlpha = 0.18 + 0.15 * Math.sin(ft * 2 + i);
    circle(80 + rnd(i * 3) * (W - 160) + Math.sin(ft + i) * 14, 180 + ((rnd(i * 9) * (H - 400) - ft * 14) % (H - 400) + (H - 400)) % (H - 400), 3, C.rimCyan);
  }
  ctx.globalAlpha = 1;
  const benchY = IS_WIDE ? 860 : 1520;
  ctx.fillStyle = '#1C293B'; ctx.fillRect(-300, benchY, W + 600, 740);
  ctx.fillStyle = C.cyan; ctx.globalAlpha = 0.36; ctx.fillRect(-300, benchY, W + 600, 6); ctx.globalAlpha = 1;
}
/** (E) outdoor sky + horizon ground (night=true for dark sky & moon; sun=false disables built-in sun) */
export function skyScene(t = 0, opts = {}) {
  const ft = fin(t, 0);
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const night = !!cfg.night, sun = cfg.sun !== false;
  const skyG = linGrad(0, 0, 0, H * 0.72, night ? [[0, '#091020'], [1, '#1A2B4C']] : [[0, '#78C2EA'], [1, '#DDF1FB']]);
  fillAll(skyG);
  if (night) {
    if (sun) circle(W * 0.78, H * 0.18, 76, '#F4EBC8');
    for (let i = 0; i < 28; i++) circle(rnd(i + 2) * W, rnd(i + 15) * H * 0.65, 2.5 + rnd(i) * 3, '#FFFFFF');
  } else {
    if (sun) glow(C.yellow, 24, () => circle(W * 0.78, H * 0.18, 78, C.yellow));
    for (const [bx, by, sc] of [[W * 0.22, H * 0.18, 1.0], [W * 0.54, H * 0.13, 0.8], [W * 0.84, H * 0.25, 0.9]]) {
      const span = W + 300;
      const cx = (((bx + ft * 24 * sc) % span) + span) % span - 150;
      ell(cx, by, 92 * sc, 36 * sc, C.white); ell(cx - 42 * sc, by + 8 * sc, 56 * sc, 28 * sc, C.white); ell(cx + 46 * sc, by + 10 * sc, 52 * sc, 26 * sc, C.white);
    }
  }
  ctx.fillStyle = safeColor(cfg.groundColor, night ? '#1B2838' : '#7CB56B');
  ctx.fillRect(-300, H * 0.68, W + 600, H * 0.5);
}
/** (F) deep space starfield + glowing nebula + distant ringed planet */
export function spaceScene(t = 0) {
  const ft = fin(t, 0);
  fillAll('#060B17');
  ctx.save();
  const nb = radGrad(W * 0.45, H * 0.36, 40, W * 0.45, H * 0.36, Math.max(W, H) * 0.55, [[0, 'rgba(42,102,158,0.34)'], [0.55, 'rgba(30,52,110,0.16)'], [1, 'rgba(6,11,23,0)']]);
  ctx.fillStyle = nb; ctx.fillRect(-300, -300, W + 600, H + 600);
  ctx.restore();
  ctx.save(); ctx.translate(W - 220, IS_WIDE ? 220 : 340); ctx.globalAlpha = 0.28;
  circle(0, 0, 72, '#2B4C7E');
  ctx.beginPath(); ctx.ellipse(0, 0, 130, 28, -0.25, 0, TAU); ctx.strokeStyle = C.cyan; ctx.lineWidth = 8; ctx.stroke();
  ctx.restore();
  for (let i = 0; i < 64; i++) {
    const layer = i % 3;
    const speed = [4, 10, 20][layer];
    const sx = (((rnd(i * 3 + 1) * W + ft * speed) % W) + W) % W;
    const sy = rnd(i * 5 + 7) * H;
    ctx.globalAlpha = 0.35 + 0.58 * Math.sin(ft * 2.5 + i);
    circle(sx, sy, 1.8 + layer * 1.15, i % 6 === 0 ? C.cyan : C.white);
  }
  ctx.globalAlpha = 1;
}
/** (G) layered ocean surface + volumetric god-rays + rising bubbles & marine snow */
export function oceanScene(t = 0, depth = 0.5) {
  const ft = fin(t, 0);
  fillAll(linGrad(0, 0, 0, H * 0.35, [[0, '#CFEBF7'], [1, '#84CCE6']]));
  const surfY = lerp(H * 0.28, H * 0.14, clamp(fin(depth, 0.5)));
  for (let layer = 0; layer < 3; layer++) {
    const y0 = surfY + layer * (H * 0.08);
    ctx.beginPath(); ctx.moveTo(-300, H + 300); ctx.lineTo(-300, y0);
    for (let x = -300; x <= W + 300; x += 40) ctx.lineTo(x, y0 + Math.sin(x * 0.01 + ft * (1.8 + layer * 0.6) + layer) * 24);
    ctx.lineTo(W + 300, H + 300); ctx.closePath();
    ctx.fillStyle = ['#3587B8', '#1F5E8C', '#0E3354'][layer]; ctx.fill();
    if (layer === 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 6; ctx.stroke();
    }
  }
  ctx.save();
  for (let r = 0; r < 4; r++) {
    const rx = (W * 0.16) + r * (W * 0.24) + Math.sin(ft * 0.7 + r) * 30;
    const rg = linGrad(rx, surfY, rx - 140, H, [[0, 'rgba(180, 243, 255, 0.24)'], [1, 'rgba(180, 243, 255, 0)']]);
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.moveTo(rx - 40, surfY); ctx.lineTo(rx + 70, surfY); ctx.lineTo(rx - 40, H); ctx.lineTo(rx - 220, H); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  for (let i = 0; i < 18; i++) {
    const ph = ((ft * 0.35 + rnd(i + 4)) % 1 + 1) % 1;
    const bx = 90 + rnd(i + 19) * (W - 180) + Math.sin(ft * 2 + i) * 14;
    const by = H - 140 - ph * (H - surfY - 200);
    ctx.globalAlpha = 0.55 * (1 - ph);
    ctx.beginPath(); ctx.arc(bx, by, 7 + rnd(i) * 13, 0, TAU); ctx.strokeStyle = '#B4F3FF'; ctx.lineWidth = 4; ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
/** (G2) midnight / hadal deep-ocean abyss with bioluminescent drift */
export function abyssScene(t = 0) {
  const ft = fin(t, 0);
  fillAll(linGrad(0, 0, 0, H, [[0, '#071D34'], [0.5, '#041222'], [1, '#020710']]));
  for (let i = 0; i < 28; i++) {
    const ph = ((ft * 0.18 + rnd(i + 2)) % 1 + 1) % 1;
    const x = rnd(i * 5 + 3) * W + Math.sin(ft * 0.8 + i) * 16;
    const y = ph * H;
    ctx.globalAlpha = 0.28 + 0.45 * Math.sin(ft * 2.2 + i);
    circle(x, y, 2.5 + rnd(i) * 4.5, i % 4 === 0 ? C.cyan : '#7CC8E8');
  }
  ctx.globalAlpha = 1;
}
/** (G3) crimson bloodstream arterial backdrop with drifting out-of-focus cells */
export function bloodstreamScene(t = 0) {
  const ft = fin(t, 0);
  fillAll(linGrad(0, 0, 0, H, [[0, '#4E0914'], [0.5, '#7D1224'], [1, '#3D060F']]));
  for (let i = 0; i < 10; i++) {
    const span = W + 300;
    const x = (((rnd(i * 7 + 1) * span + ft * (45 + (i % 3) * 28)) % span) + span) % span - 150;
    const y = rnd(i * 11 + 3) * H + Math.sin(ft * 1.4 + i) * 18;
    const r = 34 + rnd(i * 5) * 48;
    ctx.save(); ctx.globalAlpha = 0.25 + (i % 3) * 0.12;
    ctx.translate(x, y); ctx.rotate(ft * 0.4 + i);
    ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.65, 0, 0, TAU); ctx.fillStyle = '#D62839'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 0, r * 0.5, r * 0.3, 0, 0, TAU); ctx.fillStyle = '#5E0E1C'; ctx.fill();
    ctx.restore();
  }
}
/** (G4) technical blueprint engineering grid */
export function blueprintScene(t = 0, accent = C.cyan) {
  const ft = fin(t, 0);
  fillAll('#0D1829');
  ctx.strokeStyle = 'rgba(79,209,232,0.09)'; ctx.lineWidth = 2;
  for (let x = 0; x <= W; x += 64) { ctx.beginPath(); ctx.moveTo(x, -200); ctx.lineTo(x, H + 200); ctx.stroke(); }
  for (let y = 0; y <= H; y += 64) { ctx.beginPath(); ctx.moveTo(-200, y); ctx.lineTo(W + 200, y); ctx.stroke(); }
  ctx.save();
  ctx.globalAlpha = 0.16; ctx.strokeStyle = safeColor(accent, C.cyan); ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(W * 0.5, H * 0.46, 220 + Math.sin(ft * 1.8) * 14, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.arc(W * 0.5, H * 0.46, 360, 0, TAU); ctx.stroke();
  ctx.restore();
}
/** (H) generic organic/cellular macro backdrop with depth-of-field bokeh */
export function macroBg(t = 0, baseColor = '#9B2C46', shadeColor = '#7F2037', rimColor = '#D65C76') {
  const ft = fin(t, 0);
  const bCol = safeColor(baseColor, '#9B2C46');
  const sCol = safeColor(shadeColor, '#7F2037');
  const rCol = safeColor(rimColor, '#D65C76');
  fillAll(bCol);
  for (let i = 0; i < 10; i++) {
    const bx = rnd(i * 2 + 1) * W + Math.sin(ft * 0.9 + i) * 28;
    const by = rnd(i * 3 + 7) * H + Math.cos(ft * 0.7 + i) * 24;
    circle(bx, by, 100 + rnd(i + 5) * 140, sCol);
  }
  ctx.strokeStyle = rCol; ctx.globalAlpha = 0.32; ctx.lineWidth = 14; ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const y0 = H * 0.14 + i * (H * 0.14);
    ctx.beginPath();
    for (let x = -100; x <= W + 100; x += 30) {
      const y = y0 + Math.sin(x * 0.008 + ft * 1.2 + i) * 34;
      x === -100 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 0.14;
  for (let i = 0; i < 6; i++) {
    circle(rnd(i * 13 + 2) * W + Math.cos(ft * 0.6 + i) * 36, rnd(i * 17 + 5) * H, 65 + rnd(i) * 55, rCol);
  }
  ctx.globalAlpha = 1;
}
/** (I) split comparison frame with crisp ink divider */
export function splitScreen(leftColor = C.bg, rightColor = C.navy, splitX = W * 0.5) {
  const sx = clamp(fin(splitX, W * 0.5), 0, W);
  ctx.fillStyle = safePaint(leftColor, C.bg); ctx.fillRect(-300, -300, sx + 300, H + 600);
  ctx.fillStyle = safePaint(rightColor, C.navy); ctx.fillRect(sx, -300, W - sx + 300, H + 600);
  line([[sx, -300], [sx, H + 300]], C.ink, 10);
}

/**
 * (J) Monochrome miniature diorama world (charcoal grid + "+" tick marks + 1-2 saturated hero tiles).
 * High visual hierarchy: neutral slate world lets saffron-orange / emerald / cyan heroes pop immediately.
 */
export function dioramaScene(t = 0, opts = {}) {
  const ft = fin(t, 0);
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const focusCol = safeColor(cfg.focusColor, '#E86A24');
  const secondCol = safeColor(cfg.secondColor, '#148F55');
  const gridSp = Math.max(16, fin(cfg.gridSpacing, 92));
  fillAll('#12161E');
  const bg = radGrad(W * 0.5, H * 0.44, 80, W * 0.5, H * 0.46, Math.max(W, H) * 0.65, [
    [0, '#222834'], [0.65, '#151922'], [1, '#07090D'],
  ]);
  ctx.fillStyle = bg; ctx.fillRect(-300, -300, W + 600, H + 600);

  // Subtle scrolling world grid + white "+" tick marks
  ctx.save();
  const driftX = (((ft * 10) % gridSp) + gridSp) % gridSp;
  ctx.strokeStyle = 'rgba(255,255,255,0.065)';
  ctx.lineWidth = 1.6;
  for (let x = -gridSp + driftX; x <= W + gridSp; x += gridSp) {
    ctx.beginPath(); ctx.moveTo(x, -200); ctx.lineTo(x, H + 200); ctx.stroke();
  }
  for (let y = -gridSp; y <= H + gridSp; y += gridSp) {
    ctx.beginPath(); ctx.moveTo(-200, y); ctx.lineTo(W + 200, y); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2;
  for (let x = -gridSp + driftX; x <= W + gridSp; x += gridSp * 2) {
    for (let y = 0; y <= H; y += gridSp * 2) {
      ctx.beginPath(); ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y);
      ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6); ctx.stroke();
    }
  }
  ctx.restore();

  // Extruded isometric map tiles: muted grey neighbors + 1-2 saturated focal regions
  if (cfg.tiles === false) return;
  const drawTile = (pts, topCol, sideCol, edgeCol = '#EAECEF') => {
    const ext = 26;
    ctx.save();
    ctx.beginPath();
    pts.forEach(([px, py], idx) => (idx ? ctx.lineTo(px, py + ext) : ctx.moveTo(px, py + ext)));
    ctx.closePath();
    ctx.fillStyle = sideCol; ctx.fill();
    softShadow(0, 14, 24, 'rgba(0,0,0,0.42)', () => {
      ctx.beginPath();
      pts.forEach(([px, py], idx) => (idx ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.closePath();
      ctx.fillStyle = topCol; ctx.fill();
    });
    ctx.lineWidth = 4; ctx.strokeStyle = edgeCol; ctx.stroke();
    ctx.restore();
  };

  const cy = IS_WIDE ? H * 0.56 : H * 0.44;
  const cx = IS_WIDE ? W * 0.62 : W * 0.52;
  const sc = IS_WIDE ? 1.12 : 0.96;
  const pt = (dx, dy) => [cx + dx * sc, cy + dy * sc];

  // Neutral grey background landmass tiles
  drawTile([pt(-440, -180), pt(-140, -230), pt(-90, -40), pt(-390, 20)], '#2E3542', '#1B2029', 'rgba(255,255,255,0.28)');
  drawTile([pt(160, -210), pt(460, -140), pt(410, 40), pt(120, -20)], '#2A313D', '#181C24', 'rgba(255,255,255,0.25)');
  // Secondary emerald/cyan focal tile
  drawTile([pt(-330, 50), pt(-90, 10), pt(-60, 185), pt(-310, 210)], secondCol, '#0B5A36', '#FFFFFF');
  // Primary saffron-orange focal tile
  drawTile([pt(-20, -50), pt(330, -90), pt(370, 175), pt(20, 215)], focusCol, '#9B4212', '#FFFFFF');

  if (cfg.labelA) label3d(cfg.labelA, cx - 195 * sc, cy + 125 * sc, 34, 'white3d');
  if (cfg.labelB) label3d(cfg.labelB, cx + 175 * sc, cy + 65 * sc, 42, 'white3d');
}

/**
 * (K) Matte white-grey 3D isometric clay miniature town under atmospheric sky — saturated hero pops cleanly.
 */
export function clayTownScene(t = 0, opts = {}) {
  const ft = fin(t, 0);
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const night = cfg.night !== false;
  const skyTop = night ? '#070E1C' : '#183254';
  const skyBot = night ? '#182D4F' : '#4E7AA8';
  const horY = IS_WIDE ? H * 0.48 : H * 0.42;
  ctx.fillStyle = linGrad(0, 0, 0, horY, [[0, skyTop], [1, skyBot]]);
  ctx.fillRect(-300, -300, W + 600, horY + 300);

  if (night) {
    for (let i = 0; i < 24; i++) {
      ctx.globalAlpha = 0.35 + 0.35 * Math.sin(ft * 2 + i);
      circle(rnd(i * 13) * W, rnd(i * 19 + 4) * (horY - 60), 2 + rnd(i) * 2.2, '#DCE9FF');
    }
    ctx.globalAlpha = 1;
    glow('#B9D7FF', 22, () => circle(W * 0.82, horY * 0.28, 44, '#EDF4FF'));
  }

  // Clay terrain plane + atmospheric horizon mist
  ctx.fillStyle = linGrad(0, horY, 0, H, [[0, '#BDC5D1'], [0.45, '#9AA3B2'], [1, '#687180']]);
  ctx.fillRect(-300, horY, W + 600, H - horY + 300);
  ctx.fillStyle = '#3E6548';
  ctx.fillRect(-300, horY - 8, W + 600, 18);

  // 3D beveled clay buildings along horizon with sunlit left face, shaded side wall, roof cap & windows
  const blockN = IS_WIDE ? 11 : 7;
  for (let i = 0; i < blockN; i++) {
    const bw = 88 + rnd(i * 5 + 1) * 76;
    const bh = 84 + rnd(i * 7 + 3) * 145;
    const dep = 24;
    const bx = (i / blockN) * (W + 100) - 40 + Math.sin(ft * 0.22) * 10;
    const by = horY - bh + 18;
    // Soft ground contact shadow
    ell(bx + bw * 0.56, horY + 12, bw * 0.58, 12, 'rgba(10,16,28,0.22)');
    // Front lit clay wall
    ctx.fillStyle = '#DCE2EC';
    ctx.fillRect(bx, by, bw * 0.72, bh);
    // Shaded right extrusion wall
    ctx.beginPath();
    ctx.moveTo(bx + bw * 0.72, by);
    ctx.lineTo(bx + bw * 0.72 + dep, by + 12);
    ctx.lineTo(bx + bw * 0.72 + dep, by + bh);
    ctx.lineTo(bx + bw * 0.72, by + bh);
    ctx.closePath();
    ctx.fillStyle = '#A8B1BF'; ctx.fill();
    // Slanted top roof highlight
    ctx.beginPath();
    ctx.moveTo(bx, by); ctx.lineTo(bx + dep, by - 10);
    ctx.lineTo(bx + bw * 0.72 + dep, by + 2);
    ctx.lineTo(bx + bw * 0.72, by);
    ctx.closePath();
    ctx.fillStyle = '#F2F5FA'; ctx.fill();
    // Recessed window grid
    const cols = bw > 120 ? 3 : 2;
    const rows = Math.max(2, Math.floor((bh - 30) / 36));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const lit = night && rnd(i * 31 + r * 7 + c) > 0.72;
        ctx.fillStyle = lit ? '#FFD43B' : 'rgba(28,38,54,0.34)';
        rr(bx + 12 + c * 18, by + 16 + r * 30, 11, 16, 3); ctx.fill();
      }
    }
  }
  // Soft horizon haze blend
  const mist = linGrad(0, horY - 45, 0, horY + 35, [[0, 'rgba(200,215,235,0)'], [0.6, 'rgba(180,198,220,0.22)'], [1, 'rgba(180,198,220,0)']]);
  ctx.fillStyle = mist; ctx.fillRect(-200, horY - 45, W + 400, 80);

  // Perspective clay road with crisp curbs and center lane dashes
  ctx.fillStyle = '#7F8896';
  ctx.beginPath();
  ctx.moveTo(W * 0.34, horY + 12); ctx.lineTo(W * 0.66, horY + 12);
  ctx.lineTo(W * 1.04, H + 100); ctx.lineTo(-W * 0.04, H + 100);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.48)'; ctx.lineWidth = 6; ctx.setLineDash([30, 26]);
  ctx.beginPath(); ctx.moveTo(W * 0.5, horY + 24); ctx.lineTo(W * 0.5, H); ctx.stroke();
  ctx.setLineDash([]);
}

// ═════════════════════════ EXTRA SCIENCE PROPS ═════════════════════════
/** cel-shaded brain icon. s = scale (1 = ~260px wide) */
export function brain(x, y, s = 1, pulse = 0) {
  const fs = fin(s, 1), fp = clamp(fin(pulse, 0), -0.5, 2);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.scale(fs * (1 + fp * 0.06), fs * (1 + fp * 0.06));
  const lobe = () => {
    ctx.beginPath();
    ctx.moveTo(-10, 68);
    ctx.bezierCurveTo(-130, 74, -146, -42, -92, -84);
    ctx.bezierCurveTo(-68, -118, 22, -124, 72, -88);
    ctx.bezierCurveTo(142, -58, 146, 56, 48, 66);
    ctx.quadraticCurveTo(18, 92, -10, 68);
    ctx.closePath();
  };
  lobe(); ctx.fillStyle = C.pink; ctx.fill(); ctx.lineWidth = 8; ctx.strokeStyle = C.pinkDark; ctx.stroke();
  ctx.strokeStyle = C.pinkLight; ctx.lineWidth = 9; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-64, -34); ctx.quadraticCurveTo(-24, -62, 16, -32); ctx.moveTo(-42, 18); ctx.quadraticCurveTo(4, -6, 52, 22); ctx.moveTo(16, -68); ctx.quadraticCurveTo(54, -52, 76, -16); ctx.stroke();
  ctx.restore();
}
/** organic cell with nucleus and highlight */
export function cell(x, y, r = 110, bodyCol = '#F2CBB0', nucCol = C.pink, pulse = 0) {
  const fr = Math.max(0, fin(r, 110)), fp = clamp(fin(pulse, 0), -0.5, 2);
  if (fr <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.scale(1 + fp * 0.08, 1 + fp * 0.08);
  circle(0, 0, fr, safePaint(bodyCol, '#F2CBB0')); ctx.lineWidth = 8; ctx.strokeStyle = C.ink; ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.stroke();
  circle(-fr * 0.12, -fr * 0.06, fr * 0.34, safePaint(nucCol, C.pink));
  ell(-fr * 0.38, -fr * 0.38, fr * 0.18, fr * 0.09, C.white, -0.7);
  ctx.restore();
}
/** flat cel-shaded Earth with continents & atmosphere rim */
export function earth(x, y, r = 160, rot = 0) {
  const fr = Math.max(0, fin(r, 160));
  if (fr <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  circle(0, 0, fr + 16, 'rgba(79, 209, 232, 0.34)');
  circle(0, 0, fr, '#3598E8');
  ctx.save(); ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.clip();
  const dx = ((fin(rot, 0) * 90) % (fr * 2.4)) - fr * 1.2;
  ell(dx - fr * 0.25, -fr * 0.25, fr * 0.45, fr * 0.32, '#69C87A', 0.3);
  ell(dx + fr * 0.48, fr * 0.22, fr * 0.38, fr * 0.42, '#69C87A', -0.2);
  ell(dx + fr * 1.4, -fr * 0.15, fr * 0.34, fr * 0.28, '#69C87A', 0.1);
  ctx.fillStyle = 'rgba(14, 26, 43, 0.20)'; ctx.beginPath(); ctx.arc(fr * 0.25, fr * 0.25, fr * 1.05, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.lineWidth = 7; ctx.strokeStyle = '#7FE5F8'; ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.stroke();
  ctx.restore();
}
/** animated semicircular gauge (val 0..1) */
export function gauge(x, y, r = 160, val = 0.5, labelText = '', col = C.red) {
  const fr = Math.max(30, fin(r, 160));
  const cx = clamp(fin(x, SAFE.cx), fr + 48, W - fr - 48);
  const fy = fin(y, SAFE.cy);
  const fv = clamp(fin(val, 0.5));
  ctx.save(); ctx.translate(cx, fy);
  ctx.beginPath(); ctx.arc(0, 0, fr, Math.PI, TAU); ctx.closePath();
  ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 8; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, fr - 24, Math.PI, Math.PI + fv * Math.PI);
  ctx.strokeStyle = safeColor(col, C.red); ctx.lineWidth = 22; ctx.lineCap = 'round'; ctx.stroke();
  const a = Math.PI + fv * Math.PI;
  line([[0, 0], [Math.cos(a) * Math.max(8, fr - 36), Math.sin(a) * Math.max(8, fr - 36)]], C.ink, 12);
  circle(0, 0, 18, C.ink);
  ctx.restore();
  if (labelText) pill(labelText, cx, fy + 56, 42, C.ink, C.white, 1);
}
/** animated side-by-side bar comparison */
export function barCompare(x, y, w = 600, h = 300, leftFrac = 0.5, rightFrac = 0.5, leftLbl = '', rightLbl = '', leftCol = C.cyan, rightCol = C.red) {
  const fw = Math.max(40, fin(w, 600)), fh = Math.max(40, fin(h, 300));
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  const bw = fw * 0.36, gap = fw * 0.14;
  for (const [bx, frac, lbl, col] of [[-gap / 2 - bw, leftFrac, leftLbl, safeColor(leftCol, C.cyan)], [gap / 2, rightFrac, rightLbl, safeColor(rightCol, C.red)]]) {
    rr(bx, -fh, bw, fh, 18); ctx.fillStyle = 'rgba(26,26,30,0.12)'; ctx.fill();
    const barH = Math.max(24, fh * clamp(fin(frac, 0)));
    rr(bx, -barH, bw, barH, 18); ctx.fillStyle = col; ctx.fill();
    rr(bx, -fh, bw, fh, 18); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    pill(lbl, bx + bw / 2, 46, 30, C.ink, C.white, 1);
  }
  ctx.restore();
}
/** yellow lightning bolt */
export function bolt(x, y, s = 1, rot = 0) {
  const fs = fin(s, 1);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.rotate(fin(rot, 0)); ctx.scale(fs, fs);
  ctx.beginPath();
  ctx.moveTo(18, -110); ctx.lineTo(-56, 8); ctx.lineTo(-6, 8); ctx.lineTo(-24, 110); ctx.lineTo(58, -12); ctx.lineTo(8, -12);
  ctx.closePath(); ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.restore();
}
/** animated flat flame */
export function flame(x, y, s = 1, t = 0) {
  const fs = fin(s, 1);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.scale(fs, fs);
  const sw = Math.sin(fin(t, 0) * 9) * 12;
  ctx.beginPath(); ctx.moveTo(0, 70);
  ctx.bezierCurveTo(-90, 62, -96, -34, sw, -120);
  ctx.bezierCurveTo(96, -34, 90, 62, 0, 70);
  ctx.closePath(); ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 64);
  ctx.bezierCurveTo(-48, 56, -50, -6, sw * 0.6, -56);
  ctx.bezierCurveTo(50, -6, 48, 56, 0, 64);
  ctx.closePath(); ctx.fillStyle = C.yellow; ctx.fill();
  ctx.restore();
}
/** liquid droplet */
export function drop(x, y, s = 1, col = C.cyan) {
  const fs = fin(s, 1);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.scale(fs, fs);
  ctx.beginPath(); ctx.moveTo(0, -80);
  ctx.bezierCurveTo(58, -10, 62, 56, 0, 74);
  ctx.bezierCurveTo(-62, 56, -58, -10, 0, -80);
  ctx.closePath(); ctx.fillStyle = safePaint(col, C.cyan); ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  ell(-18, 22, 9, 18, C.white, -0.3);
  ctx.restore();
}
/** dot-to-grid ratio/compounding visualizer (minimal-graphics pattern). filledFrac 0..1 */
export function dotGrid(x, y, cols = 6, rows = 4, totalDots = 24, filledFrac = 1, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const cCount = Math.min(40, Math.max(1, Math.floor(fin(cols, 6))));
  const rCount = Math.min(40, Math.max(1, Math.floor(fin(rows, 4))));
  const r = Math.max(2, fin(cfg.r, 26));
  const gap = Math.max(0, fin(cfg.gap, 20));
  const fillCol = safeColor(cfg.fillCol, C.ink);
  const emptyCol = safeColor(cfg.emptyCol, 'rgba(26,26,30,0.16)');
  const legend = cfg.legend || '';
  const n = Math.min(Math.max(0, Math.floor(fin(totalDots, cCount * rCount))), cCount * rCount);
  if (n <= 0) return;
  const step = r * 2 + gap;
  const w = (cCount - 1) * step, h = (rCount - 1) * step;
  const exact = clamp(fin(filledFrac, 1)) * n;
  ctx.save(); ctx.translate(fin(x, SAFE.cx) - w / 2, fin(y, SAFE.cy) - h / 2);
  for (let i = 0; i < n; i++) {
    const cx = (i % cCount) * step, cy = Math.floor(i / cCount) * step;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.strokeStyle = emptyCol; ctx.lineWidth = 5; ctx.stroke();
    const cellFill = clamp(exact - i);
    if (cellFill >= 0.999) {
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fillStyle = fillCol; ctx.fill();
    } else if (cellFill > 0.01) {
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + cellFill * TAU);
      ctx.closePath(); ctx.fillStyle = fillCol; ctx.fill();
    }
  }
  if (legend) pill(legend, w / 2, h + r + 52, 28, C.ink, C.white, 1);
  ctx.restore();
}
/** scrubbing pill timeline (minimal-graphics pattern). frac 0..1 */
export function timelinePill(x, y, w = 720, frac = 0.5, label = '', startLbl = '', endLbl = '') {
  const fw = Math.max(140, fin(w, 720));
  const h = 112, pad = 54, tw = fw - pad * 2, f = clamp(fin(frac, 0.5));
  const lbl = cleanText(label);
  const sLbl = cleanText(startLbl);
  const eLbl = cleanText(endLbl);
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  rr(-fw / 2, -h / 2, fw, h, h / 2); ctx.fillStyle = C.ink; ctx.fill();
  if (lbl) {
    ctx.font = '900 32px Inter'; ctx.fillStyle = C.white; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(lbl, 0, -22);
  }
  const ty = lbl ? 22 : 0;
  rr(-tw / 2, ty - 6, tw, 12, 6); ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fill();
  rr(-tw / 2, ty - 6, Math.max(12, tw * f), 12, 6); ctx.fillStyle = C.cyan; ctx.fill();
  circle(-tw / 2 + tw * f, ty, 16, C.white);
  ctx.font = '800 20px Inter'; ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.textBaseline = 'middle';
  if (sLbl) { ctx.textAlign = 'left'; ctx.fillText(sLbl, -tw / 2, ty - 26); }
  if (eLbl) { ctx.textAlign = 'right'; ctx.fillText(eLbl, tw / 2, ty - 26); }
  ctx.restore();
}
/** animated multi-bar chart (graph pattern). items = [{ label, value }], p = 0..1 */
export function barChart(x, y, w = 820, h = 520, items = [], p = 1, opts = {}) {
  const list = Array.isArray(items) ? items.filter((d) => d && typeof d === 'object') : [];
  if (!list.length) return;
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const fw = Math.max(100, fin(w, 820)), fh = Math.max(100, fin(h, 520)), fp = fin(p, 1);
  const heroIdx = cfg.heroIdx != null ? Math.floor(fin(cfg.heroIdx, -1)) : -1;
  const suffix = cfg.suffix ?? '';
  const deltaText = cfg.deltaText || '';
  const deltaCol = safeColor(cfg.deltaCol, C.cyan);
  const vals = list.map((d) => Math.max(0, fin(d.value, 0)));
  const maxVal = Math.max(...vals, 1);
  const hi = heroIdx >= 0 && heroIdx < list.length ? heroIdx : vals.reduce((b, v, i) => (v > vals[b] ? i : b), 0);
  const n = list.length, slot = fw / n, bw = Math.min(110, slot * 0.62);
  ctx.save(); ctx.translate(fin(x, SAFE.cx) - fw / 2, fin(y, SAFE.cy) + fh / 2);
  // Glass-card container panel for crisp contrast on any background
  rr(-28, -fh - 46, fw + 56, fh + 106, 26);
  ctx.fillStyle = C.cardBg; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = C.cardBorder; ctx.stroke();
  // Subtle gridlines & baseline
  for (let g = 1; g <= 3; g++) {
    const gy = -(fh * g) / 3;
    line([[0, gy], [fw, gy]], 'rgba(79,209,232,0.16)', 3);
  }
  line([[0, 0], [fw, 0]], C.cyan, 5);
  list.forEach((it, i) => {
    const val = vals[i];
    const st = (i / Math.max(1, n)) * 0.5, k = clamp((fp - st) / 0.45);
    const eased = 1 - Math.pow(1 - k, 3);
    const bh = Math.max(8, (val / maxVal) * (fh - 70) * eased);
    const bx = i * slot + (slot - bw) / 2;
    const isHero = i === hi;
    rr(bx, -bh, bw, bh, [16, 16, 0, 0]);
    ctx.fillStyle = isHero ? C.yellow : C.pink; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke();
    if (k > 0.05) {
      const valNow = Math.round(val * eased);
      ctx.font = '900 30px Inter'; ctx.fillStyle = isHero ? C.yellow : C.white; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(`${valNow}${suffix}`, bx + bw / 2, -bh - 10);
    }
    ctx.font = '800 24px Inter'; ctx.fillStyle = isHero ? C.yellow : '#B9CBE0'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(String(it.label ?? '').slice(0, 8), bx + bw / 2, 14);
  });
  if (deltaText && fp > 0.8) pill(deltaText, fw / 2, -fh - 26, 30, deltaCol, C.ink, eob(seg(fp, 0.8, 1.0)));
  ctx.restore();
}
/** 2D exploded cross-section layers with leader lines (breakdown pattern). layers = [{ label, color, thickness }] */
export function explodedLayers(x, y, w = 440, layers = [], explodeFrac = 1) {
  const list = Array.isArray(layers) ? layers.filter((ly) => ly && typeof ly === 'object') : [];
  if (!list.length) return;
  const fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy), fw = Math.max(40, fin(w, 440));
  const f = clamp(fin(explodeFrac, 1)), n = list.length;
  const gap = lerp(6, 56, f);
  const totH = list.reduce((a, l) => a + Math.max(8, fin(l.thickness, 58)), 0) + gap * (n - 1);
  ctx.save();
  ctx.font = '900 34px Inter';
  const maxLblW = Math.max(0, ...list.map((ly) => (ly.label != null ? ctx.measureText(String(ly.label)).width : 0)));
  const maxShift = Math.min(-145, (W - 48) - (fx + fw / 2 + 94 + maxLblW));
  const shiftX = lerp(0, Math.max(maxShift, -(fx - fw / 2 - 40)), f);
  let curY = fy - totH / 2;
  list.forEach((ly) => {
    const th = Math.max(8, fin(ly.thickness, 58));
    const lx = fx + shiftX;
    // 3D depth lip + clean top slab
    rr(lx - fw / 2, curY + 8, fw, th, 16);
    ctx.fillStyle = 'rgba(10,16,28,0.45)'; ctx.fill();
    rr(lx - fw / 2, curY, fw, th, 16);
    ctx.fillStyle = safePaint(ly.color, C.pink); ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    if (f > 0.35 && ly.label != null) {
      const a = clamp((f - 0.35) / 0.45);
      const px = lx + fw / 2 - 18, py = curY + th / 2, tx = lx + fw / 2 + 80;
      ctx.save(); ctx.globalAlpha = a;
      line([[px, py], [tx, py]], C.white, 5);
      circle(px, py, 8, C.yellow);
      const lblTxt = cleanText(ly.label);
      ctx.font = '900 34px Inter'; ctx.fillStyle = C.white; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 9; ctx.strokeStyle = C.ink; ctx.strokeText(lblTxt, tx + 14, py);
      ctx.fillText(lblTxt, tx + 14, py);
      ctx.restore();
    }
    curY += th + gap;
  });
  ctx.restore();
}
/** pulsing X-ray hotspot target rings + warm inner glow (zack-d-films pattern) */
export function xrayHotspot(x, y, r = 64, t = 0, col = C.red) {
  const fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy), fr = Math.max(4, fin(r, 64)), ft = fin(t, 0);
  const fcol = safeColor(col, C.red);
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const ph = ((ft * 1.4 + i / 3) % 1 + 1) % 1;
    ctx.globalAlpha = (1 - ph) * 0.85;
    ctx.beginPath(); ctx.arc(fx, fy, fr * (0.4 + ph * 1.1), 0, TAU);
    ctx.strokeStyle = fcol; ctx.lineWidth = 8; ctx.stroke();
  }
  ctx.globalAlpha = 0.45 + 0.25 * Math.sin(ft * 8);
  circle(fx, fy, fr * 0.35, C.yellow);
  ctx.restore();
}

// ═════════════════════════ INTESTINE ═════════════════════════
/** serpentine gut path (5 rows) filling the upper screen; returns { pts, at(u) -> [x, y, angle], draw() } */
export function makeGut(opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const L = fin(cfg.L, 210), R = fin(cfg.R, 870), r = Math.max(10, fin(cfg.r, 100));
  const y0 = fin(cfg.y0, 320), rows = Math.min(20, Math.max(1, Math.floor(fin(cfg.rows, 5))));
  const pts = [];
  for (let y = y0 - 260; y < y0; y += 8) pts.push([L, y]);
  for (let row = 0; row < rows; row++) {
    const y = y0 + row * 2 * r, ltr = row % 2 === 0;
    for (let i = 0; i <= 60; i++) pts.push([ltr ? lerp(L, R, i / 60) : lerp(R, L, i / 60), y]);
    if (row < rows - 1) { const cy = y + r; for (let i = 1; i <= 24; i++) { const k = i / 24, a = ltr ? -Math.PI / 2 + k * Math.PI : -Math.PI / 2 - k * Math.PI; pts.push([(ltr ? R : L) + r * Math.cos(a), cy + r * Math.sin(a)]); } }
  }
  const last = pts[pts.length - 1]; for (let x = last[0]; x < 1250; x += 10) pts.push([x, last[1]]);
  if (pts.length < 2) pts.push([L, y0], [R, y0]);
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = cum[cum.length - 1];
  const at = (u) => { const d = clamp(u) * len; let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; const a = pts[i - 1], b = pts[i], k = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), Math.atan2(b[1] - a[1], b[0] - a[0])]; };
  const draw = () => {
    const path = () => { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (const q of pts) ctx.lineTo(q[0], q[1]); };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    path(); ctx.strokeStyle = C.cyan; ctx.globalAlpha = 0.25; ctx.lineWidth = 112; ctx.stroke(); ctx.globalAlpha = 1;
    path(); ctx.strokeStyle = C.pinkDark; ctx.lineWidth = 92; ctx.stroke();
    path(); ctx.strokeStyle = C.pink; ctx.lineWidth = 76; ctx.stroke();
    path(); ctx.strokeStyle = C.pinkLight; ctx.globalAlpha = 0.6; ctx.lineWidth = 22; ctx.stroke(); ctx.globalAlpha = 1;
  };
  return { pts, at, draw };
}
/** a straight gut segment across the screen at y (close-up). Returns nothing; draw blockages on top */
export function gutTube(y = 900, t = 0, width = 300) {
  const fy = fin(y, 900), ft = fin(t, 0), fw = Math.max(10, fin(width, 300));
  const tube = () => { ctx.beginPath(); for (let x = -150; x <= 1230; x += 20) { const yy = fy + Math.sin(x * 0.006 + ft * 0.5) * 20; x === -150 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy); } };
  ctx.lineCap = 'round';
  tube(); ctx.strokeStyle = C.pinkDark; ctx.lineWidth = fw + 30; ctx.stroke();
  tube(); ctx.strokeStyle = C.pink; ctx.lineWidth = fw; ctx.stroke();
  tube(); ctx.strokeStyle = C.pinkLight; ctx.globalAlpha = 0.5; ctx.lineWidth = fw * 0.2; ctx.stroke(); ctx.globalAlpha = 1;
}

// ═════════════════════════ CHARACTER ═════════════════════════
// One hero: flat man, blue tee, navy pants. Origin = chest centre; at s = 1 he is ~950 px tall (head top -480, feet +620).
// Arm poses are elbow/hand points for the RIGHT arm (the left mirrors). Blend them with armPose(a, b, t).
export const ARM = {
  down: { e: [164, 8], h: [168, 158] },
  mouth: { e: [216, -42], h: [58, -262] },     // hand at the mouth (eating, gasp)
  point: { e: [228, -82], h: [200, -288] },    // index finger up (pass finger: angle)
  wave: { e: [232, -104], h: [270, -290], open: true },
  hip: { e: [232, 22], h: [144, 114] },
  present: { e: [212, -18], h: [305, -72], open: true }, // open palm toward adjacent prop
  shrug: { e: [222, -12], h: [262, -126], open: true },  // upturned palm for "What if?"
  chin: { e: [196, -34], h: [34, -228] },                // hand on chin for skeptical beats
  crossed: { e: [198, -24], h: [-42, -52] },             // arms folded across chest
};
export const armPose = (a, b, t) => {
  const pa = safeArmPose(a, ARM.down), pb = safeArmPose(b, ARM.down), k = fin(t, 0);
  return { e: [lerp(pa.e[0], pb.e[0], k), lerp(pa.e[1], pb.e[1], k)], h: [lerp(pa.h[0], pb.h[0], k), lerp(pa.h[1], pb.h[1], k)] };
};
/** mouth position in the man's local coords (for things going in / out of the mouth) */
export const MOUTH = [0, -272];
/** points along the food path in local coords: mouth -> throat -> stomach top -> inside stomach */
export const FOOD_PATH = [[0, -262], [0, -200], [-4, -80], [-12, 58]];

function xBone(x1, y1, x2, y2, w = 11, knob = 0) {
  line([[x1, y1], [x2, y2]], C.cyan, w);
  if (knob > 0) { circle(x1, y1, knob, C.cyan); circle(x2, y2, knob, C.cyan); }
  ctx.save(); ctx.globalAlpha = 0.55; line([[x1, y1], [x2, y2]], '#B4F3FF', Math.max(2, w * 0.28)); ctx.restore();
}
function taperedLimbPath(x1, y1, r1, x2, y2, r2) {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len, ang = Math.atan2(dy, dx);
  ctx.beginPath();
  ctx.arc(x1, y1, r1, ang + Math.PI / 2, ang - Math.PI / 2, false);
  ctx.lineTo(x2 - nx * r2, y2 - ny * r2);
  ctx.arc(x2, y2, r2, ang - Math.PI / 2, ang + Math.PI / 2, false);
  ctx.closePath();
}
function drawHand(sx, ang, finger, open, xr) {
  const fAng = fin(ang, 0);
  const fFin = finger != null && Number.isFinite(Number(finger)) ? Number(finger) : null;
  ctx.save();
  ctx.rotate(fAng);
  if (xr) {
    if (fFin != null) {
      ell(4, 0, 26, 22, C.xnavy); ctx.lineWidth = 4.5; ctx.strokeStyle = C.cyan; ctx.stroke();
      for (const ky of [-10, -2, 6, 13]) circle(12, ky, 5, C.cyan);
      ctx.save(); ctx.rotate(fFin - fAng);
      rr(-12, -88, 24, 86, 12); ctx.fillStyle = C.xnavy; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = C.cyan; ctx.stroke();
      line([[0, -76], [0, -14]], C.cyan, 6.5);
      circle(0, -56, 4, '#B4F3FF'); circle(0, -34, 4, '#B4F3FF'); circle(0, -12, 4.5, C.cyan);
      ctx.restore();
    } else if (open) {
      ell(4, 0, 25, 22, C.xnavy); ctx.lineWidth = 4.5; ctx.strokeStyle = C.cyan; ctx.stroke();
      for (const [fy, fl, fa] of [[-16, 36, -0.35], [-7, 44, -0.1], [3, 46, 0.05], [13, 38, 0.22]]) {
        const fx = 14 + Math.cos(fa) * fl, fyy = fy + Math.sin(fa) * fl;
        line([[10, fy * 0.7], [fx, fyy]], C.cyan, 11);
        line([[10, fy * 0.7], [fx, fyy]], C.xnavy, 5.5);
        line([[10, fy * 0.7], [fx, fyy]], C.cyan, 3.5);
      }
      line([[-2, -sx * 16], [10, -sx * 34]], C.cyan, 10);
      line([[-2, -sx * 16], [10, -sx * 34]], C.xnavy, 5);
    } else {
      ell(6, 0, 29, 22, C.xnavy); ctx.lineWidth = 4.5; ctx.strokeStyle = C.cyan; ctx.stroke();
      circle(-9, 0, 4.5, C.cyan);
      for (const [ky, len] of [[-11, 22], [-4, 27], [4, 27], [11, 21]]) {
        line([[-6, ky * 0.45], [len, ky]], C.cyan, 4.2);
        circle(len, ky, 2.8, '#B4F3FF');
      }
      line([[-5, -sx * 6], [6, -sx * 17]], C.cyan, 4.2);
    }
    ctx.restore();
    return;
  }
  if (fFin != null) {
    // Fist + upright pointing index finger
    ctx.save(); ctx.rotate(fFin - fAng);
    rr(-10, -86, 22, 82, 11); ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 4.2; ctx.strokeStyle = C.ink; ctx.stroke();
    line([[-3, -52], [4, -52]], C.ink, 2.5);
    ctx.restore();
    ctx.beginPath(); ctx.ellipse(2, 2, 26, 23, 0, 0, TAU); ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 4.2; ctx.strokeStyle = C.ink; ctx.stroke();
    for (const fy of [-11, -2, 7]) {
      rr(8, fy - 4, 15, 9, 4.5); ctx.fillStyle = C.skinShade; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = C.ink; ctx.stroke();
    }
    ctx.beginPath(); ctx.ellipse(2, -sx * 18, 13, 8, -0.4 * sx, 0, TAU); ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 3.5; ctx.strokeStyle = C.ink; ctx.stroke();
  } else if (open) {
    // Open 5-finger waving hand
    for (const [fy, fl, fa] of [[-14, 34, -0.32], [-6, 42, -0.1], [3, 44, 0.06], [12, 36, 0.24]]) {
      ctx.save(); ctx.translate(14, fy); ctx.rotate(fa);
      rr(0, -5.5, fl, 11, 5.5); ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 3.8; ctx.strokeStyle = C.ink; ctx.stroke();
      ctx.restore();
    }
    ctx.save(); ctx.translate(2, -sx * 14); ctx.rotate(-sx * 0.95);
    rr(0, -5.5, 28, 11, 5.5); ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 3.8; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.ellipse(4, 0, 23, 21, 0, 0, TAU); ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 4.2; ctx.strokeStyle = C.ink; ctx.stroke();
  } else {
    // Natural relaxed palm with curved finger seams & thumb
    ctx.beginPath(); ctx.ellipse(6, 0, 28, 22, 0, 0, TAU); ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 4.2; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(-1, -sx * 19, 13, 8, -0.45 * sx, 0, TAU); ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 3.5; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    for (const fy of [-7, 1, 9]) { ctx.beginPath(); ctx.moveTo(15, fy); ctx.lineTo(29, fy); ctx.stroke(); }
  }
  ctx.restore();
}
function arm(side, pose, finger, xr) {
  const safeP = safeArmPose(pose, ARM.down);
  const sx = side, sh = [126 * sx, -166], e = [safeP.e[0] * sx, safeP.e[1]], h = [safeP.h[0] * sx, safeP.h[1]];
  const ang = Math.atan2(h[1] - e[1], h[0] - e[0]);
  if (xr) {
    taperedLimbPath(sh[0], sh[1], 24, e[0], e[1], 20); ctx.fillStyle = C.xnavy; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.cyan; ctx.stroke();
    taperedLimbPath(e[0], e[1], 20, h[0], h[1], 15); ctx.fillStyle = C.xnavy; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.cyan; ctx.stroke();
    xBone(sh[0], sh[1], e[0], e[1], 10, 7);
    const fnx = -(h[1] - e[1]), fny = h[0] - e[0], fl = Math.hypot(fnx, fny) || 1;
    const ox = (fnx / fl) * 5.5, oy = (fny / fl) * 5.5;
    xBone(e[0] + ox, e[1] + oy, h[0] - Math.cos(ang) * 12 + ox, h[1] - Math.sin(ang) * 12 + oy, 5.5, 3.5);
    xBone(e[0] - ox, e[1] - oy, h[0] - Math.cos(ang) * 12 - ox, h[1] - Math.sin(ang) * 12 - oy, 5.5, 3.5);
    circle(sh[0], sh[1], 13, C.xnavy); ctx.lineWidth = 4; ctx.strokeStyle = C.cyan; ctx.beginPath(); ctx.arc(sh[0], sh[1], 13, 0, TAU); ctx.stroke(); circle(sh[0], sh[1], 6.5, C.cyan);
    circle(e[0], e[1], 10, C.xnavy); ctx.lineWidth = 3.8; ctx.strokeStyle = C.cyan; ctx.beginPath(); ctx.arc(e[0], e[1], 10, 0, TAU); ctx.stroke(); circle(e[0], e[1], 5, C.cyan);
    ctx.save(); ctx.translate(h[0], h[1]); drawHand(sx, ang, finger, !!safeP.open, true); ctx.restore();
    return;
  }
  // Tapered upper arm + forearm (r1=18 at shoulder so skin never peeks out of the sleeve)
  ctx.lineWidth = 9; ctx.strokeStyle = C.ink; ctx.lineJoin = 'round';
  taperedLimbPath(sh[0], sh[1], 18, e[0], e[1], 19); ctx.stroke();
  taperedLimbPath(e[0], e[1], 19, h[0], h[1], 14); ctx.stroke();
  taperedLimbPath(sh[0], sh[1], 18, e[0], e[1], 19); ctx.fillStyle = C.skin; ctx.fill();
  taperedLimbPath(e[0], e[1], 19, h[0], h[1], 14); ctx.fillStyle = C.skin; ctx.fill();
  // Clean angled short T-shirt sleeve with smooth rounded shoulder cap
  const u1 = [lerp(sh[0], e[0], 0.54), lerp(sh[1], e[1], 0.54)];
  const adx = u1[0] - sh[0], ady = u1[1] - sh[1], alen = Math.hypot(adx, ady) || 1;
  const ux = adx / alen, uy = ady / alen;
  const ax = -uy, ay = ux;
  const shBack = [sh[0] - ux * 22, sh[1] - uy * 22];
  ctx.beginPath();
  ctx.moveTo(sh[0] + ax * 33, sh[1] + ay * 33);
  ctx.lineTo(u1[0] + ax * 34, u1[1] + ay * 34);
  ctx.lineTo(u1[0] - ax * 34, u1[1] - ay * 34);
  ctx.lineTo(sh[0] - ax * 33, sh[1] - ay * 33);
  ctx.quadraticCurveTo(shBack[0] - ux * 16, shBack[1] - uy * 16, sh[0] + ax * 33, sh[1] + ay * 33);
  ctx.closePath();
  ctx.fillStyle = sx < 0 ? C.shirtShade : C.shirt; ctx.fill();
  ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.save(); ctx.translate(h[0], h[1]); drawHand(sx, ang, finger, !!safeP.open, false); ctx.restore();
}
function torsoPath() {
  ctx.beginPath();
  ctx.moveTo(-48, -214);
  ctx.bezierCurveTo(-116, -208, -142, -190, -146, -138);
  ctx.lineTo(-128, 196);
  ctx.quadraticCurveTo(-126, 210, -110, 210);
  ctx.lineTo(110, 210);
  ctx.quadraticCurveTo(126, 210, 128, 196);
  ctx.lineTo(146, -138);
  ctx.bezierCurveTo(142, -190, 116, -208, 48, -214);
  ctx.closePath();
}
function skeletonTorso(pulse, organ = 'stomach') {
  ctx.save(); torsoPath(); ctx.clip();
  ctx.fillStyle = C.xnavy; ctx.fillRect(-170, -220, 340, 440);

  // Subtle thoracic/lumbar spine column behind ribs & organs
  for (let y = -196; y <= 145; y += 26) {
    const w = y < 20 ? 24 : 30;
    rr(-w / 2, y, w, 19, 6);
    ctx.fillStyle = C.cyan;
    ctx.globalAlpha = y < 50 ? 0.52 : 0.85;
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Collarbones (clavicles) connecting sternum notch to shoulder sockets
  ctx.strokeStyle = C.cyan; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const sd of [-1, 1]) {
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(sd * 14, -184);
    ctx.bezierCurveTo(sd * 48, -198, sd * 92, -172, sd * 126, -172);
    ctx.stroke();
    circle(sd * 16, -184, 7, C.cyan);
  }

  // Tapered ribcage (6 anatomical pairs + floating rib pair)
  const ribSpecs = [
    [-162, 88, -158, -128],
    [-136, 118, -128, -96],
    [-108, 134, -98, -62],
    [-80, 136, -68, -28],
    [-52, 126, -40, 4],
    [-26, 108, -14, 34],
  ];
  for (const [yIn, xMax, yOut, yTip] of ribSpecs) {
    for (const sd of [-1, 1]) {
      ctx.strokeStyle = C.cyan;
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(sd * 12, yIn);
      ctx.bezierCurveTo(sd * (xMax * 0.9), yIn - 10, sd * xMax, yOut, sd * (xMax * 0.72), yTip);
      ctx.stroke();
      ctx.save(); ctx.globalAlpha = 0.45; ctx.strokeStyle = '#B4F3FF'; ctx.lineWidth = 3; ctx.stroke(); ctx.restore();
    }
  }
  // Floating lower ribs
  for (const sd of [-1, 1]) {
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 8.5;
    ctx.beginPath(); ctx.moveTo(sd * 18, 42); ctx.quadraticCurveTo(sd * 86, 48, sd * 78, 72); ctx.stroke();
  }

  // Sternum (central breastbone)
  ctx.fillStyle = C.xnavy; ctx.strokeStyle = C.cyan; ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(-14, -188); ctx.lineTo(14, -188); ctx.lineTo(10, -40); ctx.lineTo(0, -24); ctx.lineTo(-10, -40);
  ctx.closePath();
  ctx.fill(); ctx.stroke();

  // Symmetrical butterfly pelvic girdle + sacrum + hip sockets
  ctx.fillStyle = C.xnavy; ctx.strokeStyle = C.cyan; ctx.lineWidth = 7;
  for (const sd of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sd * 14, 150);
    ctx.bezierCurveTo(sd * 56, 118, sd * 128, 132, sd * 122, 178);
    ctx.bezierCurveTo(sd * 116, 206, sd * 92, 214, sd * 66, 208);
    ctx.bezierCurveTo(sd * 42, 216, sd * 20, 206, sd * 12, 182);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    // Pelvic wing cutout (obturator foramen)
    ctx.beginPath(); ctx.ellipse(sd * 48, 184, 15, 11, sd * 0.25, 0, TAU);
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 4; ctx.stroke();
  }
  // Sacrum keystone
  ctx.beginPath(); ctx.moveTo(-16, 138); ctx.lineTo(16, 138); ctx.lineTo(9, 186); ctx.lineTo(-9, 186); ctx.closePath();
  ctx.fillStyle = C.cyan; ctx.fill();

  // Organ cutaway
  if (organ === 'stomach') {
    line([[0, -210], [-4, -84]], C.pink, 20);
    stomach(20, 10, 0.78, pulse);
  } else if (organ === 'heart') {
    heart(16, -54, 0.96, pulse);
  } else if (organ === 'lungs') {
    for (const sd of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sd * 12, -150);
      ctx.bezierCurveTo(sd * 88, -148, sd * 102, -62, sd * 84, -22);
      ctx.quadraticCurveTo(sd * 48, -10, sd * 14, -28);
      ctx.closePath();
      ctx.fillStyle = C.pink; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.pinkDark; ctx.stroke();
    }
    line([[0, -210], [0, -135]], C.pinkLight, 14);
  } else if (organ === 'nerves' || organ === 'brain') {
    // Glowing golden-cyan spinal cord & branching neural pathways
    glow(C.cyan, 14, () => {
      line([[0, -210], [0, 170]], C.yellow, 8);
      for (const y of [-150, -100, -50, 0, 50, 100]) {
        for (const sd of [-1, 1]) {
          ctx.beginPath(); ctx.moveTo(0, y);
          ctx.quadraticCurveTo(sd * 56, y - 14, sd * 112, y + 18);
          ctx.strokeStyle = C.cyan; ctx.lineWidth = 4; ctx.stroke();
          circle(sd * 112, y + 18, 4.5, C.yellow);
        }
      }
    });
  } else if (organ === 'digestive') {
    line([[0, -210], [-4, -84]], C.pink, 20);
    stomach(20, 10, 0.72, pulse);
    ctx.strokeStyle = C.pinkLight; ctx.lineWidth = 22; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(32, 86); ctx.bezierCurveTo(-90, 96, -90, 140, 68, 140);
    ctx.bezierCurveTo(90, 165, -80, 168, -60, 198);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save(); ctx.globalAlpha = 0.85; torsoPath(); ctx.strokeStyle = C.cyan; ctx.lineWidth = 6.5; ctx.stroke(); ctx.restore();
}
function head(o) {
  ctx.save(); ctx.translate(0, -354);
  // Sculpted angular 'What If...?' comic hair crown with crisp ink contour
  ctx.beginPath();
  ctx.moveTo(-102, -16);
  ctx.lineTo(-108, -74);
  ctx.quadraticCurveTo(-112, -112, -88, -134);
  ctx.lineTo(-42, -158);
  ctx.quadraticCurveTo(10, -168, 66, -150);
  ctx.lineTo(104, -116);
  ctx.quadraticCurveTo(114, -76, 102, -16);
  ctx.closePath();
  ctx.fillStyle = C.hair; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();

  // Ears with crisp ink outline & inner crease
  for (const sd of [-1, 1]) {
    ctx.beginPath(); ctx.ellipse(sd * 98, 12, 18, 28, sd * 0.08, 0, TAU);
    ctx.fillStyle = sd < 0 ? C.skinShade : C.skin; ctx.fill();
    ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.arc(sd * 99, 12, 9, sd < 0 ? -0.9 : 2.2, sd < 0 ? 1.1 : 4.2);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 3.5; ctx.stroke();
  }

  // Faceted angular comic jawline & cheekbones (matches uploaded reference portrait)
  const faceShape = () => {
    ctx.beginPath();
    ctx.moveTo(-94, -46);
    ctx.lineTo(-96, 16);
    ctx.lineTo(-82, 74);
    ctx.lineTo(-42, 118);
    ctx.quadraticCurveTo(0, 130, 42, 118);
    ctx.lineTo(82, 74);
    ctx.lineTo(96, 16);
    ctx.lineTo(94, -46);
    ctx.quadraticCurveTo(88, -96, 0, -98);
    ctx.quadraticCurveTo(-88, -96, -94, -46);
    ctx.closePath();
  };
  faceShape(); ctx.fillStyle = C.skin; ctx.fill();

  // Two-tone cel-shaded shadow planes (left temple, cheekbone hollow, nose side, right rim highlight)
  ctx.save(); faceShape(); ctx.clip();
  ctx.beginPath();
  ctx.moveTo(-104, -104); ctx.lineTo(-22, -104);
  ctx.lineTo(-26, -34); ctx.lineTo(-54, -4); ctx.lineTo(-42, 54); ctx.lineTo(-18, 132);
  ctx.lineTo(-104, 132); ctx.closePath();
  ctx.fillStyle = C.skinShade; ctx.fill();
  ctx.beginPath(); ctx.moveTo(86, -42); ctx.lineTo(96, 16); ctx.lineTo(82, 74); ctx.lineTo(66, 94);
  ctx.lineTo(74, 68); ctx.lineTo(82, 16); ctx.closePath();
  ctx.fillStyle = C.skinHi; ctx.fill();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.globalAlpha = 0.42;
  ctx.beginPath(); ctx.moveTo(-80, 42); ctx.lineTo(-56, 76); ctx.moveTo(80, 42); ctx.lineTo(56, 76); ctx.stroke();
  ctx.restore();

  faceShape(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();

  if (o.xray && o.organ === 'brain') {
    // Cranial X-ray cutaway revealing pulsing cel-shaded brain & synaptic sparks
    ctx.save();
    ctx.beginPath(); ctx.ellipse(0, -68, 72, 50, 0, 0, TAU);
    ctx.fillStyle = C.xnavy; ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = C.cyan; ctx.stroke();
    ctx.clip();
    const sc = 0.56 * (1 + (o.pulse || 0) * 0.08);
    ctx.save(); ctx.translate(0, -66); ctx.scale(sc, sc);
    ctx.beginPath(); ctx.ellipse(-28, 0, 46, 52, -0.1, 0, TAU); ctx.ellipse(28, 0, 46, 52, 0.1, 0, TAU);
    ctx.fillStyle = C.pink; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.pinkDark; ctx.stroke();
    line([[-36, -18], [-12, -4], [-34, 18]], C.pinkDark, 5);
    line([[36, -18], [12, -4], [34, 18]], C.pinkDark, 5);
    ctx.restore();
    circle(-26, -82, 4, C.yellow); circle(24, -58, 4, C.cyan);
    ctx.restore();
  }

  // Front hair sweep + single curved forehead strand + warm golden-amber right rim highlight
  ctx.beginPath();
  ctx.moveTo(-98, -22);
  ctx.lineTo(-96, -78);
  ctx.quadraticCurveTo(-88, -124, -44, -148);
  ctx.quadraticCurveTo(10, -160, 68, -142);
  ctx.quadraticCurveTo(108, -118, 102, -32);
  ctx.lineTo(92, -38);
  ctx.quadraticCurveTo(86, -84, 52, -92);
  ctx.lineTo(-42, -90);
  ctx.quadraticCurveTo(-78, -86, -92, -34);
  ctx.closePath();
  ctx.fillStyle = C.hair; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-48, -91); ctx.quadraticCurveTo(-56, -64, -48, -46); ctx.quadraticCurveTo(-39, -62, -32, -91);
  ctx.closePath(); ctx.fillStyle = C.hair; ctx.fill();
  ctx.strokeStyle = C.hairHi; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-58, -118); ctx.quadraticCurveTo(4, -134, 58, -116); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-42, -138); ctx.quadraticCurveTo(14, -152, 64, -134); ctx.stroke();
  ctx.strokeStyle = C.hairRim; ctx.lineWidth = 3.2;
  ctx.beginPath(); ctx.moveTo(64, -142); ctx.quadraticCurveTo(100, -116, 102, -56); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(82, -108); ctx.quadraticCurveTo(96, -84, 96, -48); ctx.stroke();

  // Heavy angled comic eyebrows (brow 0..1 raises; smirk & frown tilt asymmetrically)
  const br = (o.brow || 0) * 14, tl = o.smirk ? 1 : 0, fr = o.frown ? 1 : 0;
  for (const sd of [-1, 1]) {
    const raise = br + (sd > 0 ? tl * 9 : -tl * 3) + (fr && sd > 0 ? 5 : 0);
    const dip = fr ? (sd < 0 ? 11 : 4) : 0;
    ctx.beginPath();
    if (sd < 0) {
      ctx.moveTo(-74, -22 - raise); ctx.lineTo(-18, -32 - raise + dip);
      ctx.lineTo(-16, -18 - raise + dip); ctx.lineTo(-70, -10 - raise);
    } else {
      ctx.moveTo(18, -34 - raise + dip); ctx.lineTo(74, -22 - raise);
      ctx.lineTo(70, -10 - raise); ctx.lineTo(16, -18 - raise + dip);
    }
    ctx.closePath();
    ctx.fillStyle = C.hair; ctx.fill(); ctx.lineWidth = 3.5; ctx.strokeStyle = C.ink; ctx.stroke();
  }

  // Expressive almond comic eyes with steel-blue irises, wink & squint states
  const look = o.look || 0;
  if (o.eyes === 'wide') {
    for (const sd of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(sd * 40, -2, 22, 16, 0, 0, TAU);
      ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke();
      circle(sd * 40, -1, 10, '#5A7D9A'); circle(sd * 40, -1, 5, C.ink); circle(sd * 40 + 3, -4, 3, C.white);
    }
  } else if (o.eyes === 'closed') {
    for (const sd of [-1, 1]) { ctx.beginPath(); ctx.arc(sd * 40, -2, 14, 0.15 * Math.PI, 0.85 * Math.PI); ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.stroke(); }
  } else {
    for (const sd of [-1, 1]) {
      if (o.eyes === 'wink' && sd > 0) {
        ctx.beginPath(); ctx.arc(sd * 40, 2, 16, 1.15 * Math.PI, 1.85 * Math.PI);
        ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.stroke();
        continue;
      }
      ctx.beginPath();
      const topY = o.eyes === 'squint' ? -6 : -13;
      ctx.moveTo(sd * 40 - 20, -1);
      ctx.quadraticCurveTo(sd * 40, topY, sd * 40 + 20, -1);
      ctx.quadraticCurveTo(sd * 40, 9, sd * 40 - 20, -1);
      ctx.closePath();
      ctx.fillStyle = C.white; ctx.fill();
      ctx.save(); ctx.clip();
      circle(sd * 40 + look * 4, -1, 8.5, '#5A7D9A');
      circle(sd * 40 + look * 4, -1, 4, C.ink);
      circle(sd * 40 + 3 + look * 4, -3.5, 2.6, C.white);
      ctx.restore();
      ctx.beginPath(); ctx.moveTo(sd * 40 - 21, -1); ctx.quadraticCurveTo(sd * 40, topY - 1, sd * 40 + 21, -1);
      ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.stroke();
    }
  }

  // Sculpted comic nose with side cel shadow
  ctx.beginPath(); ctx.moveTo(-2, -4); ctx.lineTo(-14, 34); ctx.lineTo(14, 38); ctx.lineTo(6, -4); ctx.closePath();
  ctx.fillStyle = C.skinShade; ctx.globalAlpha = 0.65; ctx.fill(); ctx.globalAlpha = 1;
  ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(-12, 34); ctx.quadraticCurveTo(0, 42, 12, 34); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-16, 28); ctx.quadraticCurveTo(-20, 34, -14, 38); ctx.moveTo(16, 28); ctx.quadraticCurveTo(20, 34, 14, 38); ctx.stroke();

  // Signature sculpted thick mustache + angular anchor goatee
  ctx.fillStyle = C.hair; ctx.strokeStyle = C.ink; ctx.lineWidth = 3.5; ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-46, 62); ctx.quadraticCurveTo(-26, 42, 0, 48); ctx.quadraticCurveTo(26, 42, 46, 62);
  ctx.lineTo(42, 68); ctx.quadraticCurveTo(20, 56, 0, 58); ctx.quadraticCurveTo(-20, 56, -42, 68);
  ctx.closePath(); ctx.fill(); ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-14, 86); ctx.lineTo(14, 86); ctx.lineTo(22, 108); ctx.lineTo(46, 86); ctx.lineTo(52, 92);
  ctx.quadraticCurveTo(30, 124, 0, 128); ctx.quadraticCurveTo(-30, 124, -52, 92); ctx.lineTo(-46, 86);
  ctx.lineTo(-22, 108); ctx.closePath(); ctx.fill(); ctx.stroke();

  // Mouth expressions inside goatee window: 'smile' | 'smirk' | 'chew' | 'o' | 'flat' | 'grin' | 'closed' | 'narrow' | 'open' | 'wide'
  const m = o.mouth || 'smile'; ctx.lineCap = 'round'; ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5;
  if (m === 'closed') { ctx.beginPath(); ctx.moveTo(-16, 73); ctx.lineTo(16, 73); ctx.stroke(); }
  if (m === 'narrow') {
    ctx.beginPath(); ctx.ellipse(0, 74, 18, 6, 0, 0, TAU); ctx.fillStyle = C.mouth; ctx.fill(); ctx.lineWidth = 3.5; ctx.stroke();
    rr(-12, 68, 24, 4, 2); ctx.fillStyle = C.white; ctx.fill();
  }
  if (m === 'open') {
    ctx.beginPath(); ctx.ellipse(0, 75, 20, 11, 0, 0, TAU); ctx.fillStyle = C.mouth; ctx.fill(); ctx.lineWidth = 3.5; ctx.stroke();
    rr(-14, 65, 28, 6, 3); ctx.fillStyle = C.white; ctx.fill();
    ell(0, 82, 11, 4, C.pink);
  }
  if (m === 'wide') {
    ctx.beginPath(); ctx.ellipse(0, 76, 17, 15, 0, 0, TAU); ctx.fillStyle = C.mouth; ctx.fill(); ctx.lineWidth = 3.5; ctx.stroke();
    rr(-11, 63, 22, 6, 3); ctx.fillStyle = C.white; ctx.fill();
    ell(0, 86, 10, 5, C.pink);
  }
  if (m === 'smile') { ctx.beginPath(); ctx.moveTo(-18, 70); ctx.quadraticCurveTo(0, 82, 18, 70); ctx.stroke(); }
  if (m === 'smirk') { ctx.beginPath(); ctx.moveTo(-16, 73); ctx.quadraticCurveTo(6, 82, 24, 67); ctx.stroke(); }
  if (m === 'flat') {
    if (o.frown) { ctx.beginPath(); ctx.moveTo(-17, 77); ctx.quadraticCurveTo(0, 69, 17, 77); ctx.stroke(); }
    else { ctx.beginPath(); ctx.moveTo(-16, 73); ctx.lineTo(16, 73); ctx.stroke(); }
  }
  if (m === 'chew') {
    const puff = o.chew || 0.7;
    ctx.beginPath(); ctx.moveTo(-16, 74); ctx.quadraticCurveTo(4, 71, 20, 77); ctx.stroke();
    ctx.beginPath(); ctx.arc(38, 72, 22, -0.55, 0.72); ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.stroke();
    ctx.beginPath(); ctx.arc(54, 72, 24, -0.45, 0.55); ctx.lineWidth = 2.8; ctx.stroke();
    if (puff > 0.4) { ctx.beginPath(); ctx.arc(64, 73, 26, -0.35, 0.4); ctx.lineWidth = 2.2; ctx.stroke(); }
  }
  if (m === 'o') {
    ctx.beginPath(); ctx.ellipse(0, 75, 16, 14, 0, 0, TAU); ctx.fillStyle = C.mouth; ctx.fill(); ctx.lineWidth = 3.5; ctx.stroke();
    rr(-10, 62, 20, 6, 3); ctx.fillStyle = C.white; ctx.fill();
    ell(0, 83, 10, 5, C.pink);
  }
  if (m === 'grin') {
    ctx.beginPath(); ctx.moveTo(-24, 66); ctx.quadraticCurveTo(0, 98, 24, 66); ctx.closePath();
    ctx.fillStyle = C.mouth; ctx.fill(); ctx.lineWidth = 3.5; ctx.stroke();
    ctx.save(); ctx.clip();
    rr(-20, 65, 40, 10, 4); ctx.fillStyle = C.white; ctx.fill();
    ell(0, 90, 13, 8, C.pink);
    ctx.restore();
    ctx.beginPath(); ctx.moveTo(-24, 66); ctx.quadraticCurveTo(0, 98, 24, 66); ctx.closePath(); ctx.lineWidth = 3.5; ctx.stroke();
  }
  ctx.restore();
}
let _splitBottomY = 0;

/**
 * The hero V3. o = { x, y, s, t (optional film time for breathing/blink/lip-sync),
 *   arm (pose), armL (left pose), finger (rad or null),
 *   eyes ('n'|'wide'|'closed'|'wink'|'squint'), mouth ('smile'|'smirk'|'chew'|'o'|'flat'|'grin'|'talk'),
 *   lipSync (bool), headTilt (rad), lean (rad), rim ('cyan'|'gold'|'red'|'none'),
 *   chew, brow, smirk, frown, look (-1..1), xray (bool), organ ('stomach'|'heart'|'lungs'|'brain'|'nerves'|'digestive'|'none'),
 *   pulse (0..1), shadow (bool), holding: (x, y) => ..., inside: [x, y, rot] }
 */
export function man(o) {
  const rawO = o && typeof o === 'object' ? o : {};
  const ox = fin(rawO.x, SAFE.cx);
  const oy = fin(rawO.y, SAFE.cy + 160);
  let os = Math.max(0.05, fin(rawO.s, 1));
  if (_splitBottomY > 0 && !IS_WIDE) {
    const availHeadToCap = Math.max(240, 1290 - (_splitBottomY + 26));
    if (os * 660 > availHeadToCap) os = Math.max(0.48, availHeadToCap / 660);
  }
  const opts = { ...rawO, x: ox, y: oy, s: os };
  if (opts.xrayMix != null) {
    const mix = clamp(fin(opts.xrayMix, 0));
    if (mix > 0 && mix < 1) {
      man({ ...opts, xray: false, xrayMix: undefined });
      const scanY = lerp(-520, 660, mix);
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox - 360 * os, oy - 560 * os, 720 * os, (scanY + 560) * os);
      ctx.clip();
      man({ ...opts, xray: true, xrayMix: undefined });
      ctx.restore();
      ctx.save();
      glow(C.cyan, 18, () => {
        ctx.fillStyle = C.cyan; ctx.fillRect(ox - 240 * os, oy + scanY * os - 4, 480 * os, 8);
        ctx.fillStyle = C.white; ctx.fillRect(ox - 240 * os, oy + scanY * os - 2, 480 * os, 4);
      });
      ctx.restore();
      return;
    }
    o = { ...opts, xray: mix >= 1, xrayMix: undefined };
  } else {
    o = opts;
  }
  const s = o.s, XR = !!o.xray;
  const t = o.t != null && Number.isFinite(Number(o.t)) ? Number(o.t) : null;
  // Idle breathing, deterministic blinking, speaking cadence & lip-sync when t is provided
  let effEyes = o.eyes || 'n', effMouth = o.mouth || 'smile';
  let breathSc = 1, shoulderLift = 0, talkBob = 0;
  if (t != null) {
    const breath = Math.sin(t * 2.6);
    breathSc = 1 + 0.008 * breath;
    shoulderLift = -2.5 * breath;
    const slot = Math.floor(t / 3.7), localT = t - slot * 3.7;
    const blinkAt = 1.6 + rnd(slot + 91) * 1.4;
    if (effEyes === 'n' && localT >= blinkAt && localT <= blinkAt + 0.14) effEyes = 'closed';
    if (o.talking !== false && isSpeakingAt(t)) talkBob = Math.sin(t * 18) * 2.2;
    if (o.lipSync || effMouth === 'talk') effMouth = mouthShapeAt(t);
  }
  const effMo = o.mocap ? mocapPose(o.mocap, t ?? 0, { speed: fin(o.mocapSpeed, 1) }) : {};
  const m = { ...effMo, ...o };
  const effO = {
    ...m,
    eyes: m.eyes || effEyes,
    mouth: m.mouth || effMouth,
    brow: fin(m.brow, 0),
    look: fin(m.look, 0),
    chew: fin(m.chew, 0.7),
    pulse: fin(m.pulse, 0),
  };
  // Hair crown peaks at local y = -522. Clamp o.y so Tony's hair never collides with top K.pill or splitHook bar.
  const crownOffset = 528 * s;
  const splitFloor = (_splitBottomY > 0 && !IS_WIDE) ? (_splitBottomY + 26 + crownOffset) : 0;
  const minAllowedY = Math.max((SAFE.manMinHeadY || (IS_WIDE ? 138 : 205)) + crownOffset, splitFloor);
  const effY = (_splitBottomY > 0 && !IS_WIDE) ? Math.max(o.y, minAllowedY) : (o.allowTopClip ? o.y : Math.max(o.y, minAllowedY));
  // Use IK targets when provided so Tony's arms physically reach props cleanly
  const leftArmPose = Array.isArray(m.reachL) && m.reachL.length >= 2
    ? ikArmPose([(fin(m.reachL[0], o.x) - o.x) / s, (fin(m.reachL[1], effY) - effY) / s], -1)
    : safeArmPose(m.armL || effMo.armL, m.arm === ARM.shrug ? ARM.shrug : ARM.down);
  const rightArmPose = Array.isArray(m.reachR) && m.reachR.length >= 2
    ? ikArmPose([(fin(m.reachR[0], o.x) - o.x) / s, (fin(m.reachR[1], effY) - effY) / s], 1)
    : safeArmPose(m.arm || effMo.arm, ARM.down);

  ctx.save(); ctx.translate(o.x, effY); ctx.scale(s, s);
  if (o.shadow) ell(0, 636, 152, 22, 'rgba(26, 26, 30, 0.16)');
  if (XR) {
    // Tapered organic x-ray leg silhouette + bones
    for (const [sd, xOut, xIn] of [[-1, -124, -10], [1, 124, 10]]) {
      const cx = (xOut + xIn) / 2;
      ctx.beginPath();
      ctx.moveTo(xIn, 192);
      ctx.lineTo(xOut, 188);
      ctx.quadraticCurveTo(xOut - sd * 4, 390, xOut - sd * 14, 584);
      ctx.lineTo(xIn + sd * 10, 584);
      ctx.quadraticCurveTo(xIn + sd * 4, 380, xIn, 192);
      ctx.closePath();
      ctx.fillStyle = C.xnavy; ctx.fill(); ctx.lineWidth = 5.5; ctx.strokeStyle = C.cyan; ctx.stroke();

      xBone(cx, 206, cx, 384, 14, 10);
      circle(cx, 204, 13, C.xnavy); ctx.lineWidth = 4; ctx.strokeStyle = C.cyan; ctx.beginPath(); ctx.arc(cx, 204, 13, 0, TAU); ctx.stroke(); circle(cx, 204, 6.5, C.cyan);
      xBone(cx - sd * 6, 416, cx - sd * 6, 578, 11.5, 6.5);
      xBone(cx + sd * 13, 424, cx + sd * 13, 576, 5, 3.5);
      ell(cx, 398, 15, 17, C.xnavy); ctx.lineWidth = 4; ctx.strokeStyle = C.cyan; ctx.beginPath(); ctx.ellipse(cx, 398, 15, 17, 0, 0, TAU); ctx.stroke();
      circle(cx, 398, 7.5, C.cyan);

      const fx = sd < 0 ? -130 : 8;
      rr(fx, 586, 122, 46, [20, 20, 12, 12]); ctx.fillStyle = C.xnavy; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.cyan; ctx.stroke();
      circle(cx, 592, 8.5, C.cyan);
      for (const tx of [-26, -7, 11, 28]) {
        line([[cx, 596], [cx + sd * 4 + tx, 616]], C.cyan, 4);
        circle(cx + sd * 4 + tx, 620, 3.2, '#B4F3FF');
      }
    }
    rr(-34, -252, 68, 66, 20); ctx.fillStyle = C.xnavy; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = C.cyan; ctx.stroke();
    for (let y = -242; y < -196; y += 17) { rr(-12, y, 24, 12, 5); ctx.fillStyle = C.cyan; ctx.fill(); }
  } else {
    // Tailored tapered trousers with subtle knee crease & cuff hem
    for (const [sd, xOut, xIn] of [[-1, -124, -8], [1, 124, 8]]) {
      ctx.beginPath();
      ctx.moveTo(xIn, 196);
      ctx.lineTo(xOut, 196);
      ctx.quadraticCurveTo(xOut - sd * 4, 390, xOut - sd * 14, 586);
      ctx.lineTo(xIn + sd * 10, 586);
      ctx.quadraticCurveTo(xIn + sd * 4, 380, xIn, 196);
      ctx.closePath();
      ctx.fillStyle = C.pants; ctx.fill();
      if (sd > 0) {
        ctx.save(); ctx.clip();
        ctx.fillStyle = C.pantsShade; ctx.fillRect(4, 196, 36, 400);
        ctx.restore();
      }
      ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke();
      // Subtle cuff fold line
      line([[xOut - sd * 13, 574], [xIn + sd * 9, 574]], C.pantsShade, 3);
    }
    // Layered sneakers with dark toe/heel cap, cyan lace ticks & white midsole
    for (const [sx, fx] of [[-1, -132], [1, 8]]) {
      rr(fx, 582, 124, 52, [22, 22, 12, 12]); ctx.fillStyle = C.shirt; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke();
      rr(fx + (sx < 0 ? 2 : 84), 592, 38, 24, 10); ctx.fillStyle = C.pantsShade; ctx.fill();
      rr(fx, 616, 124, 18, [0, 0, 12, 12]); ctx.fillStyle = C.bg; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke();
      line([[fx + (sx < 0 ? 44 : 36), 596], [fx + (sx < 0 ? 84 : 76), 596]], C.cyan, 4.5);
      line([[fx + (sx < 0 ? 48 : 40), 604], [fx + (sx < 0 ? 78 : 70), 604]], C.cyan, 3.5);
    }
    rr(-36, -250, 72, 60, 20); ctx.fillStyle = C.skin; ctx.fill();
    ctx.beginPath(); ctx.moveTo(-36, -248); ctx.lineTo(18, -248); ctx.lineTo(-10, -192); ctx.lineTo(-36, -192); ctx.closePath();
    ctx.fillStyle = C.skinShade; ctx.fill();
    rr(-36, -250, 72, 60, 20); ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke();
  }
  // Upper body group (supports lean, breathing, headTilt, and rim lighting)
  ctx.save();
  const leanAng = fin(m.lean, 0);
  if (leanAng) { ctx.translate(0, 190); ctx.rotate(leanAng); ctx.translate(0, -190); }
  ctx.translate(0, shoulderLift + talkBob * 0.4);
  ctx.scale(1, breathSc);

  arm(-1, leftArmPose, null, XR);
  if (XR) skeletonTorso(fin(o.pulse, 0), o.organ || 'stomach');
  else {
    torsoPath(); ctx.fillStyle = C.shirt; ctx.fill();
    ctx.save(); torsoPath(); ctx.clip();
    ctx.beginPath(); ctx.moveTo(-175, -220); ctx.lineTo(-15, -220); ctx.quadraticCurveTo(-55, 10, -125, 220); ctx.lineTo(-175, 220); ctx.closePath();
    ctx.fillStyle = C.shirtShade; ctx.fill();
    ctx.beginPath(); ctx.moveTo(95, -220); ctx.quadraticCurveTo(75, 0, 105, 220); ctx.lineTo(200, 220); ctx.lineTo(200, -220); ctx.closePath();
    ctx.fillStyle = C.shirtShade; ctx.fill();
    ctx.restore();
    torsoPath(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    // Crew-neck collar + subtle cyan pulse-wave chest emblem
    ctx.beginPath(); ctx.ellipse(0, -214, 48, 25, 0, 0, Math.PI); ctx.fillStyle = C.skin; ctx.fill();
    ctx.strokeStyle = C.shirtShade; ctx.lineWidth = 11; ctx.stroke();
    ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.stroke();
    line([[34, -108], [46, -108], [52, -124], [60, -90], [67, -116], [73, -108], [86, -108]], C.cyan, 4.5);
  }

  // Directional rim highlight on right contour of torso & head
  const rimCol = o.rim === 'cyan' ? C.rimCyan : o.rim === 'gold' ? C.rimGold : o.rim === 'red' ? '#FF5D6C' : null;
  if (rimCol && !XR) {
    ctx.save();
    ctx.strokeStyle = rimCol; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.moveTo(118, -192); ctx.quadraticCurveTo(164, -172, 166, -104); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(114, 24); ctx.lineTo(118, 188); ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  const hTilt = fin(o.headTilt, 0);
  if (hTilt) { ctx.translate(0, -240); ctx.rotate(hTilt); ctx.translate(0, 240); }
  ctx.translate(0, talkBob * 0.6);
  head(effO);
  if (rimCol) {
    ctx.save(); ctx.translate(0, -354);
    ctx.strokeStyle = rimCol; ctx.lineWidth = 4.5; ctx.lineCap = 'round'; ctx.globalAlpha = 0.88;
    ctx.beginPath(); ctx.moveTo(64, -142); ctx.quadraticCurveTo(106, -116, 102, -32); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(95, -24); ctx.lineTo(96, 16); ctx.lineTo(82, 74); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  const ra = rightArmPose;
  arm(1, ra, m.finger ?? null, XR);
  if (typeof o.holding === 'function') {
    ctx.save();
    try { o.holding(ra.h[0] - 34, ra.h[1] - 14); } catch (e) { console.warn('[kit] man.holding error:', e); } finally { ctx.restore(); }
  }
  if (Array.isArray(o.inside) && o.inside.length >= 2) gum(o.inside[0], o.inside[1], 0.5, fin(o.inside[2], 0));
  ctx.restore();
  ctx.restore();
}
/** follow FOOD_PATH: u 0..1 → [x, y] in the man's local coords */
export function foodAt(u) {
  const P = FOOD_PATH, n = P.length - 1, k = clamp(u) * n, i = Math.min(n - 1, Math.floor(k)), f = k - i;
  return [lerp(P[i][0], P[i + 1][0], f), lerp(P[i][1], P[i + 1][1], f)];
}

// ═════════════════════════ V3 SCIENCE & EXPLAINER PROPS ═════════════════════════
/** Circular magnifying glass / microscope inset with drop shadow, glare arc & clipped zoomed content */
export function loupe(x, y, r = 240, drawInside, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy), fr = Math.max(24, fin(r, 240));
  const label = cleanText(cfg.label || '');
  const borderCol = safeColor(cfg.borderCol, C.cyan);
  ctx.save();
  shadowPill(fx, fy + fr * 0.92, fr * 0.72, 24, 0.28);
  // Handle
  const hx = fx + fr * 0.68, hy = fy + fr * 0.68;
  line([[hx, hy], [hx + fr * 0.55, hy + fr * 0.55]], C.ink, 34);
  line([[hx, hy], [hx + fr * 0.55, hy + fr * 0.55]], '#354963', 22);
  // Lens backdrop + clipped content
  circle(fx, fy, fr, C.navy);
  ctx.save();
  try {
    ctx.beginPath(); ctx.arc(fx, fy, fr - 6, 0, TAU); ctx.clip();
    if (typeof drawInside === 'function') drawInside(fx, fy, fr);
  } catch (e) {
    console.warn('[kit] loupe drawInside error:', e);
  } finally {
    ctx.restore();
  }
  // Specular glass glare arc + rim
  ctx.beginPath(); ctx.arc(fx, fy, fr - 18, -2.35, -1.55);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 10; ctx.lineCap = 'round'; ctx.stroke();
  ctx.beginPath(); ctx.arc(fx, fy, fr, 0, TAU); ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(fx, fy, fr - 4, 0, TAU); ctx.lineWidth = 5; ctx.strokeStyle = borderCol; ctx.stroke();
  if (label) {
    ctx.font = '900 28px Inter'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(label).width + 44;
    rr(fx - tw / 2, fy + fr - 18, tw, 46, 23); ctx.fillStyle = C.ink; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = borderCol; ctx.stroke();
    ctx.fillStyle = C.white; ctx.fillText(label, fx, fy + fr + 5);
  }
  ctx.restore();
}

/** Bold animated odometer/stat readout with backing badge */
export function counter(x, y, value, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const size = Math.max(12, fin(cfg.size, 76));
  const col = safeColor(cfg.col, C.yellow);
  const label = cleanText(cfg.label || '');
  const fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy);
  const txt = `${cfg.prefix ?? ''}${value ?? ''}${cfg.suffix ?? ''}`;
  ctx.save();
  ctx.font = `900 ${size}px Inter`;
  const tw = Math.max(220, ctx.measureText(txt).width + 72);
  const bh = label ? size + 74 : size + 44;
  rr(fx - tw / 2, fy - bh / 2, tw, bh, 24);
  ctx.fillStyle = C.cardBg; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.cardBorder; ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const ty = label ? fy - 16 : fy;
  ctx.lineWidth = size * 0.16; ctx.strokeStyle = C.ink; ctx.strokeText(txt, fx, ty);
  ctx.fillStyle = col; ctx.fillText(txt, fx, ty);
  if (label) {
    ctx.font = '800 24px Inter'; ctx.fillStyle = '#B9CBE0'; ctx.fillText(label, fx, fy + size * 0.52);
  }
  ctx.restore();
}

/** Clean VS split-card comparison layout so side-by-side beats never collide */
export function compareCard(x, y, w = 880, h = 420, leftSpec = {}, rightSpec = {}, p = 1) {
  const ls = leftSpec && typeof leftSpec === 'object' ? leftSpec : {};
  const rs = rightSpec && typeof rightSpec === 'object' ? rightSpec : {};
  const fw = Math.max(120, fin(w, 880)), fh = Math.max(120, fin(h, 420));
  const k = clamp(fin(p, 1)), half = (fw - 32) / 2;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.scale(lerp(0.9, 1, eob(k)), lerp(0.9, 1, eob(k)));
  for (const [sx, spec, defCol] of [[-fw / 2, ls, C.red], [16, rs, C.cyan]]) {
    const col = safeColor(spec.color, defCol);
    rr(sx, -fh / 2, half, fh, 26); ctx.fillStyle = C.cardBg; ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = col; ctx.stroke();
    ctx.font = '900 30px Inter'; ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(cleanText(spec.title || ''), sx + half / 2, -fh / 2 + 54);
    ctx.font = '900 64px Inter'; ctx.fillStyle = C.white;
    ctx.fillText(cleanText(spec.value || ''), sx + half / 2, 10);
    if (spec.sub) {
      ctx.font = '700 24px Inter'; ctx.fillStyle = '#B9CBE0';
      ctx.fillText(cleanText(spec.sub), sx + half / 2, fh / 2 - 46);
    }
  }
  circle(0, 0, 38, C.yellow); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.font = '900 28px Inter'; ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('VS', 0, 2);
  ctx.restore();
}

/** Circular percentage / countdown ring visualizer */
export function progressRing(x, y, r = 130, frac = 0.75, label = '', col = C.cyan) {
  const fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy), fr = Math.max(10, fin(r, 130));
  const f = clamp(fin(frac, 0)), fcol = safeColor(col, C.cyan);
  ctx.save();
  circle(fx, fy, fr + 18, C.cardBg); ctx.lineWidth = 4; ctx.strokeStyle = C.cardBorder; ctx.stroke();
  ctx.beginPath(); ctx.arc(fx, fy, fr, 0, TAU); ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 24; ctx.stroke();
  glow(fcol, 14, () => {
    ctx.beginPath(); ctx.arc(fx, fy, fr, -Math.PI / 2, -Math.PI / 2 + f * TAU);
    ctx.strokeStyle = fcol; ctx.lineWidth = 24; ctx.lineCap = 'round'; ctx.stroke();
  });
  ctx.font = '900 54px Inter'; ctx.fillStyle = C.white; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(`${Math.round(f * 100)}%`, fx, label ? fy - 14 : fy);
  if (label) { ctx.font = '800 24px Inter'; ctx.fillStyle = '#B9CBE0'; ctx.fillText(cleanText(label), fx, fy + 34); }
  ctx.restore();
}

/** Configurable cel-shaded planet ('earth' | 'mars' | 'jupiter' | 'saturn' | 'sun' | 'moon' | 'blackhole') */
export function planet(x, y, r = 160, type = 'earth', rot = 0) {
  const fr = Math.max(4, fin(r, 160)), fx = fin(x, SAFE.cx), fy = fin(y, SAFE.cy), frot = fin(rot, 0);
  if (type === 'earth') return earth(fx, fy, fr, frot);
  ctx.save(); ctx.translate(fx, fy);
  if (type === 'blackhole') {
    glow('#FF9E64', 28, () => {
      ctx.beginPath(); ctx.ellipse(0, 0, fr * 1.65, fr * 0.42, -0.2, 0, TAU);
      ctx.strokeStyle = C.rimWarm; ctx.lineWidth = 20; ctx.stroke();
    });
    circle(0, 0, fr * 0.78, '#05070B'); ctx.lineWidth = 6; ctx.strokeStyle = C.rimGold; ctx.stroke();
    ctx.restore(); return;
  }
  if (type === 'jupiter' || type === 'saturn') {
    const isSat = type === 'saturn';
    circle(0, 0, fr, isSat ? '#E8C57B' : '#D98A4E');
    ctx.save(); ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.clip();
    const bands = isSat
      ? [[-0.55, '#D4AE5E', 0.18], [-0.15, '#F3DBA0', 0.22], [0.25, '#C89E4C', 0.2], [0.6, '#E2BE70', 0.16]]
      : [[-0.6, '#B85D34', 0.2], [-0.25, '#F0B67D', 0.22], [0.1, '#C96E3D', 0.24], [0.45, '#EAB987', 0.18], [0.72, '#9E4B28', 0.16]];
    for (const [yf, col, hf] of bands) {
      ctx.fillStyle = col; ctx.fillRect(-fr * 1.1, yf * fr, fr * 2.2, hf * fr);
    }
    if (!isSat) ell(fr * 0.22 + Math.sin(frot) * fr * 0.15, fr * 0.24, fr * 0.24, fr * 0.13, '#C9422B', -0.05);
    ctx.beginPath(); ctx.arc(fr * 0.25, fr * 0.2, fr * 1.05, 0, TAU); ctx.fillStyle = 'rgba(8,14,24,0.22)'; ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    if (isSat) {
      ctx.beginPath(); ctx.ellipse(0, 0, fr * 1.75, fr * 0.36, -0.22, -0.2, Math.PI + 0.2);
      ctx.strokeStyle = '#F3DBA0'; ctx.lineWidth = 18; ctx.stroke();
      ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.stroke();
    }
    ctx.restore(); return;
  }
  const cols = {
    mars: ['#D95B43', '#A63A28', '#F28B6B'],
    sun: ['#FFD43B', '#F08C00', '#FFF3BF'],
    moon: ['#C7CEDB', '#96A0B2', '#EEF2F8'],
  }[type] || ['#D95B43', '#A63A28', '#F28B6B'];
  if (type === 'sun') {
    glow(C.yellow, 36, () => circle(0, 0, fr, cols[0]));
    const sg = radGrad(-fr * 0.25, -fr * 0.25, fr * 0.1, 0, 0, fr, [[0, '#FFF8D6'], [0.65, '#FFD43B'], [1, '#F08C00']]);
    circle(0, 0, fr, sg);
    ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.restore(); return;
  }
  circle(0, 0, fr, cols[0]);
  ctx.save(); ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.clip();
  for (let i = 0; i < 4; i++) {
    const cx = ((i * 0.55 - 0.8 + frot * 0.4) % 1.6) * fr;
    circle(cx, (i % 2 ? 0.3 : -0.35) * fr, fr * (0.18 + (i % 3) * 0.08), cols[1]);
  }
  ctx.beginPath(); ctx.arc(fr * 0.25, fr * 0.2, fr * 1.05, 0, TAU); ctx.fillStyle = 'rgba(8,14,24,0.22)'; ctx.fill();
  ctx.beginPath(); ctx.arc(-fr * 0.32, -fr * 0.3, fr * 0.9, 0, TAU); ctx.fillStyle = cols[2]; ctx.globalAlpha = 0.28; ctx.fill(); ctx.globalAlpha = 1;
  ctx.restore();
  ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.restore();
}

/** Animated double-helix DNA strand */
export function dna(x, y, h = 420, t = 0) {
  const fh = Math.max(24, fin(h, 420)), ft = fin(t, 0);
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy) - fh / 2);
  const steps = 12, dy = fh / steps;
  for (let i = 0; i <= steps; i++) {
    const ph = i * 0.55 + ft * 2.5, x1 = Math.sin(ph) * 76, x2 = Math.sin(ph + Math.PI) * 76, yy = i * dy;
    line([[x1, yy], [x2, yy]], 'rgba(255,255,255,0.45)', 6);
    circle(x1, yy, 11, C.cyan); circle(x2, yy, 11, C.pink);
  }
  ctx.restore();
}

/** Animated orbital atom diagram */
export function atom(x, y, r = 160, t = 0) {
  const fr = Math.max(8, fin(r, 160)), ft = fin(t, 0);
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI) / 3;
    ctx.save(); ctx.rotate(ang);
    ctx.beginPath(); ctx.ellipse(0, 0, fr, fr * 0.36, 0, 0, TAU);
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 5; ctx.stroke();
    const ep = ft * 3 + i * 2.1;
    circle(Math.cos(ep) * fr, Math.sin(ep) * fr * 0.36, 12, C.yellow);
    ctx.restore();
  }
  glow(C.red, 16, () => circle(0, 0, 26, C.red));
  circle(-6, -6, 10, C.pinkLight);
  ctx.restore();
}

/** Animated heat/cold thermometer scale */
export function thermometer(x, y, h = 360, frac = 0.7, label = '') {
  const fh = Math.max(90, fin(h, 360));
  const f = clamp(fin(frac, 0.7)), col = f > 0.6 ? C.red : f > 0.3 ? C.yellow : C.cyan;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  rr(-24, -fh / 2, 48, fh - 36, 24); ctx.fillStyle = C.cardBg; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  const fillH = Math.max(20, (fh - 70) * f);
  rr(-12, fh / 2 - 46 - fillH, 24, fillH + 14, 12); ctx.fillStyle = col; ctx.fill();
  glow(col, 14, () => circle(0, fh / 2 - 22, 42, col));
  ctx.beginPath(); ctx.arc(0, fh / 2 - 22, 42, 0, TAU); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  if (label) {
    ctx.font = '900 30px Inter'; ctx.fillStyle = C.white; ctx.textAlign = 'center';
    ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.strokeText(cleanText(label), 0, -fh / 2 - 28);
    ctx.fillText(cleanText(label), 0, -fh / 2 - 28);
  }
  ctx.restore();
}

/** Detailed cel-shaded satellite with gold foil bus, solar-panel wings, dish & optional damage */
export function satellite(x, y, s = 1, rot = 0, damaged = false, t = 0) {
  const fs = fin(s, 1);
  if (fs <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.rotate(fin(rot, 0)); ctx.scale(fs, fs);
  // Solar panel wings (left & right)
  for (const sd of [-1, 1]) {
    const px = sd < 0 ? -250 : 70;
    rr(px, -48, 180, 96, 10); ctx.fillStyle = '#1E5B94'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.65;
    for (let gx = px + 36; gx < px + 170; gx += 36) line([[gx, -44], [gx, 44]], C.cyan, 2.5);
    line([[px + 4, 0], [px + 176, 0]], C.cyan, 2.5);
    ctx.globalAlpha = 1;
    line([[sd * 56, 0], [sd * 70, 0]], '#8FA3B8', 10);
  }
  // Gold thermal-foil main body
  rr(-58, -68, 116, 136, 16); ctx.fillStyle = '#E6A817'; ctx.fill();
  ctx.save(); rr(-58, -68, 116, 136, 16); ctx.clip();
  ctx.fillStyle = '#C4830A'; ctx.fillRect(10, -68, 52, 136);
  ctx.restore();
  rr(-58, -68, 116, 136, 16); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  // Dish antenna at top
  ctx.beginPath(); ctx.arc(0, -104, 46, 0.15 * Math.PI, 0.85 * Math.PI); ctx.closePath();
  ctx.fillStyle = '#D6E2EE'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
  line([[0, -82], [0, -118]], C.ink, 5); circle(0, -120, 7, C.cyan);
  if (damaged) {
    line([[-26, -34], [12, 8], [-8, 36], [28, 56]], C.red, 6);
    glow(C.yellow, 14, () => {
      const a = 0.6 + 0.4 * Math.sin(fin(t, 0) * 14);
      ctx.globalAlpha = a; burst(14, 10, 0.42, 1);
    });
  }
  ctx.restore();
}

/** Cel-shaded PCB circuit board with central microchip, traces, surge pulses & fried state */
export function circuitBoard(x, y, w = 680, h = 460, surge = 0, fried = false) {
  const fw = Math.max(120, fin(w, 680)), fh = Math.max(120, fin(h, 460)), fs = fin(surge, 0);
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  rr(-fw / 2, -fh / 2, fw, fh, 24); ctx.fillStyle = fried ? '#1D1821' : '#12382B'; ctx.fill();
  ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
  // Copper / cyan circuit traces
  const traceCol = fried ? '#4A3A3A' : (fs > 0.2 ? C.yellow : C.cyan);
  const traces = [
    [[-fw * 0.42, -fh * 0.28], [-120, -fh * 0.28], [-80, -40]],
    [[-fw * 0.42, fh * 0.22], [-140, fh * 0.22], [-80, 40]],
    [[fw * 0.42, -fh * 0.24], [130, -fh * 0.24], [80, -35]],
    [[fw * 0.42, fh * 0.26], [120, fh * 0.26], [80, 45]],
    [[0, -fh * 0.4], [0, -70]], [[0, fh * 0.4], [0, 70]],
  ];
  for (const pts of traces) {
    line(pts, traceCol, 7);
    circle(pts[0][0], pts[0][1], 10, traceCol);
  }
  // Central microchip
  rr(-84, -84, 168, 168, 18); ctx.fillStyle = '#1E242E'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  for (let p = -56; p <= 56; p += 28) {
    ctx.fillStyle = '#B8C4D4';
    ctx.fillRect(-102, p - 6, 18, 12); ctx.fillRect(84, p - 6, 18, 12);
    ctx.fillRect(p - 6, -102, 12, 18); ctx.fillRect(p - 6, 84, 12, 18);
  }
  ctx.font = '900 28px Inter'; ctx.fillStyle = fried ? C.red : C.cyan; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(fried ? 'FRIED' : 'CPU', 0, 2);
  if (fs > 0.1) {
    glow(C.yellow, 20, () => {
      bolt(-160, -90, 0.55, -0.15); bolt(170, 80, 0.55, 0.2);
    });
  }
  if (fried) redX(0, 0, 0.52, 0.9);
  ctx.restore();
}

/** Multi-layered cel-shaded explosion / plasma fireball with shockwave ring (p = 0..1) */
export function explosion(x, y, r = 240, p = 0.5, col = C.yellow) {
  const k = clamp(fin(p, 0.5)), fr = Math.max(4, fin(r, 240));
  if (k <= 0) return;
  const fcol = safeColor(col, C.yellow);
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  // Expanding shockwave ring
  ctx.beginPath(); ctx.arc(0, 0, fr * (0.4 + k * 1.15), 0, TAU);
  ctx.strokeStyle = fcol; ctx.globalAlpha = clamp(1 - k * 0.85) * 0.8; ctx.lineWidth = Math.max(2, 14 * (1 - k * 0.5)); ctx.stroke();
  ctx.globalAlpha = 1;
  // Outer red-orange cloud lobes + bright yellow core
  const sc = lerp(0.35, 1.05, Math.min(1, k * 1.4));
  glow(fcol, 26, () => {
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8 + k * 0.5, d = fr * 0.44 * sc;
      circle(Math.cos(a) * d, Math.sin(a) * d, fr * 0.36 * sc, '#E8590C');
    }
    circle(0, 0, fr * 0.56 * sc, fcol);
    circle(0, 0, fr * 0.30 * sc, C.white);
  });
  ctx.restore();
}

/** Standalone cel-shaded lungs with trachea & optional compression (compress = 0..1) */
export function lungs(x, y, s = 1, compress = 0) {
  const sc = fin(s, 1) * lerp(1, 0.55, clamp(fin(compress, 0)));
  if (sc <= 0) return;
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy)); ctx.scale(sc, sc);
  // Trachea + bronchial fork
  line([[0, -155], [0, -55]], C.pinkLight, 26);
  line([[0, -155], [0, -55]], C.ink, 5);
  for (let ty = -140; ty <= -75; ty += 18) line([[-11, ty], [11, ty]], C.pinkDark, 4);
  for (const sd of [-1, 1]) {
    line([[0, -65], [sd * 48, -32]], C.pinkLight, 18);
    ctx.beginPath();
    ctx.moveTo(sd * 18, -100);
    ctx.bezierCurveTo(sd * 135, -102, sd * 155, 20, sd * 124, 96);
    ctx.quadraticCurveTo(sd * 72, 122, sd * 20, 88);
    ctx.closePath();
    ctx.fillStyle = C.pink; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    // Cel highlight
    ctx.beginPath(); ctx.ellipse(sd * 76, -24, 24, 46, sd * 0.2, 0, TAU);
    ctx.fillStyle = C.pinkLight; ctx.globalAlpha = 0.5; ctx.fill(); ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/** Illustrated bowling ball with 3 finger holes & cel highlight */
export function bowlingBall(x, y, r = 130) {
  const fr = Math.max(4, fin(r, 130));
  ctx.save(); ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  circle(0, 0, fr, '#1D2230');
  ctx.beginPath(); ctx.arc(fr * 0.2, fr * 0.2, fr * 0.95, 0, TAU); ctx.fillStyle = 'rgba(0,0,0,0.3)';
  circle(-fr * 0.32, -fr * 0.34, fr * 0.22, 'rgba(255,255,255,0.22)');
  ctx.beginPath(); ctx.arc(0, 0, fr, 0, TAU); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
  for (const [hx, hy] of [[-24, -22], [18, -28], [0, 12]]) circle(hx, hy, fr * 0.11, '#090B10');
  ctx.restore();
}

// ═════════════════════════ GLOSSY 3D OVERLAYS & SPLIT HOOKS ═════════════════════════
/**
 * Chunky glossy 3D pointing arrow (default ang=0 points DOWN) with bevel extrusion,
 * specular sheen, soft drop shadow, and optional axis bobbing (`opts.t`, `opts.bob`).
 */
export function arrow3d(x, y, size = 150, ang = 0, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const sc = clamp(fin(cfg.scale, 1), 0, 8);
  const al = clamp(fin(cfg.alpha, 1));
  if (sc <= 0.01 || al <= 0.01) return;
  const fsz = Math.max(12, fin(size, 150));
  const col = safeColor(cfg.color, '#E8141C');
  const darkCol = safeColor(cfg.darkColor, '#7E090E');
  const w = fsz * 0.9, h = fsz * 1.1;
  const bob = cfg.bob !== false && cfg.t != null ? Math.sin(fin(cfg.t, 0) * Math.PI * 3.2) * fin(cfg.bobPx, 14) : 0;
  const rad = (fin(ang, 0) * Math.PI) / 180;
  const bx = -Math.sin(rad) * bob, by = Math.cos(rad) * bob;

  ctx.save();
  ctx.globalAlpha *= al;
  ctx.translate(fin(x, SAFE.cx) + bx, fin(y, SAFE.cy) + by);
  if (rad) ctx.rotate(rad);
  ctx.scale(sc, sc);
  ctx.translate(-w / 2, -h / 2);

  const sw = w * 0.42, hh = h * 0.48;
  const pathPoly = (ox = 0, oy = 0) => {
    ctx.beginPath();
    ctx.moveTo(w / 2 - sw / 2 + ox, oy);
    ctx.lineTo(w / 2 + sw / 2 + ox, oy);
    ctx.lineTo(w / 2 + sw / 2 + ox, hh + oy);
    ctx.lineTo(w + ox, hh + oy);
    ctx.lineTo(w / 2 + ox, h + oy);
    ctx.lineTo(ox, hh + oy);
    ctx.lineTo(w / 2 - sw / 2 + ox, hh + oy);
    ctx.closePath();
  };

  softShadow(0, 10, 16, 'rgba(0,0,0,0.52)', () => {
    pathPoly(w * 0.06, h * 0.05);
    ctx.fillStyle = darkCol; ctx.fill();
  });
  pathPoly(0, 0); ctx.fillStyle = col; ctx.fill();
  ctx.lineWidth = Math.max(2, fsz * 0.025); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.stroke();

  // Glossy specular strip
  ctx.beginPath();
  ctx.moveTo(w / 2 - sw / 2 + w * 0.05, h * 0.04);
  ctx.lineTo(w / 2 - sw / 2 + w * 0.16, h * 0.04);
  ctx.lineTo(w / 2 - sw / 2 + w * 0.16, hh + h * 0.02);
  ctx.lineTo(w / 2 - w * 0.05, h * 0.86);
  ctx.lineTo(w * 0.12, hh + h * 0.04);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.fill();
  ctx.restore();
}

/** Crisp white-outlined red X mark sized cleanly for rapid list strikes ("not X, not Y"). */
export function listX(x, y, size = 90, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const sc = clamp(fin(cfg.scale, 1), 0, 8);
  const al = clamp(fin(cfg.alpha, 1));
  if (sc <= 0.01 || al <= 0.01) return;
  const fsz = Math.max(12, fin(size, 90));
  const col = safeColor(cfg.color, '#E8141C');
  const r = fsz * 0.36;
  const strokeW = Math.max(8, fsz * 0.17);
  ctx.save();
  ctx.globalAlpha *= al;
  ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  ctx.scale(sc, sc);
  ctx.lineCap = 'round';
  softShadow(0, 6, 12, 'rgba(0,0,0,0.48)', () => {
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = strokeW * 1.42;
    ctx.beginPath(); ctx.moveTo(-r, -r); ctx.lineTo(r, r); ctx.moveTo(r, -r); ctx.lineTo(-r, r); ctx.stroke();
  });
  ctx.strokeStyle = col; ctx.lineWidth = strokeW;
  ctx.beginPath(); ctx.moveTo(-r, -r); ctx.lineTo(r, r); ctx.moveTo(r, -r); ctx.lineTo(-r, r); ctx.stroke();
  ctx.restore();
}

/** Glossy 3D map pin with white ring center, specular oval & bobbing. */
export function pin3d(x, y, size = 120, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const sc = clamp(fin(cfg.scale, 1), 0, 8);
  const al = clamp(fin(cfg.alpha, 1));
  if (sc <= 0.01 || al <= 0.01) return;
  const fsz = Math.max(12, fin(size, 120));
  const col = safeColor(cfg.color, '#E8141C');
  const bob = cfg.bob !== false && cfg.t != null ? Math.sin(fin(cfg.t, 0) * Math.PI * 3.2) * fin(cfg.bobPx, 12) : 0;
  const w = fsz * 0.75, h = fsz, r = w * 0.5;
  ctx.save();
  ctx.globalAlpha *= al;
  ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy) + bob);
  ctx.scale(sc, sc);
  ctx.translate(-w / 2, -h * 0.92);
  softShadow(0, 8, 14, 'rgba(0,0,0,0.45)', () => {
    ctx.beginPath(); ctx.moveTo(w * 0.1, r * 1.25); ctx.lineTo(w * 0.9, r * 1.25); ctx.lineTo(w / 2, h); ctx.closePath();
    ctx.fillStyle = '#8F0B10'; ctx.fill();
    circle(r, r, r, col);
  });
  circle(r, r, r * 0.4, C.white);
  ell(w * 0.34, h * 0.2, w * 0.12, h * 0.07, 'rgba(255,255,255,0.34)', -0.45);
  ctx.restore();
}

/**
 * Stylized 3D extruded / neon / title-bar callout label.
 * style: 'red3d' | 'white3d' | 'neon' | 'title' | 'question'
 */
export function label3d(text, x, y, size = 90, style = 'red3d', opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const txt = style === 'question' ? '?' : cleanText(text);
  const sc = clamp(fin(cfg.scale, 1), 0, 8);
  const al = clamp(fin(cfg.alpha, 1));
  if (!txt || sc <= 0.01 || al <= 0.01) return;
  const fsz = clamp(fin(size, 90), 8, 600);

  ctx.save();
  ctx.globalAlpha *= al;
  ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
  const ang = fin(cfg.angle, 0);
  if (ang) ctx.rotate((ang * Math.PI) / 180);
  ctx.scale(sc, sc);
  ctx.font = `900 ${fsz}px Inter, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  if (style === 'title') {
    const tw = ctx.measureText(txt).width;
    const bw = Math.min(W - 80, tw + fsz * 1.25);
    const bh = fsz * 1.62;
    const rad = Math.min(18, bh * 0.24);
    softShadow(0, 10, 20, 'rgba(0,0,0,0.55)', () => {
      rr(-bw / 2, -bh / 2, bw, bh, rad);
      ctx.fillStyle = safeColor(cfg.color, '#D9141C');
      ctx.fill();
    });
    rr(-bw / 2, -bh / 2, bw, bh * 0.42, rad);
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
    rr(-bw / 2, -bh / 2, bw, bh, rad);
    ctx.lineWidth = Math.max(3, fsz * 0.065); ctx.strokeStyle = C.white; ctx.stroke();
    ctx.fillStyle = C.white;
    ctx.fillText(txt, 0, fsz * 0.04, Math.max(20, bw - fsz * 0.42));
    if (cfg.sub) {
      const subTxt = cleanText(cfg.sub);
      const subSz = Math.round(fsz * 0.48);
      ctx.font = `800 ${subSz}px Inter, sans-serif`;
      ctx.lineWidth = Math.max(4, subSz * 0.2); ctx.strokeStyle = C.ink;
      ctx.strokeText(subTxt, 0, bh * 0.72);
      ctx.fillStyle = C.white;
      ctx.fillText(subTxt, 0, bh * 0.72);
    }
    ctx.restore();
    return;
  }

  if (style === 'neon') {
    const col = safeColor(cfg.color, '#FF2E3B');
    glow(col, Math.max(16, fsz * 0.28), () => {
      ctx.lineWidth = Math.max(4, fsz * 0.14); ctx.strokeStyle = col; ctx.strokeText(txt, 0, 0);
    });
    ctx.lineWidth = Math.max(2, fsz * 0.06); ctx.strokeStyle = col; ctx.strokeText(txt, 0, 0);
    ctx.fillStyle = '#FFEBEB'; ctx.fillText(txt, 0, 0);
    ctx.restore();
    return;
  }

  // red3d / white3d / question
  const isWhite = style === 'white3d';
  const fillCol = cfg.color ? safeColor(cfg.color, isWhite ? C.white : '#E8141C') : (isWhite ? C.white : '#E8141C');
  const extCol = isWhite ? '#282C36' : '#730A0E';
  const strokeCol = isWhite ? '#1E222B' : C.white;
  const depth = Math.min(48, Math.max(4, Math.round(fsz * 0.08)));
  const sw = Math.max(3, Math.round(fsz * 0.12));
  softShadow(0, 10, 18, 'rgba(0,0,0,0.52)', () => {
    for (let k = depth; k >= 1; k--) {
      ctx.lineWidth = sw; ctx.strokeStyle = extCol; ctx.strokeText(txt, 0, k);
      ctx.fillStyle = extCol; ctx.fillText(txt, 0, k);
    }
  });
  ctx.lineWidth = sw; ctx.strokeStyle = strokeCol; ctx.strokeText(txt, 0, 0);
  ctx.fillStyle = fillCol; ctx.fillText(txt, 0, 0);
  ctx.restore();
}

/** White-ringed circular proof/prop inset with soft drop shadow (for split hooks). */
export function circleInset(name, x, y, d = 240, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const sc = clamp(fin(cfg.scale, 1), 0, 8);
  const al = clamp(fin(cfg.alpha, 1));
  if (sc <= 0.01 || al <= 0.01) return;
  const raw = String(name || '').toLowerCase();
  const norm = raw.replace(/[^a-z0-9]/g, '');
  const img = SPRITES[raw] || SPRITES[norm];
  const fd = Math.max(16, fin(d, 240));
  const r = fd * 0.5;
  const ring = Math.max(0, fin(cfg.ring, 7));

  ctx.save();
  try {
    ctx.globalAlpha *= al;
    ctx.translate(fin(x, SAFE.cx), fin(y, SAFE.cy));
    ctx.scale(sc, sc);
    softShadow(0, 10, 18, 'rgba(0,0,0,0.5)', () => {
      circle(0, 0, r + ring, C.white);
    });
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.clip();
    ctx.fillStyle = '#121E30'; ctx.fillRect(-r, -r, fd, fd);
    let drewImg = false;
    if (isDrawableImg(img)) {
      const iw = img.naturalWidth || img.width || fd;
      const ih = img.naturalHeight || img.height || fd;
      const k = Math.max(fd / iw, fd / ih);
      try { ctx.drawImage(img, (-iw * k) / 2, (-ih * k) / 2, iw * k, ih * k); drewImg = true; } catch {}
    }
    if (!drewImg) {
      const ft = fin(cfg.t, 0);
      const kitProps = {
        stomach: () => stomach(0, 0, fd / 300, 0),
        heart: () => heart(0, 0, fd / 260, 0),
        brain: () => brain(0, 0, fd / 280, 0),
        lungs: () => lungs(0, 0, fd / 300, 0),
        dna: () => dna(0, 0, fd * 0.72, ft),
        atom: () => atom(0, 0, fd * 0.34, ft),
        earth: () => earth(0, 0, fd * 0.36, ft * 0.4),
        gum: () => gum(0, 0, fd / 140, 0.15),
      };
      (kitProps[norm] || (() => drawAsset(name, 0, 0, fd / 320, 0, { t: ft })))();
    }
  } catch (e) {
    console.warn('[kit] circleInset error:', e);
  } finally {
    ctx.restore();
  }
}

/**
 * Split-screen Frame-0 hook layout:
 *  - 9:16: Top half (0..916) renders dramatic world, white 8px divider bar, Bottom half (924..1920) renders host.
 *  - 16:9: Left half (0..956) renders host, white 8px divider bar, Right half (964..1920) renders dramatic world.
 * Optional `opts.title`, `opts.sub`, and `opts.inset` add the hook title banner & circular proof inset.
 */
export function splitHook(drawTopOrRight, drawBottomOrLeft, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const runSide = (fn, clipRect) => {
    ctx.save();
    try {
      ctx.beginPath(); ctx.rect(...clipRect); ctx.clip();
      if (typeof fn === 'function') fn();
    } catch (e) {
      console.warn('[kit] splitHook panel error:', e);
    } finally {
      ctx.restore();
    }
  };
  if (IS_WIDE) {
    const mid = Math.round(W * 0.44);
    runSide(drawBottomOrLeft, [0, 0, mid - 4, H]);
    runSide(drawTopOrRight, [mid + 4, 0, W - mid - 4, H]);
    ctx.fillStyle = C.white; ctx.fillRect(mid - 4, 0, 8, H);
    if (cfg.inset) circleInset(cfg.inset, W - 210, 230, 220, { t: fin(cfg.t, 0) });
    if (cfg.title) label3d(cfg.title, mid, 118, 48, 'title', { sub: cfg.sub || '' });
    return;
  }
  const splitY = Math.round(clamp(fin(cfg.splitY, H * 0.42), 160, H - 480));
  runSide(drawTopOrRight, [0, 0, W, splitY - 4]);
  _splitBottomY = splitY + 4;
  try {
    runSide(drawBottomOrLeft, [0, splitY + 4, W, H - splitY - 4]);
  } finally {
    _splitBottomY = 0;
  }
  ctx.fillStyle = C.white; ctx.fillRect(0, splitY - 4, W, 8);
  if (cfg.inset) circleInset(cfg.inset, W - 180, splitY - 165, 220, { t: fin(cfg.t, 0) });
  if (cfg.title) label3d(cfg.title, W / 2, splitY, 50, 'title', { sub: cfg.sub || '' });
}

/** Subtle post-hook channel watermark pill (top-left). */
export function handleBadge(text = '@thetonylab', x = 34, y = 46, alpha = 0.88) {
  const lbl = cleanText(text);
  const fa = clamp(fin(alpha, 0.88));
  if (!lbl || fa <= 0) return;
  const fx = fin(x, 34), fy = fin(y, 46);
  ctx.save();
  ctx.globalAlpha *= fa;
  ctx.font = '800 24px Inter, sans-serif';
  const tw = ctx.measureText(lbl).width;
  rr(fx, fy - 20, tw + 56, 40, 12);
  ctx.fillStyle = 'rgba(10, 16, 28, 0.52)'; ctx.fill();
  rr(fx + 8, fy - 12, 32, 24, 6); ctx.fillStyle = '#E8141C'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(fx + 20, fy - 7); ctx.lineTo(fx + 20, fy + 7); ctx.lineTo(fx + 31, fy); ctx.closePath();
  ctx.fillStyle = C.white; ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(lbl, fx + 48, fy + 1);
  ctx.restore();
}
