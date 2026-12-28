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
import { sphere, ellipsoid, capsule, rbox, smin, smax, ssub, noise3, surfaceZ, surfaceCast, surfaceNormal, mesh } from './sdf.js';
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
  hairHi: '#8F5B2B',
  hairRim: '#B57A3D',
  iris: '#5D7A94',
  shirt: '#273242',
  shirtTrim: '#1B2330',
  pants: '#1F2A44',
  pantsTrim: '#161F35',
  shoes: '#243146',
  shoeSole: '#EEF2F7',
  outsole: '#141B28',
  cyan: '#4FD1E8',
  lipUpper: '#B2725C',
  lipLower: '#AA6B56',
  mouthDark: '#260E12',
  teeth: '#EFECE6',
  teethLow: '#DDD8CE',
  tongue: '#B85D69',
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
  const k = `eye-tex-v3:${irisHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const W = 512, H = 256;
  const colCv = document.createElement('canvas'); colCv.width = W; colCv.height = H;
  const cg = colCv.getContext('2d');
  const emCv = document.createElement('canvas'); emCv.width = W; emCv.height = H;
  const eg = emCv.getContext('2d');

  // Natural matte-warm off-white sclera (subtle upper lid AO shadow band so eyes feel recessed!)
  cg.fillStyle = '#EAE6E0'; cg.fillRect(0, 0, W, H);
  eg.fillStyle = '#0D1014'; eg.fillRect(0, 0, W, H);

  const cx = W * 0.5, cy = H * 0.5;
  const sclGrad = cg.createRadialGradient(cx, cy, 26, cx, cy, 92);
  sclGrad.addColorStop(0, 'rgba(234,230,224,0)');
  sclGrad.addColorStop(0.65, 'rgba(182,170,164,0.22)');
  sclGrad.addColorStop(1, 'rgba(130,115,112,0.52)');
  cg.fillStyle = sclGrad; cg.fillRect(0, 0, W, H);

  // Subtle horizontal upper-lid shadow gradient across top of sclera/iris
  const lidAo = cg.createLinearGradient(0, cy - 42, 0, cy - 4);
  lidAo.addColorStop(0, 'rgba(28,18,16,0.55)');
  lidAo.addColorStop(1, 'rgba(28,18,16,0.0)');
  cg.fillStyle = lidAo; cg.fillRect(0, cy - 55, W, 55);

  // Realistic masculine iris proportion for R=0.0195 eyeball (~15.2mm iris diameter -> ~34px angular radius)
  const rx = 34, ry = 34;
  cg.save(); cg.translate(cx, cy);
  const baseIris = new THREE.Color(irisHex).lerp(new THREE.Color('#6C7F91'), 0.25);
  const darkLimb = baseIris.clone().multiplyScalar(0.24).getStyle();
  const deepIris = baseIris.clone().multiplyScalar(0.62).getStyle();
  const midIris = baseIris.clone().getStyle();
  const hiIris = baseIris.clone().lerp(new THREE.Color('#C4D6E4'), 0.42).getStyle();

  // Crisp steel-blue outer limbal ring
  cg.beginPath(); cg.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  cg.fillStyle = darkLimb; cg.fill();

  // Iris body
  const ig = cg.createRadialGradient(0, 6, 6, 0, 0, rx * 0.90);
  ig.addColorStop(0, hiIris);
  ig.addColorStop(0.42, midIris);
  ig.addColorStop(0.80, deepIris);
  ig.addColorStop(1, '#101B26');
  cg.beginPath(); cg.ellipse(0, 0, rx * 0.90, ry * 0.90, 0, 0, Math.PI * 2);
  cg.fillStyle = ig; cg.fill();

  // Fine radial iris fibers
  cg.save(); cg.clip();
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2;
    const len = 0.50 + hash1(i * 3.1) * 0.40;
    cg.strokeStyle = i % 2 === 0 ? 'rgba(200,224,244,0.34)' : 'rgba(14,24,36,0.44)';
    cg.lineWidth = i % 3 === 0 ? 1.5 : 0.9;
    cg.beginPath();
    cg.moveTo(Math.cos(a) * rx * 0.30, Math.sin(a) * ry * 0.30);
    cg.lineTo(Math.cos(a) * rx * len, Math.sin(a) * ry * len);
    cg.stroke();
  }
  cg.restore();

  // Subtle lower-iris cool bounce crescent
  cg.beginPath(); cg.ellipse(0, 8, rx * 0.50, ry * 0.32, 0, 0.12 * Math.PI, 0.88 * Math.PI);
  cg.strokeStyle = 'rgba(186,216,238,0.52)'; cg.lineWidth = 3.2; cg.stroke();

  // Deep sharp black pupil
  cg.beginPath(); cg.ellipse(0, 0, rx * 0.43, ry * 0.43, 0, 0, Math.PI * 2);
  cg.fillStyle = '#07090D'; cg.fill();

  // Subtle iris emissive lift only (pupil stays pitch black)
  eg.save(); eg.translate(cx, cy);
  const eig = eg.createRadialGradient(0, 5, rx * 0.40, 0, 0, rx * 0.88);
  eig.addColorStop(0, baseIris.clone().lerp(new THREE.Color('#AFCBE2'), 0.45).multiplyScalar(0.42).getStyle());
  eig.addColorStop(0.75, baseIris.clone().multiplyScalar(0.20).getStyle());
  eig.addColorStop(1, '#04070B');
  eg.beginPath(); eg.ellipse(0, 0, rx * 0.90, ry * 0.90, 0, 0, Math.PI * 2);
  eg.fillStyle = eig; eg.fill();
  eg.beginPath(); eg.ellipse(0, 0, rx * 0.44, ry * 0.44, 0, 0, Math.PI * 2);
  eg.fillStyle = '#000000'; eg.fill();
  eg.restore();

  // Crisp subtle catchlight (single hero key dot + faint lower fill dot)
  for (const egCtx of [cg, eg]) {
    egCtx.fillStyle = '#FFFFFF';
    egCtx.beginPath(); egCtx.ellipse(rx * 0.30, -ry * 0.24, 6.2, 5.2, -0.32, 0, Math.PI * 2); egCtx.fill();
    egCtx.fillStyle = 'rgba(220,238,255,0.65)';
    egCtx.beginPath(); egCtx.ellipse(-rx * 0.26, ry * 0.24, 2.5, 2.2, 0, 0, Math.PI * 2); egCtx.fill();
  }

  cg.restore();

  const map = new THREE.CanvasTexture(colCv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const emissiveMap = new THREE.CanvasTexture(emCv); emissiveMap.colorSpace = THREE.SRGBColorSpace;
  const out = { map, emissiveMap };
  texCache.set(k, out);
  return out;
}

export const SKIN_MAT = (color = TONY_PALETTE.skin) => {
  const skinMaps = proceduralMaps('skin', { size: 128, repeat: [2, 2], strength: 0.22 });
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.68,
    metalness: 0.0,
    normalMap: skinMaps.normalMap,
    normalScale: new THREE.Vector2(0.08, 0.08),
    sheen: 0.18,
    sheenRoughness: 0.85,
    sheenColor: new THREE.Color('#F2C2A2'),
    clearcoat: 0.0,
    envMapIntensity: 0.42,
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

// Project horizontally inward from cylindrical angle (0 = straight +Z, + = viewer-right +X) onto SDF f.
function projectCyl(f, theta, y, zCenter = 0.008, rOut = 0.15) {
  const st = Math.sin(theta), ct = Math.cos(theta);
  const ox = st * rOut, oz = zCenter + ct * rOut;
  const hit = surfaceCast(f, [ox, y, oz], [-st, 0, -ct], 0.0, rOut + 0.03, 44);
  const p = hit || [st * 0.07, y, zCenter + ct * 0.07];
  const n = surfaceNormal(f, p, 0.0014);
  return { p, n };
}

// Build a watertight, flush-hugging, beveled thin shell projected directly onto SDF f via cylindrical coords (theta, y).
// u in [0,1] sweeps along length; v in [0,1] spans across thickness/height profile. Zero gap, zero sausage roundness!
function sdfFlushSlab(f, uSteps, vSteps, contourFn, proudFn, { zCenter = 0.008, bury = 0.0012, rimEdge = null, colorFn = null } = {}) {
  const W = uSteps + 1, H = vSteps + 1;
  const frontPos = [], backPos = [], uvs = [], norms = [], cols = [];
  const fIdx = (i, j) => i * H + j;
  for (let i = 0; i <= uSteps; i++) {
    const u = i / uSteps;
    for (let j = 0; j <= vSteps; j++) {
      const v = j / vSteps;
      const [theta, y] = contourFn(u, v);
      const { p, n } = projectCyl(f, theta, y, zCenter);
      const h = proudFn(u, v);
      frontPos.push(p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h);
      backPos.push(p[0] - n[0] * bury, p[1] - n[1] * bury, p[2] - n[2] * bury);
      norms.push(n[0], n[1], n[2]);
      uvs.push(u, v);
      if (colorFn) {
        const c = colorFn(u, v, p, n);
        cols.push(c[0], c[1], c[2]);
      }
    }
  }
  const nVerts = W * H;
  const pos = [...frontPos, ...backPos];
  const uv = [...uvs, ...uvs];
  const idx = [];
  const col = colorFn ? [...cols, ...cols] : null;

  // Test winding on center front quad against outward SDF normal
  const ia = fIdx(Math.floor(uSteps / 2), Math.floor(vSteps / 2));
  const ib = fIdx(Math.floor(uSteps / 2) + 1, Math.floor(vSteps / 2));
  const ic = fIdx(Math.floor(uSteps / 2), Math.floor(vSteps / 2) + 1);
  const pA = new THREE.Vector3(pos[ia * 3], pos[ia * 3 + 1], pos[ia * 3 + 2]);
  const pB = new THREE.Vector3(pos[ib * 3], pos[ib * 3 + 1], pos[ib * 3 + 2]);
  const pC = new THREE.Vector3(pos[ic * 3], pos[ic * 3 + 1], pos[ic * 3 + 2]);
  const e1 = pB.sub(pA), e2 = pC.sub(pA), triN = e1.cross(e2);
  const avgN = new THREE.Vector3(norms[ia * 3], norms[ia * 3 + 1], norms[ia * 3 + 2]);
  const flip = triN.dot(avgN) < 0;

  const qFront = (a, b, c, d) => flip ? idx.push(a, d, b, b, d, c) : idx.push(a, b, d, b, c, d);
  const qBack = (a, b, c, d) => flip ? idx.push(a, b, d, b, c, d) : idx.push(a, d, b, b, d, c);
  for (let i = 0; i < uSteps; i++) {
    for (let j = 0; j < vSteps; j++) {
      const a = fIdx(i, j), b = fIdx(i + 1, j), c = fIdx(i + 1, j + 1), d = fIdx(i, j + 1);
      qFront(a, b, c, d);
      qBack(a + nVerts, b + nVerts, c + nVerts, d + nVerts);
    }
  }
  // Stitch watertight side skirt walls around all 4 boundaries (tapered flush into skin)
  for (let i = 0; i < uSteps; i++) {
    const a0 = fIdx(i, 0), b0 = fIdx(i + 1, 0);
    qFront(b0, a0, a0 + nVerts, b0 + nVerts);
    const a1 = fIdx(i, vSteps), b1 = fIdx(i + 1, vSteps);
    qFront(a1, b1, b1 + nVerts, a1 + nVerts);
  }
  for (let j = 0; j < vSteps; j++) {
    const a0 = fIdx(0, j), d0 = fIdx(0, j + 1);
    qFront(a0, d0, d0 + nVerts, a0 + nVerts);
    const a1 = fIdx(uSteps, j), d1 = fIdx(uSteps, j + 1);
    qFront(d1, a1, a1 + nVerts, d1 + nVerts);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (col) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Sculpted angular hair ridge lock: crisp hexagonal/faceted cross-section (flat tucked bottom, sharp top bevel ridge).
function sculptedHairLock(points, widthFn, heightFn, tubularSegs = 20, colorFn = null) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const radialProfile = [
    [-1.00, -0.35, 0.0], // left base
    [-0.68, 0.42, 0.55], // left bevel wall
    [0.00, 1.00, 1.0],   // sharp ridge crest!
    [0.68, 0.42, 0.55],  // right bevel wall
    [1.00, -0.35, 0.0],  // right base
    [0.00, -0.65, 0.0],  // tucked bottom keel
  ];
  const radialSegs = radialProfile.length;
  const pos = [], uv = [], idx = [], centers = [], ridgeAmt = [];
  const upRef = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    const c = curve.getPointAt(u);
    const tan = curve.getTangentAt(u).normalize();
    // Keep cross-section oriented consistently outward away from skull core [0, 0.16, -0.02]
    const out = new THREE.Vector3(c.x, c.y - 0.155, c.z + 0.015);
    if (out.lengthSq() < 1e-4) out.copy(upRef);
    out.normalize();
    const side = new THREE.Vector3().crossVectors(out, tan).normalize();
    const ridge = new THREE.Vector3().crossVectors(tan, side).normalize();
    if (ridge.dot(out) < 0) ridge.negate();
    centers.push(c.clone());
    const w = Math.max(0.001, widthFn(u));
    const h = Math.max(0.001, heightFn(u));
    for (let j = 0; j < radialSegs; j++) {
      const [px, py, rTag] = radialProfile[j];
      const vx = c.x + side.x * (px * w) + ridge.x * (py * h);
      const vy = c.y + side.y * (px * w) + ridge.y * (py * h);
      const vz = c.z + side.z * (px * w) + ridge.z * (py * h);
      pos.push(vx, vy, vz);
      uv.push(u, j / radialSegs);
      ridgeAmt.push(rTag);
    }
  }

  const pA = new THREE.Vector3(), pB = new THREE.Vector3(), pD = new THREE.Vector3();
  const midI = Math.floor(tubularSegs * 0.5);
  const ta = midI * radialSegs + 2, tb = (midI + 1) * radialSegs + 2, td = midI * radialSegs + 3;
  pA.set(pos[ta * 3], pos[ta * 3 + 1], pos[ta * 3 + 2]);
  pB.set(pos[tb * 3], pos[tb * 3 + 1], pos[tb * 3 + 2]);
  pD.set(pos[td * 3], pos[td * 3 + 1], pos[td * 3 + 2]);
  const triN = pB.clone().sub(pA).cross(pD.clone().sub(pA));
  const outV = pA.clone().sub(centers[midI]);
  const flip = triN.dot(outV) < 0;

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      const a = i * radialSegs + j, b = (i + 1) * radialSegs + j;
      const c = (i + 1) * radialSegs + jn, d = i * radialSegs + jn;
      if (flip) idx.push(a, d, b, b, d, c);
      else idx.push(a, b, d, b, c, d);
    }
  }
  const sC = pos.length / 3; pos.push(centers[0].x, centers[0].y, centers[0].z); uv.push(0, 0.5); ridgeAmt.push(0);
  const eC = pos.length / 3; pos.push(centers[tubularSegs].x, centers[tubularSegs].y, centers[tubularSegs].z); uv.push(1, 0.5); ridgeAmt.push(0);
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    if (flip) idx.push(sC, j, jn); else idx.push(sC, jn, j);
    const base = tubularSegs * radialSegs;
    if (flip) idx.push(eC, base + jn, base + j); else idx.push(eC, base + j, base + jn);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (colorFn) {
    const cols = new Float32Array((pos.length / 3) * 3);
    for (let v = 0; v < pos.length / 3; v++) {
      const c = colorFn(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], ridgeAmt[v]);
      cols[v * 3] = c[0]; cols[v * 3 + 1] = c[1]; cols[v * 3 + 2] = c[2];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Parametric horizontal almond eyelid shell hugging an eyeball sphere of radius R (zero doll stare!).
// s = -1 (viewer-left eye) or +1 (viewer-right eye). isUpper = true (upper lid) or false (lower lid).
function buildAlmondLidGeo(s, isUpper, { R = 0.0205, hw = 0.0148, openY = 0.0044, lowY = -0.0060, thick = 0.0014, uSegs = 22, vSegs = 8 } = {}) {
  const outerPos = [], innerPos = [], idx = [];
  const W = uSegs + 1, H = vSegs + 1;
  const fIdx = (i, j) => i * H + j;

  // Inner tear-duct corner sits slightly lower (-0.0014); outer canthus sits slightly lifted (+0.0008)!
  const evalRimY = (t) => {
    const tilt = lerp(-0.0014, 0.0009, t);
    const arch = Math.sin(t * Math.PI);
    const skewArch = Math.pow(Math.sin(Math.pow(t, isUpper ? 0.88 : 1.08) * Math.PI), 0.78);
    if (isUpper) return tilt + openY * skewArch + 0.0006 * arch;
    return tilt + lowY * skewArch;
  };
  const evalOuterY = (t) => {
    const rimY = evalRimY(t);
    const span = isUpper ? 0.0155 : 0.0110;
    return rimY + (isUpper ? span : -span) * (0.65 + 0.35 * Math.sin(t * Math.PI));
  };

  for (let i = 0; i <= uSegs; i++) {
    const u = i / uStepsClamp(uSegs);
    // Extended margin past inner/outer corners so no white side leak ever appears!
    const tx = lerp(-1.26, 1.26, u);
    const xLocal = s * tx * hw;
    const tClamped = clamp((tx + 1) * 0.5, 0, 1);
    const yRim = evalRimY(tClamped);
    const yOut = evalOuterY(tClamped);
    for (let j = 0; j <= vSegs; j++) {
      const v = j / vSegs;
      const y = lerp(yRim, yOut, v);
      // Taper depth softly back at outer perimeter so lid seats smoothly into skin socket!
      const cornerWrap = Math.max(0, Math.abs(tx) - 0.92) * 0.014;
      const rr = lerp(R, R * 0.93, v * v);
      const zSq = Math.max(0.00001, rr * rr - xLocal * xLocal - y * y);
      const zO = Math.sqrt(zSq) - cornerWrap;
      outerPos.push(xLocal, y, zO);
      // Inner lip sits tucked against eyeball at rim edge
      const ir = R - thick * (1 - v * 0.7);
      const izSq = Math.max(0.00001, ir * ir - xLocal * xLocal - y * y);
      innerPos.push(xLocal, y, Math.sqrt(izSq) - cornerWrap);
    }
  }
  const nV = W * H;
  const pos = [...outerPos, ...innerPos];
  const quad = (a, b, c, d, rev) => rev ? idx.push(a, d, b, b, d, c) : idx.push(a, b, d, b, c, d);
  // Determine outward orientation so front face points +Z
  const revFront = isUpper ? (s < 0) : (s > 0);
  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const a = fIdx(i, j), b = fIdx(i + 1, j), c = fIdx(i + 1, j + 1), d = fIdx(i, j + 1);
      quad(a, b, c, d, revFront);
      quad(a + nV, b + nV, c + nV, d + nV, !revFront);
    }
  }
  // Stitch thick lid margin along aperture rim (j = 0) so flesh thickness faces viewer!
  for (let i = 0; i < uSegs; i++) {
    const a = fIdx(i, 0), b = fIdx(i + 1, 0);
    quad(b, a, a + nV, b + nV, revFront);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
function uStepsClamp(n) { return Math.max(1, n); }

// Thin crisp dark lash ribbon seated directly on the eyelid's aperture rim.
function buildLashRibbonGeo(s, isUpper, { R = 0.0209, hw = 0.0148, openY = 0.0044, lowY = -0.0060, segs = 20 } = {}) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const tx = lerp(-1.02, 1.04, t);
    const x = s * tx * hw;
    const tC = clamp((tx + 1) * 0.5, 0, 1);
    const tilt = lerp(-0.0014, 0.0009, tC);
    const arch = Math.sin(tC * Math.PI);
    const skewArch = Math.pow(Math.sin(Math.pow(tC, isUpper ? 0.88 : 1.08) * Math.PI), 0.78);
    const y = isUpper ? tilt + openY * skewArch + 0.0007 * arch : tilt + lowY * skewArch - 0.0002 * arch;
    const z = Math.sqrt(Math.max(0.00001, R * R - x * x - y * y));
    pts.push([x, y, z + 0.0003]);
  }
  return taperedTube(pts, (u) => {
    if (isUpper) {
      // Crisp slightly thicker dark upper lash line on outer two-thirds
      const outerBoost = smoothLerp(0.45, 1.15, u);
      return [0.00095 + 0.00125 * Math.sin(u * Math.PI) * outerBoost, 0.0009 + 0.00085 * Math.sin(u * Math.PI)];
    }
    // Very faint lower outer lash contour
    return [0.00022 + 0.00042 * sstep(0.38, 0.92, u) * Math.sin(u * Math.PI), 0.00038];
  }, segs, 6);
}
function smoothLerp(a, b, t) { return a + (b - a) * sstep(0, 1, t); }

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

// Heroic angular masculine head matching branding/avatar.png & zoomed close-up target
// (broader temples, smooth flat lean cheek planes tapering cleanly into square chin — zero hollow pinch, zero balloon!)
function headBaseSDF(p, face = true) {
  // Balanced heroic cranium (wider at temples & crown than jaw!)
  let d = ellipsoid(p, [0, 0.164, -0.012], [0.092, 0.106, 0.105]);
  if (!face) return smin(d, capsule(p, [0, -0.03, -0.008], [0, 0.058, 0.002], 0.050), 0.038);

  // Strong broad rectangular forehead & temples
  d = smin(d, rbox(p, [0, 0.182, 0.022], [0.072, 0.036, 0.058], 0.025), 0.034);
  // Smooth healthy lean mid-face (soft fill removes horizontal cheekbone pinch shadow!)
  d = smin(d, ellipsoid(p, [0, 0.108, 0.024], [0.077, 0.068, 0.072]), 0.048);
  // Tapered lower face seamlessly bridging cheek down to jaw
  d = smin(d, ellipsoid(p, [0, 0.064, 0.036], [0.062, 0.048, 0.058]), 0.042);
  // Crisp squared-off flat masculine chin matching target close-up
  d = smin(d, rbox(p, [0, 0.020, 0.053], [0.024, 0.016, 0.026], 0.012), 0.026);

  for (const s of [-1, 1]) {
    // Soft smooth zygomatic transition (zero hard ridge!)
    d = smin(d, capsule(p, [s * 0.044, 0.118, 0.056], [s * 0.073, 0.128, 0.012], 0.019, 0.018), 0.042);
    // Clean straight angular jawline tapering inward from jaw angle straight to chin corner!
    d = smin(d, capsule(p, [s * 0.064, 0.066, 0.006], [s * 0.024, 0.018, 0.058], 0.022, 0.018), 0.034);
    // Smooth tapered cheek-to-jaw side wall (flat straight healthy male plane!)
    d = smin(d, capsule(p, [s * 0.064, 0.066, 0.006], [s * 0.076, 0.128, -0.002], 0.022, 0.022), 0.040);
    // Gentle supraorbital brow bone
    d = smin(d, capsule(p, [s * 0.008, 0.156, 0.080], [s * 0.048, 0.160, 0.068], 0.011, 0.010), 0.022);
    // Compact close-set sculpted ears cleanly visible on both sides!
    let ear = ellipsoid(p, [s * 0.095, 0.124, -0.010], [0.0135, 0.031, 0.020]);
    ear = ssub(ear, sphere(p, [s * 0.105, 0.124, -0.003], 0.0105), 0.005);
    d = smin(d, ear, 0.010);
    // Shallow wide horizontal almond socket recess
    d = ssub(d, ellipsoid(p, [s * 0.032, 0.140, 0.095], [0.0235, 0.0135, 0.017]), 0.012);
  }

  // Straight defined masculine nose bridge (crisp narrow taper!)
  d = smin(d, capsule(p, [0, 0.148, 0.082], [0, 0.102, 0.112], 0.0066, 0.0082), 0.011);
  // Chiseled angular narrow nasal tip
  d = smin(d, rbox(p, [0, 0.099, 0.109], [0.0080, 0.0058, 0.0088], 0.0044), 0.007);
  // Sleek narrow alar nostril wings
  for (const s of [-1, 1]) {
    d = smin(d, ellipsoid(p, [s * 0.0120, 0.095, 0.098], [0.0070, 0.0056, 0.0080]), 0.0065);
    // Subtle clean nostril dimple underneath
    d = ssub(d, sphere(p, [s * 0.0072, 0.090, 0.104], 0.0028), 0.0020);
  }
  // Subtle philtrum dimple
  d = ssub(d, ellipsoid(p, [0, 0.087, 0.096], [0.0048, 0.0062, 0.0036]), 0.005);
  // Flat smooth mouth/upper-lip foundation
  d = smin(d, ellipsoid(p, [0, 0.060, 0.072], [0.032, 0.020, 0.021]), 0.026);
  // Strong masculine neck tucked cleanly beneath jaw angle
  return smin(d, capsule(p, [0, -0.058, -0.012], [0, 0.050, -0.004], 0.051, 0.047), 0.032);
}

// Restrained natural lip-sync morph targets (realistic human speech, NEVER gaping O holes!)
const MOUTH_SPEC = {
  closed: { w: 0.90, h: 0.00, open: 0.00, teeth: 0.00, lowTeeth: 0.00, tongue: 0.00, upY: 0.000, loY: 0.000, skew: 0.000, curl: 0.10 },
  narrow: { w: 0.88, h: 0.24, open: 0.18, teeth: 0.55, lowTeeth: 0.08, tongue: 0.12, upY: 0.001, loY: -0.002, skew: 0.000, curl: 0.04 },
  open:   { w: 0.96, h: 0.48, open: 0.38, teeth: 0.82, lowTeeth: 0.26, tongue: 0.45, upY: 0.002, loY: -0.004, skew: 0.000, curl: 0.04 },
  wide:   { w: 1.04, h: 0.62, open: 0.52, teeth: 0.90, lowTeeth: 0.42, tongue: 0.58, upY: 0.003, loY: -0.005, skew: 0.000, curl: 0.06 },
  o:      { w: 0.52, h: 0.52, open: 0.40, teeth: 0.42, lowTeeth: 0.16, tongue: 0.25, upY: 0.002, loY: -0.004, skew: 0.000, curl: -0.06 },
  smile:  { w: 1.00, h: 0.06, open: 0.04, teeth: 0.22, lowTeeth: 0.00, tongue: 0.00, upY: 0.001, loY: -0.001, skew: 0.000, curl: 0.52 },
  smirk:  { w: 0.94, h: 0.03, open: 0.02, teeth: 0.00, lowTeeth: 0.00, tongue: 0.00, upY: 0.001, loY: -0.000, skew: 0.380, curl: 0.36 },
  grin:   { w: 1.08, h: 0.46, open: 0.34, teeth: 0.95, lowTeeth: 0.36, tongue: 0.38, upY: 0.002, loY: -0.004, skew: 0.000, curl: 0.68 },
  flat:   { w: 0.88, h: 0.00, open: 0.00, teeth: 0.00, lowTeeth: 0.00, tongue: 0.00, upY: 0.000, loY: 0.000, skew: 0.000, curl: -0.10 },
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
    // Dedicated subtle vertex-tinted matte-satin skin for head (keeps body skinMat clean!)
    const headSkinMaps = proceduralMaps('skin', { size: 128, repeat: [2, 2], strength: 0.22 });
    this.headSkinMat = new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.0,
      normalMap: headSkinMaps.normalMap,
      normalScale: new THREE.Vector2(0.08, 0.08),
      sheen: 0.18,
      sheenRoughness: 0.85,
      sheenColor: new THREE.Color('#F2C2A2'),
      clearcoat: 0.0,
      envMapIntensity: 0.40,
    });
    // Arcane/Pixar matte espresso hair (#24150E) — ZERO shiny wet mud/plastic clearcoat!
    this.hairMat = new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.0,
      normalMap: hNrm,
      normalScale: new THREE.Vector2(0.24, 0.24),
      sheen: 0.16,
      sheenRoughness: 0.76,
      sheenColor: new THREE.Color(hairHiCol),
      clearcoat: 0.0,
      envMapIntensity: 0.26,
      emissive: new THREE.Color('#0E0704'),
      emissiveIntensity: 0.06,
    });
    // Dedicated matte espresso for brows, sideburns, mustache, anchor goatee & jaw whisker strap
    this.facialHairMat = new THREE.MeshPhysicalMaterial({
      color: hairCol,
      roughness: 0.85,
      metalness: 0.0,
      normalMap: hNrm,
      normalScale: new THREE.Vector2(0.14, 0.14),
      sheen: 0.08,
      sheenRoughness: 0.88,
      sheenColor: new THREE.Color('#6F4826'),
      clearcoat: 0.0,
      envMapIntensity: 0.20,
      emissive: new THREE.Color('#0D0704'),
      emissiveIntensity: 0.04,
    });
    this.hairHiMat = new THREE.MeshPhysicalMaterial({
      color: hairHiCol,
      roughness: 0.70,
      metalness: 0.0,
      clearcoat: 0.0,
      envMapIntensity: 0.28,
      emissive: new THREE.Color('#4F3014'),
      emissiveIntensity: 0.12,
    });
    this.hairRimMat = new THREE.MeshPhysicalMaterial({
      color: TONY_PALETTE.hairRim,
      roughness: 0.68,
      metalness: 0.0,
      clearcoat: 0.0,
      emissive: new THREE.Color('#5E3B1A'),
      emissiveIntensity: 0.14,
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
      new THREE.CylinderGeometry(0.046, 0.055, 0.148, 24),
      this.skinMat,
      { pos: [0, 0.526, -0.004], body: true }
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

    // ── Head & Expressive Face (lean angular masculine hero sculpt faithful to branding/avatar.png; stays opaque in X-ray!) ──
    this.head = G(this.spine, [0, 0.562, 0]);
    const headSDF = (p) => headBaseSDF(p, face);
    const cSkinBase = new THREE.Color(skinCol);
    const cSkinWarm = cSkinBase.clone().lerp(new THREE.Color('#D58264'), 0.40);
    const cSkinShade = cSkinBase.clone().multiplyScalar(0.84);
    const cHairRoot = cSkinBase.clone().lerp(new THREE.Color(hairCol), 0.38);
    const headColorFn = (p) => {
      const x = p[0], y = p[1], z = p[2];
      // Subtle painterly cheekbone / nose-bridge / ear blush warmth
      const noseW = Math.exp(-Math.pow(x / 0.018, 2) - Math.pow((y - 0.106) / 0.028, 2)) * sstep(0.075, 0.112, z);
      const cheekW = Math.exp(-Math.pow((Math.abs(x) - 0.044) / 0.028, 2) - Math.pow((y - 0.112) / 0.028, 2)) * sstep(0.032, 0.075, z);
      const earW = sstep(0.080, 0.098, Math.abs(x)) * sstep(0.095, 0.140, y) * (1 - sstep(0.148, 0.170, y));
      const warmAmt = clamp(noseW * 0.28 + cheekW * 0.20 + earW * 0.24, 0, 0.38);
      // Soft ambient occlusion shade beneath jaw/chin & shallow upper orbital plane
      const jawAO = (1 - sstep(0.002, 0.032, y)) * (1 - sstep(0.032, 0.068, z));
      const neckAO = (1 - sstep(-0.020, 0.028, y));
      const orbAO = Math.exp(-Math.pow((Math.abs(x) - 0.031) / 0.022, 2) - Math.pow((y - 0.140) / 0.014, 2)) * sstep(0.055, 0.082, z);
      const shadeAmt = clamp(jawAO * 0.42 + neckAO * 0.30 + orbAO * 0.22, 0, 0.46);
      // Subtle hairline root shadow under scalp so hairline looks organic
      const rootAmt = face ? sstep(0.198, 0.214, y) * sstep(-0.02, 0.08, z + 0.05) * 0.35 : 0;
      const col = cSkinBase.clone().lerp(cSkinWarm, warmAmt).lerp(cSkinShade, shadeAmt).lerp(cHairRoot, rootAmt);
      return [col.r, col.g, col.b];
    };
    add(
      this.head,
      sculpt(`tony-head-v8-${face}-${skinCol}`, headSDF, [[-0.122, -0.068, -0.130], [0.122, 0.285, 0.132]], 0.0034, headColorFn),
      this.headSkinMat,
      { cast: true, recv: true }
    );

    if (face) {
      // Sleek Horizontal Almond Eyes (~2.2:1 aperture, upper lid over top ~27% of iris, ZERO doll stare!)
      const eyeTex = buildEyeTextures(c.iris);
      const eyeMat = new THREE.MeshPhysicalMaterial({
        map: eyeTex.map,
        emissiveMap: eyeTex.emissiveMap,
        emissive: new THREE.Color('#FFFFFF'),
        emissiveIntensity: 0.05,
        roughness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
      });
      const lidMat = new THREE.MeshPhysicalMaterial({
        color: skinCol,
        roughness: 0.68,
        metalness: 0.0,
        sheen: 0.18,
        sheenRoughness: 0.85,
        sheenColor: new THREE.Color('#F2C2A2'),
        clearcoat: 0.0,
        envMapIntensity: 0.40,
      });
      const lashMat = new THREE.MeshStandardMaterial({ color: '#18100C', roughness: 0.82 });
      const caruncleMat = new THREE.MeshStandardMaterial({ color: '#AD6B5F', roughness: 0.70 });

      this.eyes = [];
      this.lids = [];
      this.lowerLids = [];
      this.blinkLids = [];
      for (const s of [-1, 1]) {
        const eyeX = s * 0.0325, eyeY = 0.140, eyeZ = 0.068;
        const e = new THREE.Group();
        e.position.set(eyeX, eyeY, eyeZ);
        this.head.add(e);
        this.eyes.push(e);

        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0195, 32, 24), eyeMat);
        ball.rotation.y = -Math.PI / 2;
        ball.castShadow = false; ball.receiveShadow = false;
        e.add(ball); track(ball);

        // Sculpted upper almond eyelid shell hugging eyeball + fused matte dark lash line!
        const lidPivot = new THREE.Group();
        lidPivot.position.set(eyeX, eyeY, eyeZ);
        this.head.add(lidPivot);
        const upLid = new THREE.Mesh(
          buildAlmondLidGeo(s, true, { R: 0.0206, hw: 0.0156, openY: 0.0044, lowY: -0.0056, thick: 0.0014 }),
          lidMat
        );
        upLid.castShadow = false; upLid.receiveShadow = false;
        lidPivot.add(upLid); track(upLid);

        const upLash = new THREE.Mesh(
          buildLashRibbonGeo(s, true, { R: 0.0209, hw: 0.0156, openY: 0.0044, lowY: -0.0056 }),
          lashMat
        );
        upLash.castShadow = false; upLash.receiveShadow = false;
        lidPivot.add(upLash); track(upLash);
        this.lids.push(lidPivot);

        // Subtle blink curtain behind static upper lid shell so full blink closes cleanly without revealing gap above!
        const blinkShell = new THREE.Mesh(
          new THREE.SphereGeometry(0.0202, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
          lidMat
        );
        blinkShell.position.set(eyeX, eyeY, eyeZ);
        blinkShell.rotation.x = -Math.PI * 0.45;
        blinkShell.castShadow = false; blinkShell.receiveShadow = false;
        blinkShell.visible = false;
        this.head.add(blinkShell); track(blinkShell);
        this.blinkLids.push(blinkShell);

        // Sculpted lower almond eyelid shell hugging bottom edge of iris + faint outer lash contour
        const lowLidPivot = new THREE.Group();
        lowLidPivot.position.set(eyeX, eyeY, eyeZ);
        this.head.add(lowLidPivot);
        const lowLid = new THREE.Mesh(
          buildAlmondLidGeo(s, false, { R: 0.0205, hw: 0.0156, openY: 0.0044, lowY: -0.0056, thick: 0.0012 }),
          lidMat
        );
        lowLid.castShadow = false; lowLid.receiveShadow = false;
        lowLidPivot.add(lowLid); track(lowLid);

        const lowLash = new THREE.Mesh(
          buildLashRibbonGeo(s, false, { R: 0.0208, hw: 0.0156, openY: 0.0044, lowY: -0.0056 }),
          lashMat
        );
        lowLash.castShadow = false; lowLash.receiveShadow = false;
        lowLidPivot.add(lowLash); track(lowLash);
        this.lowerLids.push(lowLidPivot);

        // Subtle inner tear-duct caruncle dot
        const caruncle = new THREE.Mesh(new THREE.SphereGeometry(0.0018, 10, 8), caruncleMat);
        caruncle.scale.set(1.2, 0.85, 0.7);
        caruncle.position.set(eyeX - s * 0.0145, eyeY - 0.0014, eyeZ + 0.0138);
        caruncle.castShadow = false;
        this.head.add(caruncle); track(caruncle);
      }

      // Bold Low-Set Angled Matte Espresso Brows (closer inner glabella, thicker flat heroic shape matching avatar.png!)
      this.brows = [];
      for (const s of [-1, 1]) {
        const bg = new THREE.Group();
        bg.position.set(0, 0, 0);
        const browGeo = sdfFlushSlab(
          headSDF, 18, 4,
          (u, v) => {
            const thInner = s * 0.068;
            const thOuter = s * 0.600;
            const theta = lerp(thInner, thOuter, u);
            // Straight determined upward angle matching close-up target (minimal outer hook!)
            const yMid = u < 0.78
              ? lerp(0.1536, 0.1646, u / 0.78)
              : lerp(0.1646, 0.1604, (u - 0.78) / 0.22);
            const halfH = u < 0.78
              ? lerp(0.0066, 0.0054, u / 0.78)
              : lerp(0.0054, 0.0020, Math.pow((u - 0.78) / 0.22, 0.85));
            const y = yMid + (v - 0.5) * 2 * halfH;
            return [theta, y];
          },
          (u, v) => {
            const edgeV = Math.sin(v * Math.PI);
            const edgeU = sstep(0.0, 0.08, u) * (1 - sstep(0.88, 1.0, u));
            return 0.0005 + 0.0022 * Math.pow(edgeV, 0.60) * edgeU;
          },
          { zCenter: 0.010, bury: 0.0012 }
        );
        const bm = new THREE.Mesh(browGeo, this.facialHairMat);
        bm.castShadow = false; bm.receiveShadow = false;
        bg.add(bm); track(bm);
        this.head.add(bg);
        this.brows.push({ group: bg, side: s, baseY: 0, baseX: 0, pivotY: 0.159, pivotX: s * 0.026 });
      }

      // ── Arcane/Pixar Matte Espresso Hair with Razor Rectangular Hairline & Rim Bevel Tint ──
      const cBase = new THREE.Color(hairCol);
      const cHi = new THREE.Color(hairHiCol);
      const cRim = new THREE.Color(TONY_PALETTE.hairRim);
      const hairColorFn = (p) => {
        if (!showHighlights) return [cBase.r, cBase.g, cBase.b];
        const x = p[0], y = p[1], z = p[2];
        // Subtle warm bronze rim tint strictly on outer swept edges & carved ridge crests!
        const ridgeSharp = Math.pow(Math.abs(Math.sin(x * 88 + z * 36)), 4.0) * sstep(0.215, 0.275, y);
        const backRightRim = sstep(0.062, 0.102, x) * sstep(0.15, 0.255, y) * (1 - sstep(0.02, 0.082, z));
        const topCrest = sstep(0.262, 0.285, y) * sstep(-0.04, 0.06, z + 0.02);
        const tHi = clamp(ridgeSharp * 0.38 + topCrest * 0.28, 0, 0.46);
        const tRim = clamp(backRightRim * 0.50, 0, 0.54);
        const col = cBase.clone().lerp(cHi, tHi).lerp(cRim, tRim);
        return [col.r, col.g, col.b];
      };
      const lockColClean = (x, y, z, ridgeTag) => {
        if (!showHighlights) return [cBase.r, cBase.g, cBase.b];
        const bevel = Math.pow(ridgeTag, 1.8);
        const rightRim = sstep(0.050, 0.096, x) * sstep(0.16, 0.25, y) * (1 - sstep(0.02, 0.080, z));
        const tHi = clamp(bevel * (0.34 + 0.18 * sstep(0.22, 0.275, y)), 0, 0.48);
        const tRim = clamp((rightRim * 0.48 + bevel * rightRim * 0.28), 0, 0.58);
        const col = cBase.clone().lerp(cHi, tHi).lerp(cRim, tRim);
        return [col.r, col.g, col.b];
      };

      const hairSDF = (p) => {
        const x = p[0], y = p[1], z = p[2];
        // Full snug cranial wrap around 0.092 skull with lush side temple framing!
        let d = ellipsoid(p, [0, 0.176, -0.016], [0.104, 0.108, 0.114]);
        // Swept-back angular rectangular crown slightly fuller on sides matching target close-up
        d = smin(d, rbox(p, [0.002, 0.242, 0.006], [0.088, 0.033, 0.070], 0.021), 0.020);
        d = smin(d, rbox(p, [-0.024, 0.252, 0.020], [0.064, 0.028, 0.056], 0.018), 0.018);
        d = smin(d, ellipsoid(p, [0.046, 0.238, 0.004], [0.064, 0.033, 0.068]), 0.020);
        // Full side temple hair volume bridging smoothly down in front of ears (ZERO side gap!)
        for (const s of [-1, 1]) {
          d = smin(d, ellipsoid(p, [s * 0.088, 0.168, 0.010], [0.018, 0.044, 0.036]), 0.016);
        }
        // Crisp carved diagonal swept-back wave ridges (clearly readable from front & 3/4!)
        const flow = (x * 84 + z * 34 - y * 16) + Math.sin(z * 22) * 0.9;
        d -= 0.0062 * (1 - Math.abs(Math.sin(flow * 0.60))) * sstep(0.18, 0.225, y) * sstep(-0.08, 0.08, z + 0.035);
        d += 0.0018 * noise3(x * 38, y * 24, z * 34);

        // Razor-crisp masculine rectangular hairline at y=0.203, crisp 90-degree temple steps!
        const ax = Math.abs(x);
        const frontMask = sstep(0.014, 0.056, z);
        const templeDrop = sstep(0.064, 0.076, ax) * 0.054 + sstep(0.078, 0.092, ax) * 0.044;
        const backNapeY = 0.072 + 0.132 * sstep(-0.062, 0.054, z);
        const frontLineY = 0.203 - templeDrop * frontMask;
        const hairlineY = lerp(backNapeY, frontLineY, frontMask);
        d = smax(d, -(y - hairlineY), 0.0065);

        // Clean ear cutouts so ears stay crisp and unobstructed
        for (const s of [-1, 1]) {
          d = ssub(d, ellipsoid(p, [s * 0.096, 0.124, -0.012], [0.022, 0.035, 0.025]), 0.0065);
        }
        return d;
      };
      add(
        this.head,
        sculpt(`tony-hair-crown-v7-${hairCol}-${hairHiCol}-${showHighlights}`, hairSDF, [[-0.128, 0.055, -0.140], [0.128, 0.300, 0.132]], 0.0040, hairColorFn),
        this.hairMat,
        { cast: true, recv: true }
      );

      // Bold clearly separated diagonal swept-back Arcane/Pixar hair wave locks!
      const lockSpecs = [
        { pts: [[-0.080, 0.208, 0.058], [-0.072, 0.256, 0.032], [-0.052, 0.272, -0.020], [-0.042, 0.236, -0.080]], w: 0.020, h: 0.015 },
        { pts: [[-0.050, 0.214, 0.076], [-0.038, 0.266, 0.052], [-0.012, 0.282, -0.004], [-0.004, 0.246, -0.078]], w: 0.024, h: 0.016 },
        { pts: [[-0.012, 0.218, 0.082], [0.004, 0.274, 0.056], [0.028, 0.284, -0.002], [0.034, 0.246, -0.078]], w: 0.024, h: 0.016 },
        { pts: [[0.026, 0.214, 0.076], [0.048, 0.266, 0.048], [0.064, 0.274, -0.010], [0.064, 0.234, -0.078]], w: 0.021, h: 0.015 },
        { pts: [[0.060, 0.206, 0.060], [0.086, 0.244, 0.022], [0.092, 0.234, -0.036], [0.080, 0.186, -0.086]], w: 0.018, h: 0.013 },
        { pts: [[-0.086, 0.198, 0.040], [-0.098, 0.228, -0.002], [-0.094, 0.208, -0.058]], w: 0.017, h: 0.012 },
      ];
      for (const ls of lockSpecs) {
        const lg = sculptedHairLock(
          ls.pts,
          (u) => ls.w * (0.48 + 0.62 * Math.sin(u * Math.PI)),
          (u) => ls.h * (0.44 + 0.68 * Math.sin(u * Math.PI)),
          18,
          lockColClean
        );
        add(this.head, lg, this.hairMat, { cast: false, recv: true });
      }

      // Broad clean tapered Sideburns tightly fused into temple hair down to mid-ear
      for (const s of [-1, 1]) {
        const sbGeo = sdfFlushSlab(
          headSDF, 12, 3,
          (u, v) => {
            const theta = s * lerp(1.06, 1.30, u);
            const yMid = lerp(0.196, 0.106, u);
            const halfW = lerp(0.190, 0.040, Math.pow(u, 0.90));
            return [theta + s * (v - 0.5) * 2 * halfW, yMid];
          },
          (u, v) => 0.0006 + 0.0024 * Math.sin(v * Math.PI) * (1 - u * 0.40),
          { zCenter: -0.006, bury: 0.0014 }
        );
        add(this.head, sbGeo, this.facialHairMat, { cast: false, recv: true });
      }

      // Signature thin tapered single dark forehead strand curving down-left from hairline (-X)
      const strandPts = [
        [-0.019, 0.214],
        [-0.025, 0.199],
        [-0.030, 0.184],
        [-0.029, 0.171],
      ].map(([sx, sy], i) => {
        const sz = surfaceZ(headSDF, sx, sy, 0.04, 0.14, 30);
        return [sx, sy, sz + (i === 0 ? 0.0048 : 0.0020)];
      });
      const strandGeo = sculptedHairLock(
        strandPts,
        (u) => lerp(0.0046, 0.0009, Math.pow(u, 1.05)),
        (u) => lerp(0.0034, 0.0010, Math.pow(u, 1.05)),
        16,
        () => [cBase.r * 0.85, cBase.g * 0.85, cBase.b * 0.85]
      );
      add(this.head, strandGeo, this.hairMat, { cast: false, recv: false });

      // ── Tighter Philtrum + Bold Sculpted Chevron Mustache matching target close-up! ──
      if (showFacialHair) {
        const mustGeo = sdfFlushSlab(
          headSDF, 24, 5,
          (u, v) => {
            const xNorm = lerp(-1, 1, u);
            const ax = Math.abs(xNorm);
            const theta = xNorm * 0.50;
            // Tighter under nose — full sculpted chevron with blunt downward tips!
            const yTop = 0.0835 - 0.0245 * Math.pow(ax, 1.78);
            const yBot = 0.0668 - 0.0145 * Math.pow(ax, 1.98);
            const y = lerp(yBot, yTop, v);
            return [theta, y];
          },
          (u, v) => {
            const xNorm = lerp(-1, 1, u);
            const endTaper = sstep(0.0, 0.06, 1 - Math.abs(xNorm));
            const vBevel = Math.pow(Math.sin(v * Math.PI), 0.48);
            return 0.0004 + 0.0022 * vBevel * (0.58 + 0.42 * endTaper);
          },
          { zCenter: 0.012, bury: 0.0014 }
        );
        add(this.head, mustGeo, this.facialHairMat, { cast: false, recv: true });
      }

      // ── Articulated Jaw + Crisp Anchor Goatee + Sharp Jaw-Strap Tabs (avatar.png exact!) ──
      this.jawGroup = new THREE.Group();
      this.jawGroup.position.set(0, 0, 0);
      this.head.add(this.jawGroup);

      if (showFacialHair) {
        // 1. Wide flat-top soul-patch tab tapering cleanly via hourglass stem into square chin beard (zero Z-fight!)
        const stemGeo = sdfFlushSlab(
          headSDF, 14, 4,
          (u, v) => {
            const y = lerp(0.0498, 0.012, u);
            const halfTh = u < 0.28
              ? lerp(0.175, 0.098, u / 0.28)
              : u < 0.62
                ? lerp(0.098, 0.120, (u - 0.28) / 0.34)
                : lerp(0.120, 0.290, (u - 0.62) / 0.38);
            const theta = lerp(-halfTh, halfTh, v);
            return [theta, y];
          },
          (u, v) => 0.0005 + 0.0022 * Math.pow(Math.sin(v * Math.PI), 0.48),
          { zCenter: 0.012, bury: 0.0014 }
        );
        add(this.jawGroup, stemGeo, this.facialHairMat, { cast: false, recv: true });

        // 2. Square-trimmed hero chin beard wrapping cleanly to chin underside
        const chinGeo = sdfFlushSlab(
          headSDF, 18, 5,
          (u, v) => {
            const xNorm = lerp(-1, 1, u);
            const theta = xNorm * 0.36;
            const yTop = 0.0265 - 0.0055 * Math.pow(Math.abs(xNorm), 2.3);
            const yBot = 0.0024 + 0.0020 * Math.pow(Math.abs(xNorm), 2.2);
            return [theta, lerp(yBot, yTop, v)];
          },
          (u, v) => {
            const xNorm = lerp(-1, 1, u);
            const uTap = sstep(0.0, 0.12, 1 - Math.abs(xNorm));
            return 0.0004 + 0.0020 * Math.pow(Math.sin(v * Math.PI), 0.45) * (0.6 + 0.4 * uTap);
          },
          { zCenter: 0.010, bury: 0.0015 }
        );
        add(this.jawGroup, chinGeo, this.facialHairMat, { cast: false, recv: true });

        // 3. Sleek jawline whisker strips flaring into sharp upward squared/triangular tab near jaw corner!
        for (const s of [-1, 1]) {
          const strapGeo = sdfFlushSlab(
            headSDF, 18, 4,
            (u, v) => {
              const theta = s * lerp(0.28, 0.94, u);
              const yMid = lerp(0.0095, 0.048, Math.pow(u, 1.02));
              const halfH = u < 0.72
                ? lerp(0.0056, 0.0044, u / 0.72)
                : u < 0.90
                  ? lerp(0.0044, 0.0086, (u - 0.72) / 0.18)
                  : lerp(0.0086, 0.0038, (u - 0.90) / 0.10);
              return [theta, yMid + (v - 0.5) * 2 * halfH];
            },
            (u, v) => 0.0004 + 0.0016 * Math.pow(Math.sin(v * Math.PI), 0.55),
            { zCenter: 0.008, bury: 0.0013 }
          );
          add(this.jawGroup, strapGeo, this.facialHairMat, { cast: false, recv: true });
        }
      }

      // ── Subtle Flush Natural Masculine Lips & Restrained Speech Cavity ──
      const mouthCenterY = 0.0612;
      const mouthZ = surfaceZ(headSDF, 0, mouthCenterY, 0.04, 0.14, 30);
      this.mouthGroup = new THREE.Group();
      this.mouthGroup.position.set(0, mouthCenterY, mouthZ + 0.0004);
      this.head.add(this.mouthGroup);

      const cavityMat = new THREE.MeshBasicMaterial({ color: TONY_PALETTE.mouthDark });
      const teethMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.teeth, roughness: 0.34, clearcoat: 0.12, emissive: '#D8D4CC', emissiveIntensity: 0.04 });
      const lowTeethMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.teethLow, roughness: 0.40, clearcoat: 0.08 });
      const tongueMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.tongue, roughness: 0.56, clearcoat: 0.0, emissive: '#5C1C26', emissiveIntensity: 0.08 });
      const lipUpMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.lipUpper, roughness: 0.72, sheen: 0.14, sheenRoughness: 0.82, sheenColor: '#E5B29E', clearcoat: 0.0, envMapIntensity: 0.25 });
      const lipLoMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.lipLower, roughness: 0.72, sheen: 0.14, sheenRoughness: 0.82, sheenColor: '#E5B29E', clearcoat: 0.0, envMapIntensity: 0.25 });
      const lipSeamMat = new THREE.MeshBasicMaterial({ color: '#582920' });

      this.mouthCavity = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), cavityMat);
      this.mouthCavity.scale.set(0.017, 0.001, 0.0025);
      this.mouthCavity.position.set(0, -0.0006, 0.0004);
      this.mouthGroup.add(this.mouthCavity); track(this.mouthCavity);

      const upperTeethGeo = new THREE.CylinderGeometry(0.0185, 0.0185, 0.0038, 16, 1, true, -0.76, 1.52);
      this.upperTeeth = new THREE.Mesh(upperTeethGeo, teethMat);
      this.upperTeeth.material.side = THREE.DoubleSide;
      this.upperTeeth.position.set(0, 0.0024, -0.0156);
      this.mouthGroup.add(this.upperTeeth); track(this.upperTeeth);

      const lowerTeethGeo = new THREE.CylinderGeometry(0.0170, 0.0170, 0.0030, 14, 1, true, -0.66, 1.32);
      this.lowerTeeth = new THREE.Mesh(lowerTeethGeo, lowTeethMat);
      this.lowerTeeth.material.side = THREE.DoubleSide;
      this.lowerTeeth.position.set(0, -0.0038, -0.0146);
      this.mouthGroup.add(this.lowerTeeth); track(this.lowerTeeth);

      this.tongue = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 16, 12), tongueMat);
      this.tongue.scale.set(1.12, 0.36, 0.58);
      this.tongue.position.set(0, -0.0034, -0.0008);
      this.mouthGroup.add(this.tongue); track(this.tongue);

      // Softly toned masculine flush lips hugging maxilla curvature (slightly fuller, zero protruding bars!)
      const baseLipPts = [
        [-0.0225, 0.0, -0.0056],
        [-0.0115, 0.0, -0.0006],
        [0.000, 0.0, 0.0011],
        [0.0115, 0.0, -0.0006],
        [0.0225, 0.0, -0.0056],
      ];
      this.upperLip = new THREE.Mesh(
        taperedTube(baseLipPts, (u) => {
          const bow = Math.sin(u * Math.PI);
          return [0.0011 + 0.0015 * bow, 0.0009 + 0.0010 * bow];
        }, 18, 8),
        lipUpMat
      );
      this.upperLip.position.set(0, 0.0015, 0.0010);
      this.upperLip.castShadow = false;
      this.mouthGroup.add(this.upperLip); track(this.upperLip);

      this.lowerLip = new THREE.Mesh(
        taperedTube(baseLipPts, (u) => {
          const bow = Math.sin(u * Math.PI);
          return [0.0012 + 0.0019 * bow, 0.0010 + 0.0012 * bow];
        }, 18, 8),
        lipLoMat
      );
      this.lowerLip.position.set(0, -0.0017, 0.0010);
      this.lowerLip.castShadow = false;
      this.mouthGroup.add(this.lowerLip); track(this.lowerLip);

      this.lipSeam = new THREE.Mesh(
        taperedTube(baseLipPts, (u) => [0.00045 + 0.00025 * Math.sin(u * Math.PI), 0.00040], 14, 6),
        lipSeamMat
      );
      this.lipSeam.position.set(0, -0.0002, 0.0018);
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
      this.jawGroup.position.set(0, -op * 0.0042, -op * 0.0008);
      this.jawGroup.rotation.x = op * 0.024;
    }

    const cavH = Math.max(0.0004, h * 0.0068);
    const cavW = sp.w * 0.0156;
    const showInterior = h > 0.045;

    this.mouthCavity.visible = showInterior;
    this.mouthCavity.scale.set(cavW, cavH, 0.0026);
    this.mouthCavity.position.set(sp.skew * 0.0014, -op * 0.0018, -0.0004);

    const teethVis = showInterior && (openOverride != null ? op > 0.14 : sp.teeth > 0.05);
    this.upperTeeth.visible = teethVis;
    this.upperTeeth.scale.set(sp.w * 0.80, clamp(sp.teeth * 0.9 + op * 0.3, 0.42, 0.96), 1);
    this.upperTeeth.position.set(0, sp.upY + cavH * 0.60 - 0.0018, -0.0152);

    this.lowerTeeth.visible = showInterior && (openOverride != null ? op > 0.45 : sp.lowTeeth > 0.12);
    this.lowerTeeth.scale.set(sp.w * 0.76, 0.82, 1);
    this.lowerTeeth.position.set(0, sp.loY - cavH * 0.42 + 0.0010, -0.0142);

    this.tongue.visible = showInterior && (openOverride != null ? op > 0.30 : sp.tongue > 0.12);
    this.tongue.scale.set(sp.w * 0.78, 0.30 + op * 0.16, 0.54);
    this.tongue.position.set(0, -cavH * 0.50 - op * 0.0012, -0.0008);

    this.upperLip.scale.set(sp.w, 1, 1);
    this.upperLip.position.set(sp.skew * 0.0012, sp.upY + cavH * 0.82 + 0.0008, 0.0013);
    this.upperLip.rotation.z = sp.skew * 0.10;
    this.upperLip.rotation.x = -sp.curl * 0.16;

    this.lowerLip.scale.set(sp.w * 0.98, 1, 1);
    this.lowerLip.position.set(sp.skew * 0.0012, sp.loY - cavH * 0.82 - 0.0010, 0.0013);
    this.lowerLip.rotation.z = sp.skew * 0.10;
    this.lowerLip.rotation.x = -sp.curl * 0.22;

    this.lipSeam.visible = !showInterior || h < 0.10;
    this.lipSeam.scale.set(sp.w * 0.96, 1, 1);
    this.lipSeam.position.set(sp.skew * 0.0015, sp.curl * 0.0006, 0.0022);
    this.lipSeam.rotation.z = sp.skew * 0.12;
    this.lipSeam.rotation.x = -sp.curl * 0.26;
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

    // Sleek almond eyelids: rest calmly over top ~27% of iris; shock widens modestly (never doll circles!)
    if (this.lids) {
      let lidL = q.lid ?? 0, lidR = q.lid ?? 0;
      if (q.eyes === 'wide') { lidL = -0.35; lidR = -0.35; }
      else if (q.eyes === 'closed') { lidL = 1.0; lidR = 1.0; }
      else if (q.eyes === 'squint') { lidL = 0.38; lidR = 0.38; }
      else if (q.eyes === 'wink') { lidR = 1.0; }
      const lidAng = (v) => v < 0 ? Math.max(-0.145, v * 0.28) : Math.min(0.45, v * 0.44);
      this.lids[0].rotation.x = lidAng(lidL);
      this.lids[1].rotation.x = lidAng(lidR);
      if (this.blinkLids) {
        this.blinkLids[0].visible = lidL > 0.25;
        this.blinkLids[0].rotation.x = -Math.PI * 0.45 + clamp((lidL - 0.25) / 0.75, 0, 1) * 0.85;
        this.blinkLids[1].visible = lidR > 0.25;
        this.blinkLids[1].rotation.x = -Math.PI * 0.45 + clamp((lidR - 0.25) / 0.75, 0, 1) * 0.85;
      }
      if (this.lowerLids) {
        this.lowerLids[0].rotation.x = lidL < 0 ? Math.min(0.06, -lidL * 0.10) : Math.max(-0.12, -lidL * 0.12);
        this.lowerLids[1].rotation.x = lidR < 0 ? Math.min(0.06, -lidR * 0.10) : Math.max(-0.12, -lidR * 0.12);
      }
    }

    if (q.look != null && this.eyes) {
      const lx = Array.isArray(q.look) ? (q.look[0] || 0) : q.look * 10;
      const ly = Array.isArray(q.look) ? (q.look[1] || 0) : 0;
      this.eyes.forEach((e) => e.rotation.set(D(ly), D(lx), 0));
    }

    if (this.brows) {
      const br = q.brow ?? 0;
      const sm = q.smirk ? (typeof q.smirk === 'number' ? q.smirk : 1) : 0;
      const fr = q.frown ? (typeof q.frown === 'number' ? q.frown : 1) : 0;
      for (const b of this.brows) {
        const s = b.side;
        const dy = br * 0.0062 + (s > 0 ? sm * 0.0052 : -sm * 0.0016) - fr * 0.0032;
        const tilt = (s * fr * 0.12) + (s > 0 ? -sm * 0.08 : sm * 0.06) + (s * -br * 0.04);
        // Pivot around brow center (b.pivotX, b.pivotY) in head space
        b.group.position.set(b.pivotX, b.pivotY + dy, 0);
        b.group.rotation.z = tilt;
        // Counter-translate mesh inside group if not already offset
        if (!b.group.userData.centered) {
          b.group.children.forEach((ch) => ch.position.set(-b.pivotX, -b.pivotY, 0));
          b.group.userData.centered = true;
        }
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
