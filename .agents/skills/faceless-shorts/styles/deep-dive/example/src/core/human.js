// Canonical 3D Tony Rig & Stylized Human for Deep Dive V7 (The Tony Lab — @thetonylab).
// Master v3 sculpt: Image 7 faithful face (Arcane/Pixar soft 2-tone cel ramp + cool/warm rim, icy sky-blue almond eyes,
// multi-layered swept matte espresso hair, chevron mustache, razor anchor jaw-strap goatee, parted lips w/ teeth),
// athletic anatomical body (sloped trapezius, deltoids, V-taper torso, seamless elbows/wrists, quad/calf legs, hero hands),
// and FULL internal X-Ray skeleton (cervical vertebrae, humerus, radius/ulna, carpals/metacarpals/phalanges,
// iliac wings, femur, patella, tibia/fibula, foot tarsals/metatarsals, plus optional setXraySkull(true)).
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
//   .setBodyMaterial(mat | null)       // swaps body to sets.xrayMaterial() AND reveals internal limb/neck/pelvis bones!
//   .setXraySkull(enabled, mat?)       // optional X-Ray skull mode (keeps host head opaque by default!)
//   .setAllMaterial(mat | null)        // Night File silhouette override

import * as THREE from 'three';
import { sphere, ellipsoid, capsule, rbox, torus, smin, smax, ssub, noise3, surfaceZ, surfaceCast, surfaceNormal, mesh } from './sdf.js';
import { proceduralMaps } from './pbr.js';
import { T, mouthShapeAt } from './timing.js';

const D = THREE.MathUtils.degToRad;
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const geoCache = new Map();
const texCache = new Map();

function sculpt(key, f, bounds, step, color = null, opts = null) {
  if (!geoCache.has(key)) geoCache.set(key, mesh(f, bounds, step, color, opts));
  return geoCache.get(key);
}

export const TONY_PALETTE = {
  skin: '#D18963',
  skinShade: '#A95C42',
  hair: '#221008',
  hairHi: '#623418',
  hairRim: '#D89A48',
  iris: '#5B9BE0',
  shirt: '#273242',
  shirtTrim: '#1B2432',
  pants: '#1F2A44',
  pantsTrim: '#161F35',
  shoes: '#243146',
  shoeSole: '#EEF2F7',
  outsole: '#141B28',
  cyan: '#4FD1E8',
  lipUpper: '#A7634E',
  lipLower: '#C47C66',
  mouthDark: '#260E12',
  teeth: '#F5F3ED',
  teethLow: '#E2DDD4',
  tongue: '#BE5F6B',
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

// ─────────────────────────── Arcane/Pixar Stylized Cel-Ramp Shader Hook ───────────────────────────
// Soft 2-tone cel ramp + directional cool-left (-X view) / warm-gold-right (+X view) Fresnel rim.
// Automatically scales down cleanly in blackout/dark scenes so silhouettes stay natural.
function applyArcaneCelRamp(mat, {
  shadowTint = '#C97B60',
  warmRim = '#F6D1AC',
  coolRim = '#82C6FF',
  rimStr = 0.24,
  rimPow = 2.6,
  rampLo = 0.14,
  rampHi = 0.44,
  blend = 0.56,
  cacheKey = 'arcane-skin-v3',
  topBias = 0.0,
} = {}) {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCelShadowTint = { value: new THREE.Color(shadowTint) };
    shader.uniforms.uCelWarmRim = { value: new THREE.Color(warmRim) };
    shader.uniforms.uCelCoolRim = { value: new THREE.Color(coolRim) };
    shader.uniforms.uCelRimStr = { value: rimStr };
    shader.uniforms.uCelRimPow = { value: rimPow };
    shader.uniforms.uCelRampLo = { value: rampLo };
    shader.uniforms.uCelRampHi = { value: rampHi };
    shader.uniforms.uCelBlend = { value: blend };
    shader.uniforms.uCelTopBias = { value: topBias };
    shader.fragmentShader =
      `uniform vec3 uCelShadowTint, uCelWarmRim, uCelCoolRim;\nuniform float uCelRimStr, uCelRimPow, uCelRampLo, uCelRampHi, uCelBlend, uCelTopBias;\n` +
      shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 _alb = max(diffuseColor.rgb, vec3(0.004));
          float _albL = max(dot(_alb, vec3(0.299, 0.587, 0.114)), 0.012);
          float _dL = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float _iL = dot(reflectedLight.indirectDiffuse, vec3(0.299, 0.587, 0.114));
          float _envE = (_dL + _iL) / _albL;
          float _litGate = smoothstep(0.03, 0.24, _envE);
          float _ratio = _dL / _albL;
          float _band = smoothstep(uCelRampLo, uCelRampHi, _ratio);
          vec3 _celShadow = _alb * uCelShadowTint * 0.60;
          vec3 _celLit = _alb * mix(0.68, 1.04, _band);
          vec3 _celOut = mix(_celShadow, _celLit, _band) * clamp(_envE * 0.95, 0.15, 1.15);
          reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, _celOut, uCelBlend * _litGate);
          vec3 _nrm = normalize(geometryNormal);
          vec3 _vdir = normalize(geometryViewDir);
          float _fres = pow(clamp(1.0 - max(dot(_nrm, _vdir), 0.0), 0.0, 1.0), uCelRimPow);
          float _rMask = smoothstep(-0.12, 0.68, _nrm.x) * (1.0 + uCelTopBias * clamp(_nrm.y, 0.0, 1.0));
          float _lMask = smoothstep(-0.12, 0.68, -_nrm.x);
          vec3 _rim = (_lMask * uCelCoolRim + _rMask * uCelWarmRim) * _fres * uCelRimStr * _litGate;
          reflectedLight.directSpecular += _rim;
        }`
      );
  };
  return mat;
}

// Standalone cyan Fresnel X-Ray material for optional skull X-Ray mode (no circular import from sets.js)
function makeInternalXrayMat(color = '#4FD1E8', strength = 1.15) {
  return new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(color) }, uS: { value: strength } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying float vY; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vY = position.y; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 uCol; uniform float uS; varying vec3 vN; varying vec3 vV; varying float vY; void main(){ float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0); float f = pow(1.0 - ndv, 2.05); float scan = 0.90 + 0.10 * sin(vY * 95.0); gl_FragColor = vec4(uCol * (0.045 + f * 1.45) * scan * uS, 1.0); }',
  });
}

// ─────────────────────────── Procedural Micro-Textures ───────────────────────────
function hairNormalMap() {
  const k = 'hair-nrm-v4';
  if (texCache.has(k)) return texCache.get(k);
  const sz = 128, data = new Uint8Array(sz * sz * 4);
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const s = Math.sin(x * 0.42 + Math.sin(y * 0.08) * 1.4) * 0.56
        + Math.sin(x * 0.86 + y * 0.04) * 0.24
        + noise3(x * 0.16, y * 0.05, 1.7) * 0.20;
      const nx = clamp(0.5 + s * 0.22, 0, 1);
      const ny = 0.5;
      const nz = Math.sqrt(Math.max(0.15, 1 - (nx * 2 - 1) * (nx * 2 - 1)));
      const o = (y * sz + x) * 4;
      data[o] = Math.round(nx * 255);
      data[o + 1] = Math.round(ny * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, sz, sz, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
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

// Crisp clean-white sclera + vivid icy sky-blue radial iris (#7CB4E8 -> #3E6E9E, sharp #152030 limbal ring)
function buildEyeTextures(irisHex = TONY_PALETTE.iris) {
  const k = `eye-tex-v5:${irisHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const W = 512, H = 256;
  const colCv = document.createElement('canvas'); colCv.width = W; colCv.height = H;
  const cg = colCv.getContext('2d');
  const emCv = document.createElement('canvas'); emCv.width = W; emCv.height = H;
  const eg = emCv.getContext('2d');

  // Clean bright white sclera (NEVER greyed out!) with only faint corner warmth
  cg.fillStyle = '#F7F9FC'; cg.fillRect(0, 0, W, H);
  eg.fillStyle = '#202630'; eg.fillRect(0, 0, W, H);

  const cx = W * 0.5, cy = H * 0.5;
  const sclGrad = cg.createRadialGradient(cx, cy, 40, cx, cy, 102);
  sclGrad.addColorStop(0, 'rgba(247,249,252,0)');
  sclGrad.addColorStop(0.80, 'rgba(226,230,238,0.12)');
  sclGrad.addColorStop(1, 'rgba(198,176,178,0.28)');
  cg.fillStyle = sclGrad; cg.fillRect(0, 0, W, H);

  // Calibrated for R=0.0275 eyeball + larger Image 7 almond aperture!
  const rx = 29, ry = 29;
  cg.save(); cg.translate(cx, cy);
  const custom = irisHex && irisHex !== TONY_PALETTE.iris;
  const cOuter = custom ? new THREE.Color(irisHex).multiplyScalar(0.68).getStyle() : '#3E6E9E';
  const cMid = custom ? new THREE.Color(irisHex).getStyle() : '#5C9EDB';
  const cInner = custom ? new THREE.Color(irisHex).lerp(new THREE.Color('#BFE0FF'), 0.48).getStyle() : '#7CB4E8';
  const cRing = '#152030';

  // Sharp #152030 limbal ring
  cg.beginPath(); cg.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  cg.fillStyle = cRing; cg.fill();

  // Vivid radial sky-blue iris gradient (#7CB4E8 inner -> #3E6E9E outer)
  const ig = cg.createRadialGradient(0, 3, 4, 0, 0, rx * 0.89);
  ig.addColorStop(0.0, '#AEE0FF');
  ig.addColorStop(0.32, cInner);
  ig.addColorStop(0.68, cMid);
  ig.addColorStop(0.92, cOuter);
  ig.addColorStop(1.0, cRing);
  cg.beginPath(); cg.ellipse(0, 0, rx * 0.89, ry * 0.89, 0, 0, Math.PI * 2);
  cg.fillStyle = ig; cg.fill();

  // Fine stylized radial iris fibers
  cg.save(); cg.clip();
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const len = 0.48 + hash1(i * 4.3) * 0.42;
    cg.strokeStyle = i % 2 === 0 ? 'rgba(224,244,255,0.44)' : 'rgba(20,44,72,0.36)';
    cg.lineWidth = i % 3 === 0 ? 1.4 : 0.9;
    cg.beginPath();
    cg.moveTo(Math.cos(a) * rx * 0.28, Math.sin(a) * ry * 0.28);
    cg.lineTo(Math.cos(a) * rx * len, Math.sin(a) * ry * len);
    cg.stroke();
  }
  cg.restore();

  // Bright lower-iris icy sky crescent (signature Image 7 sparkle!)
  cg.beginPath(); cg.ellipse(0, 5.2, rx * 0.56, ry * 0.34, 0, 0.14 * Math.PI, 0.86 * Math.PI);
  cg.strokeStyle = 'rgba(214,240,255,0.82)'; cg.lineWidth = 2.8; cg.stroke();

  // Crisp deep black pupil
  cg.beginPath(); cg.ellipse(0, 0, rx * 0.39, ry * 0.39, 0, 0, Math.PI * 2);
  cg.fillStyle = '#070A10'; cg.fill();

  // Subtle iris self-illumination so blue stays icy & vibrant under studio shadow (pupil stays pure black!)
  eg.save(); eg.translate(cx, cy);
  const eig = eg.createRadialGradient(0, 3, rx * 0.34, 0, 0, rx * 0.88);
  eig.addColorStop(0.0, '#7CB8F0');
  eig.addColorStop(0.60, '#4A84BD');
  eig.addColorStop(1.0, '#0C1622');
  eg.beginPath(); eg.ellipse(0, 0, rx * 0.88, ry * 0.88, 0, 0, Math.PI * 2);
  eg.fillStyle = eig; eg.fill();
  eg.beginPath(); eg.ellipse(0, 0, rx * 0.40, ry * 0.40, 0, 0, Math.PI * 2);
  eg.fillStyle = '#000000'; eg.fill();
  eg.restore();

  // Gleaming crisp white catchlights
  for (const ctx2 of [cg, eg]) {
    ctx2.fillStyle = '#FFFFFF';
    ctx2.beginPath(); ctx2.ellipse(rx * 0.30, -ry * 0.25, 5.8, 4.9, -0.35, 0, Math.PI * 2); ctx2.fill();
    ctx2.fillStyle = 'rgba(235,248,255,0.90)';
    ctx2.beginPath(); ctx2.ellipse(-rx * 0.25, ry * 0.26, 2.5, 2.2, 0, 0, Math.PI * 2); ctx2.fill();
  }
  cg.restore();

  const map = new THREE.CanvasTexture(colCv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const emissiveMap = new THREE.CanvasTexture(emCv); emissiveMap.colorSpace = THREE.SRGBColorSpace;
  const out = { map, emissiveMap };
  texCache.set(k, out);
  return out;
}

export const SKIN_MAT = (color = TONY_PALETTE.skin) => {
  const skinMaps = proceduralMaps('skin', { size: 128, repeat: [2, 2], strength: 0.14 });
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.68,
    metalness: 0.0,
    normalMap: skinMaps.normalMap,
    normalScale: new THREE.Vector2(0.04, 0.04),
    sheen: 0.14,
    sheenRoughness: 0.85,
    sheenColor: new THREE.Color('#F6C9AA'),
    clearcoat: 0.0,
    envMapIntensity: 0.36,
  });
  return applyArcaneCelRamp(mat, {
    shadowTint: '#C8765A',
    warmRim: '#F8D4B0',
    coolRim: '#84C9FF',
    rimStr: 0.24,
    rampLo: 0.14,
    rampHi: 0.44,
    blend: 0.56,
    cacheKey: 'arcane-skin-body-v3',
  });
};

// Build a SOLID tapered closed tube along a 3D curve with VERIFIED outward winding + end caps!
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
    const rx = Math.max(0.0004, Array.isArray(rRaw) ? rRaw[0] : rRaw);
    const ry = Math.max(0.0004, Array.isArray(rRaw) ? rRaw[1] : rRaw);
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(
        c.x + (ca * N.x * rx + sa * B.x * ry),
        c.y + (ca * N.y * rx + sa * B.y * ry),
        c.z + (ca * N.z * rx + sa * B.z * ry),
      );
      uv.push(u, j / radialSegs);
    }
  }

  const stride = radialSegs + 1;
  const pA = new THREE.Vector3(), pB = new THREE.Vector3(), pD = new THREE.Vector3();
  const sampleVertex = (vi, out) => out.set(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]);
  const midI = Math.floor(tubularSegs * 0.5);
  sampleVertex(midI * stride, pA);
  sampleVertex((midI + 1) * stride, pB);
  sampleVertex(midI * stride + 1, pD);
  const triN = pB.clone().sub(pA).cross(pD.clone().sub(pA));
  const outV = pA.clone().add(pB).add(pD).multiplyScalar(1 / 3).sub(centers[midI]);
  const flip = triN.dot(outV) < 0;

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j, b = (i + 1) * stride + j, c = (i + 1) * stride + (j + 1), d = i * stride + (j + 1);
      if (flip) idx.push(a, d, b, b, d, c);
      else idx.push(a, b, d, b, c, d);
    }
  }
  const sC = pos.length / 3;
  c0.copy(centers[0]); pos.push(c0.x, c0.y, c0.z); uv.push(0, 0.5);
  const eC = pos.length / 3;
  c0.copy(centers[tubularSegs]); pos.push(c0.x, c0.y, c0.z); uv.push(1, 0.5);
  for (let j = 0; j < radialSegs; j++) {
    if (flip) {
      idx.push(sC, j, j + 1);
      idx.push(eC, tubularSegs * stride + j + 1, tubularSegs * stride + j);
    } else {
      idx.push(sC, j + 1, j);
      idx.push(eC, tubularSegs * stride + j, tubularSegs * stride + j + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function projectCyl(f, theta, y, zCenter = 0.010, rOut = 0.165) {
  const st = Math.sin(theta), ct = Math.cos(theta);
  const ox = st * rOut, oz = zCenter + ct * rOut;
  const hit = surfaceCast(f, [ox, y, oz], [-st, 0, -ct], 0.0, rOut + 0.04, 48);
  const p = hit || [st * 0.075, y, zCenter + ct * 0.075];
  const n = surfaceNormal(f, p, 0.0014);
  return { p, n };
}

function sdfFlushSlab(f, uSteps, vSteps, contourFn, proudFn, { zCenter = 0.010, bury = 0.0014, colorFn = null } = {}) {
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

  const ia = fIdx(Math.floor(uSteps / 2), Math.floor(vSteps / 2));
  const ib = fIdx(Math.floor(uSteps / 2) + 1, Math.floor(vSteps / 2));
  const ic = fIdx(Math.floor(uSteps / 2), Math.floor(vSteps / 2) + 1);
  const pA = new THREE.Vector3(pos[ia * 3], pos[ia * 3 + 1], pos[ia * 3 + 2]);
  const pB = new THREE.Vector3(pos[ib * 3], pos[ib * 3 + 1], pos[ib * 3 + 2]);
  const pC = new THREE.Vector3(pos[ic * 3], pos[ic * 3 + 1], pos[ic * 3 + 2]);
  const triN = pB.sub(pA).cross(pC.sub(pA));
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

// Sculpted smooth-beveled angular hair wave lock (10-pt rounded ridge crest — zero moire/facet banding!)
function sculptedHairLock(points, widthFn, heightFn, tubularSegs = 28, colorFn = null) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const radialProfile = [
    [-1.00, -0.35, 0.0],
    [-0.86, 0.12, 0.30],
    [-0.58, 0.62, 0.68],
    [-0.24, 0.94, 0.94],
    [0.00, 1.00, 1.0],
    [0.24, 0.94, 0.94],
    [0.58, 0.62, 0.68],
    [0.86, 0.12, 0.30],
    [1.00, -0.35, 0.0],
    [0.00, -0.70, 0.0],
  ];
  const radialSegs = radialProfile.length;
  const pos = [], uv = [], idx = [], centers = [], ridgeAmt = [];
  const upRef = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    const c = curve.getPointAt(u);
    const tan = curve.getTangentAt(u).normalize();
    const out = new THREE.Vector3(c.x, c.y - 0.165, c.z + 0.012);
    if (out.lengthSq() < 1e-4) out.copy(upRef);
    out.normalize();
    const side = new THREE.Vector3().crossVectors(out, tan).normalize();
    const ridge = new THREE.Vector3().crossVectors(tan, side).normalize();
    if (ridge.dot(out) < 0) ridge.negate();
    centers.push(c.clone());
    const w = Math.max(0.0008, widthFn(u));
    const h = Math.max(0.0008, heightFn(u));
    for (let j = 0; j < radialSegs; j++) {
      const [px, py, rTag] = radialProfile[j];
      pos.push(
        c.x + side.x * (px * w) + ridge.x * (py * h),
        c.y + side.y * (px * w) + ridge.y * (py * h),
        c.z + side.z * (px * w) + ridge.z * (py * h),
      );
      uv.push(u, j / radialSegs);
      ridgeAmt.push(rTag);
    }
  }

  const midI = Math.floor(tubularSegs * 0.5);
  const ta = midI * radialSegs + 4, tb = (midI + 1) * radialSegs + 4, td = midI * radialSegs + 5;
  const pA = new THREE.Vector3(pos[ta * 3], pos[ta * 3 + 1], pos[ta * 3 + 2]);
  const pB = new THREE.Vector3(pos[tb * 3], pos[tb * 3 + 1], pos[tb * 3 + 2]);
  const pD = new THREE.Vector3(pos[td * 3], pos[td * 3 + 1], pos[td * 3 + 2]);
  const flip = pB.sub(pA).cross(pD.sub(pA)).dot(pA.clone().sub(centers[midI])) < 0;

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
    const base = tubularSegs * radialSegs;
    if (flip) { idx.push(sC, j, jn); idx.push(eC, base + jn, base + j); }
    else { idx.push(sC, jn, j); idx.push(eC, base + j, base + jn); }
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
function buildAlmondLidGeo(s, isUpper, { R = 0.0262, hw = 0.0185, openY = 0.0056, lowY = -0.0058, thick = 0.0014, uSegs = 24, vSegs = 8 } = {}) {
  const outerPos = [], innerPos = [], idx = [];
  const W = uSegs + 1, H = vSegs + 1;
  const fIdx = (i, j) => i * H + j;

  const evalRimY = (t) => {
    const tilt = lerp(-0.0015, 0.0011, t);
    const arch = Math.sin(t * Math.PI);
    const skewArch = Math.pow(Math.sin(Math.pow(t, isUpper ? 0.86 : 1.06) * Math.PI), 0.72);
    if (isUpper) return tilt + openY * skewArch + 0.0005 * arch;
    return tilt + lowY * skewArch;
  };
  const evalOuterY = (t) => {
    const rimY = evalRimY(t);
    const span = isUpper ? 0.0150 : 0.0108;
    return rimY + (isUpper ? span : -span) * (0.68 + 0.32 * Math.sin(t * Math.PI));
  };

  for (let i = 0; i <= uSegs; i++) {
    const u = i / Math.max(1, uSegs);
    const tx = lerp(-1.26, 1.26, u);
    const xLocal = s * tx * hw;
    const tClamped = clamp((tx + 1) * 0.5, 0, 1);
    const yRim = evalRimY(tClamped);
    const yOut = evalOuterY(tClamped);
    for (let j = 0; j <= vSegs; j++) {
      const v = j / vSegs;
      const y = lerp(yRim, yOut, v);
      const cornerWrap = Math.max(0, Math.abs(tx) - 0.90) * 0.016;
      const rr = lerp(R, R * 0.94, v * v);
      const zO = Math.sqrt(Math.max(0.00001, rr * rr - xLocal * xLocal - y * y)) - cornerWrap;
      outerPos.push(xLocal, y, zO);
      const ir = R - thick * (1 - v * 0.7);
      innerPos.push(xLocal, y, Math.sqrt(Math.max(0.00001, ir * ir - xLocal * xLocal - y * y)) - cornerWrap);
    }
  }
  const nV = W * H;
  const pos = [...outerPos, ...innerPos];
  const quad = (a, b, c, d, rev) => rev ? idx.push(a, d, b, b, d, c) : idx.push(a, b, d, b, c, d);
  const revFront = isUpper ? (s < 0) : (s > 0);
  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const a = fIdx(i, j), b = fIdx(i + 1, j), c = fIdx(i + 1, j + 1), d = fIdx(i, j + 1);
      quad(a, b, c, d, revFront);
      quad(a + nV, b + nV, c + nV, d + nV, !revFront);
    }
  }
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

// Crisp dark lash line + delicate upper eyelid crease fold (Image 7 signature!).
function buildLashRibbonGeo(s, isUpper, { R = 0.0266, hw = 0.0185, openY = 0.0056, lowY = -0.0058, segs = 22 } = {}) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const tx = lerp(-1.02, 1.05, t);
    const x = s * tx * hw;
    const tC = clamp((tx + 1) * 0.5, 0, 1);
    const tilt = lerp(-0.0015, 0.0011, tC);
    const arch = Math.sin(tC * Math.PI);
    const skewArch = Math.pow(Math.sin(Math.pow(tC, isUpper ? 0.86 : 1.06) * Math.PI), 0.72);
    const y = isUpper ? tilt + openY * skewArch + 0.0005 * arch : tilt + lowY * skewArch - 0.0002 * arch;
    const z = Math.sqrt(Math.max(0.00001, R * R - x * x - y * y));
    pts.push([x, y, z + 0.0004]);
  }
  return taperedTube(pts, (u) => {
    if (isUpper) {
      const outerBoost = lerp(0.55, 1.25, sstep(0, 1, u));
      return [0.00085 + 0.00105 * Math.sin(u * Math.PI) * outerBoost, 0.00075 + 0.00065 * Math.sin(u * Math.PI)];
    }
    return [0.00020 + 0.00045 * sstep(0.32, 0.94, u) * Math.sin(u * Math.PI), 0.00034];
  }, segs, 6);
}

function buildLidCreaseGeo(s, { R = 0.0268, hw = 0.0185, openY = 0.0056, segs = 18 } = {}) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const tx = lerp(-0.88, 1.08, t);
    const x = s * tx * hw;
    const tC = clamp((tx + 1) * 0.5, 0, 1);
    const tilt = lerp(-0.0008, 0.0015, tC);
    const y = tilt + (openY + 0.0046) * Math.sin(Math.pow(tC, 0.90) * Math.PI * 0.94 + 0.08);
    const z = Math.sqrt(Math.max(0.00001, R * R - x * x - y * y));
    pts.push([x, y, z + 0.0004]);
  }
  return taperedTube(pts, (u) => [0.00032 + 0.00034 * Math.sin(u * Math.PI), 0.00026], segs, 5);
}

// ─────────────────────────── Anatomical SDF Definitions ───────────────────────────
// Athletic torso matching media_1798437806044_a160e77c.png:
// Sloped ~18° trapezius from C7 neck base -> sculpted rounded deltoid acromion (x=±0.215, y=0.43),
// broad chest (0.215) -> V-taper waist (0.155) -> pelvis (0.165). ZERO boxy shoulder shelf!
function torsoShirtSDF(p) {
  const x = p[0], y = p[1], z = p[2];
  const ax = Math.abs(x);

  // Core athletic ribcage & upper chest block (broad chest, slim waist)
  let d = ellipsoid(p, [0, 0.352, 0.002], [0.194, 0.146, 0.118]);
  d = smin(d, ellipsoid(p, [0, 0.215, 0.004], [0.160, 0.130, 0.106]), 0.075);
  d = smin(d, ellipsoid(p, [0, 0.092, 0.004], [0.152, 0.104, 0.100]), 0.068);
  d = smin(d, ellipsoid(p, [0, 0.022, 0.002], [0.160, 0.062, 0.102]), 0.056);

  for (const s of [-1, 1]) {
    // Natural ~18-20° sloped trapezius rising smoothly from shoulder acromion straight into neck C7 base!
    d = smin(d, capsule(p, [s * 0.056, 0.506, -0.012], [s * 0.198, 0.436, -0.006], 0.044, 0.052), 0.052);
    // Subtle sculpted pectoral chest fullness (+Z)
    d = smin(d, ellipsoid(p, [s * 0.084, 0.362, 0.044], [0.096, 0.068, 0.080]), 0.052);
    // Back latissimus dorsi V-taper sweep (-Z) tapering cleanly into waist
    d = smin(d, capsule(p, [s * 0.162, 0.398, -0.028], [s * 0.106, 0.148, -0.022], 0.064, 0.048), 0.056);
    // Clavicle/upper-chest slope transition
    d = smin(d, capsule(p, [s * 0.060, 0.468, 0.022], [s * 0.196, 0.432, 0.002], 0.038, 0.048), 0.048);
  }
  // Gentle central spine hollow along mid back (-Z), never piercing upper collar!
  d = ssub(d, capsule(p, [0, 0.10, -0.138], [0, 0.41, -0.136], 0.022, 0.018), 0.026);
  // Subtle natural crew-neck front scoop
  d = ssub(d, ellipsoid(p, [0, 0.522, 0.052], [0.068, 0.050, 0.060]), 0.018);

  // Trim bottom shirt hem flush at waist
  d = smax(d, -(y - 0.004), 0.014);
  d = smax(d, y - 0.514, 0.018);
  return d;
}

// Target Face (Image 7 exact: clean oval-rectangular ~1.34:1 hero skull, flat vertical temple-to-jaw walls,
// broad confident square-rounded chin — ZERO pear/chipmunk cheeks, ZERO sunken eye pits!)
function headBaseSDF(p, face = true) {
  let d = ellipsoid(p, [0, 0.174, -0.012], [0.095, 0.106, 0.106]);
  if (!face) return smin(d, capsule(p, [0, -0.045, -0.010], [0, 0.058, 0.002], 0.055, 0.049), 0.038);

  // Broad healthy confident forehead & temples
  d = smin(d, rbox(p, [0, 0.194, 0.020], [0.077, 0.036, 0.058], 0.027), 0.032);
  // Balanced mid-face (sleeker width so jaw reads tall, strong & rectangular!)
  d = smin(d, ellipsoid(p, [0, 0.130, 0.028], [0.079, 0.062, 0.074]), 0.042);
  // Clean moderately flat front eye/cheek plane
  d = smin(d, rbox(p, [0, 0.138, 0.068], [0.066, 0.044, 0.030], 0.026), 0.036);
  // Strong square-oval lower face filling jawline smoothly
  d = smin(d, ellipsoid(p, [0, 0.068, 0.034], [0.065, 0.052, 0.062]), 0.040);
  // Broad strong square-rounded chin (Image 7!)
  d = smin(d, rbox(p, [0, 0.020, 0.056], [0.028, 0.016, 0.028], 0.013), 0.024);

  for (const s of [-1, 1]) {
    // Crisp high cheekbone gently transitioning down
    d = smin(d, capsule(p, [s * 0.048, 0.134, 0.064], [s * 0.076, 0.140, 0.010], 0.018, 0.018), 0.038);
    // Clean straight masculine jawline tapering smoothly from gonial angle straight to broad chin!
    d = smin(d, capsule(p, [s * 0.070, 0.062, 0.008], [s * 0.029, 0.018, 0.058], 0.021, 0.018), 0.030);
    // Sleek vertical outer cheek/jaw wall (flat rectangular hero silhouette!)
    d = smin(d, capsule(p, [s * 0.070, 0.062, 0.008], [s * 0.079, 0.148, -0.002], 0.020, 0.021), 0.038);
    // Subtle brow ridge (zero deep overhang!)
    d = smin(d, capsule(p, [s * 0.012, 0.168, 0.086], [s * 0.056, 0.172, 0.072], 0.0080, 0.0075), 0.020);
    // Prominent well-sculpted masculine ears visible beside sideburns (Image 7!)
    let ear = ellipsoid(p, [s * 0.105, 0.138, -0.008], [0.0175, 0.039, 0.025]);
    ear = ssub(ear, sphere(p, [s * 0.118, 0.138, 0.002], 0.012), 0.0055);
    d = smin(d, ear, 0.010);
    // Shallow clean eye plane (zero craters!)
    d = ssub(d, ellipsoid(p, [s * 0.039, 0.149, 0.106], [0.025, 0.014, 0.008]), 0.018);
  }

  // Clean straight defined masculine nose bridge
  d = smin(d, capsule(p, [0, 0.159, 0.090], [0, 0.112, 0.120], 0.0076, 0.0094), 0.013);
  d = smin(d, rbox(p, [0, 0.108, 0.117], [0.0096, 0.0068, 0.0092], 0.0054), 0.008);
  for (const s of [-1, 1]) {
    d = smin(d, ellipsoid(p, [s * 0.0146, 0.102, 0.106], [0.0084, 0.0062, 0.0088]), 0.006);
    d = ssub(d, sphere(p, [s * 0.0088, 0.097, 0.112], 0.0026), 0.0022);
  }
  d = ssub(d, ellipsoid(p, [0, 0.092, 0.102], [0.0050, 0.0064, 0.0034]), 0.005);
  d = smin(d, ellipsoid(p, [0, 0.068, 0.078], [0.036, 0.022, 0.023]), 0.028);
  return smin(d, capsule(p, [0, -0.048, 0.002], [0, 0.056, -0.002], 0.048, 0.049), 0.030);
}

// Natural lip-sync morph targets — neutral/narrow slightly parted showing crisp top white tooth edge (Image 7!).
const MOUTH_SPEC = {
  closed: { w: 0.92, h: 0.00, open: 0.00, teeth: 0.00, lowTeeth: 0.00, tongue: 0.00, upY: 0.000, loY: 0.000, skew: 0.000, curl: 0.08 },
  narrow: { w: 0.92, h: 0.24, open: 0.16, teeth: 0.68, lowTeeth: 0.08, tongue: 0.10, upY: 0.001, loY: -0.002, skew: 0.000, curl: 0.04 },
  open:   { w: 0.98, h: 0.46, open: 0.36, teeth: 0.85, lowTeeth: 0.24, tongue: 0.44, upY: 0.002, loY: -0.004, skew: 0.000, curl: 0.04 },
  wide:   { w: 1.06, h: 0.60, open: 0.50, teeth: 0.92, lowTeeth: 0.40, tongue: 0.56, upY: 0.003, loY: -0.005, skew: 0.000, curl: 0.06 },
  o:      { w: 0.54, h: 0.50, open: 0.38, teeth: 0.46, lowTeeth: 0.16, tongue: 0.24, upY: 0.002, loY: -0.004, skew: 0.000, curl: -0.06 },
  smile:  { w: 1.02, h: 0.20, open: 0.13, teeth: 0.62, lowTeeth: 0.00, tongue: 0.00, upY: 0.001, loY: -0.002, skew: 0.000, curl: 0.46 },
  smirk:  { w: 0.96, h: 0.15, open: 0.10, teeth: 0.42, lowTeeth: 0.00, tongue: 0.00, upY: 0.001, loY: -0.001, skew: 0.360, curl: 0.30 },
  grin:   { w: 1.08, h: 0.46, open: 0.34, teeth: 0.96, lowTeeth: 0.36, tongue: 0.38, upY: 0.002, loY: -0.004, skew: 0.000, curl: 0.66 },
  flat:   { w: 0.90, h: 0.00, open: 0.00, teeth: 0.00, lowTeeth: 0.00, tongue: 0.00, upY: 0.000, loY: 0.000, skew: 0.000, curl: -0.08 },
};

// ─────────────────────────── X-Ray Skeletal Bone Primitives ───────────────────────────
// Sculpted anatomical long bone with tapered diaphysis shaft, optional subtle bow, and double-lobed epiphyses/condyles!
function buildLongBoneGeo(length, rShaft, rProx, rDist, { bowX = 0, bowZ = 0, proxCondyles = false, distCondyles = true, key = '' } = {}) {
  const k = key || `bone-${length.toFixed(3)}-${rShaft.toFixed(3)}-${rProx.toFixed(3)}-${rDist.toFixed(3)}-${bowX.toFixed(3)}-${bowZ.toFixed(3)}`;
  if (geoCache.has(k)) return geoCache.get(k);
  const segs = 16;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const y = -u * length;
    const arch = Math.sin(u * Math.PI);
    pts.push([bowX * arch, y, bowZ * arch]);
  }
  const geo = taperedTube(pts, (u) => {
    const pFlare = Math.exp(-Math.pow(u / 0.14, 2));
    const dFlare = Math.exp(-Math.pow((1 - u) / 0.14, 2));
    const rx = rShaft + (rProx - rShaft) * pFlare * (proxCondyles ? 1.25 : 1.0) + (rDist - rShaft) * dFlare * (distCondyles ? 1.30 : 1.0);
    const rz = rShaft * 0.92 + (rProx - rShaft) * pFlare * 0.92 + (rDist - rShaft) * dFlare * 0.88;
    return [rx, rz];
  }, segs, 10);
  geoCache.set(k, geo);
  return geo;
}

function buildXrayLongBone(length, rShaft, rProx, rDist, mat, opts = {}) {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(buildLongBoneGeo(length, rShaft, rProx, rDist, opts), mat);
  g.add(shaft);
  if (opts.proxCondyles) {
    for (const s of [-1, 1]) {
      const c = new THREE.Mesh(new THREE.SphereGeometry(rProx * 0.72, 12, 10), mat);
      c.position.set(s * rProx * 0.56, 0, 0);
      g.add(c);
    }
  } else if (opts.proxBall) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(rProx * 1.15, 14, 10), mat);
    b.position.set(opts.proxBall[0] || 0, opts.proxBall[1] || 0, opts.proxBall[2] || 0);
    g.add(b);
  }
  if (opts.distCondyles !== false) {
    for (const s of [-1, 1]) {
      const c = new THREE.Mesh(new THREE.SphereGeometry(rDist * 0.74, 12, 10), mat);
      c.position.set(s * rDist * 0.58, -length, 0);
      g.add(c);
    }
  }
  return g;
}

// ─────────────────────────── Articulated Hero Hand (~0.175m natural scale!) ───────────────────────────
function buildArticulatedHand(side, skinMat, boneMat) {
  const s = side;
  const wrist = new THREE.Group();
  const handScale = 1.28; // Natural athletic hero hand (~0.175m palm + fingers!)
  const bodyMeshes = [];
  const boneGroup = new THREE.Group();
  boneGroup.visible = false;

  // Seamless wrist joint cap matching oval forearm end
  const wristCap = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 12), skinMat);
  wristCap.scale.set(1.06, 0.76, 0.84);
  wristCap.castShadow = true; wristCap.receiveShadow = true;
  wrist.add(wristCap);
  bodyMeshes.push(wristCap);

  const inner = new THREE.Group();
  inner.scale.setScalar(handScale);
  wrist.add(inner);

  const palm = new THREE.Mesh(
    sculpt('tony-palm-v4', (p) => {
      let d = rbox(p, [0, -0.032, 0.002], [0.025, 0.029, 0.010], 0.0085);
      d = smin(d, ellipsoid(p, [0.014, -0.022, 0.007], [0.013, 0.019, 0.011]), 0.010);
      return d;
    }, [[-0.046, -0.076, -0.026], [0.046, 0.016, 0.028]], 0.004, null, { smooth: 1 }),
    skinMat
  );
  palm.castShadow = true; palm.receiveShadow = true;
  palm.scale.x = -s;
  inner.add(palm);
  bodyMeshes.push(palm);

  // Carpal cluster + 4 metacarpal rays inside palm for X-Ray skeleton!
  const carpalBone = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), boneMat);
  carpalBone.scale.set(1.5, 0.7, 0.65);
  carpalBone.position.set(0, -0.008, 0.002);
  boneGroup.add(carpalBone);
  inner.add(boneGroup);

  const handBones = [boneGroup];
  const fingers = [];
  const specs = [
    [0.0185, -0.056, 0.028, 0.025, 0.0068, 0.0052],
    [0.0062, -0.059, 0.031, 0.027, 0.0070, 0.0054],
    [-0.0062, -0.057, 0.029, 0.025, 0.0066, 0.0050],
    [-0.0182, -0.052, 0.022, 0.020, 0.0058, 0.0045],
  ];
  for (const [fx, fy, l1, l2, r1, r2] of specs) {
    // Metacarpal inside palm
    const mc = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0033, 0.048, 8), boneMat);
    mc.position.set(fx * -s * 0.85, -0.032, 0.002);
    mc.rotation.z = fx * s * 2.8;
    boneGroup.add(mc);
    const kn = new THREE.Mesh(new THREE.SphereGeometry(0.0040, 8, 6), boneMat);
    kn.position.set(fx * -s, fy, 0.002);
    boneGroup.add(kn);

    const base = new THREE.Group();
    base.position.set(fx * -s, fy, 0.002);
    const p1 = new THREE.Mesh(new THREE.CapsuleGeometry(r1, Math.max(0.004, l1 - r1 * 1.4), 4, 10), skinMat);
    p1.position.y = -l1 * 0.5; p1.castShadow = true; p1.receiveShadow = true;
    base.add(p1);
    bodyMeshes.push(p1);

    const b1 = new THREE.Mesh(buildLongBoneGeo(l1, 0.0025, 0.0036, 0.0033, { distCondyles: false }), boneMat);
    b1.visible = false;
    base.add(b1);
    handBones.push(b1);

    const mid = new THREE.Group();
    mid.position.set(0, -l1, 0);
    const p2 = new THREE.Mesh(new THREE.CapsuleGeometry(r2, Math.max(0.004, l2 - r2 * 1.4), 4, 10), skinMat);
    p2.position.y = -l2 * 0.5; p2.castShadow = true; p2.receiveShadow = true;
    mid.add(p2);
    bodyMeshes.push(p2);

    const b2 = new THREE.Mesh(buildLongBoneGeo(l2 * 0.92, 0.0020, 0.0030, 0.0024, { distCondyles: false }), boneMat);
    b2.visible = false;
    mid.add(b2);
    handBones.push(b2);

    base.add(mid);
    inner.add(base);
    fingers.push({ base, mid, fx });
  }

  // Thumb + thumb metacarpal/phalanges
  const tmc = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0038, 0.028, 8), boneMat);
  tmc.position.set(0.015 * -s, -0.018, 0.006);
  tmc.rotation.z = 0.58 * s;
  boneGroup.add(tmc);

  const thumbBase = new THREE.Group();
  thumbBase.position.set(0.024 * -s, -0.025, 0.010);
  const t1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0086, 0.017, 4, 10), skinMat);
  t1.position.y = -0.012; t1.castShadow = true; t1.receiveShadow = true;
  thumbBase.add(t1);
  bodyMeshes.push(t1);

  const tb1 = new THREE.Mesh(buildLongBoneGeo(0.024, 0.0030, 0.0042, 0.0038, { distCondyles: false }), boneMat);
  tb1.visible = false;
  thumbBase.add(tb1);
  handBones.push(tb1);

  const thumbTip = new THREE.Group();
  thumbTip.position.set(0, -0.024, 0);
  const t2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0072, 0.015, 4, 10), skinMat);
  t2.position.y = -0.011; t2.castShadow = true; t2.receiveShadow = true;
  thumbTip.add(t2);
  bodyMeshes.push(t2);

  const tb2 = new THREE.Mesh(buildLongBoneGeo(0.020, 0.0024, 0.0034, 0.0025, { distCondyles: false }), boneMat);
  tb2.visible = false;
  thumbTip.add(tb2);
  handBones.push(tb2);

  thumbBase.add(thumbTip);
  inner.add(thumbBase);

  return { wrist, palm, fingers, thumbBase, thumbTip, side: s, meshes: bodyMeshes, bones: handBones };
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

    // Head skin shares IDENTICAL Arcane/Pixar cel-ramp curve & roughness: 0.68 so neck-to-head & elbows have ZERO seam!
    const headSkinMaps = proceduralMaps('skin', { size: 128, repeat: [2, 2], strength: 0.14 });
    this.headSkinMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.0,
      normalMap: headSkinMaps.normalMap,
      normalScale: new THREE.Vector2(0.04, 0.04),
      sheen: 0.14,
      sheenRoughness: 0.85,
      sheenColor: new THREE.Color('#F6C9AA'),
      clearcoat: 0.0,
      envMapIntensity: 0.36,
    }), {
      shadowTint: '#C8765A',
      warmRim: '#F8D4B0',
      coolRim: '#84C9FF',
      rimStr: 0.24,
      rampLo: 0.14,
      rampHi: 0.44,
      blend: 0.56,
      cacheKey: 'arcane-skin-head-v3',
    });

    // Matte espresso #221008 hair (reads rich #2D160C espresso under ACES!) w/ razor golden right rim #D89A48!
    this.hairMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      roughness: 0.74,
      metalness: 0.0,
      normalMap: hNrm,
      normalScale: new THREE.Vector2(0.30, 0.30),
      sheen: 0.12,
      sheenRoughness: 0.78,
      sheenColor: new THREE.Color(TONY_PALETTE.hairRim),
      clearcoat: 0.0,
      envMapIntensity: 0.18,
      emissive: new THREE.Color('#0E0603'),
      emissiveIntensity: 0.04,
    }), {
      shadowTint: '#260E07',
      warmRim: '#EAA84E',
      coolRim: '#68B6EE',
      rimStr: 0.38,
      rimPow: 2.3,
      rampLo: 0.16,
      rampHi: 0.54,
      blend: 0.52,
      topBias: 0.65,
      cacheKey: 'arcane-hair-v4',
    });

    // Matte espresso facial hair — zero shadow cast onto eyes/cheeks!
    this.facialHairMat = new THREE.MeshPhysicalMaterial({
      color: hairCol,
      roughness: 0.86,
      metalness: 0.0,
      normalMap: hNrm,
      normalScale: new THREE.Vector2(0.14, 0.14),
      sheen: 0.08,
      sheenRoughness: 0.88,
      sheenColor: new THREE.Color('#7B4E2A'),
      clearcoat: 0.0,
      envMapIntensity: 0.18,
      emissive: new THREE.Color('#120703'),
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
      roughness: 0.66,
      metalness: 0.0,
      clearcoat: 0.0,
      emissive: new THREE.Color('#6F441C'),
      emissiveIntensity: 0.18,
    });
    this.shirtMat = new THREE.MeshPhysicalMaterial({
      color: shirtCol,
      roughness: 0.84,
      normalMap: fabNrm,
      normalScale: new THREE.Vector2(0.16, 0.16),
      sheen: 0.30,
      sheenRoughness: 0.82,
      sheenColor: new THREE.Color(shirtCol).lerp(new THREE.Color('#86A9D2'), 0.35),
      emissive: new THREE.Color(shirtCol),
      emissiveIntensity: 0.14,
    });
    this.shirtTrimMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(shirtCol).multiplyScalar(0.72),
      roughness: 0.88,
      normalMap: fabNrm,
      normalScale: new THREE.Vector2(0.20, 0.20),
      emissive: new THREE.Color(shirtCol).multiplyScalar(0.55),
      emissiveIntensity: 0.10,
    });
    this.pantsMat = new THREE.MeshPhysicalMaterial({
      color: pantsCol,
      roughness: 0.80,
      normalMap: twillNrm,
      normalScale: new THREE.Vector2(0.15, 0.15),
      sheen: 0.26,
      sheenRoughness: 0.80,
      sheenColor: new THREE.Color(pantsCol).lerp(new THREE.Color('#7490C6'), 0.35),
      emissive: new THREE.Color(pantsCol),
      emissiveIntensity: 0.22,
    });
    this.pantsTrimMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(pantsCol).multiplyScalar(0.74),
      roughness: 0.86,
      emissive: new THREE.Color(pantsCol).multiplyScalar(0.6),
      emissiveIntensity: 0.16,
    });
    this.shoeMat = new THREE.MeshPhysicalMaterial({
      color: shoeCol,
      roughness: 0.52,
      clearcoat: 0.16,
      clearcoatRoughness: 0.34,
      emissive: new THREE.Color(shoeCol),
      emissiveIntensity: 0.14,
    });
    this.soleMat = new THREE.MeshStandardMaterial({ color: TONY_PALETTE.shoeSole, roughness: 0.46 });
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
    // Shared glowing icy-white skeletal bone material matching SETS.insides()
    this.xrayBoneMat = new THREE.MeshPhysicalMaterial({
      color: '#E8F7FF',
      emissive: '#6AD8F4',
      emissiveIntensity: 0.46,
      roughness: 0.26,
      metalness: 0.04,
      clearcoat: 0.48,
    });
    this._defaultXraySkullMat = makeInternalXrayMat(cyanCol, 1.15);

    this.parts = [];
    this.bodyParts = [];
    this.bodyDecor = [];
    this.faceFeatures = [];
    this.xrayBoneGroups = [];
    this.partOrigMat = new Map();
    this._xraySkullActive = false;

    const track = (m, isBody = false, isDecor = false, isFaceFeature = false) => {
      this.parts.push(m);
      this.partOrigMat.set(m, m.material);
      if (isBody) this.bodyParts.push(m);
      if (isDecor) this.bodyDecor.push(m);
      if (isFaceFeature) this.faceFeatures.push(m);
      return m;
    };
    const add = (parent, geo, mat, { pos = [0, 0, 0], cast = true, recv = true, body = false, decor = false, faceFeat = false } = {}) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = recv;
      m.position.set(...pos);
      parent.add(m);
      return track(m, body, decor, faceFeat);
    };
    const addBone = (parent, obj) => {
      obj.visible = false;
      parent.add(obj);
      this.xrayBoneGroups.push(obj);
      return obj;
    };
    const G = (parent, pos) => { const g = new THREE.Group(); g.position.set(...pos); parent.add(g); return g; };

    this.group = new THREE.Group();
    this.group.scale.setScalar(c.scale || 1);
    this.hips = G(this.group, [0, 0.93, 0]);

    // ── Tailored Athletic Pelvis / Hips (half-width 0.165, smooth glute & hip transition!) ──
    add(
      this.hips,
      sculpt('tony-pelvis-v4', (p) => {
        let d = ellipsoid(p, [0, 0.006, -0.002], [0.164, 0.098, 0.106]);
        for (const s of [-1, 1]) {
          // Subtle glute contour (-Z) and smooth hip-to-thigh flare
          d = smin(d, ellipsoid(p, [s * 0.072, -0.022, -0.044], [0.078, 0.074, 0.074]), 0.040);
          d = smin(d, capsule(p, [s * 0.088, 0.014, 0.000], [s * 0.092, -0.098, 0.000], 0.084, 0.080), 0.044);
        }
        d = smin(d, ellipsoid(p, [0, -0.056, -0.002], [0.070, 0.052, 0.078]), 0.032);
        d = smax(d, -(p[1] + 0.114), 0.016);
        d = smax(d, p[1] - 0.086, 0.014);
        return d;
      }, [[-0.21, -0.14, -0.15], [0.21, 0.11, 0.14]], 0.0085, null, { smooth: 2 }),
      this.pantsMat,
      { body: true }
    );
    const waistBand = add(
      this.hips,
      new THREE.TorusGeometry(0.149, 0.0105, 10, 40),
      this.pantsTrimMat,
      { pos: [0, 0.044, 0.003], cast: false, decor: true }
    );
    waistBand.rotation.x = Math.PI / 2;
    waistBand.scale.set(1.06, 0.72, 1.0);

    // X-Ray Pelvis: sleek bilateral hip-joint acetabulum sockets + compact iliac crests flanking SETS.insides() cleanly
    const pelvisBoneGroup = new THREE.Group();
    pelvisBoneGroup.name = 'xray-pelvis-sockets';
    for (const s of [-1, 1]) {
      const socket = new THREE.Mesh(new THREE.TorusGeometry(0.020, 0.0052, 8, 20), this.xrayBoneMat);
      socket.position.set(s * 0.090, -0.040, 0.002);
      socket.rotation.y = s * Math.PI * 0.35;
      pelvisBoneGroup.add(socket);
    }
    addBone(this.hips, pelvisBoneGroup);

    // ── Athletic V-Taper Torso (sloped ~18° trapezius, broad chest 0.215, waist 0.155, ZERO flat-shelf shoulder pads!) ──
    this.spine = G(this.hips, [0, 0.04, 0]);
    add(
      this.spine,
      sculpt('tony-torso-v4', torsoShirtSDF, [[-0.27, -0.02, -0.15], [0.27, 0.54, 0.17]], 0.0080, null, { smooth: 2 }),
      this.shirtMat,
      { body: true }
    );
    // Strong seamless athletic neck tucked completely inside back shirt collar (zero skin dot poke-through!)
    add(
      this.spine,
      new THREE.CylinderGeometry(0.049, 0.051, 0.116, 28),
      this.skinMat,
      { pos: [0, 0.542, 0.004], body: true }
    );
    const collar = add(
      this.spine,
      new THREE.TorusGeometry(0.073, 0.0125, 12, 40),
      this.shirtTrimMat,
      { pos: [0, 0.499, 0.005], cast: false, decor: true }
    );
    collar.rotation.x = Math.PI / 2 + 0.24;
    collar.scale.set(1.04, 0.94, 0.85);

    const hem = add(
      this.spine,
      new THREE.TorusGeometry(0.146, 0.008, 8, 40),
      this.shirtTrimMat,
      { pos: [0, 0.014, 0.003], cast: false, decor: true }
    );
    hem.rotation.x = Math.PI / 2;
    hem.scale.set(1.09, 0.72, 1.0);

    // Glowing crisp cyan pulse-wave ECG chest emblem projected onto exact torso SDF surface
    this.emblemGroup = new THREE.Group();
    if (showEmblem) {
      const ecgPts2D = [
        [0.032, 0.366],
        [0.050, 0.366],
        [0.058, 0.390],
        [0.068, 0.340],
        [0.078, 0.404],
        [0.088, 0.352],
        [0.097, 0.366],
        [0.118, 0.366],
      ];
      const ecgPts3D = ecgPts2D.map(([ex, ey]) => {
        const ez = surfaceZ(torsoShirtSDF, ex, ey, 0.02, 0.20, 32);
        return new THREE.Vector3(ex, ey, ez + 0.005);
      });
      for (let i = 0; i < ecgPts3D.length - 1; i++) {
        const a = ecgPts3D[i], b = ecgPts3D[i + 1];
        const segMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.0044, 0.0044, a.distanceTo(b), 10), this.cyanEmblemMat);
        segMesh.position.copy(a).add(b).multiplyScalar(0.5);
        segMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        this.emblemGroup.add(segMesh);
        track(segMesh, false, true);
      }
      for (const pt of ecgPts3D) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.0046, 10, 8), this.cyanEmblemMat);
        cap.position.copy(pt);
        this.emblemGroup.add(cap);
        track(cap, false, true);
      }
      this.spine.add(this.emblemGroup);
    }

    // ── Head & Image-7 Faithful Stylized Hero Face (stays opaque in X-ray by default!) ──
    this.head = G(this.spine, [0, 0.562, 0]);
    const headSDF = (p) => headBaseSDF(p, face);
    const cSkinBase = new THREE.Color(skinCol);
    const cSkinWarm = cSkinBase.clone().lerp(new THREE.Color('#DE896C'), 0.36);
    const cSkinShade = cSkinBase.clone().lerp(new THREE.Color('#BD7052'), 0.42);
    const cHairRoot = cSkinBase.clone().lerp(new THREE.Color(hairCol), 0.28);

    // Light clean painterly vertex tint (warm bridge/cheeks/ears + soft nostril hollow shade, ZERO muddy orbital blobs!)
    const cNostrilDark = new THREE.Color('#4B2216');
    const headColorFn = (p) => {
      const x = p[0], y = p[1], z = p[2];
      const noseW = Math.exp(-Math.pow(x / 0.020, 2) - Math.pow((y - 0.114) / 0.032, 2)) * sstep(0.080, 0.118, z);
      const cheekW = Math.exp(-Math.pow((Math.abs(x) - 0.052) / 0.030, 2) - Math.pow((y - 0.122) / 0.028, 2)) * sstep(0.036, 0.078, z);
      const earW = sstep(0.088, 0.106, Math.abs(x)) * sstep(0.102, 0.150, y) * (1 - sstep(0.160, 0.184, y));
      const warmAmt = clamp(noseW * 0.22 + cheekW * 0.18 + earW * 0.24, 0, 0.32);
      // Subtle alar crease warmth around nostril wings (replaces stuck-on wire strokes!)
      const alar = Math.exp(-Math.pow((Math.abs(x) - 0.0175) / 0.0045, 2) - Math.pow((y - 0.104) / 0.0075, 2)) * sstep(0.095, 0.112, z);
      // Dark matte warm brown inside nostril hollows so zero specular dots gleam out
      const nosHole = Math.exp(-Math.pow((Math.abs(x) - 0.0088) / 0.0042, 2) - Math.pow((y - 0.098) / 0.0036, 2)) * sstep(0.104, 0.116, z);
      const underJaw = (1 - sstep(-0.010, 0.022, y)) * (1 - sstep(0.038, 0.074, z));
      const rootAmt = face ? sstep(0.208, 0.224, y) * sstep(-0.02, 0.08, z + 0.05) * 0.24 : 0;
      const col = cSkinBase.clone()
        .lerp(cSkinWarm, warmAmt)
        .lerp(cSkinShade, clamp(underJaw * 0.28 + alar * 0.38, 0, 0.55))
        .lerp(cHairRoot, rootAmt)
        .lerp(cNostrilDark, clamp(nosHole * 0.90, 0, 0.90));
      return [col.r, col.g, col.b];
    };
    this.headMesh = add(
      this.head,
      sculpt(`tony-head-v12-${face}-${skinCol}`, headSDF, [[-0.132, -0.076, -0.134], [0.132, 0.292, 0.138]], 0.0033, headColorFn, { smooth: 2 }),
      this.headSkinMat,
      { cast: true, recv: true }
    );

    // X-Ray Cervical Vertebrae (C1-C3 inside upper neck, cleanly bridging above SETS.insides() spine top y=0.55!)
    const neckBones = new THREE.Group();
    neckBones.name = 'xray-cervical';
    for (let i = 0; i < 3; i++) {
      const cy = 0.004 + i * 0.020;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.0165, 0.012, 14), this.xrayBoneMat);
      disc.position.set(0, cy, -0.012);
      neckBones.add(disc);
      const spinous = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.009, 0.016), this.xrayBoneMat);
      spinous.position.set(0, cy - 0.002, -0.028);
      neckBones.add(spinous);
    }
    addBone(this.head, neckBones);

    // Optional Internal X-Ray Skull (visible ONLY via setXraySkull(true)!)
    this.xraySkullGroup = new THREE.Group();
    this.xraySkullGroup.visible = false;
    const craniumBone = new THREE.Mesh(
      sculpt('tony-xray-cranium-v2', (p) => {
        let d = ellipsoid(p, [0, 0.174, -0.010], [0.078, 0.088, 0.090]);
        d = smin(d, ellipsoid(p, [0, 0.096, 0.036], [0.044, 0.036, 0.040]), 0.022);
        for (const s of [-1, 1]) {
          // Cheekbones (zygomatic arch)
          d = smin(d, capsule(p, [s * 0.042, 0.122, 0.056], [s * 0.068, 0.126, 0.008], 0.012, 0.011), 0.012);
          // Orbital sockets
          d = ssub(d, sphere(p, [s * 0.034, 0.146, 0.074], 0.021), 0.007);
        }
        // Pear-shaped nasal cavity
        d = ssub(d, ellipsoid(p, [0, 0.114, 0.078], [0.011, 0.016, 0.016]), 0.005);
        return d;
      }, [[-0.10, 0.04, -0.11], [0.10, 0.27, 0.10]], 0.0070, null, { smooth: 2 }),
      this.xrayBoneMat
    );
    const mandibleBone = new THREE.Mesh(
      sculpt('tony-xray-mandible-v2', (p) => {
        let d = rbox(p, [0, 0.028, 0.044], [0.025, 0.013, 0.020], 0.009);
        for (const s of [-1, 1]) {
          d = smin(d, capsule(p, [s * 0.054, 0.068, 0.004], [s * 0.025, 0.028, 0.046], 0.009, 0.011), 0.012);
          d = smin(d, capsule(p, [s * 0.054, 0.068, 0.004], [s * 0.056, 0.108, -0.004], 0.009, 0.008), 0.010);
        }
        return d;
      }, [[-0.08, 0.00, -0.04], [0.08, 0.13, 0.08]], 0.0070, null, { smooth: 2 }),
      this.xrayBoneMat
    );
    this.xraySkullGroup.add(craniumBone, mandibleBone);
    this.head.add(this.xraySkullGroup);

    if (face) {
      // Crisp Icy Sky-Blue Horizontal Almond Eyes (spaced cleanly ~1 eye-width apart at ±0.040, bright clean sclera!)
      const eyeTex = buildEyeTextures(c.iris);
      const eyeMat = new THREE.MeshPhysicalMaterial({
        map: eyeTex.map,
        emissiveMap: eyeTex.emissiveMap,
        emissive: new THREE.Color('#FFFFFF'),
        emissiveIntensity: 0.10,
        roughness: 0.05,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
      });
      const lidMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
        color: skinCol,
        roughness: 0.68,
        metalness: 0.0,
        sheen: 0.14,
        sheenRoughness: 0.85,
        sheenColor: new THREE.Color('#F6C9AA'),
        clearcoat: 0.0,
        envMapIntensity: 0.36,
      }), {
        shadowTint: '#C8765A',
        warmRim: '#F8D4B0',
        coolRim: '#84C9FF',
        rimStr: 0.18,
        rampLo: 0.14,
        rampHi: 0.44,
        blend: 0.50,
        cacheKey: 'arcane-lid-v3',
      });
      const lashMat = new THREE.MeshStandardMaterial({ color: '#160D0B', roughness: 0.80 });
      const creaseMat = new THREE.MeshStandardMaterial({ color: '#9D5D48', roughness: 0.82 });
      const caruncleMat = new THREE.MeshStandardMaterial({ color: '#C2746A', roughness: 0.65 });

      this.eyes = [];
      this.lids = [];
      this.lowerLids = [];
      this.blinkLids = [];
      for (const s of [-1, 1]) {
        const eyeX = s * 0.039, eyeY = 0.149;
        const surfZ = surfaceZ(headSDF, eyeX, eyeY, 0.05, 0.14, 34);
        const eyeR = 0.0275;
        const eyeZ = surfZ - 0.0226;
        const eyeSocket = new THREE.Group();
        eyeSocket.position.set(eyeX, eyeY, eyeZ);
        eyeSocket.rotation.y = s * 0.10;
        this.head.add(eyeSocket);

        const e = new THREE.Group();
        eyeSocket.add(e);
        this.eyes.push(e);

        const ball = new THREE.Mesh(new THREE.SphereGeometry(eyeR, 32, 24), eyeMat);
        ball.rotation.y = -Math.PI / 2;
        ball.castShadow = false; ball.receiveShadow = false;
        e.add(ball); track(ball, false, false, true);

        const lidPivot = new THREE.Group();
        eyeSocket.add(lidPivot);
        const lidOpts = { R: 0.0282, hw: 0.0216, openY: 0.0068, lowY: -0.0064, thick: 0.0014 };
        const upLid = new THREE.Mesh(buildAlmondLidGeo(s, true, lidOpts), lidMat);
        upLid.castShadow = false; upLid.receiveShadow = false;
        lidPivot.add(upLid); track(upLid, false, false, true);

        const upLash = new THREE.Mesh(buildLashRibbonGeo(s, true, { R: 0.0286, hw: 0.0216, openY: 0.0068, lowY: -0.0064 }), lashMat);
        upLash.castShadow = false; upLash.receiveShadow = false;
        lidPivot.add(upLash); track(upLash, false, false, true);
        this.lids.push(lidPivot);

        // Crisp subtle upper eyelid crease fold cleanly visible above upper lash line (Image 7 exact!)
        const crease = new THREE.Mesh(buildLidCreaseGeo(s, { R: 0.0289, hw: 0.0216, openY: 0.0072 }), creaseMat);
        crease.castShadow = false; crease.receiveShadow = false;
        eyeSocket.add(crease); track(crease, false, false, true);

        const blinkShell = new THREE.Mesh(
          new THREE.SphereGeometry(0.0280, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
          lidMat
        );
        blinkShell.rotation.x = -Math.PI * 0.45;
        blinkShell.castShadow = false; blinkShell.receiveShadow = false;
        blinkShell.visible = false;
        eyeSocket.add(blinkShell); track(blinkShell, false, false, true);
        this.blinkLids.push(blinkShell);

        const lowLidPivot = new THREE.Group();
        eyeSocket.add(lowLidPivot);
        const lowLid = new THREE.Mesh(buildAlmondLidGeo(s, false, lidOpts), lidMat);
        lowLid.castShadow = false; lowLid.receiveShadow = false;
        lowLidPivot.add(lowLid); track(lowLid, false, false, true);

        const lowLash = new THREE.Mesh(buildLashRibbonGeo(s, false, { R: 0.0284, hw: 0.0216, openY: 0.0068, lowY: -0.0064 }), lashMat);
        lowLash.castShadow = false; lowLash.receiveShadow = false;
        lowLidPivot.add(lowLash); track(lowLash, false, false, true);
        this.lowerLids.push(lowLidPivot);

        const caruncle = new THREE.Mesh(new THREE.SphereGeometry(0.0019, 10, 8), caruncleMat);
        caruncle.scale.set(1.2, 0.85, 0.7);
        caruncle.position.set(-s * 0.0204, -0.0015, 0.0195);
        caruncle.castShadow = false;
        eyeSocket.add(caruncle); track(caruncle, false, false, true);
      }

      // Bold Matte Espresso Brows set confidently close above upper eyelids (Image 7 exact!)
      this.brows = [];
      for (const s of [-1, 1]) {
        const bg = new THREE.Group();
        const browGeo = sdfFlushSlab(
          headSDF, 20, 4,
          (u, v) => {
            const thInner = s * 0.086;
            const thOuter = s * 0.655;
            const theta = lerp(thInner, thOuter, u);
            const archBoost = s > 0 ? 0.0024 : 0.0;
            const yMid = u < 0.72
              ? lerp(0.1618, 0.1732 + archBoost, u / 0.72)
              : lerp(0.1732 + archBoost, 0.1674 + archBoost * 0.4, (u - 0.72) / 0.28);
            const halfH = u < 0.70
              ? lerp(0.0076, 0.0059, u / 0.70)
              : lerp(0.0059, 0.0018, Math.pow((u - 0.70) / 0.30, 0.85));
            return [theta, yMid + (v - 0.5) * 2 * halfH];
          },
          (u, v) => {
            const edgeV = Math.sin(v * Math.PI);
            const edgeU = sstep(0.0, 0.07, u) * (1 - sstep(0.88, 1.0, u));
            return 0.0005 + 0.0023 * Math.pow(edgeV, 0.55) * edgeU;
          },
          { zCenter: 0.012, bury: 0.0014 }
        );
        const bm = new THREE.Mesh(browGeo, this.facialHairMat);
        bm.castShadow = false; bm.receiveShadow = false;
        bg.add(bm); track(bm, false, false, true);
        this.head.add(bg);
        this.brows.push({ group: bg, side: s, baseY: 0, baseX: 0, pivotY: 0.168, pivotX: s * 0.036 });
      }

      // ── Rich Dark Espresso Hair Crown w/ Crisp Golden Outer Right Rim (Image 7 exact!) ──
      const cBase = new THREE.Color(hairCol);
      const cHi = new THREE.Color(hairHiCol);
      const cRim = new THREE.Color(TONY_PALETTE.hairRim);
      const hairColorFn = (p) => {
        if (!showHighlights) return [cBase.r, cBase.g, cBase.b];
        const x = p[0], y = p[1], z = p[2];
        const ridgeWave = Math.pow(Math.abs(Math.sin(x * 78 + y * 24 + z * 34)), 4.0) * sstep(0.228, 0.285, y);
        const rightEdgeRim = sstep(0.074, 0.110, x) * sstep(0.175, 0.278, y) * (1 - sstep(0.025, 0.080, z));
        const topEdge = sstep(0.282, 0.304, y) * sstep(-0.02, 0.07, x + 0.02);
        const tHi = clamp(ridgeWave * 0.26, 0, 0.30);
        const tRim = clamp(rightEdgeRim * 0.78 + topEdge * 0.24, 0, 0.85);
        const col = cBase.clone().lerp(cHi, tHi).lerp(cRim, tRim);
        return [col.r, col.g, col.b];
      };
      const lockColClean = (x, y, z, ridgeTag) => {
        if (!showHighlights) return [cBase.r, cBase.g, cBase.b];
        const bevel = Math.pow(ridgeTag, 2.2);
        const rightEdgeRim = sstep(0.068, 0.106, x) * sstep(0.18, 0.28, y) * (1 - sstep(0.025, 0.082, z));
        const tHi = clamp(bevel * (0.22 + 0.16 * sstep(0.24, 0.295, y)), 0, 0.34);
        const tRim = clamp(rightEdgeRim * 0.72 + bevel * rightEdgeRim * 0.28, 0, 0.85);
        const col = cBase.clone().lerp(cHi, tHi).lerp(cRim, tRim);
        return [col.r, col.g, col.b];
      };

      const hairSDF = (p) => {
        const x = p[0], y = p[1], z = p[2];
        let d = ellipsoid(p, [0, 0.186, -0.015], [0.108, 0.114, 0.118]);
        // Lush smooth asymmetric pompadour sweep rising right-temple -> up-left crest (zero brick flat-top!)
        d = smin(d, ellipsoid(p, [-0.016, 0.262, 0.010], [0.094, 0.044, 0.080]), 0.028);
        d = smin(d, ellipsoid(p, [0.042, 0.256, 0.004], [0.072, 0.040, 0.072]), 0.026);
        d = smin(d, ellipsoid(p, [-0.066, 0.240, 0.010], [0.044, 0.038, 0.062]), 0.024);
        // Full side temple hair wrapping solidly down into sideburns (zero detached side gap!)
        for (const s of [-1, 1]) {
          d = smin(d, ellipsoid(p, [s * 0.092, 0.178, 0.012], [0.022, 0.052, 0.040]), 0.018);
        }
        // Flowing sculpted wave channels
        const flow = (x * 68 - y * 24 + z * 32) + Math.sin(z * 22) * 1.1;
        d -= 0.0056 * (1 - Math.abs(Math.sin(flow * 0.56))) * sstep(0.19, 0.235, y) * sstep(-0.08, 0.08, z + 0.04);
        d += 0.0014 * noise3(x * 34, y * 22, z * 30);

        // Smooth slightly-rounded-square masculine hairline (zero harsh stairstep!)
        const ax = Math.abs(x);
        const frontMask = sstep(0.012, 0.058, z);
        const templeDrop = sstep(0.062, 0.080, ax) * 0.050 + sstep(0.080, 0.098, ax) * 0.044;
        const backNapeY = 0.078 + 0.136 * sstep(-0.064, 0.056, z);
        const frontLineY = 0.214 - templeDrop * frontMask;
        const hairlineY = lerp(backNapeY, frontLineY, frontMask);
        d = smax(d, -(y - hairlineY), 0.0085);

        for (const s of [-1, 1]) {
          d = ssub(d, ellipsoid(p, [s * 0.106, 0.134, -0.010], [0.022, 0.040, 0.027]), 0.0075);
        }
        return d;
      };
      add(
        this.head,
        sculpt(`tony-hair-crown-v9-${hairCol}-${hairHiCol}-${showHighlights}`, hairSDF, [[-0.136, 0.058, -0.146], [0.136, 0.324, 0.138]], 0.0038, hairColorFn, { smooth: 2 }),
        this.hairMat,
        { cast: true, recv: true, faceFeat: true }
      );

      // 9 lush overlapping swept wave ridges flowing up-and-right-to-left (smooth 10-pt bevel, zero moire!)
      const lockSpecs = [
        { pts: [[0.068, 0.228, 0.062], [0.024, 0.280, 0.076], [-0.038, 0.292, 0.056], [-0.082, 0.260, 0.022]], w: 0.025, h: 0.018 },
        { pts: [[0.042, 0.222, 0.080], [-0.004, 0.272, 0.086], [-0.060, 0.276, 0.058], [-0.092, 0.240, 0.020]], w: 0.024, h: 0.017 },
        { pts: [[0.082, 0.214, 0.044], [0.064, 0.270, 0.054], [0.008, 0.300, 0.034], [-0.048, 0.294, 0.002]], w: 0.023, h: 0.017 },
        { pts: [[-0.076, 0.226, 0.058], [-0.068, 0.280, 0.018], [-0.044, 0.296, -0.032], [-0.036, 0.246, -0.092]], w: 0.024, h: 0.017 },
        { pts: [[-0.034, 0.232, 0.072], [-0.016, 0.294, 0.028], [0.010, 0.300, -0.024], [0.014, 0.252, -0.088]], w: 0.026, h: 0.018 },
        { pts: [[0.018, 0.228, 0.072], [0.042, 0.288, 0.028], [0.058, 0.290, -0.026], [0.054, 0.242, -0.090]], w: 0.024, h: 0.017 },
        { pts: [[0.072, 0.212, 0.048], [0.094, 0.260, 0.008], [0.096, 0.246, -0.048], [0.082, 0.194, -0.094]], w: 0.020, h: 0.014 },
        { pts: [[-0.092, 0.208, 0.040], [-0.104, 0.244, -0.002], [-0.098, 0.222, -0.062]], w: 0.019, h: 0.013 },
        { pts: [[0.094, 0.188, 0.032], [0.106, 0.228, 0.012], [0.094, 0.266, -0.018]], w: 0.017, h: 0.013 },
      ];
      for (const ls of lockSpecs) {
        const lg = sculptedHairLock(
          ls.pts,
          (u) => ls.w * (0.46 + 0.64 * Math.sin(u * Math.PI)),
          (u) => ls.h * (0.42 + 0.70 * Math.sin(u * Math.PI)),
          28,
          lockColClean
        );
        add(this.head, lg, this.hairMat, { cast: false, recv: true, faceFeat: true });
      }

      // Flush tapered sideburns fused seamlessly into temple hair down to mid-ear (castShadow = false!)
      for (const s of [-1, 1]) {
        const sbGeo = sdfFlushSlab(
          headSDF, 14, 4,
          (u, v) => {
            const theta = s * lerp(1.02, 1.24, u);
            const yMid = lerp(0.216, 0.122, u);
            const halfW = lerp(0.220, 0.038, Math.pow(u, 0.90));
            return [theta + s * (v - 0.5) * 2 * halfW, yMid];
          },
          (u, v) => 0.0004 + 0.0018 * Math.sin(v * Math.PI) * (1 - u * 0.45),
          { zCenter: -0.004, bury: 0.0016 }
        );
        add(this.head, sbGeo, this.facialHairMat, { cast: false, recv: true, faceFeat: true });
      }

      // Single crisp gracefully curved forehead lock arching down left-of-center (-X), rooted deeply inside front wave!
      const strandPts = [
        [-0.022, 0.232],
        [-0.029, 0.216],
        [-0.036, 0.198],
        [-0.036, 0.182],
      ].map(([sx, sy], i) => {
        const sz = surfaceZ(headSDF, sx, sy, 0.04, 0.15, 32);
        return [sx, sy, sz + (i === 0 ? 0.0065 : i === 1 ? 0.0032 : 0.0018)];
      });
      const strandGeo = sculptedHairLock(
        strandPts,
        (u) => lerp(0.0056, 0.0008, Math.pow(u, 1.15)),
        (u) => lerp(0.0038, 0.0009, Math.pow(u, 1.15)),
        20,
        () => [cBase.r * 0.88, cBase.g * 0.88, cBase.b * 0.88]
      );
      add(this.head, strandGeo, this.hairMat, { cast: false, recv: false, faceFeat: true });

      // ── Signature Rich Espresso Chevron Mustache (Image 7 exact: tight above lip, blunt downward wings!) ──
      if (showFacialHair) {
        const mustGeo = sdfFlushSlab(
          headSDF, 28, 6,
          (u, v) => {
            const xNorm = lerp(-1, 1, u);
            const ax = Math.abs(xNorm);
            const theta = xNorm * 0.55;
            const yTop = 0.0908 - 0.0285 * Math.pow(ax, 1.75);
            const yBot = 0.0706 - 0.0205 * Math.pow(ax, 1.88);
            return [theta, lerp(yBot, yTop, v)];
          },
          (u, v) => {
            const xNorm = lerp(-1, 1, u);
            const endTaper = sstep(0.0, 0.10, 1 - Math.abs(xNorm));
            const vBevel = Math.pow(Math.sin(v * Math.PI), 0.44);
            return 0.0004 + 0.0024 * vBevel * (0.50 + 0.50 * endTaper);
          },
          { zCenter: 0.012, bury: 0.0014 }
        );
        add(this.head, mustGeo, this.facialHairMat, { cast: false, recv: true, faceFeat: true });
      }

      // ── Articulated Jaw + Anchor Goatee + Razor-Crisp Jaw-Edge Strap w/ Upward Corner Tab (Image 7!) ──
      this.jawGroup = new THREE.Group();
      this.head.add(this.jawGroup);

      if (showFacialHair) {
        // 1. Flat-top soul patch -> broader hourglass stem ending cleanly inside chin shield (zero vertical Z-fight!)
        const stemGeo = sdfFlushSlab(
          headSDF, 18, 5,
          (u, v) => {
            const y = lerp(0.0568, 0.022, u);
            const halfTh = u < 0.30
              ? lerp(0.195, 0.125, u / 0.30)
              : u < 0.62
                ? lerp(0.125, 0.145, (u - 0.30) / 0.32)
                : lerp(0.145, 0.320, (u - 0.62) / 0.38);
            return [lerp(-halfTh, halfTh, v), y];
          },
          (u, v) => 0.0004 + 0.0020 * Math.pow(Math.sin(v * Math.PI), 0.46),
          { zCenter: 0.012, bury: 0.0016 }
        );
        add(this.jawGroup, stemGeo, this.facialHairMat, { cast: false, recv: true, faceFeat: true });

        // 2. Bold square-rounded chin shield wrapping COMPLETELY down over bottom edge of chin (+0.0003 proud!)
        const chinGeo = sdfFlushSlab(
          headSDF, 22, 6,
          (u, v) => {
            const xNorm = lerp(-1, 1, u);
            const theta = xNorm * 0.42;
            const yTop = 0.0325 - 0.0055 * Math.pow(Math.abs(xNorm), 2.3);
            const yBot = 0.0010 + 0.0026 * Math.pow(Math.abs(xNorm), 2.2);
            return [theta, lerp(yBot, yTop, v)];
          },
          (u, v) => {
            const xNorm = lerp(-1, 1, u);
            const uTap = sstep(0.0, 0.10, 1 - Math.abs(xNorm));
            return 0.0006 + 0.0022 * Math.pow(Math.sin(v * Math.PI), 0.42) * (0.62 + 0.38 * uTap);
          },
          { zCenter: 0.010, bury: 0.0018 }
        );
        add(this.jawGroup, chinGeo, this.facialHairMat, { cast: false, recv: true, faceFeat: true });

        // 3. Razor-crisp thin jaw-edge strap flaring sharply into upward-pointed jaw-corner tab!
        for (const s of [-1, 1]) {
          const strapGeo = sdfFlushSlab(
            headSDF, 22, 4,
            (u, v) => {
              const theta = s * lerp(0.34, 0.94, u);
              const yMid = lerp(0.0092, 0.0500, Math.pow(u, 1.00));
              const halfH = u < 0.72
                ? lerp(0.0052, 0.0042, u / 0.72)
                : u < 0.90
                  ? lerp(0.0042, 0.0128, (u - 0.72) / 0.18)
                  : lerp(0.0128, 0.0032, (u - 0.90) / 0.10);
              return [theta, yMid + (v - 0.5) * 2 * halfH];
            },
            (u, v) => 0.0005 + 0.0018 * Math.pow(Math.sin(v * Math.PI), 0.48),
            { zCenter: 0.008, bury: 0.0016 }
          );
          add(this.jawGroup, strapGeo, this.facialHairMat, { cast: false, recv: true, faceFeat: true });
        }
      }

      // ── Contoured Warm Natural Lips (#A7634E / #C47C66) Slightly Parted w/ Clean Top Tooth Edge (ZERO black Z-fight!) ──
      const mouthCenterY = 0.0660;
      const mouthZ = surfaceZ(headSDF, 0, mouthCenterY, 0.04, 0.15, 32);
      this.mouthGroup = new THREE.Group();
      this.mouthGroup.position.set(0, mouthCenterY, mouthZ + 0.0006);
      this.head.add(this.mouthGroup);

      const cavityMat = new THREE.MeshBasicMaterial({ color: TONY_PALETTE.mouthDark });
      const teethMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.teeth, roughness: 0.28, clearcoat: 0.16, emissive: '#EBE7DF', emissiveIntensity: 0.14 });
      const lowTeethMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.teethLow, roughness: 0.36, clearcoat: 0.08 });
      const tongueMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.tongue, roughness: 0.54, clearcoat: 0.0, emissive: '#5C1C26', emissiveIntensity: 0.08 });
      const lipUpMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.lipUpper, roughness: 0.66, sheen: 0.14, sheenRoughness: 0.80, sheenColor: '#E9B4A0', clearcoat: 0.04, envMapIntensity: 0.24 });
      const lipLoMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.lipLower, roughness: 0.52, sheen: 0.18, sheenRoughness: 0.70, sheenColor: '#F8D4C4', clearcoat: 0.20, clearcoatRoughness: 0.36, envMapIntensity: 0.34 });
      const lipSeamMat = new THREE.MeshBasicMaterial({ color: '#582820' });

      this.mouthCavity = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), cavityMat);
      this.mouthCavity.scale.set(0.017, 0.001, 1);
      this.mouthCavity.position.set(0, -0.0006, 0.0000);
      this.mouthGroup.add(this.mouthCavity); track(this.mouthCavity, false, false, true);

      // Clean full-width upper & lower tooth strips safely in FRONT of cavity (zero black side dots!)
      this.upperTeeth = new THREE.Mesh(new THREE.BoxGeometry(0.031, 0.0038, 0.0018), teethMat);
      this.upperTeeth.position.set(0, 0.0007, 0.0010);
      this.mouthGroup.add(this.upperTeeth); track(this.upperTeeth, false, false, true);

      this.lowerTeeth = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.0028, 0.0016), lowTeethMat);
      this.lowerTeeth.position.set(0, -0.0028, 0.0008);
      this.mouthGroup.add(this.lowerTeeth); track(this.lowerTeeth, false, false, true);

      this.tongue = new THREE.Mesh(new THREE.SphereGeometry(0.0086, 16, 12), tongueMat);
      this.tongue.scale.set(1.08, 0.36, 0.42);
      this.tongue.position.set(0, -0.0034, 0.0004);
      this.mouthGroup.add(this.tongue); track(this.tongue, false, false, true);

      const baseLipPts = [
        [-0.0245, 0.0, -0.0060],
        [-0.0125, 0.0, -0.0006],
        [0.000, 0.0, 0.0012],
        [0.0125, 0.0, -0.0006],
        [0.0245, 0.0, -0.0060],
      ];
      this.upperLip = new THREE.Mesh(
        taperedTube(baseLipPts, (u) => {
          const bow = Math.sin(u * Math.PI);
          return [0.0011 + 0.0016 * bow, 0.0009 + 0.0010 * bow];
        }, 18, 8),
        lipUpMat
      );
      this.upperLip.position.set(0, 0.0016, 0.0010);
      this.upperLip.castShadow = false;
      this.mouthGroup.add(this.upperLip); track(this.upperLip, false, false, true);

      this.lowerLip = new THREE.Mesh(
        taperedTube(baseLipPts, (u) => {
          const bow = Math.sin(u * Math.PI);
          return [0.0013 + 0.0022 * bow, 0.0011 + 0.0013 * bow];
        }, 18, 8),
        lipLoMat
      );
      this.lowerLip.position.set(0, -0.0019, 0.0010);
      this.lowerLip.castShadow = false;
      this.mouthGroup.add(this.lowerLip); track(this.lowerLip, false, false, true);

      this.lipSeam = new THREE.Mesh(
        taperedTube(baseLipPts, (u) => [0.00046 + 0.00028 * Math.sin(u * Math.PI), 0.00040], 14, 6),
        lipSeamMat
      );
      this.lipSeam.position.set(0, -0.0002, 0.0019);
      this.mouthGroup.add(this.lipSeam); track(this.lipSeam, false, false, true);
    }

    // ── Seamless Anatomical Arms, Sculpted Deltoid Sleeves, Hero Hands & Full X-Ray Arm Bones ──
    this.arm = {};
    this.hands = {};
    for (const s of [-1, 1]) {
      const k = s < 0 ? 'L' : 'R';
      const sh = G(this.spine, [s * 0.215, 0.430, -0.004]);

      // Sculpted upper arm tucked cleanly inside deltoid sleeve, tapering seamlessly to elbow!
      add(
        sh,
        sculpt(`tony-uarm-v5-${s}`, (p) => {
          let d = capsule(p, [0, 0.010, 0], [0, -0.272, 0], 0.044, 0.036);
          // Subtle anterior bicep peak
          d = smin(d, ellipsoid(p, [0, -0.165, 0.015], [0.038, 0.068, 0.033]), 0.028);
          // Subtle posterior tricep sweep
          d = smin(d, ellipsoid(p, [0, -0.135, -0.014], [0.038, 0.064, 0.032]), 0.028);
          return d;
        }, [[-0.068, -0.325, -0.068], [0.068, 0.068, 0.068]], 0.0062, null, { smooth: 2 }),
        this.skinMat,
        { body: true }
      );

      // Sculpted crew-neck tee sleeve fully wrapping deltoid/bicep (NO skin poke-through, NO floating black cuff, hidden in X-Ray!)
      add(
        sh,
        sculpt(`tony-sleeve-v5-${s}`, (p) => {
          let d = ellipsoid(p, [s * -0.004, -0.012, 0.000], [0.060, 0.068, 0.060]);
          d = smin(d, capsule(p, [0, -0.008, 0.000], [0, -0.144, 0], 0.059, 0.053), 0.026);
          // Subtle integrated rounded cuff ridge built directly into sleeve SDF!
          d = smin(d, torus(p, [0, -0.142, 0], 0.048, 0.0085), 0.008);
          d = smax(d, -(p[1] + 0.151), 0.007);
          return d;
        }, [[-0.092, -0.172, -0.088], [0.092, 0.078, 0.088]], 0.0060, null, { smooth: 2 }),
        this.shirtMat,
        { body: true, decor: true }
      );

      // X-Ray Humerus + rounded humeral head & epicondyles (scapulae come cleanly from SETS.insides()!)
      const humerus = buildXrayLongBone(0.268, 0.0095, 0.018, 0.016, this.xrayBoneMat, {
        proxBall: [s * -0.010, 0.004, 0],
        distCondyles: true,
        key: 'bone-humerus-v1',
      });
      const uarmBones = new THREE.Group();
      uarmBones.name = `xray-humerus-${k}`;
      uarmBones.add(humerus);
      addBone(sh, uarmBones);

      const el = G(sh, [0, -0.272, 0]);
      // Seamless spherical elbow joint cap under EXACT same skinMat curve (ZERO horizontal seam!)
      add(el, new THREE.SphereGeometry(0.0365, 20, 16), this.skinMat, { pos: [0, 0, 0], body: true });

      // Sculpted athletic forearm with brachioradialis taper -> oval sculpted wrist
      add(
        el,
        sculpt(`tony-forearm-v4-${s}`, (p) => {
          let d = capsule(p, [0, 0.008, 0], [0, -0.232, 0.003], 0.0365, 0.0225);
          // Subtle lateral brachioradialis bulge on upper forearm
          d = smin(d, ellipsoid(p, [s * 0.006, -0.062, 0.002], [0.0395, 0.064, 0.035]), 0.028);
          return d;
        }, [[-0.060, -0.268, -0.055], [0.060, 0.050, 0.055]], 0.0058, null, { smooth: 2 }),
        this.skinMat,
        { body: true }
      );

      // X-Ray Elbow hinge + Paired Radius & Ulna bowing visibly apart in forearm!
      const foreBones = new THREE.Group();
      const troch = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.032, 12), this.xrayBoneMat);
      troch.rotation.z = Math.PI / 2;
      foreBones.add(troch);
      const olec = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), this.xrayBoneMat);
      olec.position.set(0, 0.004, -0.012);
      foreBones.add(olec);

      const radiusBone = buildXrayLongBone(0.226, 0.0056, 0.0085, 0.0092, this.xrayBoneMat, {
        bowX: s * 0.0055,
        distCondyles: false,
        key: `bone-radius-${s}`,
      });
      radiusBone.position.set(s * 0.009, -0.004, 0.002);
      const ulnaBone = buildXrayLongBone(0.228, 0.0054, 0.0092, 0.0072, this.xrayBoneMat, {
        bowX: s * -0.0050,
        distCondyles: false,
        key: `bone-ulna-${s}`,
      });
      ulnaBone.position.set(s * -0.009, -0.004, -0.001);
      foreBones.add(radiusBone, ulnaBone);
      addBone(el, foreBones);

      const handObj = buildArticulatedHand(s, this.skinMat, this.xrayBoneMat);
      handObj.wrist.position.set(0, -0.230, 0.003);
      el.add(handObj.wrist);
      for (const hm of handObj.meshes) track(hm, true, false);
      for (const hb of handObj.bones) {
        hb.visible = false;
        this.xrayBoneGroups.push(hb);
      }
      setHandPose(handObj, 'relax');
      this.hands[k] = handObj;
      this.arm[k] = { sh, el, hand: handObj };
    }

    // ── Athletic Tapered Legs (quad/hamstring thigh, sculpted calf flare, trim ankle) + Full X-Ray Leg Bones ──
    this.leg = {};
    for (const s of [-1, 1]) {
      const k = s < 0 ? 'L' : 'R';
      const hip = G(this.hips, [s * 0.090, -0.042, 0.000]);

      // Sculpted thigh: muscular quad front (+Z), outer vastus curve (±X), hamstring sweep (-Z) -> knee!
      add(
        hip,
        sculpt(`tony-thigh-v4-${s}`, (p) => {
          let d = capsule(p, [0, 0.036, 0], [0, -0.422, 0.004], 0.084, 0.056);
          // Anterior quadriceps arc
          d = smin(d, ellipsoid(p, [0, -0.175, 0.022], [0.072, 0.145, 0.068]), 0.046);
          // Outer vastus lateralis sweep
          d = smin(d, ellipsoid(p, [s * 0.022, -0.195, -0.002], [0.066, 0.135, 0.068]), 0.046);
          // Posterior hamstring fullness
          d = smin(d, ellipsoid(p, [0, -0.165, -0.024], [0.068, 0.130, 0.064]), 0.044);
          return d;
        }, [[-0.115, -0.49, -0.115], [0.115, 0.125, 0.115]], 0.0076, null, { smooth: 2 }),
        this.pantsMat,
        { body: true }
      );

      // X-Ray Femur: femoral head ball + angled neck + greater trochanter + bowed shaft + distal condyles!
      const femurGroup = new THREE.Group();
      const femHead = new THREE.Mesh(new THREE.SphereGeometry(0.020, 14, 10), this.xrayBoneMat);
      femHead.position.set(s * -0.024, 0.024, 0);
      const femNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.011, 0.046, 10), this.xrayBoneMat);
      femNeck.position.set(s * -0.006, 0.006, 0);
      femNeck.rotation.z = s * 0.78;
      const trochMaj = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 8), this.xrayBoneMat);
      trochMaj.position.set(s * 0.018, 0.002, -0.004);
      const femShaft = buildXrayLongBone(0.412, 0.0135, 0.017, 0.022, this.xrayBoneMat, {
        bowZ: 0.008,
        bowX: s * -0.004,
        distCondyles: true,
        key: `bone-femur-${s}`,
      });
      femShaft.position.set(s * 0.012, -0.008, 0.002);
      femShaft.rotation.z = s * -0.028;
      femurGroup.add(femHead, femNeck, trochMaj, femShaft);
      addBone(hip, femurGroup);

      const kn = G(hip, [0, -0.422, 0.004]);
      // Seamless knee joint cap matching thigh bottom & shin top cleanly
      add(kn, new THREE.SphereGeometry(0.056, 20, 16), this.pantsMat, { pos: [0, 0, 0.002], body: true });

      // Sculpted athletic shin with gastrocnemius calf flare tapering down to trim ankle (0.040!)
      add(
        kn,
        sculpt(`tony-shin-v4-${s}`, (p) => {
          let d = capsule(p, [0, 0.024, 0], [0, -0.352, -0.004], 0.056, 0.040);
          // Athletic gastrocnemius calf muscle peak biased rearward (-Z) & slightly high
          d = smin(d, ellipsoid(p, [s * 0.004, -0.118, -0.018], [0.058, 0.098, 0.060]), 0.040);
          return smax(d, -(p[1] + 0.365), 0.010);
        }, [[-0.092, -0.39, -0.098], [0.092, 0.095, 0.090]], 0.0068, null, { smooth: 2 }),
        this.pantsMat,
        { body: true }
      );
      const pCuff = add(
        kn,
        new THREE.TorusGeometry(0.042, 0.0068, 8, 28),
        this.pantsTrimMat,
        { pos: [0, -0.352, -0.004], cast: false, decor: true }
      );
      pCuff.rotation.x = Math.PI / 2;

      // X-Ray Knee Patella + Paired Tibia & Fibula + Ankle Talus & Foot Tarsals/Metatarsals!
      const shinBones = new THREE.Group();
      const patella = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 10), this.xrayBoneMat);
      patella.scale.set(1.05, 0.92, 0.56);
      patella.position.set(0, 0.006, 0.036);
      shinBones.add(patella);

      const tibia = buildXrayLongBone(0.376, 0.0115, 0.020, 0.0155, this.xrayBoneMat, {
        proxCondyles: true,
        distCondyles: false,
        key: `bone-tibia-${s}`,
      });
      tibia.position.set(s * -0.006, -0.012, 0.002);
      const fibula = buildXrayLongBone(0.362, 0.0056, 0.0095, 0.0095, this.xrayBoneMat, {
        bowX: s * 0.004,
        distCondyles: false,
        key: `bone-fibula-${s}`,
      });
      fibula.position.set(s * 0.020, -0.026, -0.006);
      shinBones.add(tibia, fibula);

      // Foot ankle talus, heel calcaneus & 5 metatarsal rays inside sneaker footprint
      const talus = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 8), this.xrayBoneMat);
      talus.scale.set(1.0, 0.78, 1.35);
      talus.position.set(0, -0.398, 0.002);
      const calcaneus = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.022, 0.044), this.xrayBoneMat);
      calcaneus.position.set(0, -0.418, -0.016);
      shinBones.add(talus, calcaneus);
      for (let ti = -2; ti <= 2; ti++) {
        const mLen = 0.095 - Math.abs(ti) * 0.008;
        const mt = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0040, mLen, 8), this.xrayBoneMat);
        mt.rotation.x = Math.PI / 2 - 0.14;
        mt.position.set(ti * 0.014, -0.422, 0.056);
        shinBones.add(mt);
        const ph = new THREE.Mesh(new THREE.SphereGeometry(0.0042, 8, 6), this.xrayBoneMat);
        ph.position.set(ti * 0.0145, -0.428, 0.056 + mLen * 0.54);
        shinBones.add(ph);
      }
      addBone(kn, shinBones);

      // Sleek Navy/Cyan Sneakers grounded strictly at y = 0.00 world
      add(
        kn,
        sculpt('tony-shoe-upper-v4', (p) => {
          let d = ellipsoid(p, [0, -0.394, 0.046], [0.053, 0.044, 0.108]);
          d = smin(d, ellipsoid(p, [0, -0.366, -0.008], [0.043, 0.032, 0.048]), 0.022);
          d = smax(d, -(p[1] + 0.420), 0.007);
          d = ssub(d, rbox(p, [0, -0.335, 0.145], [0.08, 0.04, 0.06], 0.01), 0.018);
          return d;
        }, [[-0.075, -0.435, -0.075], [0.075, -0.325, 0.17]], 0.006, null, { smooth: 1 }),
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

    // Default neutral parted look showing clean top white tooth edge (Image 7 exact!)
    this._lastMouth = 'narrow';
    this.setMouth('narrow');
    this.pose({ mouth: 'narrow' });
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
      this.jawGroup.position.set(0, -op * 0.0044, -op * 0.0008);
      this.jawGroup.rotation.x = op * 0.026;
    }

    const cavH = Math.max(0.0004, h * 0.0072);
    const cavW = sp.w * 0.0168;
    const showInterior = h > 0.045;

    this.mouthCavity.visible = showInterior;
    this.mouthCavity.scale.set(cavW, cavH, 1);
    this.mouthCavity.position.set(sp.skew * 0.0014, -op * 0.0016, 0.0001);

    const teethVis = showInterior && (openOverride != null ? op > 0.10 : sp.teeth > 0.05);
    this.upperTeeth.visible = teethVis;
    this.upperTeeth.scale.set(sp.w * 0.90, clamp(sp.teeth * 0.95 + op * 0.22, 0.48, 1.05), 1);
    this.upperTeeth.position.set(0, sp.upY + cavH * 0.40 - 0.0006, 0.0009);

    this.lowerTeeth.visible = showInterior && (openOverride != null ? op > 0.45 : sp.lowTeeth > 0.12);
    this.lowerTeeth.scale.set(sp.w * 0.80, 0.85, 1);
    this.lowerTeeth.position.set(0, sp.loY - cavH * 0.40 + 0.0008, 0.0007);

    this.tongue.visible = showInterior && (openOverride != null ? op > 0.30 : sp.tongue > 0.12);
    this.tongue.scale.set(sp.w * 0.78, 0.30 + op * 0.16, 0.40);
    this.tongue.position.set(0, -cavH * 0.48 - op * 0.0010, 0.0003);

    this.upperLip.scale.set(sp.w, 1, 1);
    this.upperLip.position.set(sp.skew * 0.0012, sp.upY + cavH * 0.82 + 0.0008, 0.0014);
    this.upperLip.rotation.z = sp.skew * 0.10;
    this.upperLip.rotation.x = -sp.curl * 0.16;

    this.lowerLip.scale.set(sp.w * 0.98, 1, 1);
    this.lowerLip.position.set(sp.skew * 0.0012, sp.loY - cavH * 0.82 - 0.0011, 0.0014);
    this.lowerLip.rotation.z = sp.skew * 0.10;
    this.lowerLip.rotation.x = -sp.curl * 0.22;

    this.lipSeam.visible = !showInterior || h < 0.08;
    this.lipSeam.scale.set(sp.w * 0.96, 1, 1);
    this.lipSeam.position.set(sp.skew * 0.0015, sp.curl * 0.0006, 0.0023);
    this.lipSeam.rotation.z = sp.skew * 0.12;
    this.lipSeam.rotation.x = -sp.curl * 0.26;
  }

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
    r3(this.arm.L.sh, [-(q.shL?.[0] ?? 4), q.shL?.[1] ?? 0, -(q.shL?.[2] ?? 8)]);
    this.arm.L.el.rotation.set(-D(q.elL ?? 14), 0, 0);
    r3(this.arm.R.sh, [-(q.shR?.[0] ?? 4), q.shR?.[1] ?? 0, q.shR?.[2] ?? 8]);
    this.arm.R.el.rotation.set(-D(q.elR ?? 14), 0, 0);
    if (q.wrL) r3(this.hands.L.wrist, q.wrL); else this.hands.L.wrist.rotation.set(0, D(42), 0);
    if (q.wrR) r3(this.hands.R.wrist, q.wrR); else this.hands.R.wrist.rotation.set(0, D(-42), 0);
    if (q.handL) setHandPose(this.hands.L, q.handL);
    if (q.handR) setHandPose(this.hands.R, q.handR);

    r3(this.leg.L.hip, [-(q.hipL?.[0] ?? 0), q.hipL?.[1] ?? 0, -(q.hipL?.[2] ?? 2)]);
    this.leg.L.kn.rotation.set(D(q.knL ?? 2), 0, 0);
    r3(this.leg.R.hip, [-(q.hipR?.[0] ?? 0), q.hipR?.[1] ?? 0, q.hipR?.[2] ?? 2]);
    this.leg.R.kn.rotation.set(D(q.knR ?? 2), 0, 0);

    // Sleek almond eyelids w/ natural confident asymmetric rest squint on viewer-left/neutral!
    if (this.lids) {
      let lidL = q.lid ?? 0.04, lidR = q.lid ?? 0.0;
      if (q.eyes === 'wide') { lidL = -0.35; lidR = -0.35; }
      else if (q.eyes === 'closed') { lidL = 1.0; lidR = 1.0; }
      else if (q.eyes === 'squint') { lidL = 0.36; lidR = 0.34; }
      else if (q.eyes === 'wink') { lidR = 1.0; }
      const lidAng = (v) => v < 0 ? Math.max(-0.14, v * 0.26) : Math.min(0.45, v * 0.42);
      this.lids[0].rotation.x = lidAng(lidL);
      this.lids[1].rotation.x = lidAng(lidR);
      if (this.blinkLids) {
        this.blinkLids[0].visible = lidL > 0.25;
        this.blinkLids[0].rotation.x = -Math.PI * 0.45 + clamp((lidL - 0.25) / 0.75, 0, 1) * 0.85;
        this.blinkLids[1].visible = lidR > 0.25;
        this.blinkLids[1].rotation.x = -Math.PI * 0.45 + clamp((lidR - 0.25) / 0.75, 0, 1) * 0.85;
      }
      if (this.lowerLids) {
        this.lowerLids[0].rotation.x = lidL < 0 ? Math.min(0.06, -lidL * 0.10) : Math.max(-0.11, -lidL * 0.11);
        this.lowerLids[1].rotation.x = lidR < 0 ? Math.min(0.06, -lidR * 0.10) : Math.max(-0.11, -lidR * 0.11);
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
        const dy = br * 0.0062 + (s > 0 ? sm * 0.0046 : -sm * 0.0014) - fr * 0.0032;
        const tilt = (s * fr * 0.11) + (s > 0 ? -sm * 0.06 : sm * 0.05) + (s * -br * 0.035);
        b.group.position.set(b.pivotX, b.pivotY + dy, 0);
        b.group.rotation.z = tilt;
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
          brow: 0.18, smirk: 0.42, mouth: 'smile', lid: blink,
        };
        break;
      case 'shrug':
        p = {
          spine: [-2 + breath * 1.4, sway * 2.2, 3 * Math.sin(t * 1.4)],
          head: [-2, sway * 3.5, 7 * k],
          shL: [18 * k, -18, 28 * k], elL: 88,
          shR: [18 * k, 18, 28 * k], elR: 88,
          handL: 'open', handR: 'open', wrL: [-22, 42, 30], wrR: [-22, -42, -30],
          brow: 0.56, smirk: 0.50, mouth: 'smirk', lid: blink * 0.85,
        };
        break;
      case 'point': {
        const isL = opts.side === 'L';
        const beat = Math.sin(t * 3.2) * 3 * k;
        p = {
          spine: [2, isL ? 4 : -4, 0],
          head: [-2 + nod * 1.4, isL ? -3 : 3, isL ? -1.5 : 1.5],
          shL: isL ? [48 * k + beat, 18, 42] : [8, 0, 10],
          elL: isL ? 84 - beat * 0.5 : 18,
          shR: isL ? [8, 0, 10] : [48 * k + beat, -18, 42],
          elR: isL ? 18 : 84 - beat * 0.5,
          handL: isL ? 'point' : 'relax', handR: isL ? 'relax' : 'point',
          wrR: isL ? [0, 0, 0] : [-10, 0, 0], wrL: isL ? [-10, 0, 0] : [0, 0, 0],
          brow: 0.24, smirk: 0.48, mouth: 'smirk', lid: blink,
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
          brow: -0.06, frown: 0.34, smirk: 0.80, look: [5, 6], mouth: 'closed', lid: blink || 0.10,
        };
        break;
      case 'shock':
        p = {
          spine: [-5 + Math.sin(t * 7.0) * 1.0, sway * 1.5, 0],
          head: [-5, sway * 2.0, 0],
          shL: [34 * k, -10, 38 * k], elL: 84,
          shR: [34 * k, 10, 38 * k], elR: 84,
          handL: 'open', handR: 'open', wrL: [-18, 22, 0], wrR: [-18, -22, 0],
          brow: 0.88, lid: -0.38, mouth: 'o',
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
          brow: 0.22 + Math.max(0, w2) * 0.20, smirk: 0.30, mouth: 'narrow', lid: blink,
        };
        break;
      }
      case 'idle':
      default:
        p = {
          spine: [1.5 + breath * 1.2, sway * 2.0, 0],
          head: [-1.5 + Math.sin(t * 1.3) * 1.4, sway * 2.8, sway * 0.8],
          shL: [6 + breath * 1.5, 0, 9], elL: 16 + breath * 2,
          shR: [6 - breath * 1.5, 0, 9], elR: 16 - breath * 2,
          wrL: [0, 42, 0], wrR: [0, -42, 0],
          handL: 'relax', handR: 'relax',
          brow: 0.06, smirk: 0.35, mouth: 'narrow', lid: blink,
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

  walk(ph, amt = 1) {
    const s = Math.sin(ph) * amt;
    this.pose({
      hipL: [s * 26, 0, 2], hipR: [-s * 26, 0, 2],
      knL: Math.max(0, -Math.sin(ph + 0.6)) * 40 * amt + 4,
      knR: Math.max(0, Math.sin(ph + 0.6)) * 40 * amt + 4,
      shL: [-s * 20, 0, 8], shR: [s * 20, 0, 8],
      elL: 18, elR: 18,
      handL: 'relax', handR: 'relax',
      spine: [3, s * 4, 0],
    });
    this.hips.position.y = 0.93 - Math.abs(Math.cos(ph)) * 0.012 * amt;
  }

  /** Swap body to X-Ray material AND automatically reveal internal neck/pelvis/arm/hand/leg/foot bones! Head stays opaque unless setXraySkull(true). */
  setBodyMaterial(m) {
    for (const p of this.bodyParts) {
      p.material = m || this.partOrigMat.get(p) || this.mat;
      p.castShadow = !m;
    }
    for (const d of this.bodyDecor) {
      d.visible = !m;
    }
    for (const b of this.xrayBoneGroups) {
      b.visible = Boolean(m);
    }
  }

  /** Optional X-Ray skull mode revealing glowing cranium & mandible inside translucent head shell (opaque by default!). */
  setXraySkull(enabled = true, skullMat = null) {
    this._xraySkullActive = Boolean(enabled);
    if (this.xraySkullGroup) this.xraySkullGroup.visible = this._xraySkullActive;
    if (this.headMesh) {
      this.headMesh.material = this._xraySkullActive
        ? (skullMat || this._defaultXraySkullMat)
        : (this.partOrigMat.get(this.headMesh) || this.headSkinMat);
      this.headMesh.castShadow = !this._xraySkullActive;
    }
    for (const f of this.faceFeatures) {
      f.visible = !this._xraySkullActive;
    }
    if (this.mouthGroup) this.mouthGroup.visible = !this._xraySkullActive;
  }

  /** Swap every part on the character to one material (e.g. Night File silhouettes); null restores */
  setAllMaterial(m) {
    for (const p of this.parts) {
      p.material = m || this.partOrigMat.get(p) || this.mat;
    }
    for (const d of this.bodyDecor) {
      d.visible = !m;
    }
    for (const b of this.xrayBoneGroups) {
      b.visible = false;
    }
    if (this.xraySkullGroup) this.xraySkullGroup.visible = false;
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
