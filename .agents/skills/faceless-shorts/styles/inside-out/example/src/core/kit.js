// Inside Out engine: the COMPONENT ZOO. Every reusable thing on screen lives here.
// All functions draw immediately with the shared ctx, in 1080x1920 canvas pixels unless a scale is given.
import { ctx, C, W, H, TAU, lerp, clamp, seg, eob, rnd, rr, circle, ell, line, fillAll } from './lib.js';

// ═════════════════════════ PROPS ═════════════════════════
/** a piece of gum (pill shape). s = scale (1 = 80x52 px) */
export function gum(x, y, s, rot = 0, sx = 1, sy = 1) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s * sx, s * sy);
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
export function stomach(x, y, s, pulse = 0) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  stomachPath(); ctx.strokeStyle = C.pinkDark; ctx.lineWidth = 94 + pulse * 14; ctx.stroke();
  stomachPath(); ctx.strokeStyle = C.pink; ctx.lineWidth = 80 + pulse * 14; ctx.stroke();
  ctx.save(); ctx.translate(-9, -9); stomachPath(); ctx.strokeStyle = C.pinkLight; ctx.globalAlpha = 0.78; ctx.lineWidth = 22; ctx.stroke(); ctx.restore();
  ctx.save(); ctx.translate(-14, -14); ctx.beginPath(); ctx.moveTo(-26, -72); ctx.quadraticCurveTo(-50, -18, -88, 12);
  ctx.strokeStyle = 'rgba(255,255,255,0.42)'; ctx.lineWidth = 10; ctx.stroke(); ctx.restore();
  ctx.restore();
}
/** the stomach's top opening in local units (where the esophagus joins), for a stomach drawn at (x, y, s) */
export const stomachTop = (x, y, s) => [x - 30 * s, y - 110 * s];

/** flat heart icon. beat 0..1 scales it up */
export function heart(x, y, s, beat = 0) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s * (1 + beat * 0.12), s * (1 + beat * 0.12));
  const p = () => { ctx.beginPath(); ctx.moveTo(0, 70); ctx.bezierCurveTo(-150, -20, -90, -130, 0, -60); ctx.bezierCurveTo(90, -130, 150, -20, 0, 70); };
  p(); ctx.fillStyle = C.pinkDark; ctx.fill(); ctx.save(); ctx.translate(-6, -6); ctx.scale(0.92, 0.92); p(); ctx.fillStyle = C.red; ctx.fill(); ctx.restore();
  ell(-48, -52, 22, 12, C.pinkLight, -0.6);
  ctx.restore();
}

/** stopwatch. ang = hand angle in radians */
export function stopwatch(x, y, s, ang) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  rr(-40, -330, 80, 60, 14); ctx.fillStyle = C.watch; ctx.fill();
  ctx.save(); ctx.rotate(0.75); rr(-22, -300, 44, 46, 10); ctx.fill(); ctx.restore();
  circle(0, 0, 280, C.watch); circle(0, 0, 240, C.white);
  for (let i = 0; i < 12; i++) { ctx.save(); ctx.rotate(i * Math.PI / 6); rr(-6, -226, 12, i % 3 === 0 ? 44 : 26, 6); ctx.fillStyle = C.watch; ctx.fill(); ctx.restore(); }
  ctx.save(); ctx.rotate(ang); rr(-9, -200, 18, 220, 9); ctx.fillStyle = C.red; ctx.fill(); ctx.restore();
  circle(0, 0, 24, C.watch);
  ctx.restore();
}

/** tear-off calendar card: big number + word under it. Card is 600x680 at s = 1 */
export function calendar(x, y, s, big, small, rot = 0) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s);
  rr(-300, -340, 600, 680, 46); ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.stroke();
  rr(-300, -340, 600, 170, [46, 46, 0, 0]); ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 10; ctx.stroke();
  for (const bx of [-150, 150]) { rr(bx - 18, -390, 36, 100, 18); ctx.fillStyle = C.ink; ctx.fill(); }
  ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.font = '900 330px Inter'; ctx.fillText(big, 0, 170);
  ctx.font = '900 92px Inter'; ctx.letterSpacing = '4px'; ctx.fillText(small, 0, 285); ctx.letterSpacing = '0px';
  ctx.restore();
}

// ═════════════════════════ GRAPHICS ═════════════════════════
/** dark rounded label ("GUM BASE"). sc animates the pop */
export function pill(text, x, y, size, bg = C.ink, fg = C.white, sc = 1) {
  const lbl = text == null ? '' : String(text).trim();
  if (!lbl || sc <= 0) return;
  ctx.save(); ctx.translate(x, y); ctx.scale(sc, sc);
  ctx.font = `900 ${size}px Inter`; ctx.letterSpacing = '2px';
  const w = ctx.measureText(lbl).width + size * 1.1, h = size * 1.6;
  rr(-w / 2, -h / 2, w, h, h / 2); ctx.fillStyle = bg; ctx.fill();
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(lbl, 0, size * 0.05);
  ctx.letterSpacing = '0px'; ctx.restore();
}
/** label with a pointer line down to a target point */
export function tag(text, x, y, tx, ty, size = 60, sc = 1) {
  if (sc <= 0) return;
  ctx.save(); ctx.globalAlpha = clamp(sc); line([[x, y], [tx, ty]], C.ink, 8); ctx.restore();
  pill(text, x, y, size, C.ink, C.white, sc);
}
/** the danger X (red, ink outline). a = alpha */
export function redX(x, y, s, a = 1) {
  if (a <= 0) return;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.globalAlpha = a; ctx.lineCap = 'round';
  for (const [w, c] of [[96, C.ink], [72, C.red]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(-230, -230); ctx.lineTo(230, 230); ctx.moveTo(230, -230); ctx.lineTo(-230, 230); ctx.stroke(); }
  ctx.restore();
}
/** flat red arrow pointing along ang (radians). len in px */
export function arrow(x, y, len, ang = 0, a = 1) {
  if (a <= 0) return;
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.globalAlpha = a;
  ctx.beginPath(); ctx.moveTo(-len / 2, -28); ctx.lineTo(len / 2 - 110, -28); ctx.lineTo(len / 2 - 110, -80); ctx.lineTo(len / 2, 0);
  ctx.lineTo(len / 2 - 110, 80); ctx.lineTo(len / 2 - 110, 28); ctx.lineTo(-len / 2, 28); ctx.closePath(); ctx.fillStyle = C.red; ctx.fill();
  ctx.restore();
}
/** red warning triangle with "!" */
export function warning(x, y, s) {
  if (s <= 0) return;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.beginPath(); ctx.moveTo(0, -130); ctx.lineTo(140, 110); ctx.lineTo(-140, 110); ctx.closePath();
  ctx.lineJoin = 'round'; ctx.lineWidth = 40; ctx.strokeStyle = C.red; ctx.stroke(); ctx.fillStyle = C.red; ctx.fill();
  rr(-14, -60, 28, 110, 14); ctx.fillStyle = C.white; ctx.fill(); circle(0, 82, 17, C.white);
  ctx.restore();
}
/** "enzyme" chomper: pink pac-man. open = mouth angle (rad), flip = face left */
export function chomper(x, y, r, open, flip) {
  ctx.save(); ctx.translate(x, y); if (flip) ctx.scale(-1, 1);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r, open, TAU - open); ctx.closePath(); ctx.fillStyle = C.pink; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = C.pinkDark; ctx.stroke(); circle(r * 0.15, -r * 0.5, r * 0.13, C.ink);
  ctx.restore();
}
/** impact burst (yellow rays) */
export function burst(x, y, s, a) {
  if (a <= 0) return;
  ctx.save(); ctx.translate(x, y); ctx.globalAlpha = a; ctx.strokeStyle = C.yellow; ctx.lineCap = 'round'; ctx.lineWidth = 12;
  for (let i = 0; i < 8; i++) { const an = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(Math.cos(an) * 30 * s, Math.sin(an) * 30 * s); ctx.lineTo(Math.cos(an) * 80 * s, Math.sin(an) * 80 * s); ctx.stroke(); }
  ctx.restore();
}
/** horizontal speed lines trailing left of (x, y) */
export function speedLines(x, y, a) {
  if (a <= 0) return;
  ctx.save(); ctx.globalAlpha = a; for (let i = 0; i < 5; i++) line([[x - 80 - i * 20, y - 60 + i * 30], [x - 260 - i * 40, y - 60 + i * 30]], C.ink, 10); ctx.restore();
}
/** tapered shock rays around a point (head reaction) */
export function shockLines(x, y, r, a) {
  if (a <= 0) return;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = C.ink;
  for (const an of [-2.65, -2.15, -Math.PI / 2, -0.98, -0.48]) {
    const ux = Math.cos(an), uy = Math.sin(an), px = -uy, py = ux;
    const x0 = x + ux * r, y0 = y + uy * r;
    const x1 = x + ux * (r + 56), y1 = y + uy * (r + 56);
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
/** (A) real world: a simple room with a window, framed picture, plant and floor */
export function room() {
  fillAll(C.bg);
  ctx.fillStyle = C.floor; ctx.fillRect(-300, 1560, W + 600, 700);
  rr(600, 230, 360, 440, 22); ctx.fillStyle = C.white; ctx.fill();
  rr(622, 252, 316, 396, 12); ctx.fillStyle = C.sky; ctx.fill();
  ell(720, 360, 70, 30, C.white); ell(770, 345, 50, 34, C.white);
  ctx.fillStyle = C.white; ctx.fillRect(772, 252, 14, 396); ctx.fillRect(622, 442, 316, 14);
  rr(110, 330, 200, 150, 10); ctx.fillStyle = C.ink; ctx.fill(); rr(124, 344, 172, 122, 4); ctx.fillStyle = '#F7D88A'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(124, 466); ctx.lineTo(190, 390); ctx.lineTo(240, 440); ctx.lineTo(270, 410); ctx.lineTo(296, 466); ctx.fillStyle = '#E0956B'; ctx.fill();
  for (const [x, y, r] of [[130, 1170, -0.5], [170, 1140, 0], [210, 1170, 0.5], [150, 1110, -0.2], [195, 1105, 0.25]]) ell(x, y, 26, 62, C.leaf, r);
  rr(110, 1200, 120, 130, 14); ctx.fillStyle = C.pot; ctx.fill();
}
/** (B) x-ray: navy film with a cyan grid and a sweeping scan line */
export function xray(t) {
  fillAll(C.navy);
  ctx.strokeStyle = C.cyan; ctx.globalAlpha = 0.07; ctx.lineWidth = 2;
  for (let x = 0; x <= W; x += 90) { ctx.beginPath(); ctx.moveTo(x, -300); ctx.lineTo(x, H + 300); ctx.stroke(); }
  for (let y = 0; y <= H; y += 90) { ctx.beginPath(); ctx.moveTo(-300, y); ctx.lineTo(W + 300, y); ctx.stroke(); }
  const sy = ((t * 700) % (H + 400)) - 200;
  ctx.globalAlpha = 0.1; ctx.fillStyle = C.cyan; ctx.fillRect(-300, sy, W + 600, 70);
  ctx.globalAlpha = 0.25; ctx.fillRect(-300, sy + 66, W + 600, 6); ctx.globalAlpha = 1;
}
/** (C) inside the stomach: wobbling pink wall, folds, acid pool (acid = 0..1 strength), rising bubbles */
export function insideStomach(t, acid = 1) {
  fillAll(C.stomachBg);
  for (let i = 0; i < 7; i++) circle(rnd(i) * W + Math.sin(t + i) * 20, rnd(i + 9) * H + Math.cos(t * 0.8 + i) * 20, 120 + rnd(i + 3) * 140, C.stomachBgDark);
  ctx.beginPath();
  for (let a = 0; a <= TAU + 0.01; a += 0.05) {
    const r = 1 + 0.035 * Math.sin(3 * a + t * 2) + 0.02 * Math.sin(5 * a - t * 3);
    const x = 540 + 480 * r * Math.cos(a), y = 880 + 660 * r * Math.sin(a); a === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.fillStyle = C.pink; ctx.fill();
  ctx.save(); ctx.clip();
  ctx.strokeStyle = C.stomachFold; ctx.lineWidth = 20; ctx.lineCap = 'round';
  for (let i = 0; i < 5; i++) { const y0 = 360 + i * 120; ctx.beginPath(); for (let x = 80; x <= 1000; x += 20) { const y = y0 + Math.sin(x * 0.012 + t * 1.5 + i) * 26; x === 80 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke(); }
  if (acid > 0) {
    ctx.beginPath(); ctx.moveTo(0, H); for (let x = 0; x <= W; x += 20) ctx.lineTo(x, 1180 + Math.sin(x * 0.015 + t * 3) * 18); ctx.lineTo(W, H); ctx.closePath();
    ctx.fillStyle = C.yellow; ctx.globalAlpha = 0.55 * acid; ctx.fill(); ctx.globalAlpha = 1;
    for (let i = 0; i < 16; i++) {
      const ph = (t * 0.6 + rnd(i)) % 1; ctx.globalAlpha = 0.85 * (1 - ph) * acid;
      ctx.beginPath(); ctx.arc(120 + rnd(i + 20) * 840 + Math.sin(t * 3 + i) * 12, 1400 - ph * 700, 10 + rnd(i + 5) * 18, 0, TAU);
      ctx.strokeStyle = C.yellow; ctx.lineWidth = 6; ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/** (D) Tony Lab studio backdrop: blueprint wall, cyan monitor, glowing beaker, lab bench */
export function labScene(t = 0) {
  fillAll('#131D2B');
  ctx.strokeStyle = 'rgba(79,209,232,0.08)'; ctx.lineWidth = 2;
  for (let x = -240; x <= W + 240; x += 64) { ctx.beginPath(); ctx.moveTo(x, -300); ctx.lineTo(x, H + 300); ctx.stroke(); }
  for (let y = -240; y <= H + 240; y += 64) { ctx.beginPath(); ctx.moveTo(-300, y); ctx.lineTo(W + 300, y); ctx.stroke(); }
  // Wall display monitor
  rr(620, 220, 360, 240, 18); ctx.fillStyle = '#0D1520'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.cyan; ctx.stroke();
  ctx.strokeStyle = C.cyan; ctx.lineWidth = 4; ctx.beginPath();
  for (let x = 646; x <= 954; x += 12) {
    const yy = 340 + Math.sin(x * 0.05 - t * 4) * 28 * Math.sin((x - 646) / 308 * Math.PI);
    x === 646 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
  }
  ctx.stroke();
  // Wall shelf + glowing flask
  rr(100, 420, 260, 18, 8); ctx.fillStyle = '#2A3B52'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(190, 320); ctx.lineTo(220, 320); ctx.lineTo(246, 420); ctx.lineTo(164, 420); ctx.closePath();
  ctx.fillStyle = C.cyan; ctx.globalAlpha = 0.35; ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = 4; ctx.strokeStyle = C.cyan; ctx.stroke();
  // Lab bench floor
  ctx.fillStyle = '#1C293B'; ctx.fillRect(-300, 1520, W + 600, 740);
  ctx.fillStyle = C.cyan; ctx.globalAlpha = 0.3; ctx.fillRect(-300, 1520, W + 600, 6); ctx.globalAlpha = 1;
}
/** (E) outdoor sky + horizon ground (night=true for dark sky & moon) */
export function skyScene(t = 0, { night = false, groundColor = null } = {}) {
  fillAll(night ? '#121D33' : C.sky);
  if (night) {
    circle(840, 330, 76, '#F4EBC8');
    for (let i = 0; i < 22; i++) circle(rnd(i + 2) * W, rnd(i + 15) * 1150, 2.5 + rnd(i) * 3, '#FFFFFF');
  } else {
    circle(850, 320, 78, C.yellow);
    for (const [bx, by, sc] of [[240, 340, 1.0], [580, 250, 0.8], [900, 480, 0.9]]) {
      const cx = ((bx + t * 24 * sc) % (W + 300)) - 150;
      ell(cx, by, 92 * sc, 36 * sc, C.white); ell(cx - 42 * sc, by + 8 * sc, 56 * sc, 28 * sc, C.white); ell(cx + 46 * sc, by + 10 * sc, 52 * sc, 26 * sc, C.white);
    }
  }
  ctx.fillStyle = groundColor || (night ? '#1B2838' : '#7CB56B');
  ctx.fillRect(-300, 1280, W + 600, 940);
}
/** (F) deep space starfield + subtle nebula band */
export function spaceScene(t = 0) {
  fillAll('#08101E');
  ctx.save(); ctx.globalAlpha = 0.22; ell(540, 660, 520, 260, '#1D3E6E', -0.35); ell(420, 760, 380, 180, '#2B5B78', 0.25); ctx.restore();
  for (let i = 0; i < 42; i++) {
    const sx = (rnd(i * 3 + 1) * W + t * (6 + rnd(i) * 16)) % W;
    const sy = rnd(i * 5 + 7) * H;
    const tw = 0.45 + 0.55 * Math.sin(t * 2.5 + i);
    ctx.globalAlpha = tw;
    circle(sx, sy, 2 + rnd(i + 9) * 3.5, i % 6 === 0 ? C.cyan : C.white);
  }
  ctx.globalAlpha = 1;
}
/** (G) layered ocean surface + underwater depth + rising bubbles */
export function oceanScene(t = 0, depth = 0.5) {
  fillAll('#BFE3F2');
  const surfY = lerp(520, 260, clamp(depth));
  for (let layer = 0; layer < 3; layer++) {
    const y0 = surfY + layer * 140;
    ctx.beginPath(); ctx.moveTo(-300, H + 300); ctx.lineTo(-300, y0);
    for (let x = -300; x <= W + 300; x += 40) ctx.lineTo(x, y0 + Math.sin(x * 0.01 + t * (1.8 + layer * 0.6) + layer) * 24);
    ctx.lineTo(W + 300, H + 300); ctx.closePath();
    ctx.fillStyle = ['#3587B8', '#1F5E8C', '#103B60'][layer]; ctx.fill();
  }
  for (let i = 0; i < 16; i++) {
    const ph = (t * 0.35 + rnd(i + 4)) % 1;
    const bx = 90 + rnd(i + 19) * 900 + Math.sin(t * 2 + i) * 14;
    const by = H - 200 - ph * (H - surfY - 260);
    ctx.globalAlpha = 0.55 * (1 - ph);
    ctx.beginPath(); ctx.arc(bx, by, 8 + rnd(i) * 14, 0, TAU); ctx.strokeStyle = '#B4F3FF'; ctx.lineWidth = 4; ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
/** (H) generic organic/cellular macro backdrop (muscle, blood, brain, magma, soil) */
export function macroBg(t = 0, baseColor = '#9B2C46', shadeColor = '#7F2037', rimColor = '#D65C76') {
  fillAll(baseColor);
  for (let i = 0; i < 10; i++) {
    const bx = rnd(i * 2 + 1) * W + Math.sin(t * 0.9 + i) * 28;
    const by = rnd(i * 3 + 7) * H + Math.cos(t * 0.7 + i) * 24;
    circle(bx, by, 100 + rnd(i + 5) * 140, shadeColor);
  }
  ctx.strokeStyle = rimColor; ctx.globalAlpha = 0.32; ctx.lineWidth = 14; ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const y0 = 260 + i * 260;
    ctx.beginPath();
    for (let x = -100; x <= W + 100; x += 30) {
      const y = y0 + Math.sin(x * 0.008 + t * 1.2 + i) * 34;
      x === -100 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
/** (I) split comparison frame with crisp ink divider */
export function splitScreen(leftColor = C.bg, rightColor = C.navy, splitX = 540) {
  ctx.fillStyle = leftColor; ctx.fillRect(-300, -300, splitX + 300, H + 600);
  ctx.fillStyle = rightColor; ctx.fillRect(splitX, -300, W - splitX + 300, H + 600);
  line([[splitX, -300], [splitX, H + 300]], C.ink, 10);
}

// ═════════════════════════ EXTRA SCIENCE PROPS ═════════════════════════
/** cel-shaded brain icon. s = scale (1 = ~260px wide) */
export function brain(x, y, s = 1, pulse = 0) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s * (1 + pulse * 0.06), s * (1 + pulse * 0.06));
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
  ctx.save(); ctx.translate(x, y); ctx.scale(1 + pulse * 0.08, 1 + pulse * 0.08);
  circle(0, 0, r, bodyCol); ctx.lineWidth = 8; ctx.strokeStyle = C.ink; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
  circle(-r * 0.12, -r * 0.06, r * 0.34, nucCol);
  ell(-r * 0.38, -r * 0.38, r * 0.18, r * 0.09, C.white, -0.7);
  ctx.restore();
}
/** flat cel-shaded Earth with continents & atmosphere rim */
export function earth(x, y, r = 160, rot = 0) {
  ctx.save(); ctx.translate(x, y);
  circle(0, 0, r + 16, 'rgba(79, 209, 232, 0.34)');
  circle(0, 0, r, '#3598E8');
  ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.clip();
  const dx = ((rot * 90) % (r * 2.4)) - r * 1.2;
  ell(dx - r * 0.25, -r * 0.25, r * 0.45, r * 0.32, '#69C87A', 0.3);
  ell(dx + r * 0.48, r * 0.22, r * 0.38, r * 0.42, '#69C87A', -0.2);
  ell(dx + r * 1.4, -r * 0.15, r * 0.34, r * 0.28, '#69C87A', 0.1);
  ctx.fillStyle = 'rgba(14, 26, 43, 0.20)'; ctx.beginPath(); ctx.arc(r * 0.25, r * 0.25, r * 1.05, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.lineWidth = 7; ctx.strokeStyle = '#7FE5F8'; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
  ctx.restore();
}
/** animated semicircular gauge (val 0..1) */
export function gauge(x, y, r = 160, val = 0.5, labelText = '', col = C.red) {
  ctx.save(); ctx.translate(x, y);
  ctx.beginPath(); ctx.arc(0, 0, r, Math.PI, TAU); ctx.closePath();
  ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 8; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, r - 24, Math.PI, Math.PI + clamp(val) * Math.PI);
  ctx.strokeStyle = col; ctx.lineWidth = 22; ctx.lineCap = 'round'; ctx.stroke();
  const a = Math.PI + clamp(val) * Math.PI;
  line([[0, 0], [Math.cos(a) * (r - 36), Math.sin(a) * (r - 36)]], C.ink, 12);
  circle(0, 0, 18, C.ink);
  if (labelText) pill(labelText, 0, 56, 34, C.ink, C.white, 1);
  ctx.restore();
}
/** animated side-by-side bar comparison */
export function barCompare(x, y, w, h, leftFrac, rightFrac, leftLbl, rightLbl, leftCol = C.cyan, rightCol = C.red) {
  ctx.save(); ctx.translate(x, y);
  const bw = w * 0.36, gap = w * 0.14;
  for (const [bx, frac, lbl, col] of [[-gap / 2 - bw, leftFrac, leftLbl, leftCol], [gap / 2, rightFrac, rightLbl, rightCol]]) {
    rr(bx, -h, bw, h, 18); ctx.fillStyle = 'rgba(26,26,30,0.12)'; ctx.fill();
    const fh = Math.max(24, h * clamp(frac));
    rr(bx, -fh, bw, fh, 18); ctx.fillStyle = col; ctx.fill();
    rr(bx, -h, bw, h, 18); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    pill(lbl, bx + bw / 2, 46, 30, C.ink, C.white, 1);
  }
  ctx.restore();
}
/** yellow lightning bolt */
export function bolt(x, y, s = 1, rot = 0) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(18, -110); ctx.lineTo(-56, 8); ctx.lineTo(-6, 8); ctx.lineTo(-24, 110); ctx.lineTo(58, -12); ctx.lineTo(8, -12);
  ctx.closePath(); ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.restore();
}
/** animated flat flame */
export function flame(x, y, s = 1, t = 0) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  const sw = Math.sin(t * 9) * 12;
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
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.beginPath(); ctx.moveTo(0, -80);
  ctx.bezierCurveTo(58, -10, 62, 56, 0, 74);
  ctx.bezierCurveTo(-62, 56, -58, -10, 0, -80);
  ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  ell(-18, 22, 9, 18, C.white, -0.3);
  ctx.restore();
}
/** dot-to-grid ratio/compounding visualizer (minimal-graphics pattern). filledFrac 0..1 */
export function dotGrid(x, y, cols = 6, rows = 4, totalDots = 24, filledFrac = 1, { r = 26, gap = 20, fillCol = C.ink, emptyCol = 'rgba(26,26,30,0.16)', legend = '' } = {}) {
  const n = Math.min(totalDots, cols * rows), step = r * 2 + gap;
  const w = (cols - 1) * step, h = (rows - 1) * step;
  const exact = clamp(filledFrac) * n;
  ctx.save(); ctx.translate(x - w / 2, y - h / 2);
  for (let i = 0; i < n; i++) {
    const cx = (i % cols) * step, cy = Math.floor(i / cols) * step;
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
  const h = 112, pad = 54, tw = w - pad * 2, f = clamp(Number.isFinite(frac) ? frac : 0.5);
  const lbl = label == null ? '' : String(label);
  const sLbl = startLbl == null ? '' : String(startLbl);
  const eLbl = endLbl == null ? '' : String(endLbl);
  ctx.save(); ctx.translate(x, y);
  rr(-w / 2, -h / 2, w, h, h / 2); ctx.fillStyle = C.ink; ctx.fill();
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
export function barChart(x, y, w = 820, h = 520, items = [], p = 1, { heroIdx = -1, suffix = '', deltaText = '', deltaCol = C.cyan } = {}) {
  if (!items.length) return;
  const maxVal = Math.max(...items.map((d) => Number(d.value) || 0), 1);
  const hi = heroIdx >= 0 ? heroIdx : items.reduce((b, d, i) => (d.value > items[b].value ? i : b), 0);
  const n = items.length, slot = w / n, bw = Math.min(110, slot * 0.62);
  ctx.save(); ctx.translate(x - w / 2, y + h / 2);
  // Subtle gridlines & baseline
  for (let g = 1; g <= 3; g++) {
    const gy = -(h * g) / 3;
    line([[0, gy], [w, gy]], 'rgba(79,209,232,0.16)', 3);
  }
  line([[0, 0], [w, 0]], C.cyan, 5);
  items.forEach((it, i) => {
    const st = (i / Math.max(1, n)) * 0.5, k = clamp((p - st) / 0.45);
    const eased = 1 - Math.pow(1 - k, 3);
    const bh = Math.max(8, (it.value / maxVal) * (h - 70) * eased);
    const bx = i * slot + (slot - bw) / 2;
    const isHero = i === hi;
    rr(bx, -bh, bw, bh, [16, 16, 0, 0]);
    ctx.fillStyle = isHero ? C.yellow : C.pink; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke();
    if (k > 0.05) {
      const valNow = Math.round(it.value * eased);
      ctx.font = '900 30px Inter'; ctx.fillStyle = isHero ? C.yellow : C.white; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(`${valNow}${suffix}`, bx + bw / 2, -bh - 10);
    }
    ctx.font = '800 24px Inter'; ctx.fillStyle = isHero ? C.yellow : '#B9CBE0'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(String(it.label).slice(0, 8), bx + bw / 2, 14);
  });
  if (deltaText && p > 0.8) pill(deltaText, w / 2, -h - 26, 30, deltaCol, C.ink, eob(seg(p, 0.8, 1.0)));
  ctx.restore();
}
/** 2D exploded cross-section layers with leader lines (breakdown pattern). layers = [{ label, color, thickness }] */
export function explodedLayers(x, y, w = 440, layers = [], explodeFrac = 1) {
  if (!layers.length) return;
  const f = clamp(explodeFrac), n = layers.length;
  const gap = lerp(6, 56, f);
  const totH = layers.reduce((a, l) => a + (l.thickness || 58), 0) + gap * (n - 1);
  const shiftX = lerp(0, -145, f);
  let curY = y - totH / 2;
  ctx.save();
  layers.forEach((ly) => {
    const th = ly.thickness || 58;
    const lx = x + shiftX;
    // 3D depth lip + clean top slab
    rr(lx - w / 2, curY + 8, w, th, 16);
    ctx.fillStyle = 'rgba(10,16,28,0.45)'; ctx.fill();
    rr(lx - w / 2, curY, w, th, 16);
    ctx.fillStyle = ly.color || C.pink; ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    if (f > 0.35 && ly.label != null) {
      const a = clamp((f - 0.35) / 0.45);
      const px = lx + w / 2 - 18, py = curY + th / 2, tx = lx + w / 2 + 80;
      ctx.save(); ctx.globalAlpha = a;
      line([[px, py], [tx, py]], C.white, 5);
      circle(px, py, 8, C.yellow);
      ctx.font = '900 34px Inter'; ctx.fillStyle = C.white; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 9; ctx.strokeStyle = C.ink; ctx.strokeText(String(ly.label), tx + 14, py);
      ctx.fillText(String(ly.label), tx + 14, py);
      ctx.restore();
    }
    curY += th + gap;
  });
  ctx.restore();
}
/** pulsing X-ray hotspot target rings + warm inner glow (zack-d-films pattern) */
export function xrayHotspot(x, y, r = 64, t = 0, col = C.red) {
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const ph = (t * 1.4 + i / 3) % 1;
    ctx.globalAlpha = (1 - ph) * 0.85;
    ctx.beginPath(); ctx.arc(x, y, r * (0.4 + ph * 1.1), 0, TAU);
    ctx.strokeStyle = col; ctx.lineWidth = 8; ctx.stroke();
  }
  ctx.globalAlpha = 0.45 + 0.25 * Math.sin(t * 8);
  circle(x, y, r * 0.35, C.yellow);
  ctx.restore();
}

// ═════════════════════════ INTESTINE ═════════════════════════
/** serpentine gut path (5 rows) filling the upper screen; returns { pts, at(u) -> [x, y, angle], draw() } */
export function makeGut({ L = 210, R = 870, r = 100, y0 = 320, rows = 5 } = {}) {
  const pts = [];
  for (let y = y0 - 260; y < y0; y += 8) pts.push([L, y]);
  for (let row = 0; row < rows; row++) {
    const y = y0 + row * 2 * r, ltr = row % 2 === 0;
    for (let i = 0; i <= 60; i++) pts.push([ltr ? lerp(L, R, i / 60) : lerp(R, L, i / 60), y]);
    if (row < rows - 1) { const cy = y + r; for (let i = 1; i <= 24; i++) { const k = i / 24, a = ltr ? -Math.PI / 2 + k * Math.PI : -Math.PI / 2 - k * Math.PI; pts.push([(ltr ? R : L) + r * Math.cos(a), cy + r * Math.sin(a)]); } }
  }
  const last = pts[pts.length - 1]; for (let x = last[0]; x < 1250; x += 10) pts.push([x, last[1]]);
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
export function gutTube(y, t = 0, width = 300) {
  const tube = () => { ctx.beginPath(); for (let x = -150; x <= 1230; x += 20) { const yy = y + Math.sin(x * 0.006 + t * 0.5) * 20; x === -150 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy); } };
  ctx.lineCap = 'round';
  tube(); ctx.strokeStyle = C.pinkDark; ctx.lineWidth = width + 30; ctx.stroke();
  tube(); ctx.strokeStyle = C.pink; ctx.lineWidth = width; ctx.stroke();
  tube(); ctx.strokeStyle = C.pinkLight; ctx.globalAlpha = 0.5; ctx.lineWidth = width * 0.2; ctx.stroke(); ctx.globalAlpha = 1;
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
};
export const armPose = (a, b, t) => ({ e: [lerp(a.e[0], b.e[0], t), lerp(a.e[1], b.e[1], t)], h: [lerp(a.h[0], b.h[0], t), lerp(a.h[1], b.h[1], t)] });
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
  ctx.save();
  ctx.rotate(ang);
  if (xr) {
    if (finger != null) {
      ell(4, 0, 26, 22, C.xnavy); ctx.lineWidth = 4.5; ctx.strokeStyle = C.cyan; ctx.stroke();
      for (const ky of [-10, -2, 6, 13]) circle(12, ky, 5, C.cyan);
      ctx.save(); ctx.rotate(finger - ang);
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
  if (finger != null) {
    // Fist + upright pointing index finger
    ctx.save(); ctx.rotate(finger - ang);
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
  const sx = side, sh = [126 * sx, -166], e = [pose.e[0] * sx, pose.e[1]], h = [pose.h[0] * sx, pose.h[1]];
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
    ctx.save(); ctx.translate(h[0], h[1]); drawHand(sx, ang, finger, !!pose.open, true); ctx.restore();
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
  ctx.save(); ctx.translate(h[0], h[1]); drawHand(sx, ang, finger, !!pose.open, false); ctx.restore();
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

  faceShape(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();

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

  // Mouth expressions inside goatee window: 'smile' | 'smirk' | 'chew' | 'o' | 'flat' | 'grin'
  const m = o.mouth || 'smile'; ctx.lineCap = 'round'; ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5;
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
/**
 * The hero. o = { x, y, s, arm (pose), finger (rad or null), eyes ('n'|'wide'|'closed'|'wink'|'squint'),
 *   mouth ('smile'|'smirk'|'chew'|'o'|'flat'|'grin'), chew, brow, smirk, frown, look (-1..1),
 *   xray (bool: whole body becomes x-ray, head stays normal), organ ('stomach'|'heart'|'none'), pulse (0..1),
 *   shadow (bool: soft floor ellipse under sneakers), holding: (x, y) => ..., inside: [x, y, rot] }
 */
export function man(o) {
  const s = o.s || 1, XR = !!o.xray;
  ctx.save(); ctx.translate(o.x, o.y); ctx.scale(s, s);
  if (o.shadow) ell(0, 636, 152, 22, 'rgba(26, 26, 30, 0.14)');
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
  arm(-1, o.armL || ARM.down, null, XR);
  if (XR) skeletonTorso(o.pulse || 0, o.organ || 'stomach');
  else {
    torsoPath(); ctx.fillStyle = C.shirt; ctx.fill();
    ctx.save(); torsoPath(); ctx.clip();
    ctx.beginPath(); ctx.moveTo(-175, -220); ctx.lineTo(-15, -220); ctx.quadraticCurveTo(-55, 10, -125, 220); ctx.lineTo(-175, 220); ctx.closePath();
    ctx.fillStyle = C.shirtShade; ctx.fill();
    ctx.beginPath(); ctx.moveTo(95, -220); ctx.quadraticCurveTo(75, 0, 105, 220); ctx.lineTo(200, 220); ctx.lineTo(200, -220); ctx.closePath();
    ctx.fillStyle = C.shirtShade; ctx.fill();
    ctx.restore();
    torsoPath(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    // Crew-neck collar + subtle cyan pulse-wave chest emblem
    ctx.beginPath(); ctx.ellipse(0, -214, 48, 25, 0, 0, Math.PI); ctx.fillStyle = C.skin; ctx.fill();
    ctx.strokeStyle = C.shirtShade; ctx.lineWidth = 11; ctx.stroke();
    ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.stroke();
    line([[34, -108], [46, -108], [52, -124], [60, -90], [67, -116], [73, -108], [86, -108]], C.cyan, 4.5);
  }
  head(o);
  const ra = o.arm || ARM.down;
  arm(1, ra, o.finger ?? null, XR);
  if (o.holding) o.holding(ra.h[0] - 34, ra.h[1] - 14);
  if (o.inside) gum(o.inside[0], o.inside[1], 0.5, o.inside[2] || 0);
  ctx.restore();
}
/** follow FOOD_PATH: u 0..1 → [x, y] in the man's local coords */
export function foodAt(u) {
  const P = FOOD_PATH, n = P.length - 1, k = clamp(u) * n, i = Math.min(n - 1, Math.floor(k)), f = k - i;
  return [lerp(P[i][0], P[i + 1][0], f), lerp(P[i][1], P[i + 1][1], f)];
}
