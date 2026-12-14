// Curated cel-shaded vector asset bank for The Tony Lab (Inside-Out V3).
// Every asset is drawn centered at (0, 0) within ~[-180..180] local bounds with #1A1A1E ink outlines.
import { ctx, C, TAU, rr, circle, ell, line } from './lib.js';

const ASSETS = {
  diver(opt = {}) {
    // Scuba diver in silhouette/suit with mask, tank, bubbles & flippers
    rr(-110, -28, 120, 44, 18); ctx.fillStyle = '#FFD43B'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke(); // air tank
    ctx.beginPath(); ctx.ellipse(0, 12, 105, 36, -0.08, 0, TAU);
    ctx.fillStyle = '#1E2D42'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke(); // wetsuit torso
    // Flippers
    ctx.beginPath(); ctx.moveTo(-98, 20); ctx.lineTo(-175, 4); ctx.lineTo(-165, 44); ctx.closePath();
    ctx.fillStyle = C.cyan; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    // Helmet / head + cyan diving visor
    circle(105, -8, 42, '#2B3E56'); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(98, -28, 44, 30, 12); ctx.fillStyle = C.cyan; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(130, -18, 6, C.white);
    if (opt.bubbles !== false) {
      for (const [bx, by, r] of [[148, -48, 8], [164, -76, 11], [150, -108, 7]]) {
        ctx.beginPath(); ctx.arc(bx, by, r, 0, TAU); ctx.strokeStyle = '#B4F3FF'; ctx.lineWidth = 4; ctx.stroke();
      }
    }
  },

  submarine() {
    // Yellow research submarine with conning tower, portholes & propeller
    rr(-42, -96, 84, 52, 14); ctx.fillStyle = '#E09F1F'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    line([[0, -96], [0, -132], [26, -132]], C.ink, 8);
    ctx.beginPath(); ctx.ellipse(0, 0, 155, 62, 0, 0, TAU);
    ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    // Propeller
    rr(-174, -28, 22, 56, 8); ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    for (const px of [-55, 5, 65]) {
      circle(px, -4, 22, C.navy); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
      circle(px - 6, -10, 6, C.cyan);
    }
  },

  shark() {
    // Sleek cel-shaded shark
    ctx.beginPath();
    ctx.moveTo(-160, 0); ctx.lineTo(-195, -54); ctx.lineTo(-175, 0); ctx.lineTo(-195, 48); ctx.closePath();
    ctx.fillStyle = '#4B647D'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-32, -38); ctx.quadraticCurveTo(-8, -120, 26, -42); ctx.closePath();
    ctx.fillStyle = '#4B647D'; ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-165, 0); ctx.quadraticCurveTo(-20, -68, 165, 4); ctx.quadraticCurveTo(20, 60, -165, 0);
    ctx.fillStyle = '#5C7996'; ctx.fill(); ctx.stroke();
    // White belly + eye + gills
    ctx.beginPath(); ctx.moveTo(-90, 22); ctx.quadraticCurveTo(30, 56, 155, 6); ctx.quadraticCurveTo(30, 26, -90, 22);
    ctx.fillStyle = '#E6EEF5'; ctx.fill();
    circle(108, -10, 8, C.ink); circle(110, -12, 3, C.white);
    for (const gx of [42, 56, 70]) line([[gx, -6], [gx - 4, 20]], C.ink, 4);
  },

  tick() {
    // Lone Star tick: 8 jointed legs, reddish-brown body, white lone-star spot, mouthparts
    ctx.strokeStyle = C.ink; ctx.lineWidth = 8; ctx.lineCap = 'round';
    for (const sd of [-1, 1]) {
      for (const [y0, y1, x1] of [[-46, -92, 95], [-16, -34, 118], [16, 26, 116], [46, 86, 92]]) {
        line([[sd * 44, y0], [sd * (x1 * 0.72), y0 + (y1 - y0) * 0.4], [sd * x1, y1]], '#4A2511', 9);
      }
    }
    // Mouthparts
    rr(-16, -118, 32, 42, 8); ctx.fillStyle = '#3B1C0C'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    // Body + shield
    ctx.beginPath(); ctx.ellipse(0, 10, 68, 92, 0, 0, TAU);
    ctx.fillStyle = '#8C3B22'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, -34, 42, 34, 0, 0, TAU); ctx.fillStyle = '#4A1F12'; ctx.fill(); ctx.stroke();
    // White lone star spot
    circle(0, -16, 11, C.white);
  },

  virus() {
    // Cel-shaded coronavirus / pathogen with spike proteins
    for (let i = 0; i < 12; i++) {
      const a = (i * TAU) / 12;
      const x1 = Math.cos(a) * 86, y1 = Math.sin(a) * 86;
      const x2 = Math.cos(a) * 134, y2 = Math.sin(a) * 134;
      line([[x1, y1], [x2, y2]], C.ink, 14);
      line([[x1, y1], [x2, y2]], C.red, 8);
      circle(x2, y2, 16, C.yellow); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    }
    circle(0, 0, 92, C.red); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-26, -24, 22, C.pink); circle(30, 18, 16, C.pinkDark); circle(-14, 34, 12, C.pinkDark);
  },

  rocket() {
    // Space rocket with fins, cyan porthole & flame exhaust
    ctx.beginPath(); ctx.moveTo(-24, 96); ctx.lineTo(0, 175); ctx.lineTo(24, 96); ctx.closePath();
    ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    for (const sd of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(sd * 44, 36); ctx.lineTo(sd * 96, 108); ctx.lineTo(sd * 44, 96); ctx.closePath();
      ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(0, -145); ctx.quadraticCurveTo(64, -40, 48, 100);
    ctx.lineTo(-48, 100); ctx.quadraticCurveTo(-64, -40, 0, -145); ctx.closePath();
    ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -145); ctx.quadraticCurveTo(32, -96, 36, -68); ctx.lineTo(-36, -68); ctx.quadraticCurveTo(-32, -96, 0, -145);
    ctx.fillStyle = C.red; ctx.fill(); ctx.stroke();
    circle(0, -8, 28, C.cyan); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-8, -16, 8, C.white);
  },

  airplane() {
    // Top-down / angled commercial jet
    ctx.beginPath(); ctx.moveTo(-18, -30); ctx.lineTo(-165, 36); ctx.lineTo(-165, 64); ctx.lineTo(-18, 26); ctx.closePath();
    ctx.fillStyle = '#CBD6E2'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(18, -30); ctx.lineTo(165, 36); ctx.lineTo(165, 64); ctx.lineTo(18, 26); ctx.closePath();
    ctx.fillStyle = '#CBD6E2'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-12, 86); ctx.lineTo(-64, 128); ctx.lineTo(-64, 144); ctx.lineTo(-12, 122); ctx.closePath();
    ctx.fillStyle = '#A8B9CC'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(12, 86); ctx.lineTo(64, 128); ctx.lineTo(64, 144); ctx.lineTo(12, 122); ctx.closePath();
    ctx.fillStyle = '#A8B9CC'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, 26, 145, 0, 0, TAU);
    ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-16, -110, 32, 18, 8); ctx.fillStyle = C.navy; ctx.fill();
  },

  volcano() {
    // Erupting volcano cone + magma plume + lava flow
    ctx.beginPath(); ctx.moveTo(-36, -42); ctx.quadraticCurveTo(0, -175, 36, -42); ctx.closePath();
    ctx.fillStyle = '#FF6B1A'; ctx.fill();
    circle(0, -125, 38, C.yellow); circle(-28, -108, 24, '#FF6B1A'); circle(28, -108, 24, '#FF6B1A');
    ctx.beginPath(); ctx.moveTo(-160, 125); ctx.lineTo(-42, -46); ctx.lineTo(42, -46); ctx.lineTo(160, 125); ctx.closePath();
    ctx.fillStyle = '#52443D'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-20, -46); ctx.quadraticCurveTo(-8, 24, -46, 86); ctx.quadraticCurveTo(0, 34, 24, -46);
    ctx.fillStyle = '#FF5400'; ctx.fill();
  },

  neuron() {
    // Glowing cel-shaded neuron cell body + axon + dendrites
    const dend = [[-130, -88], [-145, 0], [-115, 88], [-42, -118], [-42, 118]];
    for (const [dx, dy] of dend) {
      line([[-32, dy * 0.25], [dx, dy]], C.cyan, 10);
      circle(dx, dy, 10, C.yellow);
    }
    line([[42, 0], [165, 0]], C.cyan, 16);
    for (const ax of [74, 112, 148]) { rr(ax - 12, -16, 24, 32, 8); ctx.fillStyle = '#FFD43B'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke(); }
    circle(0, 0, 56, C.cyan); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, 0, 22, C.white);
  },

  burger() {
    // Classic cel-shaded burger (top bun, lettuce, cheese, patty, bottom bun)
    rr(-118, 44, 236, 46, 20); ctx.fillStyle = '#D98A3C'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-128, 6, 256, 44, 18); ctx.fillStyle = '#5C2C1D'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-124, 6); ctx.lineTo(0, 34); ctx.lineTo(124, 6); ctx.closePath();
    ctx.fillStyle = C.yellow; ctx.fill(); ctx.stroke();
    rr(-132, -16, 264, 26, 12); ctx.fillStyle = C.leaf; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -14, 120, Math.PI, 0); ctx.closePath();
    ctx.fillStyle = '#E69B45'; ctx.fill(); ctx.stroke();
    for (const [sx, sy] of [[-48, -68], [0, -84], [52, -62], [-22, -46], [30, -44]]) ell(sx, sy, 9, 5, '#FFF3C4', 0.3);
  },

  smartphone() {
    // Sleek vertical smartphone with glowing cyan screen
    rr(-86, -152, 172, 304, 26); ctx.fillStyle = '#1E2A3B'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-72, -124, 144, 248, 14); ctx.fillStyle = '#0D1E33'; ctx.fill();
    rr(-28, -140, 56, 8, 4); ctx.fillStyle = '#090D14'; ctx.fill();
    line([[-48, 0], [-18, 0], [-6, -34], [12, 36], [26, 0], [48, 0]], C.cyan, 8);
  },

  skull() {
    // Clean stylized skull icon (non-gore danger/mortality symbol)
    rr(-46, 36, 92, 58, 16); ctx.fillStyle = '#EAE6DC'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, -18, 86, '#EAE6DC'); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-32, -12, 24, C.ink); circle(32, -12, 24, C.ink);
    ctx.beginPath(); ctx.moveTo(0, 12); ctx.lineTo(-14, 38); ctx.lineTo(14, 38); ctx.closePath(); ctx.fillStyle = C.ink; ctx.fill();
    for (const tx of [-22, 0, 22]) line([[tx, 58], [tx, 90]], C.ink, 5);
  },
};

export const ASSET_NAMES = Object.keys(ASSETS);

/** Draw a curated cel-shaded studio vector asset centered at (x, y). */
export function drawAsset(name, x, y, s = 1, rot = 0, opts = {}) {
  const fn = ASSETS[String(name || '').toLowerCase()];
  if (!fn) return false;
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.scale(s, s);
  fn(opts);
  ctx.restore();
  return true;
}
