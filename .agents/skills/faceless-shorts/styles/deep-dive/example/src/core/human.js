// Canonical 3D Tony Rig & Stylized Human for Deep Dive V6 (The Tony Lab — @thetonylab).
// Directly inspired by branding/avatar.png & branding/channel_profile.json, upgraded to studio-grade 3D realism.
//
// Exports:
//   TONY_PALETTE, TONY_DEFAULTS, MOUTH_SHAPES, GESTURE_PRESETS, SKIN_MAT, resolveMouthShape
//   Human (defaults to Tony; honors custom { skin, shirt, pants, shoes, hair, iris, face, scale, emblem, facialHair, highlights })
//   Tony (explicit subclass of Human with Tony defaults)
//   createTony(opts) (factory returning a Tony instance)
//
// Key methods (all pure functions of t for frame-exact multi-worker Chrome renders):
//   .pose({ spine, chest, head, shL, elL, shR, elR, hipL, knL, hipR, knR, handL, handR, wrL, wrR,
//           brow, smirk, frown, lid, eyes, look, mouth, mouthOpen })
//   .setMouth(shape, openness)
//   .talkAt(t, mouthShapeFn?, opts?)   // real audio-driven lip-sync via ./timing.js mouthShapeAt(t)
//   .act(preset, t, opts?)             // 'present' | 'shrug' | 'point' | 'think' | 'shock' | 'explain' | 'idle'
//   .walk(ph, amt?)
//   .setBodyMaterial(mat | null)       // swaps body to sets.xrayMaterial() while keeping head & face intact
//   .setAllMaterial(mat | null)        // Night File silhouette override

import * as THREE from 'three';
import { sphere, ellipsoid, capsule, rbox, smin, smax, ssub, noise3, surfaceZ, mesh } from './sdf.js';
import { proceduralMaps } from './pbr.js';
import { T, mouthShapeAt } from './timing.js';

const D = THREE.MathUtils.degToRad;
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const geoCache = new Map();
const texCache = new Map();

function sculpt(key, f, bounds, step, color = null) {
  if (!geoCache.has(key)) geoCache.set(key, mesh(f, bounds, step, color));
  return geoCache.get(key);
}

export const TONY_PALETTE = {
  skin: '#C98C6A',
  skinShade: '#AE7254',
  hair: '#24150E',
  hairHi: '#A86E34',
  hairRim: '#D4944A',
  iris: '#5A7D9A',
  shirt: '#273242',
  shirtTrim: '#1B2330',
  pants: '#1F2A44',
  pantsTrim: '#161F35',
  shoes: '#243146',
  shoeSole: '#EEF2F7',
  outsole: '#141B28',
  cyan: '#4FD1E8',
  lipUpper: '#AD6956',
  lipLower: '#A4614F',
  mouthDark: '#260A10',
  teeth: '#F5F2EB',
  teethLow: '#E7E2D8',
  tongue: '#D86375',
};

export const TONY_DEFAULTS = {
  skin: TONY_PALETTE.skin,
  shirt: TONY_PALETTE.shirt,
  pants: TONY_PALETTE.pants,
  shoes: TONY_PALETTE.shoes,
  hair: TONY_PALETTE.hair,
  hairHi: TONY_PALETTE.hairHi,
  iris: TONY_PALETTE.iris,
  cyan: TONY_PALETTE.cyan,
  face: true,
  facialHair: true,
  highlights: true,
  emblem: true,
  scale: 1,
};

export const MOUTH_SHAPES = ['closed', 'narrow', 'open', 'wide', 'o', 'smile', 'smirk', 'grin'];
export const GESTURE_PRESETS = ['idle', 'present', 'shrug', 'point', 'think', 'shock', 'explain'];

const hash1 = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); };

export function resolveMouthShape(t, mouthShapeFn = null) {
  if (typeof mouthShapeFn === 'function') return mouthShapeFn(t) || 'closed';
  if (typeof mouthShapeFn === 'string') return mouthShapeFn;
  if (typeof mouthShapeAt === 'function' && Array.isArray(T?.words) && T.words.length > 0) {
    return mouthShapeAt(t) || 'closed';
  }
  return 'closed';
}

// ─────────────────────────── Procedural Micro-Textures ───────────────────────────
function hairNormalMap() {
  const k = 'hair-nrm-v2';
  if (texCache.has(k)) return texCache.get(k);
  const sz = 128, data = new Uint8Array(sz * sz * 4);
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const s = Math.sin(x * 0.72 + Math.sin(y * 0.08) * 1.4) * 0.52
        + Math.sin(x * 1.55 + y * 0.05) * 0.28
        + noise3(x * 0.25, y * 0.04, 1.3) * 0.20;
      const nx = clamp(0.5 + s * 0.26, 0, 1);
      const ny = 0.5;
      const nz = Math.sqrt(Math.max(0.05, 1 - (nx * 2 - 1) * (nx * 2 - 1)));
      const o = (y * sz + x) * 4;
      data[o] = Math.round(nx * 255);
      data[o + 1] = Math.round(ny * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, sz, sz, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.needsUpdate = true;
  texCache.set(k, tex);
  return tex;
}

function fabricNormalMap(repX = 6, repY = 6) {
  const k = `fab-nrm-${repX}x${repY}`;
  if (texCache.has(k)) return texCache.get(k);
  const sz = 64, data = new Uint8Array(sz * sz * 4);
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const dx = Math.cos((x + (y & 1)) * 1.57) * 0.14;
      const dy = Math.cos((y + (x & 1)) * 1.57) * 0.14;
      const nz = Math.sqrt(Math.max(0.2, 1 - dx * dx - dy * dy));
      const o = (y * sz + x) * 4;
      data[o] = Math.round((dx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((dy * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, sz, sz, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.needsUpdate = true;
  texCache.set(k, tex);
  return tex;
}

function buildEyeTextures(irisHex = TONY_PALETTE.iris) {
  const k = `eye-tex-v2:${irisHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const W = 512, H = 256;
  const colCv = document.createElement('canvas'); colCv.width = W; colCv.height = H;
  const cg = colCv.getContext('2d');
  const emCv = document.createElement('canvas'); emCv.width = W; emCv.height = H;
  const eg = emCv.getContext('2d');

  // Crisp natural off-white sclera (slightly cooler subtle rim shading)
  cg.fillStyle = '#F3F1EC'; cg.fillRect(0, 0, W, H);
  eg.fillStyle = '#181C22'; eg.fillRect(0, 0, W, H);

  const cx = W * 0.5, cy = H * 0.5;
  const sclGrad = cg.createRadialGradient(cx, cy, 38, cx, cy, 110);
  sclGrad.addColorStop(0, 'rgba(243,241,236,0)');
  sclGrad.addColorStop(0.75, 'rgba(195,186,182,0.18)');
  sclGrad.addColorStop(1, 'rgba(155,140,136,0.42)');
  cg.fillStyle = sclGrad; cg.fillRect(0, 0, W, H);

  // Larger, deeper, more confident steel-blue iris (matches avatar.png)
  const rx = 64, ry = 64;
  cg.save(); cg.translate(cx, cy);
  const baseIris = new THREE.Color(irisHex);
  const darkLimb = baseIris.clone().multiplyScalar(0.30).getStyle();
  const deepIris = baseIris.clone().multiplyScalar(0.68).getStyle();
  const midIris = baseIris.clone().getStyle();
  const hiIris = baseIris.clone().lerp(new THREE.Color('#BFE4FF'), 0.48).getStyle();

  // Outer limbal ring
  cg.beginPath(); cg.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  cg.fillStyle = darkLimb; cg.fill();

  // Iris body
  const ig = cg.createRadialGradient(0, 12, 14, 0, 0, rx * 0.90);
  ig.addColorStop(0, hiIris);
  ig.addColorStop(0.38, midIris);
  ig.addColorStop(0.78, deepIris);
  ig.addColorStop(1, '#12202C');
  cg.beginPath(); cg.ellipse(0, 0, rx * 0.90, ry * 0.90, 0, 0, Math.PI * 2);
  cg.fillStyle = ig; cg.fill();

  // Fine radial iris fibers
  cg.save(); cg.clip();
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const len = 0.54 + hash1(i * 3.1) * 0.36;
    cg.strokeStyle = i % 2 === 0 ? 'rgba(205,235,255,0.34)' : 'rgba(16,32,48,0.42)';
    cg.lineWidth = i % 3 === 0 ? 2.4 : 1.4;
    cg.beginPath();
    cg.moveTo(Math.cos(a) * rx * 0.32, Math.sin(a) * ry * 0.32);
    cg.lineTo(Math.cos(a) * rx * len, Math.sin(a) * ry * len);
    cg.stroke();
  }
  cg.restore();

  // Crisp bright lower iris caustic glow
  cg.beginPath(); cg.ellipse(0, 16, rx * 0.52, ry * 0.34, 0, 0.1 * Math.PI, 0.9 * Math.PI);
  cg.strokeStyle = 'rgba(195,232,255,0.62)'; cg.lineWidth = 6.5; cg.stroke();

  // Deep sharp black pupil
  cg.beginPath(); cg.ellipse(0, 0, rx * 0.42, ry * 0.42, 0, 0, Math.PI * 2);
  cg.fillStyle = '#07090D'; cg.fill();

  // Subtle iris self-illumination only (pupil stays pitch-black #000000!)
  eg.save(); eg.translate(cx, cy);
  const eig = eg.createRadialGradient(0, 10, rx * 0.40, 0, 0, rx * 0.88);
  eig.addColorStop(0, baseIris.clone().lerp(new THREE.Color('#B5E0FF'), 0.48).multiplyScalar(0.55).getStyle());
  eig.addColorStop(0.75, baseIris.clone().multiplyScalar(0.28).getStyle());
  eig.addColorStop(1, '#060A0E');
  eg.beginPath(); eg.ellipse(0, 0, rx * 0.90, ry * 0.90, 0, 0, Math.PI * 2);
  eg.fillStyle = eig; eg.fill();
  eg.beginPath(); eg.ellipse(0, 0, rx * 0.43, ry * 0.43, 0, 0, Math.PI * 2);
  eg.fillStyle = '#000000'; eg.fill();
  eg.restore();

  // Dual bright crisp cornea catchlights
  for (const egCtx of [cg, eg]) {
    egCtx.fillStyle = '#FFFFFF';
    egCtx.beginPath(); egCtx.ellipse(rx * 0.28, -ry * 0.28, 12.5, 10.5, -0.35, 0, Math.PI * 2); egCtx.fill();
    egCtx.beginPath(); egCtx.ellipse(-rx * 0.26, ry * 0.24, 5.5, 4.8, 0, 0, Math.PI * 2); egCtx.fill();
  }

  cg.restore();

  const map = new THREE.CanvasTexture(colCv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const emissiveMap = new THREE.CanvasTexture(emCv); emissiveMap.colorSpace = THREE.SRGBColorSpace;
  const out = { map, emissiveMap };
  texCache.set(k, out);
  return out;
}

export const SKIN_MAT = (color = TONY_PALETTE.skin) => {
  const skinMaps = proceduralMaps('skin', { size: 128, repeat: [2, 2], strength: 0.25 });
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.66,
    normalMap: skinMaps.normalMap,
    normalScale: new THREE.Vector2(0.11, 0.11),
    sheen: 0.14,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color('#f4bfa0'),
    clearcoat: 0.0,
  });
};

// Build a SOLID tapered closed tube along a 3D curve with VERIFIED outward winding + end caps!
// Guarantees zero inside-out backface-culled geometry on hair locks, brows, sideburns, mustache, goatee, and lips.
function taperedTube(points, radiusFn, tubularSegs = 20, radialSegs = 10) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const pos = [], uv = [], idx = [], centers = [];
  const c0 = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    const c = curve.getPointAt(u);
    centers.push(c.clone());
    const rRaw = radiusFn(u);
    const rx = Math.max(0.0005, Array.isArray(rRaw) ? rRaw[0] : rRaw);
    const ry = Math.max(0.0005, Array.isArray(rRaw) ? rRaw[1] : rRaw);
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const vx = c.x + (ca * N.x * rx + sa * B.x * ry);
      const vy = c.y + (ca * N.y * rx + sa * B.y * ry);
      const vz = c.z + (ca * N.z * rx + sa * B.z * ry);
      pos.push(vx, vy, vz);
      uv.push(u, j / radialSegs);
    }
  }

  const stride = radialSegs + 1;
  // Verify winding mathematically against outward vector (triCenter - ringCenter)
  const pA = new THREE.Vector3(), pB = new THREE.Vector3(), pD = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), triN = new THREE.Vector3(), outV = new THREE.Vector3();
  const sampleVertex = (vi, out) => out.set(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]);

  const midI = Math.floor(tubularSegs * 0.5);
  const ta = midI * stride, tb = (midI + 1) * stride, td = midI * stride + 1;
  sampleVertex(ta, pA); sampleVertex(tb, pB); sampleVertex(td, pD);
  e1.subVectors(pB, pA); e2.subVectors(pD, pA);
  triN.crossVectors(e1, e2);
  outV.copy(pA).add(pB).add(pD).multiplyScalar(1 / 3).sub(centers[midI]);
  const flip = triN.dot(outV) < 0;

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j, b = (i + 1) * stride + j, c = (i + 1) * stride + (j + 1), d = i * stride + (j + 1);
      if (flip) idx.push(a, d, b, b, d, c);
      else idx.push(a, b, d, b, c, d);
    }
  }

  // Add closed rounded caps at both ends so ends never appear hollow
  const startCenterIdx = pos.length / 3;
  c0.copy(centers[0]); pos.push(c0.x, c0.y, c0.z); uv.push(0, 0.5);
  const endCenterIdx = pos.length / 3;
  c0.copy(centers[tubularSegs]); pos.push(c0.x, c0.y, c0.z); uv.push(1, 0.5);
  for (let j = 0; j < radialSegs; j++) {
    const a0 = j, d0 = j + 1;
    if (flip) idx.push(startCenterIdx, a0, d0);
    else idx.push(startCenterIdx, d0, a0);
    const a1 = tubularSegs * stride + j, d1 = tubularSegs * stride + j + 1;
    if (flip) idx.push(endCenterIdx, d1, a1);
    else idx.push(endCenterIdx, a1, d1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// ─────────────────────────── SDF Definitions ───────────────────────────
function torsoShirtSDF(p) {
  let d = ellipsoid(p, [0, 0.345, 0.002], [0.190, 0.168, 0.118]);
  d = smin(d, ellipsoid(p, [0, 0.155, 0.006], [0.160, 0.165, 0.106]), 0.08);
  d = smin(d, ellipsoid(p, [0, 0.038, 0.004], [0.162, 0.068, 0.104]), 0.06);
  // Broad athletic shoulder line + subtle trapezius slope into neck
  d = smin(d, capsule(p, [-0.180, 0.435, -0.005], [0.180, 0.435, -0.005], 0.068), 0.065);
  d = smin(d, ellipsoid(p, [0, 0.468, -0.010], [0.102, 0.058, 0.072]), 0.045);
  // Subtle crew-neck neckline dip at front
  d = ssub(d, ellipsoid(p, [0, 0.515, 0.044], [0.068, 0.054, 0.060]), 0.016);
  // Clean flat bottom hem of tee overlapping trouser waistband smoothly
  d = smax(d, -(p[1] - 0.006), 0.012);
  d = smax(d, p[1] - 0.506, 0.018);
  return d;
}

function headBaseSDF(p, face = true) {
  let d = ellipsoid(p, [0, 0.158, -0.008], [0.104, 0.120, 0.112]);
  if (!face) return smin(d, capsule(p, [0, -0.03, 0], [0, 0.06, 0.008], 0.052), 0.045);
  // Silky Pixar-smooth chiseled mid-face & cheeks (generous smin radii = ZERO vertical hollows!)
  d = smin(d, ellipsoid(p, [0, 0.098, 0.032], [0.091, 0.074, 0.085]), 0.054);
  // Smooth strong angular chin blended seamlessly into jaw
  d = smin(d, rbox(p, [0, 0.022, 0.056], [0.025, 0.020, 0.030], 0.021), 0.040);
  for (const s of [-1, 1]) {
    // Seamless mandibular jawline bar from ear angle to chin
    d = smin(d, capsule(p, [s * 0.076, 0.070, 0.018], [s * 0.036, 0.018, 0.066], 0.028, 0.024), 0.036);
    // Softly blended cheekbone prominence (no crease edge!)
    d = smin(d, ellipsoid(p, [s * 0.050, 0.094, 0.068], [0.036, 0.030, 0.028]), 0.034);
    // Ears
    let ear = ellipsoid(p, [s * 0.104, 0.108, -0.006], [0.016, 0.033, 0.022]);
    ear = ssub(ear, sphere(p, [s * 0.116, 0.108, 0.001], 0.013), 0.006);
    d = smin(d, ear, 0.010);
    // Gentle shallow orbital plane (ZERO deep dark brow caves!)
    d = ssub(d, ellipsoid(p, [s * 0.040, 0.126, 0.119], [0.026, 0.018, 0.016]), 0.014);
  }
  // Sharp straight-backed nose bridge + defined tip + alae wings
  d = smin(d, capsule(p, [0, 0.136, 0.100], [0, 0.090, 0.123], 0.009, 0.012), 0.015);
  d = smin(d, ellipsoid(p, [0, 0.086, 0.116], [0.0125, 0.0095, 0.012]), 0.009);
  for (const s of [-1, 1]) d = smin(d, sphere(p, [s * 0.0125, 0.082, 0.109], 0.0082), 0.007);
  // Smooth mouth/chin mound blended cleanly with lower cheeks
  d = smin(d, ellipsoid(p, [0, 0.048, 0.094], [0.034, 0.020, 0.018]), 0.026);
  // Strong athletic neck joining jawline cleanly
  return smin(d, capsule(p, [0, -0.055, -0.010], [0, 0.048, 0.004], 0.056, 0.051), 0.038);
}

// Mouth shape morph targets
const MOUTH_SPEC = {
  closed: { w: 0.72, h: 0.00, open: 0.00, teeth: 0, lowTeeth: 0, tongue: 0, upY: 0.000, loY: 0.000, skew: 0.000, curl: 0.14 },
  narrow: { w: 0.76, h: 0.34, open: 0.24, teeth: 0.65, lowTeeth: 0.12, tongue: 0.20, upY: 0.002, loY: -0.004, skew: 0.000, curl: 0.06 },
  open:   { w: 0.92, h: 0.68, open: 0.56, teeth: 0.95, lowTeeth: 0.38, tongue: 0.72, upY: 0.004, loY: -0.008, skew: 0.000, curl: 0.04 },
  wide:   { w: 1.08, h: 0.90, open: 0.84, teeth: 1.00, lowTeeth: 0.68, tongue: 0.96, upY: 0.006, loY: -0.011, skew: 0.000, curl: 0.08 },
  o:      { w: 0.54, h: 0.90, open: 0.72, teeth: 0.55, lowTeeth: 0.32, tongue: 0.58, upY: 0.005, loY: -0.010, skew: 0.000, curl: -0.10 },
  smile:  { w: 1.02, h: 0.08, open: 0.05, teeth: 0.30, lowTeeth: 0.00, tongue: 0.00, upY: 0.002, loY: -0.001, skew: 0.000, curl: 0.78 },
  smirk:  { w: 0.90, h: 0.04, open: 0.02, teeth: 0.00, lowTeeth: 0.00, tongue: 0.00, upY: 0.001, loY: -0.001, skew: 0.420, curl: 0.48 },
  grin:   { w: 1.16, h: 0.68, open: 0.48, teeth: 1.00, lowTeeth: 0.52, tongue: 0.58, upY: 0.005, loY: -0.007, skew: 0.000, curl: 0.95 },
  flat:   { w: 0.76, h: 0.00, open: 0.00, teeth: 0, lowTeeth: 0, tongue: 0, upY: 0.000, loY: 0.000, skew: 0.000, curl: -0.14 },
};

// Build articulated hand (palm + 4 distinct tapered fingers + opposable thumb)
function buildArticulatedHand(side, skinMat) {
  const s = side;
  const wrist = new THREE.Group();
  const palm = new THREE.Mesh(
    sculpt('palm', (p) => {
      let d = rbox(p, [0, -0.032, 0.002], [0.025, 0.028, 0.010], 0.0085);
      d = smin(d, ellipsoid(p, [0.014, -0.022, 0.007], [0.013, 0.019, 0.011]), 0.010);
      return d;
    }, [[-0.045, -0.075, -0.025], [0.045, 0.015, 0.028]], 0.004),
    skinMat
  );
  palm.castShadow = true; palm.receiveShadow = true;
  palm.scale.x = -s;
  wrist.add(palm);

  const fingers = [];
  const specs = [
    [0.0185, -0.056, 0.026, 0.023, 0.0068, 0.0052],
    [0.0062, -0.059, 0.029, 0.025, 0.0070, 0.0054],
    [-0.0062, -0.057, 0.027, 0.023, 0.0066, 0.0050],
    [-0.0182, -0.052, 0.021, 0.019, 0.0058, 0.0045],
  ];
  for (const [fx, fy, l1, l2, r1, r2] of specs) {
    const base = new THREE.Group();
    base.position.set(fx * -s, fy, 0.002);
    const p1 = new THREE.Mesh(new THREE.CapsuleGeometry(r1, Math.max(0.004, l1 - r1 * 1.4), 4, 10), skinMat);
    p1.position.y = -l1 * 0.5; p1.castShadow = true; p1.receiveShadow = true;
    base.add(p1);
    const mid = new THREE.Group();
    mid.position.set(0, -l1, 0);
    const p2 = new THREE.Mesh(new THREE.CapsuleGeometry(r2, Math.max(0.004, l2 - r2 * 1.4), 4, 10), skinMat);
    p2.position.y = -l2 * 0.5; p2.castShadow = true; p2.receiveShadow = true;
    mid.add(p2);
    base.add(mid);
    wrist.add(base);
    fingers.push({ base, mid, fx });
  }

  const thumbBase = new THREE.Group();
  thumbBase.position.set(0.024 * -s, -0.025, 0.010);
  const t1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0085, 0.016, 4, 10), skinMat);
  t1.position.y = -0.012; t1.castShadow = true; t1.receiveShadow = true;
  thumbBase.add(t1);
  const thumbTip = new THREE.Group();
  thumbTip.position.set(0, -0.024, 0);
  const t2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0072, 0.014, 4, 10), skinMat);
  t2.position.y = -0.011; t2.castShadow = true; t2.receiveShadow = true;
  thumbTip.add(t2);
  thumbBase.add(thumbTip);
  wrist.add(thumbBase);

  return { wrist, palm, fingers, thumbBase, thumbTip, side: s, meshes: [palm, ...wrist.children.flatMap((c) => c === palm ? [] : [c.children[0], c.children[1]?.children[0]].filter(Boolean))] };
}

function setHandPose(hand, mode = 'relax') {
  if (!hand) return;
  const s = hand.side;
  const curls = {
    relax: { f: [[0.22, 0.28], [0.30, 0.36], [0.38, 0.44], [0.46, 0.52]], splay: 0.04, th: [0.32, 0.18, -0.45 * s] },
    open:  { f: [[-0.08, 0.04], [-0.05, 0.05], [-0.03, 0.06], [0.02, 0.08]], splay: 0.16, th: [0.15, 0.08, -0.92 * s] },
    point: { f: [[-0.06, 0.02], [1.28, 1.32], [1.38, 1.36], [1.46, 1.34]], splay: 0.02, th: [0.68, 0.45, -0.25 * s] },
    fist:  { f: [[1.15, 1.18], [1.22, 1.24], [1.28, 1.26], [1.34, 1.24]], splay: 0.00, th: [0.76, 0.58, -0.18 * s] },
    chin:  { f: [[0.72, 0.58], [0.92, 0.82], [1.06, 0.94], [1.14, 1.00]], splay: 0.02, th: [0.42, 0.26, -0.52 * s] },
  }[mode] || { f: [[0.22, 0.28], [0.30, 0.36], [0.38, 0.44], [0.46, 0.52]], splay: 0.04, th: [0.32, 0.18, -0.45 * s] };

  hand.fingers.forEach((fg, idx) => {
    const spread = (1.5 - idx) * curls.splay * -s;
    fg.base.rotation.set(-curls.f[idx][0], 0, spread);
    fg.mid.rotation.set(-curls.f[idx][1], 0, 0);
  });
  hand.thumbBase.rotation.set(-curls.th[0], 0.2 * -s, curls.th[2]);
  hand.thumbTip.rotation.set(-curls.th[1], 0, 0);
}

// ─────────────────────────── Human / Tony Class ───────────────────────────
export class Human {
  constructor(o = {}) {
    const c = { ...TONY_DEFAULTS, ...o };
    this.o = c;
    const face = c.face !== false;
    const showFacialHair = face && c.facialHair !== false;
    const showHighlights = face && c.highlights !== false;
    const showEmblem = c.emblem !== false;

    const skinCol = c.skin, shirtCol = c.shirt, pantsCol = c.pants, shoeCol = c.shoes, hairCol = c.hair;
    const hairHiCol = c.hairHi || TONY_PALETTE.hairHi;
    const cyanCol = c.cyan || TONY_PALETTE.cyan;

    const fabNrm = fabricNormalMap(6, 6);
    const twillNrm = fabricNormalMap(8, 10);
    const hNrm = hairNormalMap();

    this.mat = SKIN_MAT(skinCol);
    this.skinMat = this.mat;
    // Rich dark espresso hair (#24150E) with smooth vertex-color golden sheen along pompadour ridge!
    this.hairMat = new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      roughness: 0.34,
      metalness: 0.08,
      normalMap: hNrm,
      normalScale: new THREE.Vector2(0.30, 0.30),
      sheen: 0.42,
      sheenRoughness: 0.38,
      sheenColor: new THREE.Color('#C9893C'),
      clearcoat: 0.36,
      clearcoatRoughness: 0.28,
      emissive: new THREE.Color('#180C06'),
      emissiveIntensity: 0.09,
    });
    // Dedicated solid espresso material for brows, sideburns, mustache, goatee (no vertex colors needed!)
    this.facialHairMat = new THREE.MeshPhysicalMaterial({
      color: hairCol,
      roughness: 0.46,
      metalness: 0.04,
      normalMap: hNrm,
      normalScale: new THREE.Vector2(0.22, 0.22),
      sheen: 0.22,
      sheenRoughness: 0.50,
      sheenColor: new THREE.Color('#A86E34'),
      clearcoat: 0.14,
      clearcoatRoughness: 0.40,
      emissive: new THREE.Color('#140905'),
      emissiveIntensity: 0.06,
    });
    this.hairHiMat = new THREE.MeshPhysicalMaterial({
      color: hairHiCol,
      roughness: 0.30,
      metalness: 0.18,
      clearcoat: 0.34,
      clearcoatRoughness: 0.24,
      emissive: new THREE.Color('#804E1D'),
      emissiveIntensity: 0.28,
    });
    this.hairRimMat = new THREE.MeshPhysicalMaterial({
      color: TONY_PALETTE.hairRim,
      roughness: 0.26,
      metalness: 0.22,
      emissive: new THREE.Color('#9F6628'),
      emissiveIntensity: 0.34,
    });
    this.shirtMat = new THREE.MeshPhysicalMaterial({
      color: shirtCol,
      roughness: 0.86,
      normalMap: fabNrm,
      normalScale: new THREE.Vector2(0.18, 0.18),
      sheen: 0.32,
      sheenRoughness: 0.82,
      sheenColor: new THREE.Color(shirtCol).lerp(new THREE.Color('#7FA0C8'), 0.35),
      emissive: new THREE.Color(shirtCol),
      emissiveIntensity: 0.14,
    });
    this.shirtTrimMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(shirtCol).multiplyScalar(0.72),
      roughness: 0.90,
      normalMap: fabNrm,
      normalScale: new THREE.Vector2(0.22, 0.22),
      emissive: new THREE.Color(shirtCol).multiplyScalar(0.55),
      emissiveIntensity: 0.10,
    });
    this.pantsMat = new THREE.MeshPhysicalMaterial({
      color: pantsCol,
      roughness: 0.82,
      normalMap: twillNrm,
      normalScale: new THREE.Vector2(0.16, 0.16),
      sheen: 0.26,
      sheenRoughness: 0.80,
      sheenColor: new THREE.Color(pantsCol).lerp(new THREE.Color('#6F89BD'), 0.35),
      emissive: new THREE.Color(pantsCol),
      emissiveIntensity: 0.22,
    });
    this.pantsTrimMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(pantsCol).multiplyScalar(0.74),
      roughness: 0.88,
      emissive: new THREE.Color(pantsCol).multiplyScalar(0.6),
      emissiveIntensity: 0.16,
    });
    this.shoeMat = new THREE.MeshPhysicalMaterial({
      color: shoeCol,
      roughness: 0.56,
      clearcoat: 0.14,
      clearcoatRoughness: 0.36,
      emissive: new THREE.Color(shoeCol),
      emissiveIntensity: 0.14,
    });
    this.soleMat = new THREE.MeshStandardMaterial({ color: TONY_PALETTE.shoeSole, roughness: 0.48 });
    this.outsoleMat = new THREE.MeshStandardMaterial({ color: TONY_PALETTE.outsole, roughness: 0.72 });
    this.cyanEmblemMat = new THREE.MeshStandardMaterial({
      color: cyanCol,
      emissive: new THREE.Color(cyanCol),
      emissiveIntensity: 1.55,
      roughness: 0.18,
      metalness: 0.1,
    });
    this.cyanLaceMat = new THREE.MeshStandardMaterial({
      color: cyanCol,
      emissive: new THREE.Color(cyanCol),
      emissiveIntensity: 1.15,
      roughness: 0.20,
    });

    this.parts = [];
    this.bodyParts = [];
    this.bodyDecor = [];
    this.partOrigMat = new Map();

    const track = (m, isBody = false, isDecor = false) => {
      this.parts.push(m);
      this.partOrigMat.set(m, m.material);
      if (isBody) this.bodyParts.push(m);
      if (isDecor) this.bodyDecor.push(m);
      return m;
    };
    const add = (parent, geo, mat, { pos = [0, 0, 0], cast = true, recv = true, body = false, decor = false } = {}) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = recv;
      m.position.set(...pos);
      parent.add(m);
      return track(m, body, decor);
    };
    const G = (parent, pos) => { const g = new THREE.Group(); g.position.set(...pos); parent.add(g); return g; };

    this.group = new THREE.Group();
    this.group.scale.setScalar(c.scale || 1);
    this.hips = G(this.group, [0, 0.93, 0]);

    // ── Seamless Tailored Pelvis / Waist Block (ZERO black pelvis pinching crease!) ──
    add(
      this.hips,
      sculpt('tony-pelvis-v3', (p) => {
        let d = ellipsoid(p, [0, 0.006, 0.002], [0.162, 0.098, 0.106]);
        for (const s of [-1, 1]) {
          d = smin(d, capsule(p, [s * 0.082, 0.015, 0.002], [s * 0.088, -0.098, 0.000], 0.082, 0.079), 0.045);
        }
        d = smin(d, ellipsoid(p, [0, -0.056, 0.000], [0.068, 0.050, 0.076]), 0.032);
        d = smax(d, -(p[1] + 0.115), 0.016);
        d = smax(d, p[1] - 0.085, 0.014);
        return d;
      }, [[-0.20, -0.14, -0.14], [0.20, 0.11, 0.14]], 0.0085),
      this.pantsMat,
      { body: true }
    );
    const waistBand = add(
      this.hips,
      new THREE.TorusGeometry(0.148, 0.011, 10, 40),
      this.pantsTrimMat,
      { pos: [0, 0.045, 0.004], cast: false, decor: true }
    );
    waistBand.rotation.x = Math.PI / 2;
    waistBand.scale.set(1.06, 0.72, 1.0);

    // ── Torso (crew-neck tee + strong athletic neck + glowing cyan ECG emblem on left chest / +X) ──
    this.spine = G(this.hips, [0, 0.04, 0]);
    add(
      this.spine,
      sculpt('tony-torso-v3', torsoShirtSDF, [[-0.27, -0.02, -0.15], [0.27, 0.54, 0.16]], 0.0085),
      this.shirtMat,
      { body: true }
    );
    add(
      this.spine,
      new THREE.CylinderGeometry(0.052, 0.060, 0.150, 24),
      this.skinMat,
      { pos: [0, 0.528, -0.002], body: true }
    );
    const collar = add(
      this.spine,
      new THREE.TorusGeometry(0.069, 0.012, 12, 36),
      this.shirtTrimMat,
      { pos: [0, 0.496, 0.008], cast: false, decor: true }
    );
    collar.rotation.x = Math.PI / 2 + 0.24;
    collar.scale.set(1.03, 0.94, 0.85);

    const hem = add(
      this.spine,
      new THREE.TorusGeometry(0.145, 0.0085, 8, 40),
      this.shirtTrimMat,
      { pos: [0, 0.014, 0.004], cast: false, decor: true }
    );
    hem.rotation.x = Math.PI / 2;
    hem.scale.set(1.09, 0.72, 1.0);

    // Glowing crisp cyan pulse-wave ECG chest emblem projected onto exact torso SDF surface
    this.emblemGroup = new THREE.Group();
    if (showEmblem) {
      const ecgPts2D = [
        [0.028, 0.362],
        [0.046, 0.362],
        [0.054, 0.386],
        [0.064, 0.336],
        [0.074, 0.400],
        [0.084, 0.348],
        [0.093, 0.362],
        [0.114, 0.362],
      ];
      const ecgPts3D = ecgPts2D.map(([ex, ey]) => {
        const ez = surfaceZ(torsoShirtSDF, ex, ey, 0.02, 0.20, 32);
        return new THREE.Vector3(ex, ey, ez + 0.005);
      });
      for (let i = 0; i < ecgPts3D.length - 1; i++) {
        const a = ecgPts3D[i], b = ecgPts3D[i + 1];
        const segLen = a.distanceTo(b);
        const segMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, segLen, 10), this.cyanEmblemMat);
        segMesh.position.copy(a).add(b).multiplyScalar(0.5);
        segMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        this.emblemGroup.add(segMesh);
        track(segMesh, false, true);
      }
      for (const pt of ecgPts3D) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.0044, 10, 8), this.cyanEmblemMat);
        cap.position.copy(pt);
        this.emblemGroup.add(cap);
        track(cap, false, true);
      }
      this.spine.add(this.emblemGroup);
    }

    // ── Head & Expressive Face (lowered slightly to 0.56 for balanced heroic proportions; stays opaque in X-ray!) ──
    this.head = G(this.spine, [0, 0.560, 0]);
    const headSDF = (p) => headBaseSDF(p, face);
    add(
      this.head,
      sculpt(`tony-head-v4-${face}`, headSDF, [[-0.14, -0.07, -0.14], [0.14, 0.30, 0.16]], 0.0038),
      this.skinMat,
      { cast: true, recv: true }
    );

    if (face) {
      // Clear Steel-Blue Almond Eyes with bright dual catchlights (NO dark brow caves!)
      const eyeTex = buildEyeTextures(c.iris);
      const eyeMat = new THREE.MeshPhysicalMaterial({
        map: eyeTex.map,
        emissiveMap: eyeTex.emissiveMap,
        emissive: new THREE.Color('#FFFFFF'),
        emissiveIntensity: 0.08,
        roughness: 0.08,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
      });
      const lidMat = new THREE.MeshPhysicalMaterial({
        color: skinCol,
        roughness: 0.64,
        sheen: 0.12,
        sheenColor: new THREE.Color('#f4bfa0'),
      });
      const lashMat = new THREE.MeshStandardMaterial({ color: '#1B110D', roughness: 0.50 });

      this.eyes = [];
      this.lids = [];
      this.lowerLids = [];
      for (const s of [-1, 1]) {
        const e = new THREE.Group();
        e.position.set(s * 0.040, 0.126, 0.091);
        this.head.add(e);
        this.eyes.push(e);

        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0218, 32, 24), eyeMat);
        ball.rotation.y = -Math.PI / 2;
        ball.castShadow = false; ball.receiveShadow = false;
        e.add(ball); track(ball);

        // Alert confident almond upper eyelid grazing top edge of iris (castShadow = false!)
        const lidPivot = new THREE.Group();
        lidPivot.position.set(s * 0.040, 0.126, 0.091);
        this.head.add(lidPivot);
        const lid = new THREE.Mesh(
          new THREE.SphereGeometry(0.0229, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.37),
          lidMat
        );
        lid.castShadow = false; lid.receiveShadow = false;
        lidPivot.add(lid); track(lid);

        // Bold crisp dark lash rim along upper eyelid edge (moves with blink)
        const lash = new THREE.Mesh(
          new THREE.TorusGeometry(0.0231, 0.0024, 6, 22, Math.PI * 0.70),
          lashMat
        );
        lash.rotation.set(Math.PI * 0.10, 0, Math.PI * 0.15);
        lash.position.set(0, 0.0074, 0.0018);
        lash.castShadow = false;
        lidPivot.add(lash); track(lash);
        this.lids.push(lidPivot);

        // Fixed subtle dark upper-almond lash liner framing top of eye so SHOCKED stays crisp!
        const staticLash = new THREE.Mesh(
          new THREE.TorusGeometry(0.0226, 0.0019, 6, 22, Math.PI * 0.64),
          lashMat
        );
        staticLash.position.set(s * 0.040, 0.1298, 0.0942);
        staticLash.rotation.set(0.04, s * -0.08, Math.PI * 0.18);
        staticLash.castShadow = false;
        this.head.add(staticLash); track(staticLash);

        const low = new THREE.Mesh(
          new THREE.SphereGeometry(0.0227, 28, 12, 0, Math.PI * 2, Math.PI * 0.76, Math.PI * 0.24),
          lidMat
        );
        low.position.set(s * 0.040, 0.126, 0.091);
        low.rotation.x = -0.22;
        low.castShadow = false; low.receiveShadow = false;
        this.head.add(low); track(low);
        this.lowerLids.push(low);
      }

      // Bold, thick, sharp-angled dark espresso Eyebrows (closer to eyes, matching avatar.png!)
      this.brows = [];
      for (const s of [-1, 1]) {
        const bg = new THREE.Group();
        const bCenterZ = surfaceZ(headSDF, s * 0.040, 0.150, 0.04, 0.16, 28);
        bg.position.set(s * 0.040, 0.150, bCenterZ + 0.0018);
        const browPts = [
          [-s * 0.025, -0.004, 0.004],
          [-s * 0.006, 0.003, 0.002],
          [s * 0.014, 0.006, -0.003],
          [s * 0.027, -0.002, -0.013],
        ];
        const browGeo = taperedTube(
          browPts,
          (u) => [lerp(0.0080, 0.0032, u * u), lerp(0.0070, 0.0035, u)],
          16, 10
        );
        const bm = new THREE.Mesh(browGeo, this.facialHairMat);
        bm.castShadow = false; bm.receiveShadow = false;
        bg.add(bm); track(bm);
        this.head.add(bg);
        this.brows.push({ group: bg, side: s, baseY: 0.150, baseX: s * 0.040 });
      }

      // Sculpted Swept-Back Dark Espresso Hair with smooth vertex-color golden highlight ridge (#A86E34)!
      const cBase = new THREE.Color(hairCol);
      const cHi = new THREE.Color(hairHiCol);
      const cRim = new THREE.Color(TONY_PALETTE.hairRim);
      const applyHairVertexColors = (geo, boost = 1.0) => {
        const pAttr = geo.attributes.position;
        const cols = new Float32Array(pAttr.count * 3);
        const col = new THREE.Color();
        for (let i = 0; i < pAttr.count; i++) {
          const x = pAttr.getX(i), y = pAttr.getY(i), z = pAttr.getZ(i);
          if (!showHighlights) {
            col.copy(cBase);
          } else {
            const crest = sstep(0.245, 0.308, y) * sstep(-0.04, 0.07, z + 0.02);
            const rightRim = sstep(0.052, 0.105, x) * sstep(0.165, 0.255, y) * sstep(-0.06, 0.05, z);
            const waveBand = Math.pow(Math.max(0, Math.sin(x * 76 + z * 28)), 2.2) * sstep(0.215, 0.295, y);
            const tHi = clamp((crest * 0.56 + waveBand * 0.34) * boost, 0, 0.72);
            const tRim = clamp(rightRim * 0.52 * boost, 0, 0.58);
            col.copy(cBase).lerp(cHi, tHi).lerp(cRim, tRim);
          }
          cols[i * 3] = col.r; cols[i * 3 + 1] = col.g; cols[i * 3 + 2] = col.b;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        return geo;
      };
      const hairColorFn = (p) => {
        if (!showHighlights) return [cBase.r, cBase.g, cBase.b];
        const x = p[0], y = p[1], z = p[2];
        const crest = sstep(0.245, 0.308, y) * sstep(-0.04, 0.07, z + 0.02);
        const rightRim = sstep(0.052, 0.105, x) * sstep(0.165, 0.255, y) * sstep(-0.06, 0.05, z);
        const waveBand = Math.pow(Math.max(0, Math.sin(x * 76 + z * 28)), 2.2) * sstep(0.215, 0.295, y);
        const tHi = clamp(crest * 0.56 + waveBand * 0.34, 0, 0.72);
        const tRim = clamp(rightRim * 0.52, 0, 0.58);
        const col = cBase.clone().lerp(cHi, tHi).lerp(cRim, tRim);
        return [col.r, col.g, col.b];
      };

      const hairSDF = (p) => {
        let d = ellipsoid(p, [0, 0.180, -0.016], [0.114, 0.126, 0.122]);
        // Strong squared-off swept-back pompadour volume
        d = smin(d, rbox(p, [0.002, 0.258, 0.026], [0.082, 0.042, 0.072], 0.030), 0.030);
        d = smin(d, ellipsoid(p, [-0.016, 0.268, 0.046], [0.072, 0.044, 0.068]), 0.028);
        d = smin(d, ellipsoid(p, [0.040, 0.250, 0.022], [0.064, 0.046, 0.074]), 0.028);
        d += 0.0048 * Math.sin(p[0] * 78 + p[2] * 26) * sstep(0.16, 0.26, p[1]);
        d += 0.0036 * noise3(p[0] * 42, p[1] * 24, p[2] * 38);

        const frontBack = clamp((p[2] + 0.035) / 0.125);
        const sideDrop = sstep(0.066, 0.104, Math.abs(p[0]));
        const hairlineY = 0.042 + 0.162 * frontBack - 0.034 * sideDrop * frontBack;
        d = smax(d, -(p[1] - hairlineY), 0.012);

        for (const s of [-1, 1]) {
          d = ssub(d, ellipsoid(p, [s * 0.108, 0.108, -0.005], [0.028, 0.040, 0.030]), 0.010);
        }
        return d;
      };
      add(
        this.head,
        sculpt(`tony-hair-crown-v4-${hairCol}-${hairHiCol}-${showHighlights}`, hairSDF, [[-0.145, 0.025, -0.155], [0.145, 0.335, 0.155]], 0.0052, hairColorFn),
        this.hairMat,
        { cast: true, recv: true }
      );

      // Solid sculpted swept-back hair lock waves with seamless golden ridge vertex tint (ZERO protruding blobs!)
      const lockSpecs = [
        { pts: [[-0.078, 0.214, 0.072], [-0.072, 0.268, 0.046], [-0.056, 0.284, -0.012], [-0.048, 0.246, -0.080]], r: [0.016, 0.011] },
        { pts: [[-0.046, 0.228, 0.090], [-0.038, 0.288, 0.066], [-0.016, 0.304, 0.006], [-0.008, 0.262, -0.076]], r: [0.020, 0.013] },
        { pts: [[-0.008, 0.232, 0.095], [0.004, 0.296, 0.072], [0.022, 0.308, 0.008], [0.030, 0.262, -0.076]], r: [0.021, 0.014] },
        { pts: [[0.030, 0.226, 0.088], [0.048, 0.284, 0.060], [0.062, 0.292, -0.004], [0.064, 0.248, -0.076]], r: [0.019, 0.013] },
        { pts: [[0.064, 0.208, 0.070], [0.086, 0.252, 0.032], [0.095, 0.242, -0.030], [0.084, 0.190, -0.088]], r: [0.016, 0.011] },
        { pts: [[-0.088, 0.196, 0.048], [-0.100, 0.232, 0.008], [-0.098, 0.214, -0.052]], r: [0.014, 0.010] },
      ];
      for (const ls of lockSpecs) {
        const lg = applyHairVertexColors(
          taperedTube(ls.pts, (u) => [ls.r[0] * (0.38 + 0.72 * Math.sin(u * Math.PI)), ls.r[1] * (0.35 + 0.72 * Math.sin(u * Math.PI))], 18, 10),
          1.12
        );
        add(this.head, lg, this.hairMat, { cast: false, recv: true });
      }

      // Sharp tapered Sideburns flush in front of ears
      for (const s of [-1, 1]) {
        const sbPts = [
          [s * 0.092, 0.194, 0.030],
          [s * 0.095, 0.144, 0.026],
          [s * 0.093, 0.102, 0.024],
          [s * 0.088, 0.074, 0.026],
        ];
        add(
          this.head,
          taperedTube(sbPts, (u) => [lerp(0.0110, 0.0034, u * u), lerp(0.0155, 0.0042, u)], 14, 10),
          this.facialHairMat,
          { cast: false, recv: true }
        );
      }

      // Signature single curved forehead strand (smooth glossy espresso w/ subtle golden top sheen!)
      const strandPts = [
        [-0.022, 0.232, 0.094],
        [-0.035, 0.214, 0.111],
        [-0.043, 0.192, 0.115],
        [-0.036, 0.168, 0.113],
      ];
      const strandGeo = applyHairVertexColors(
        taperedTube(strandPts, (u) => [lerp(0.0096, 0.0020, Math.pow(u, 1.15)), lerp(0.0076, 0.0022, Math.pow(u, 1.15))], 18, 10),
        0.65
      );
      add(this.head, strandGeo, this.hairMat, { cast: false, recv: false });

      // ── Thick Sculpted Dark Chevron Mustache (cleanly separated from anchor goatee, matching avatar.png!) ──
      if (showFacialHair) {
        const mustXs = [-0.040, -0.032, -0.021, -0.010, 0.000, 0.010, 0.021, 0.032, 0.040];
        const mustYs = [0.048, 0.060, 0.067, 0.071, 0.069, 0.071, 0.067, 0.060, 0.048];
        const mustPts = mustXs.map((mx, i) => {
          const mz = surfaceZ(headSDF, mx, mustYs[i], 0.03, 0.16, 28);
          return [mx, mustYs[i], mz + 0.0030];
        });
        add(
          this.head,
          taperedTube(mustPts, (u) => {
            const center = Math.sin(u * Math.PI);
            const dip = 1 - 0.18 * Math.exp(-Math.pow((u - 0.5) / 0.10, 2));
            return [0.0036 + 0.0058 * center * dip, 0.0046 + 0.0064 * center * dip];
          }, 26, 12),
          this.facialHairMat,
          { cast: false, recv: true }
        );
      }

      // ── Articulated Jaw + Bold Angular Anchor Goatee (clean seamless silhouette!) ──
      this.jawGroup = new THREE.Group();
      this.jawGroup.position.set(0, 0, 0);
      this.head.add(this.jawGroup);

      if (showFacialHair) {
        // Compact centered soul patch stem blending cleanly into squared chin bar
        const spTopZ = surfaceZ(headSDF, 0, 0.034, 0.04, 0.16, 26);
        const spBotZ = surfaceZ(headSDF, 0, 0.010, 0.04, 0.16, 26);
        add(
          this.jawGroup,
          taperedTube(
            [[0, 0.034, spTopZ + 0.0018], [0, 0.022, Math.max(spTopZ, spBotZ) + 0.0028], [0, 0.008, spBotZ + 0.0020]],
            (u) => [lerp(0.0092, 0.0195, u), 0.0058],
            12, 10
          ),
          this.facialHairMat,
          { cast: false, recv: true }
        );
        // Sculpted angular anchor chin wings (tight, symmetric, clean skin gap below mustache corners)
        const anchorPts = [
          [-0.033, 0.025], [-0.030, 0.016], [-0.022, 0.007], [-0.011, 0.002], [0.000, 0.001],
          [0.011, 0.002], [0.022, 0.007], [0.030, 0.016], [0.033, 0.025],
        ].map(([gx, gy]) => {
          const gz = surfaceZ(headSDF, gx, gy, 0.02, 0.16, 28);
          return [gx, gy, gz + 0.0022];
        });
        add(
          this.jawGroup,
          taperedTube(anchorPts, (u) => {
            const cW = Math.sin(u * Math.PI);
            return [0.0040 + 0.0072 * cW, 0.0044 + 0.0064 * cW];
          }, 26, 12),
          this.facialHairMat,
          { cast: false, recv: true }
        );
        // Smooth flush squared chin beard fill (zero gap between stem and chin bar!)
        const chinZ = surfaceZ(headSDF, 0, 0.008, 0.02, 0.16, 26);
        const chinPatch = add(
          this.jawGroup,
          new THREE.SphereGeometry(0.023, 18, 14),
          this.facialHairMat,
          { pos: [0, 0.008, chinZ - 0.005], cast: false, recv: true }
        );
        chinPatch.scale.set(1.18, 0.56, 0.52);
      }

      // ── Articulated 3D Mouth Assembly (curves flush along front lower face!) ──
      const mouthCenterY = 0.0495;
      const mouthZ = surfaceZ(headSDF, 0, mouthCenterY, 0.04, 0.16, 30);
      this.mouthGroup = new THREE.Group();
      this.mouthGroup.position.set(0, mouthCenterY, mouthZ + 0.001);
      this.head.add(this.mouthGroup);

      const cavityMat = new THREE.MeshBasicMaterial({ color: TONY_PALETTE.mouthDark });
      const teethMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.teeth, roughness: 0.24, clearcoat: 0.45, emissive: '#FFFFFF', emissiveIntensity: 0.06 });
      const lowTeethMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.teethLow, roughness: 0.30, clearcoat: 0.35 });
      const tongueMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.tongue, roughness: 0.38, clearcoat: 0.32, emissive: '#7C2030', emissiveIntensity: 0.14 });
      const lipUpMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.lipUpper, roughness: 0.54, sheen: 0.16, sheenColor: '#f0baa6' });
      const lipLoMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.lipLower, roughness: 0.54, sheen: 0.16, sheenColor: '#f0baa6' });
      const lipSeamMat = new THREE.MeshBasicMaterial({ color: '#5A2820' });

      this.mouthCavity = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), cavityMat);
      this.mouthCavity.scale.set(0.020, 0.001, 0.004);
      this.mouthCavity.position.set(0, -0.001, 0.0012);
      this.mouthGroup.add(this.mouthCavity); track(this.mouthCavity);

      const upperTeethGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.0052, 16, 1, true, -0.78, 1.56);
      this.upperTeeth = new THREE.Mesh(upperTeethGeo, teethMat);
      this.upperTeeth.material.side = THREE.DoubleSide;
      this.upperTeeth.position.set(0, 0.0038, -0.0170);
      this.mouthGroup.add(this.upperTeeth); track(this.upperTeeth);

      const lowerTeethGeo = new THREE.CylinderGeometry(0.0195, 0.0195, 0.0042, 14, 1, true, -0.68, 1.36);
      this.lowerTeeth = new THREE.Mesh(lowerTeethGeo, lowTeethMat);
      this.lowerTeeth.material.side = THREE.DoubleSide;
      this.lowerTeeth.position.set(0, -0.0056, -0.0158);
      this.mouthGroup.add(this.lowerTeeth); track(this.lowerTeeth);

      this.tongue = new THREE.Mesh(new THREE.SphereGeometry(0.0105, 16, 12), tongueMat);
      this.tongue.scale.set(1.18, 0.42, 0.65);
      this.tongue.position.set(0, -0.0045, -0.001);
      this.mouthGroup.add(this.tongue); track(this.tongue);

      const baseLipPts = [
        [-0.021, 0.0, -0.0062],
        [-0.011, 0.0, -0.0005],
        [0.000, 0.0, 0.0020],
        [0.011, 0.0, -0.0005],
        [0.021, 0.0, -0.0062],
      ];
      this.upperLip = new THREE.Mesh(taperedTube(baseLipPts, (u) => 0.0015 + 0.0013 * Math.sin(u * Math.PI), 18, 8), lipUpMat);
      this.upperLip.position.set(0, 0.0015, 0.0024);
      this.upperLip.castShadow = false;
      this.mouthGroup.add(this.upperLip); track(this.upperLip);

      this.lowerLip = new THREE.Mesh(taperedTube(baseLipPts, (u) => 0.0016 + 0.0017 * Math.sin(u * Math.PI), 18, 8), lipLoMat);
      this.lowerLip.position.set(0, -0.0017, 0.0024);
      this.lowerLip.castShadow = false;
      this.mouthGroup.add(this.lowerLip); track(this.lowerLip);

      this.lipSeam = new THREE.Mesh(taperedTube(baseLipPts, (u) => 0.0009 + 0.0003 * Math.sin(u * Math.PI), 14, 6), lipSeamMat);
      this.lipSeam.position.set(0, -0.0002, 0.0038);
      this.mouthGroup.add(this.lipSeam); track(this.lipSeam);
    }

    // ── Arms + Tailored Short Sleeves + Articulated Hands (NO slab mittens!) ──
    this.arm = {};
    this.hands = {};
    for (const s of [-1, 1]) {
      const k = s < 0 ? 'L' : 'R';
      const sh = G(this.spine, [s * 0.205, 0.432, -0.004]);
      add(
        sh,
        sculpt('tony-uarm-skin', (p) => capsule(p, [0, 0, 0], [0, -0.27, 0], 0.044, 0.039), [[-0.06, -0.32, -0.06], [0.06, 0.06, 0.06]], 0.0065),
        this.skinMat,
        { body: true }
      );
      add(
        sh,
        sculpt('tony-sleeve', (p) => smin(sphere(p, [0, 0.004, 0], 0.066), capsule(p, [0, 0.0, 0], [0, -0.145, 0], 0.062, 0.056), 0.02), [[-0.085, -0.165, -0.085], [0.085, 0.085, 0.085]], 0.0065),
        this.shirtMat,
        { body: true }
      );
      const cuff = add(
        sh,
        new THREE.TorusGeometry(0.055, 0.0062, 8, 28),
        this.shirtTrimMat,
        { pos: [0, -0.145, 0], cast: false, decor: true }
      );
      cuff.rotation.x = Math.PI / 2;

      const el = G(sh, [0, -0.27, 0]);
      add(
        el,
        sculpt('tony-forearm', (p) => capsule(p, [0, 0, 0], [0, -0.228, 0.004], 0.039, 0.026), [[-0.055, -0.26, -0.05], [0.055, 0.05, 0.055]], 0.006),
        this.skinMat,
        { body: true }
      );
      const handObj = buildArticulatedHand(s, this.skinMat);
      handObj.wrist.position.set(0, -0.224, 0.004);
      el.add(handObj.wrist);
      for (const hm of handObj.meshes) track(hm, true, false);
      setHandPose(handObj, 'relax');
      this.hands[k] = handObj;
      this.arm[k] = { sh, el, hand: handObj };
    }

    // ── Legs + Tailored Trousers (seamless knee!) + Dark-Navy Sneakers w/ Cyan Lace Ticks & White Midsole ──
    this.leg = {};
    for (const s of [-1, 1]) {
      const k = s < 0 ? 'L' : 'R';
      const hip = G(this.hips, [s * 0.088, -0.042, 0.000]);
      add(
        hip,
        sculpt('tony-thigh-v3', (p) => capsule(p, [0, 0.032, 0], [0, -0.422, 0.005], 0.080, 0.062), [[-0.10, -0.49, -0.10], [0.10, 0.12, 0.10]], 0.008),
        this.pantsMat,
        { body: true }
      );
      const kn = G(hip, [0, -0.422, 0.005]);
      // Radius matched seamlessly (0.062 -> 0.048) with overlapping knee cap
      add(
        kn,
        sculpt('tony-shin-v3', (p) => {
          let d = capsule(p, [0, 0.024, 0], [0, -0.352, -0.004], 0.062, 0.048);
          return smax(d, -(p[1] + 0.365), 0.010);
        }, [[-0.085, -0.39, -0.085], [0.085, 0.095, 0.085]], 0.007),
        this.pantsMat,
        { body: true }
      );
      const pCuff = add(
        kn,
        new THREE.TorusGeometry(0.050, 0.007, 8, 28),
        this.pantsTrimMat,
        { pos: [0, -0.352, -0.004], cast: false, decor: true }
      );
      pCuff.rotation.x = Math.PI / 2;

      add(
        kn,
        sculpt('tony-shoe-upper', (p) => {
          let d = ellipsoid(p, [0, -0.394, 0.046], [0.053, 0.044, 0.108]);
          d = smin(d, ellipsoid(p, [0, -0.366, -0.008], [0.044, 0.032, 0.048]), 0.022);
          d = smax(d, -(p[1] + 0.420), 0.007);
          d = ssub(d, rbox(p, [0, -0.335, 0.145], [0.08, 0.04, 0.06], 0.01), 0.018);
          return d;
        }, [[-0.075, -0.435, -0.075], [0.075, -0.325, 0.17]], 0.006),
        this.shoeMat,
        { body: true }
      );
      add(
        kn,
        sculpt('tony-shoe-midsole', (p) => {
          let d = ellipsoid(p, [0, -0.434, 0.046], [0.057, 0.020, 0.114]);
          d = smax(d, -(p[1] + 0.448), 0.003);
          d = smax(d, p[1] + 0.418, 0.003);
          return d;
        }, [[-0.075, -0.460, -0.08], [0.075, -0.405, 0.175]], 0.0055),
        this.soleMat,
        { body: true }
      );
      add(
        kn,
        sculpt('tony-shoe-outsole', (p) => {
          let d = ellipsoid(p, [0, -0.454, 0.046], [0.056, 0.012, 0.113]);
          d = smax(d, -(p[1] + 0.462), 0.002);
          d = smax(d, p[1] + 0.446, 0.002);
          return d;
        }, [[-0.075, -0.470, -0.08], [0.075, -0.438, 0.175]], 0.006),
        this.outsoleMat,
        { body: true }
      );
      // Bold crisp cyan lace ticks clearly visible across sneaker instep
      for (const [ly, lz, lw] of [[-0.365, 0.068, 0.044], [-0.379, 0.094, 0.040]]) {
        const tick = add(
          kn,
          new THREE.CapsuleGeometry(0.0050, lw, 4, 8),
          this.cyanLaceMat,
          { pos: [0, ly, lz], cast: false, decor: true }
        );
        tick.rotation.z = Math.PI / 2;
      }

      this.leg[k] = { hip, kn };
    }

    this._lastMouth = 'smile';
    this.setMouth('smile');
    this.pose({ mouth: 'smile' });
  }

  /** Set articulated mouth shape: 'closed' | 'narrow' | 'open' | 'wide' | 'o' | 'smile' | 'smirk' | 'grin' | 'flat' */
  setMouth(shape = 'closed', openOverride = null) {
    if (!this.mouthGroup) return;
    const key = MOUTH_SPEC[shape] ? shape : 'closed';
    const sp = MOUTH_SPEC[key];
    const op = openOverride != null ? clamp(openOverride, 0, 1) : sp.open;
    const h = openOverride != null ? lerp(0.02, 0.96, op) : sp.h;
    this._lastMouth = key;

    if (this.jawGroup) {
      this.jawGroup.position.set(0, -op * 0.0075, -op * 0.0010);
      this.jawGroup.rotation.x = op * 0.040;
    }

    const cavH = Math.max(0.0005, h * 0.0102);
    const cavW = sp.w * 0.0176;
    const showInterior = h > 0.045;

    this.mouthCavity.visible = showInterior;
    this.mouthCavity.scale.set(cavW, cavH, 0.0036);
    this.mouthCavity.position.set(sp.skew * 0.0018, -op * 0.0034, -0.0006);

    const teethVis = showInterior && (openOverride != null ? op > 0.14 : sp.teeth > 0.05);
    this.upperTeeth.visible = teethVis;
    this.upperTeeth.scale.set(sp.w * 0.84, clamp(sp.teeth + op * 0.4, 0.45, 1.02), 1);
    this.upperTeeth.position.set(0, sp.upY + cavH * 0.62 - 0.0028, -0.0176);

    this.lowerTeeth.visible = showInterior && (openOverride != null ? op > 0.45 : sp.lowTeeth > 0.12);
    this.lowerTeeth.scale.set(sp.w * 0.80, 0.88, 1);
    this.lowerTeeth.position.set(0, sp.loY - cavH * 0.42 + 0.0016, -0.0164);

    this.tongue.visible = showInterior && (openOverride != null ? op > 0.28 : sp.tongue > 0.12);
    this.tongue.scale.set(sp.w * 0.88, 0.34 + op * 0.22, 0.60);
    this.tongue.position.set(0, -cavH * 0.54 - op * 0.0018, -0.0008);

    this.upperLip.scale.set(sp.w, 1, 1);
    this.upperLip.position.set(sp.skew * 0.0016, sp.upY + cavH * 0.86 + 0.0010, 0.0025);
    this.upperLip.rotation.z = sp.skew * 0.12;
    this.upperLip.rotation.x = -sp.curl * 0.20;

    this.lowerLip.scale.set(sp.w * 0.98, 1, 1);
    this.lowerLip.position.set(sp.skew * 0.0016, sp.loY - cavH * 0.84 - 0.0012, 0.0025);
    this.lowerLip.rotation.z = sp.skew * 0.12;
    this.lowerLip.rotation.x = -sp.curl * 0.26;

    this.lipSeam.visible = !showInterior || h < 0.12;
    this.lipSeam.scale.set(sp.w * 0.98, 1, 1);
    this.lipSeam.position.set(sp.skew * 0.0020, sp.curl * 0.0008, 0.0040);
    this.lipSeam.rotation.z = sp.skew * 0.16;
    this.lipSeam.rotation.x = -sp.curl * 0.34;
  }

  /**
   * Real audio-driven lip-sync (pure function of t).
   * Pass mouthShapeFn (e.g. timing.mouthShapeAt) OR a shape string OR omit to read ./timing.js automatically.
   */
  talkAt(t = 0, mouthShapeFn = null, opts = {}) {
    const shape = resolveMouthShape(t, mouthShapeFn);
    const outShape = shape === 'closed' && opts.rest ? opts.rest : shape;
    this.setMouth(outShape, opts.mouthOpen ?? null);
    if (opts.headBob !== false && this.head) {
      const speaking = outShape !== 'closed' && outShape !== 'smile' && outShape !== 'smirk';
      if (speaking) this.head.rotation.x += Math.sin(t * 14.0) * D(1.4);
    }
    this.group.updateMatrixWorld(true);
    return outShape;
  }

  /** Pose in degrees: spine/head [x,y,z]; shL/shR [x(fwd+),y,z(out+)]; elL/elR bend; hipL/hipR; knL/knR; handL/handR; face controls */
  pose(q = {}) {
    const r3 = (g, a = [0, 0, 0]) => g.rotation.set(D(a[0] || 0), D(a[1] || 0), D(a[2] || 0));
    r3(this.spine, q.spine || q.chest);
    r3(this.head, q.head);
    r3(this.arm.L.sh, [-(q.shL?.[0] ?? 4), q.shL?.[1] ?? 0, -(q.shL?.[2] ?? 9)]);
    this.arm.L.el.rotation.set(-D(q.elL ?? 16), 0, 0);
    r3(this.arm.R.sh, [-(q.shR?.[0] ?? 4), q.shR?.[1] ?? 0, q.shR?.[2] ?? 9]);
    this.arm.R.el.rotation.set(-D(q.elR ?? 16), 0, 0);
    // Natural athletic inward palm orientation on rest pose
    if (q.wrL) r3(this.hands.L.wrist, q.wrL); else this.hands.L.wrist.rotation.set(0, D(42), 0);
    if (q.wrR) r3(this.hands.R.wrist, q.wrR); else this.hands.R.wrist.rotation.set(0, D(-42), 0);
    if (q.handL) setHandPose(this.hands.L, q.handL);
    if (q.handR) setHandPose(this.hands.R, q.handR);

    r3(this.leg.L.hip, [-(q.hipL?.[0] ?? 0), q.hipL?.[1] ?? 0, -(q.hipL?.[2] ?? 2)]);
    this.leg.L.kn.rotation.set(D(q.knL ?? 2), 0, 0);
    r3(this.leg.R.hip, [-(q.hipR?.[0] ?? 0), q.hipR?.[1] ?? 0, q.hipR?.[2] ?? 2]);
    this.leg.R.kn.rotation.set(D(q.knR ?? 2), 0, 0);

    // Confident slightly hooded upper eyelid resting default (0.20) matching avatar.png gaze!
    if (this.lids) {
      let lidL = q.lid ?? 0, lidR = q.lid ?? 0;
      if (q.eyes === 'wide') { lidL = -0.45; lidR = -0.45; }
      else if (q.eyes === 'closed') { lidL = 1.0; lidR = 1.0; }
      else if (q.eyes === 'squint') { lidL = 0.45; lidR = 0.45; }
      else if (q.eyes === 'wink') { lidR = 1.0; }
      this.lids[0].rotation.x = 0.04 + lidL * 1.12;
      this.lids[1].rotation.x = 0.04 + lidR * 1.12;
    }

    if (q.look != null && this.eyes) {
      const lx = Array.isArray(q.look) ? (q.look[0] || 0) : q.look * 12;
      const ly = Array.isArray(q.look) ? (q.look[1] || 0) : 0;
      this.eyes.forEach((e) => e.rotation.set(D(ly), D(lx), 0));
    }

    if (this.brows) {
      const br = q.brow ?? 0;
      const sm = q.smirk ? (typeof q.smirk === 'number' ? q.smirk : 1) : 0;
      const fr = q.frown ? (typeof q.frown === 'number' ? q.frown : 1) : 0;
      for (const b of this.brows) {
        const s = b.side;
        const dy = br * 0.0085 + (s > 0 ? sm * 0.0068 : -sm * 0.0020) - fr * 0.0038;
        const tilt = (s * fr * 0.24) + (s > 0 ? -sm * 0.14 : sm * 0.10) + (s * -br * 0.06);
        b.group.position.set(b.baseX, b.baseY + dy, b.group.position.z);
        b.group.rotation.z = tilt;
      }
    }

    if (q.mouth != null || q.mouthOpen != null) {
      this.setMouth(q.mouth ?? this._lastMouth, q.mouthOpen ?? null);
    } else if (q.smirk && !q.frown) {
      this.setMouth('smirk');
    }

    this.group.updateMatrixWorld(true);
  }

  /**
   * High-level host performance gestures — pure functions of film time t!
   * presets: 'idle' | 'present' | 'shrug' | 'point' | 'think' | 'shock' | 'explain'
   */
  act(preset = 'idle', t = 0, opts = {}) {
    const k = opts.intensity ?? 1;
    const breath = Math.sin(t * 2.2);
    const sway = Math.sin(t * 0.85);
    const nod = Math.sin(t * 1.9);

    let blink = 0;
    if (opts.blink !== false) {
      const slot = Math.floor(t / 3.7), lt = t - slot * 3.7;
      const at = 1.5 + hash1(slot + 41) * 1.4;
      if (lt >= at && lt <= at + 0.16) blink = Math.sin(((lt - at) / 0.16) * Math.PI);
    }

    let p;
    switch (preset) {
      case 'present':
        p = {
          spine: [2 + breath * 1.2, sway * 3, 0],
          head: [-2 + nod * 2.0, -4 + sway * 3.0, sway * 1.0],
          shL: [18 + breath * 2, 0, 14], elL: 34 + Math.sin(t * 2.6) * 4,
          shR: [(38 + Math.sin(t * 2.6) * 5) * k, 12, 34 * k], elR: 54 - Math.sin(t * 2.6) * 6,
          handL: 'relax', handR: 'open', wrR: [-18, -28, -16], wrL: [0, 0, 0],
          brow: 0.22, smirk: 0.45, mouth: 'smile', lid: blink,
        };
        break;
      case 'shrug':
        p = {
          spine: [-2 + breath * 1.4, sway * 2.2, 3 * Math.sin(t * 1.4)],
          head: [-2, sway * 3.5, 7 * k],
          shL: [18 * k, -18, 28 * k], elL: 88,
          shR: [18 * k, 18, 28 * k], elR: 88,
          handL: 'open', handR: 'open', wrL: [-22, 42, 30], wrR: [-22, -42, -30],
          brow: 0.62, smirk: 0.55, mouth: 'smirk', lid: blink * 0.85,
        };
        break;
      case 'point': {
        // Raised forward-outward beside Tony's shoulder so index finger clearly points UP without crossing face!
        const isL = opts.side === 'L';
        const beat = Math.sin(t * 3.2) * 3 * k;
        p = {
          spine: [2, isL ? 4 : -4, 0],
          head: [-2 + nod * 1.4, isL ? -3 : 3, isL ? -1.5 : 1.5],
          shL: isL ? [48 * k + beat, 18, 42] : [8, 0, 11],
          elL: isL ? 84 - beat * 0.5 : 18,
          shR: isL ? [8, 0, 11] : [48 * k + beat, -18, 42],
          elR: isL ? 18 : 84 - beat * 0.5,
          handL: isL ? 'point' : 'relax', handR: isL ? 'relax' : 'point',
          wrR: isL ? [0, 0, 0] : [-10, 0, 0], wrL: isL ? [-10, 0, 0] : [0, 0, 0],
          brow: 0.26, smirk: 0.55, mouth: 'smirk', lid: blink,
        };
        break;
      }
      case 'think':
        p = {
          spine: [3 + breath * 1.0, -4, -1.5],
          head: [4 + Math.sin(t * 1.2) * 2, 5, -5 * k],
          shL: [26, 22, 10], elL: 84,
          shR: [62 * k, -26 * k, 4], elR: 118 * k,
          handL: 'relax', handR: 'chin', wrR: [-14, 18, 0],
          brow: -0.08, frown: 0.38, smirk: 0.85, look: [5, 6], mouth: 'closed', lid: blink || 0.12,
        };
        break;
      case 'shock':
        p = {
          spine: [-5 + Math.sin(t * 7.0) * 1.0, sway * 1.5, 0],
          head: [-5, sway * 2.0, 0],
          shL: [34 * k, -10, 38 * k], elL: 84,
          shR: [34 * k, 10, 38 * k], elR: 84,
          handL: 'open', handR: 'open', wrL: [-18, 22, 0], wrR: [-18, -22, 0],
          brow: 0.92, lid: -0.45, mouth: 'o',
        };
        break;
      case 'explain': {
        const w1 = Math.sin(t * 3.1), w2 = Math.cos(t * 2.4);
        p = {
          spine: [2 + breath * 1.2, w1 * 3.0, 0],
          head: [-1 + w2 * 2.2, -w1 * 2.8, w2 * 1.8],
          shL: [28 + w1 * 10 * k, -10, 22 + Math.abs(w2) * 6], elL: 74 - w1 * 12,
          shR: [32 - w1 * 10 * k, 10, 24 + Math.abs(w1) * 6], elR: 72 + w1 * 12,
          handL: 'open', handR: w1 > 0.35 ? 'point' : 'open',
          wrL: [-10, 18, 20], wrR: [-12, -18, -20],
          brow: 0.25 + Math.max(0, w2) * 0.22, smirk: 0.30, mouth: 'smile', lid: blink,
        };
        break;
      }
      case 'idle':
      default:
        p = {
          spine: [1.5 + breath * 1.2, sway * 2.0, 0],
          head: [-1.5 + Math.sin(t * 1.3) * 1.4, sway * 2.8, sway * 0.8],
          shL: [6 + breath * 1.5, 0, 10], elL: 18 + breath * 2,
          shR: [6 - breath * 1.5, 0, 10], elR: 18 - breath * 2,
          wrL: [0, 42, 0], wrR: [0, -42, 0],
          handL: 'relax', handR: 'relax',
          brow: 0.08, smirk: 0.45, mouth: 'smile', lid: blink,
        };
        break;
    }

    if (opts.headBias && Array.isArray(opts.headBias)) {
      p.head = [p.head[0] + (opts.headBias[0] || 0), p.head[1] + (opts.headBias[1] || 0), p.head[2] + (opts.headBias[2] || 0)];
    }
    if (opts.eyes) p.eyes = opts.eyes;
    if (opts.mouth) p.mouth = opts.mouth;
    this.hips.position.y = 0.93 + breath * 0.004;
    this.pose(p);
    if (opts.lipSync) this.talkAt(t, opts.mouthShapeFn, { rest: p.mouth, headBob: false });
    return p;
  }

  /** Walking pose at phase ph (radians), feet grounded cleanly */
  walk(ph, amt = 1) {
    const s = Math.sin(ph) * amt;
    this.pose({
      hipL: [s * 26, 0, 2], hipR: [-s * 26, 0, 2],
      knL: Math.max(0, -Math.sin(ph + 0.6)) * 40 * amt + 4,
      knR: Math.max(0, Math.sin(ph + 0.6)) * 40 * amt + 4,
      shL: [-s * 20, 0, 8], shR: [s * 20, 0, 8],
      elL: 20, elR: 20,
      handL: 'relax', handR: 'relax',
      spine: [3, s * 4, 0],
    });
    this.hips.position.y = 0.93 - Math.abs(Math.cos(ph)) * 0.012 * amt;
  }

  /** Swap body (torso, pelvis, arms, hands, legs, shoes) to another material (e.g. sets.xrayMaterial()); null restores. Head stays intact! */
  setBodyMaterial(m) {
    for (const p of this.bodyParts) {
      p.material = m || this.partOrigMat.get(p) || this.mat;
      p.castShadow = !m;
    }
    for (const d of this.bodyDecor) {
      d.visible = !m;
    }
  }

  /** Swap every part on the character to one material (e.g. Night File silhouettes); null restores */
  setAllMaterial(m) {
    for (const p of this.parts) {
      p.material = m || this.partOrigMat.get(p) || this.mat;
    }
    for (const d of this.bodyDecor) {
      d.visible = !m;
    }
  }
}

export class Tony extends Human {
  constructor(o = {}) {
    super({ ...TONY_DEFAULTS, ...o });
  }
}

export function createTony(o = {}) {
  return new Tony(o);
}
