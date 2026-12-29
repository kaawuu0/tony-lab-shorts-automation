// Canonical 3D Tony Rig & Stylized Human for Deep Dive V7 (The Tony Lab — @thetonylab).
// Master v4 Likeness Sculpt:
//   - High-res parametric anatomical 3D head (160x104, zero marching-cube bumps!) + deterministic 1024x1024 UV
//     faceMap / faceRoughnessMap / faceBumpMap matching the exact @thetonylab avatar (razor chevron mustache,
//     unbroken anchor soul-patch/stem/chin-beard/jaw-strap/corner-tabs, delicate nostril & jaw contour accents,
//     smooth vertex-shader jaw drop uJawDrop so painted beard moves seamlessly while speaking!).
//   - Recessed curved 3D oral cavity + curved dental arc (CylinderGeometry shell — zero protruding BoxGeometry bar!)
//     + sculpted contoured warm lips gently resting almost closed in 'narrow'.
//   - Calm confident almond icy sky-blue eyes (2.4:1 aperture, upper lid resting over top ~28% of iris, clean white sclera,
//     thin crisp upper lash + upper lid crease fold) + sculpted espresso matte brows.
//   - Full sculpted layered swept pompadour hair + 1024x1024 directional hair-strand groove & golden rim CanvasTexture
//     (cool cyan left rim + stepped #F0B849 right crown rim + crisp temple corners + curved forehead lock).
//   - Athletic anatomical body (sloped trapezius, deltoids, V-taper torso, smooth non-pinching inner elbows,
//     quad/calf legs, hero 5-finger hands) + FULL internal X-Ray limb/neck/pelvis skeleton.
//
// Exports:
//   TONY_PALETTE, TONY_DEFAULTS, MOUTH_SHAPES, GESTURE_PRESETS, SKIN_MAT, resolveMouthShape
//   Human, Tony, createTony

import * as THREE from 'three';
import { sphere, ellipsoid, capsule, rbox, torus, smin, smax, ssub, noise3, surfaceZ, mesh } from './sdf.js';
import { proceduralMaps } from './pbr.js';
import { T, mouthShapeAt, speechStateAt } from './timing.js';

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
  skin: '#DF9D78',
  skinShade: '#B66E54',
  hair: '#2B130A',
  hairHi: '#6B3418',
  hairRim: '#DF9F38',
  iris: '#76AEDF',
  shirt: '#304056',
  shirtTrim: '#232F42',
  pants: '#263656',
  pantsTrim: '#1B2740',
  shoes: '#2B3B54',
  shoeSole: '#CED6E0',
  outsole: '#151D2B',
  cyan: '#42C2DA',
  lipUpper: '#AB674F',
  lipLower: '#CB896C',
  mouthDark: '#1C080B',
  teeth: '#E2DCD0',
  teethLow: '#C9C2B6',
  tongue: '#AC5662',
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
export const GESTURE_PRESETS = ['idle', 'present', 'shrug', 'point', 'think', 'shock', 'explain', 'demonstrate', 'brace', 'recoil', 'float', 'inspect'];

const hash1 = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); };

export function resolveMouthShape(t, mouthShapeFn = null) {
  if (typeof mouthShapeFn === 'function') {
    const out = mouthShapeFn(t);
    if (out && typeof out === 'object') return out.label || 'closed';
    return out || 'closed';
  }
  if (typeof mouthShapeFn === 'string') return mouthShapeFn;
  if (Array.isArray(T?.words) && T.words.length > 0) {
    if (typeof speechStateAt === 'function') return speechStateAt(t).label || 'closed';
    if (typeof mouthShapeAt === 'function') return mouthShapeAt(t) || 'closed';
  }
  return 'closed';
}

// ─────────────────────────── Marvel What If...? / Arcane Painterly Cel-Ramp Shader Hook ───────────────────────────
// Crisp 3-plane matte cel shading + specular suppression (zero plastic glare!) + dark comic-ink silhouette contour
// + subtle painted cool-left / warm-right inner bevels + optional vertex-shader jaw drop uniform (uJawDrop).
function applyArcaneCelRamp(mat, {
  shadowTint = '#B86A50',
  warmRim = '#D9A07A',
  coolRim = '#4C7FA8',
  rimStr = 0.12,
  rimPow = 2.6,
  rimSharp = true,
  rampLo = 0.22,
  rampHi = 0.36,
  blend = 0.80,
  specScale = 0.08,
  inkCol = '#1A100C',
  inkStr = 0.72,
  inkLo = 0.68,
  inkHi = 0.86,
  sssColor = '#F4865E',
  sssStr = 0.0,
  cacheKey = 'marvel-skin-v7',
  topBias = 0.0,
  jawDrop = false,
  jawUniformRef = null,
} = {}) {
  const uJaw = { value: 0.0 };
  if (jawUniformRef) jawUniformRef.uJawDrop = uJaw;

  mat.customProgramCacheKey = () => `${cacheKey}-${sssStr > 0 ? 'sss' : 'plain'}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCelShadowTint = { value: new THREE.Color(shadowTint) };
    shader.uniforms.uCelWarmRim = { value: new THREE.Color(warmRim) };
    shader.uniforms.uCelCoolRim = { value: new THREE.Color(coolRim) };
    shader.uniforms.uCelInkCol = { value: new THREE.Color(inkCol) };
    shader.uniforms.uCelSSSCol = { value: new THREE.Color(sssColor) };
    shader.uniforms.uCelRimStr = { value: rimStr };
    shader.uniforms.uCelRimPow = { value: rimPow };
    shader.uniforms.uCelRimSharp = { value: rimSharp ? 1.0 : 0.0 };
    shader.uniforms.uCelRampLo = { value: rampLo };
    shader.uniforms.uCelRampHi = { value: rampHi };
    shader.uniforms.uCelBlend = { value: blend };
    shader.uniforms.uCelTopBias = { value: topBias };
    shader.uniforms.uCelSpecScale = { value: specScale };
    shader.uniforms.uCelInkStr = { value: inkStr };
    shader.uniforms.uCelInkLo = { value: inkLo };
    shader.uniforms.uCelInkHi = { value: inkHi };
    shader.uniforms.uCelSSSStr = { value: sssStr };
    if (jawDrop) {
      shader.uniforms.uJawDrop = uJaw;
      shader.vertexShader =
        `uniform float uJawDrop;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          if (uJawDrop > 0.00001) {
            float _jw = smoothstep(0.064, 0.032, position.y) * smoothstep(-0.008, 0.036, position.z) * (1.0 - smoothstep(0.048, 0.072, abs(position.x)));
            transformed.y -= uJawDrop * _jw;
            transformed.z -= uJawDrop * 0.22 * _jw;
          }`
        );
    }
    shader.fragmentShader =
      `uniform vec3 uCelShadowTint, uCelWarmRim, uCelCoolRim, uCelInkCol, uCelSSSCol;\nuniform float uCelRimStr, uCelRimPow, uCelRimSharp, uCelRampLo, uCelRampHi, uCelBlend, uCelTopBias, uCelSpecScale, uCelInkStr, uCelInkLo, uCelInkHi, uCelSSSStr;\n` +
      shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 _alb = max(diffuseColor.rgb, vec3(0.004));
          float _albL = max(dot(_alb, vec3(0.299, 0.587, 0.114)), 0.012);
          float _dL = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float _iL = dot(reflectedLight.indirectDiffuse, vec3(0.299, 0.587, 0.114));
          float _envE = (_dL + _iL) / _albL;
          float _litGate = smoothstep(0.02, 0.18, _envE);
          float _ratio = _dL / _albL;
          // Crisp graphic 3-plane Marvel cel steps + Pixar warm subsurface terminator scatter
          float _b1 = smoothstep(uCelRampLo, uCelRampHi, _ratio);
          float _b2 = smoothstep(uCelRampHi + 0.16, uCelRampHi + 0.34, _ratio);
          float _term = smoothstep(0.06, 0.26, _ratio) * (1.0 - smoothstep(0.26, 0.56, _ratio));
          vec3 _celShadow = _alb * uCelShadowTint * 0.90;
          vec3 _celMid = _alb * 0.97 + _alb * uCelSSSCol * (_term * uCelSSSStr);
          vec3 _celLit = _alb * 1.12;
          vec3 _celPlane = mix(mix(_celShadow, _celMid, _b1), _celLit, _b2 * 0.86);
          // Smooth highlight knee prevents over-lit studio keys from blowing out white!
          float _eSoft = _envE * 0.90;
          if (_eSoft > 0.92) {
            float _ex = _eSoft - 0.92;
            _eSoft = 0.92 + 0.10 * (_ex / (1.0 + _ex * 1.25));
          }
          _eSoft = clamp(_eSoft, 0.34, 1.04);
          vec3 _celOut = _celPlane * _eSoft;
          vec3 _safeOrig = reflectedLight.directDiffuse / (vec3(1.0) + max(reflectedLight.directDiffuse - vec3(0.68), vec3(0.0)) * 1.10);
          reflectedLight.directDiffuse = mix(_safeOrig, _celOut, uCelBlend * _litGate);
          reflectedLight.indirectDiffuse *= mix(1.0, 0.56, uCelBlend * _litGate);
          // Kill shiny plastic specular glare across skin, hair & fabrics
          reflectedLight.directSpecular *= uCelSpecScale;
          reflectedLight.indirectSpecular *= uCelSpecScale;
          vec3 _nrm = normalize(geometryNormal);
          vec3 _vdir = normalize(geometryViewDir);
          float _graz = clamp(1.0 - max(dot(_nrm, _vdir), 0.0), 0.0, 1.0);
          // Crisp dark comic-ink silhouette contour (tight ~1.5px outer grazing edge)
          float _inkEdge = smoothstep(uCelInkLo, uCelInkHi, _graz) * uCelInkStr;
          // Subtle matte painterly bevel rim tucked just INSIDE the dark ink contour
          float _fRaw = pow(_graz, uCelRimPow);
          float _fres = mix(_fRaw, smoothstep(0.26, 0.40, _fRaw), uCelRimSharp);
          float _rMask = smoothstep(0.06, 0.52, _nrm.x) * (1.0 + uCelTopBias * clamp(_nrm.y, 0.0, 1.0));
          float _lMask = smoothstep(0.08, 0.56, -_nrm.x);
          vec3 _rim = (_lMask * uCelCoolRim + _rMask * uCelWarmRim) * _fres * uCelRimStr * _litGate * (1.0 - _inkEdge * 0.90);
          reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, uCelInkCol * 0.42, _inkEdge);
          reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, uCelInkCol * 0.28, _inkEdge);
          reflectedLight.directDiffuse += _rim * 0.70;
          reflectedLight.directSpecular = reflectedLight.directSpecular * (1.0 - _inkEdge * 0.90) + _rim * 0.30;
        }`
      );
  };
  return mat;
}

// ─────────────────────────── Seam-Safe UV Projection Helpers (for SDF Meshes) ───────────────────────────
// SDF surface-nets meshes have zero UVs; projecting cylindrical / planar UVs with seam triangle splitting
// unlocks crisp 512–1024px fabric weave, stitching, muscle anatomy & sneaker panels with ZERO back-wrap streaks!
function applySeamSafeCylUV(geo, yMin, yMax, { cx = 0, cz = 0, flipU = false, uOffset = 0, uScale = 1 } = {}) {
  if (!geo || geo.userData._uvApplied) return geo;
  geo.userData._uvApplied = true;
  const posAttr = geo.getAttribute('position');
  const nrmAttr = geo.getAttribute('normal');
  const idxAttr = geo.getIndex();
  if (!posAttr || !idxAttr) return geo;

  const pArr = posAttr.array;
  const nArr = nrmAttr ? nrmAttr.array : null;
  const oldN = posAttr.count;
  const ySpan = Math.max(0.0001, yMax - yMin);

  const posOut = Array.from(pArr);
  const nrmOut = nArr ? Array.from(nArr) : null;
  const uvOut = new Array(oldN * 2);
  const baseU = new Float32Array(oldN);
  const baseV = new Float32Array(oldN);

  for (let i = 0; i < oldN; i++) {
    const x = pArr[i * 3] - cx;
    const y = pArr[i * 3 + 1];
    const z = pArr[i * 3 + 2] - cz;
    let th = Math.atan2(x, z); // 0 = +Z front, +PI/2 = +X, +-PI = -Z back
    if (flipU) th = -th;
    const u = ((0.5 + th / (Math.PI * 2)) + uOffset) * uScale;
    const v = clamp((y - yMin) / ySpan, 0, 1);
    baseU[i] = u;
    baseV[i] = v;
    uvOut[i * 2] = u;
    uvOut[i * 2 + 1] = v;
  }

  const idxIn = idxAttr.array;
  const idxOut = new Uint32Array(idxIn.length);
  const seamDup = new Map();
  const getWrapVert = (vi) => {
    if (seamDup.has(vi)) return seamDup.get(vi);
    const ni = posOut.length / 3;
    posOut.push(pArr[vi * 3], pArr[vi * 3 + 1], pArr[vi * 3 + 2]);
    if (nrmOut) nrmOut.push(nArr[vi * 3], nArr[vi * 3 + 1], nArr[vi * 3 + 2]);
    uvOut.push(baseU[vi] + uScale, baseV[vi]);
    seamDup.set(vi, ni);
    return ni;
  };

  for (let t = 0; t < idxIn.length; t += 3) {
    let a = idxIn[t], b = idxIn[t + 1], c = idxIn[t + 2];
    const ua = baseU[a], ub = baseU[b], uc = baseU[c];
    const hi = Math.max(ua, ub, uc), lo = Math.min(ua, ub, uc);
    if (hi - lo > 0.5 * uScale) {
      if (ua < lo + 0.25 * uScale) a = getWrapVert(a);
      if (ub < lo + 0.25 * uScale) b = getWrapVert(b);
      if (uc < lo + 0.25 * uScale) c = getWrapVert(c);
    }
    idxOut[t] = a; idxOut[t + 1] = b; idxOut[t + 2] = c;
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  if (nrmOut) geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrmOut, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvOut, 2));
  geo.setIndex(new THREE.BufferAttribute(idxOut, 1));
  return geo;
}

function applyShoeUV(geo, { zMin = -0.068, zMax = 0.158, yMin = -0.422, yMax = -0.336 } = {}) {
  if (!geo || geo.userData._uvApplied) return geo;
  geo.userData._uvApplied = true;
  const posAttr = geo.getAttribute('position');
  const pArr = posAttr.array;
  const nV = posAttr.count;
  const uv = new Float32Array(nV * 2);
  const zSpan = Math.max(0.0001, zMax - zMin);
  const ySpan = Math.max(0.0001, yMax - yMin);
  for (let i = 0; i < nV; i++) {
    const pz = pArr[i * 3 + 2], py = pArr[i * 3 + 1];
    uv[i * 2] = clamp((pz - zMin) / zSpan, 0, 1);
    uv[i * 2 + 1] = clamp((py - yMin) / ySpan, 0, 1);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function applyPalmUV(geo, { xMin = -0.036, xMax = 0.036, yMin = -0.068, yMax = 0.008 } = {}) {
  if (!geo || geo.userData._uvApplied) return geo;
  geo.userData._uvApplied = true;
  const posAttr = geo.getAttribute('position');
  const pArr = posAttr.array;
  const nV = posAttr.count;
  const uv = new Float32Array(nV * 2);
  for (let i = 0; i < nV; i++) {
    const px = pArr[i * 3], py = pArr[i * 3 + 1];
    uv[i * 2] = clamp((px - xMin) / Math.max(0.0001, xMax - xMin), 0, 1);
    uv[i * 2 + 1] = clamp((py - yMin) / Math.max(0.0001, yMax - yMin), 0, 1);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// Standalone subtle ceramic medical X-Ray Fresnel shell (no circular import from sets.js)
function makeInternalXrayMat(color = '#48A8C8', strength = 0.72) {
  return new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(color) }, uS: { value: strength } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying float vY; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vY = position.y; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 uCol; uniform float uS; varying vec3 vN; varying vec3 vV; varying float vY; void main(){ float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0); float f = pow(1.0 - ndv, 2.35); float scan = 0.94 + 0.06 * sin(vY * 95.0); gl_FragColor = vec4(uCol * (0.02 + f * 0.95) * scan * uS, 1.0); }',
  });
}

// ─────────────────────────── Shared Parametric Head Coordinate & Landmark Math ───────────────────────────
// Single source of truth calibrated directly to @thetonylab avatar (media_1798438753960_8b7c6a37.jpg):
// Bold masculine hero width (~±0.086 cheek, ±0.084 temple, ±0.072 jaw), compact height (chin y=0.022 .. hairline y=0.206).
const HEAD_Y_MIN = 0.004;
const HEAD_Y_MAX = 0.272;
const HEAD_Y_SPAN = HEAD_Y_MAX - HEAD_Y_MIN;
const HEAD_Y_TOP = 0.264;

function headThetaToU(theta) {
  const th = clamp(theta, -Math.PI, Math.PI);
  return 0.5 + 0.5 * (0.14 * (th / Math.PI) + 0.86 * Math.sin(th * 0.5));
}
function headYToV(y) {
  return clamp((y - HEAD_Y_MIN) / HEAD_Y_SPAN, 0, 1);
}

// Crisp male mandibular underside rim height as a function of |theta| (0 = chin front, ~1.24 = gonion, pi = occiput)
function jawRimY(absTheta) {
  const t = clamp(absTheta, 0, Math.PI);
  const toGonion = sstep(0.32, 1.24, t);
  const linearRise = clamp((t - 0.30) / (1.24 - 0.30), 0, 1);
  const jawLift = lerp(0.022, 0.076, lerp(linearRise, toGonion, 0.28));
  const backLift = sstep(1.24, 2.75, t) * 0.028;
  return jawLift + backLift;
}

// Broad confident masculine half-width envelope matching 8b7c6a37.jpg (chin ±0.041, jaw ±0.072, cheek ±0.087, temple ±0.085)
function headHalfWidth(y) {
  const wChin = 0.041;
  const wJaw = lerp(wChin, 0.073, clamp((y - 0.022) / 0.052, 0, 1));
  const wCheek = lerp(0.073, 0.0875, sstep(0.070, 0.130, y));
  const wTemple = lerp(0.0875, 0.0855, sstep(0.130, 0.200, y));
  const base = y < 0.074 ? wJaw : (y < 0.130 ? wCheek : wTemple);
  const topT = clamp((y - 0.206) / (HEAD_Y_TOP - 0.206), 0, 1);
  return base * Math.sqrt(Math.max(0, 1 - Math.pow(topT, 2.15)));
}

function headDepthFront(y) {
  const chinProj = lerp(0.084, 0.098, sstep(0.022, 0.076, y));
  const midFace = lerp(0.098, 0.096, sstep(0.076, 0.145, y));
  const browFore = lerp(0.096, 0.095, sstep(0.145, 0.205, y));
  const base = y < 0.076 ? chinProj : (y < 0.145 ? midFace : browFore);
  const topT = clamp((y - 0.206) / (HEAD_Y_TOP - 0.206), 0, 1);
  return base * Math.sqrt(Math.max(0, 1 - Math.pow(topT, 2.10)));
}

function headDepthBack(y) {
  const neckTuck = lerp(0.032, 0.092, sstep(0.068, 0.136, y));
  const occip = 0.092 + 0.024 * Math.sin(clamp((y - 0.11) / 0.14, 0, 1) * Math.PI);
  const base = y < 0.136 ? neckTuck : occip;
  const topT = clamp((y - 0.206) / (HEAD_Y_TOP - 0.206), 0, 1);
  return base * Math.sqrt(Math.max(0, 1 - Math.pow(topT, 2.05)));
}

// Pure C∞ superellipse + sculpted anatomical Gaussian landmarks (ZERO marching-cube bumps, ZERO jagged ear triangles!)
function evalHeadPoint(theta, y, face = true) {
  const absTh = Math.abs(theta);
  const st = Math.sin(theta), ct = Math.cos(theta);
  const rx = Math.max(0.0001, headHalfWidth(y));
  const rz = ct >= 0 ? Math.max(0.0001, headDepthFront(y)) : Math.max(0.0001, headDepthBack(y));

  // Subtle planar front face (p=2.30) broadening forehead & jaw cleanly while keeping smooth rounded cheeks/cranium
  const frontMask = sstep(-0.20, 0.45, ct);
  const pExp = lerp(2.0, 2.30, frontMask * (1 - sstep(0.200, 0.248, y)));
  const invNorm = Math.pow(
    Math.pow(Math.abs(st), pExp) + Math.pow(Math.abs(ct), pExp),
    -1 / pExp
  );
  const zShift = lerp(-0.012, 0.002, sstep(0.0, 0.45, frontMask)) * (1 - sstep(0.22, 0.264, y));
  let x = st * invNorm * rx;
  let z = zShift + ct * invNorm * rz;

  if (!face) return [x, y, z];

  const fGate = sstep(0.15, 0.55, ct);
  const nx = x, ny = y;
  const ax = Math.abs(nx);

  // 1. Clean strong zygomatic cheekbones
  const zyg = Math.exp(-Math.pow((ax - 0.064) / 0.024, 2) - Math.pow((ny - 0.124) / 0.022, 2)) * fGate;
  x += Math.sign(nx) * zyg * 0.0030;
  z += zyg * 0.0040;

  // 2. Lean planar cheek contour below cheekbone (no hollow pinch, no chipmunk bulge)
  const buccal = Math.exp(-Math.pow((ax - 0.058) / 0.020, 2) - Math.pow((ny - 0.086) / 0.022, 2)) * fGate;
  x -= Math.sign(nx) * buccal * 0.0018;
  z -= buccal * 0.0018;

  // 3. Soft brow shelf & glabella ridge
  const browShelf = Math.exp(-Math.pow((ax - 0.036) / 0.026, 2) - Math.pow((ny - 0.158) / 0.011, 2)) * sstep(0.42, 0.78, ct);
  const glabella = Math.exp(-Math.pow(ax / 0.013, 2) - Math.pow((ny - 0.156) / 0.012, 2)) * sstep(0.55, 0.90, ct);
  z += browShelf * 0.0048 + glabella * 0.0028;

  // 4. Shallow clean orbital plane (zero deep craters!)
  const orb = Math.exp(-Math.pow((ax - 0.0375) / 0.023, 2) - Math.pow((ny - 0.138) / 0.0125, 2)) * sstep(0.48, 0.85, ct);
  z -= orb * 0.0044;

  // 5. Straight refined masculine nasal bridge & crisp tip (compact proportional height y=0.146 -> 0.098!)
  const frontNose = sstep(0.70, 0.96, ct);
  const noseBridgeT = clamp((0.146 - ny) / (0.146 - 0.099), 0, 1);
  const vBridgeProfile = sstep(0.152, 0.140, ny) * sstep(0.088, 0.099, ny);
  const bridgeHalfW = lerp(0.0082, 0.0106, Math.pow(noseBridgeT, 1.35));
  const ridgeCross = Math.exp(-Math.pow(ax / bridgeHalfW, 2.35));
  const noseHeight = lerp(0.0062, 0.0260, Math.pow(noseBridgeT, 0.90)) * vBridgeProfile;
  const underCut = sstep(0.089, 0.099, ny);
  z += frontNose * ridgeCross * noseHeight * underCut;

  const ala = Math.exp(-Math.pow((ax - 0.0136) / 0.0064, 2) - Math.pow((ny - 0.0965) / 0.0056, 2)) * frontNose;
  const nosBaseCut = Math.exp(-Math.pow((ax - 0.0078) / 0.0040, 2) - Math.pow((ny - 0.0912) / 0.0030, 2)) * frontNose;
  z += ala * 0.0066 - nosBaseCut * 0.0030;

  const phil = Math.exp(-Math.pow(ax / 0.0048, 2) - Math.pow((ny - 0.082) / 0.0075, 2)) * frontNose;
  z -= phil * 0.0014;

  // 6. Smooth muzzle cushion & recessed mouth slit so dental arc / dark cavity stay tucked neatly INSIDE lips!
  const muzzle = Math.exp(-Math.pow(ax / 0.036, 2.1) - Math.pow((ny - 0.066) / 0.016, 2)) * sstep(0.45, 0.85, ct);
  const mouthSlot = Math.exp(-Math.pow(ax / 0.024, 2.4) - Math.pow((ny - 0.0652) / 0.0054, 2)) * frontNose;
  const chinBoss = Math.exp(-Math.pow(ax / 0.030, 2.5) - Math.pow((ny - 0.030) / 0.015, 2)) * sstep(0.52, 0.88, ct);
  const labioFold = Math.exp(-Math.pow(ax / 0.022, 2) - Math.pow((ny - 0.050) / 0.0060, 2)) * frontNose;
  z += muzzle * 0.0034 - mouthSlot * 0.0044 - labioFold * 0.0020 + chinBoss * 0.0052;

  // 7. Crisp masculine gonion corner
  const gonion = Math.exp(-Math.pow((absTh - 1.15) / 0.24, 2) - Math.pow((ny - 0.072) / 0.018, 2));
  x += Math.sign(theta || 1) * gonion * 0.0024;

  return [x, y, z];
}

// High-resolution closed parametric anatomical 3D head manifold (160 angular x 104 vertical!)
function buildParametricHeadGeo(face = true, angSegs = 160, vSegs = 104) {
  const k = `param-head-v5-${face}-${angSegs}x${vSegs}`;
  if (geoCache.has(k)) return geoCache.get(k);

  const pos = [], uv = [], idx = [];
  const W = angSegs + 1;
  const floorRings = 16;

  for (let j = 0; j <= vSegs; j++) {
    for (let i = 0; i <= angSegs; i++) {
      const thFrac = i / angSegs;
      const theta = lerp(-Math.PI, Math.PI, thFrac);
      const absTh = Math.abs(theta);
      const yRim = jawRimY(absTh);
      let pt;
      const u = headThetaToU(theta);
      let v;

      if (j < floorRings) {
        const s = j / floorRings;
        const rimPt = evalHeadPoint(theta, yRim, face);
        const cx = 0, cy = 0.044, cz = -0.006;
        const radCurve = Math.sin(s * Math.PI * 0.5);
        const yDrop = Math.pow(s, 0.65);
        pt = [
          lerp(cx, rimPt[0], radCurve),
          lerp(cy, rimPt[1], yDrop),
          lerp(cz, rimPt[2], radCurve),
        ];
        v = headYToV(lerp(yRim - 0.012, yRim, s));
      } else {
        const wallT = (j - floorRings) / (vSegs - floorRings);
        const yTop = HEAD_Y_TOP;
        const y = lerp(yRim, yTop, Math.pow(wallT, 0.96));
        pt = evalHeadPoint(theta, y, face);
        if (j === vSegs) pt = [0, yTop, -0.012];
        v = headYToV(y);
      }
      pos.push(pt[0], pt[1], pt[2]);
      uv.push(u, v);
    }
  }

  for (let j = 0; j < vSegs; j++) {
    for (let i = 0; i < angSegs; i++) {
      const a = j * W + i, b = a + 1, c = a + W + 1, d = a + W;
      idx.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  const testI = Math.floor(angSegs / 2), testJ = Math.floor(vSegs * 0.52);
  const nz = geo.getAttribute('normal').array[(testJ * W + testI) * 3 + 2];
  if (nz < 0) {
    const fixed = [];
    for (let t = 0; t < idx.length; t += 3) fixed.push(idx[t], idx[t + 2], idx[t + 1]);
    geo.setIndex(fixed);
    geo.computeVertexNormals();
  }

  const nAttr = geo.getAttribute('normal');
  for (let j = 0; j <= vSegs; j++) {
    const i0 = j * W, i1 = j * W + angSegs;
    const nx = nAttr.getX(i0) + nAttr.getX(i1);
    const ny = nAttr.getY(i0) + nAttr.getY(i1);
    const nz2 = nAttr.getZ(i0) + nAttr.getZ(i1);
    const l = Math.hypot(nx, ny, nz2) || 1;
    nAttr.setXYZ(i0, nx / l, ny / l, nz2 / l);
    nAttr.setXYZ(i1, nx / l, ny / l, nz2 / l);
  }
  nAttr.needsUpdate = true;

  geoCache.set(k, geo);
  return geo;
}

// Solid athletic masculine neck (r ~ 0.056 flaring smoothly into trapezius/collar base — ZERO skinny bobblehead neck!)
function buildNeckGeo() {
  const k = 'param-neck-v5';
  if (geoCache.has(k)) return geoCache.get(k);
  const segsR = 40, segsY = 16;
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= segsY; j++) {
    const v = j / segsY;
    const y = lerp(-0.072, 0.096, v);
    const flare = Math.pow(1 - v, 1.9) * 0.015;
    const rx = 0.056 + flare;
    const rz = 0.052 + flare * 0.85;
    const cz = lerp(-0.010, -0.012, v);
    for (let i = 0; i <= segsR; i++) {
      const u = i / segsR;
      const th = lerp(-Math.PI, Math.PI, u);
      const st = Math.sin(th), ct = Math.cos(th);
      const scm = Math.exp(-Math.pow((Math.abs(th) - (0.72 + (1 - v) * -0.25)) / 0.24, 2)) * 0.0020;
      pos.push(st * (rx + scm), y, cz + ct * (rz + scm * 0.5));
      uv.push(u, v);
    }
  }
  const W = segsR + 1;
  for (let j = 0; j < segsY; j++) {
    for (let i = 0; i < segsR; i++) {
      const a = j * W + i, b = a + 1, c = a + W + 1, d = a + W;
      idx.push(a, b, d, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geoCache.set(k, geo);
  return geo;
}

// ─────────────────────────── 1024x1024 High-Res UV Face / Roughness / Bump Maps ───────────────────────────
// Paints exact target avatar (media_1798438753960_8b7c6a37.jpg) features seamlessly onto parametric (theta, y) UV:
//   - Warm peach-tan studio skin, subtle planar cheek/nose/brow/ear shading & razor-clean contour ticks
//   - UNBROKEN razor-sharp chevron mustache (sweeping down to sharp tapered tips!)
//   - UNBROKEN continuous flat-top soul patch -> hourglass stem -> chin beard -> crisp thin jaw-strap -> sharp jaw-corner tabs!
//   - Clean tapering masculine sideburns blending cleanly into temple hair!
function paintTonyFaceMaps(skinHex = TONY_PALETTE.skin, hairHex = TONY_PALETTE.hair, showFacialHair = true) {
  const k = `tony-face-maps-v5:${skinHex}:${hairHex}:${showFacialHair}`;
  if (texCache.has(k)) return texCache.get(k);

  const S = 1024;
  const colCv = document.createElement('canvas'); colCv.width = S; colCv.height = S;
  const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = S; rghCv.height = S;
  const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = S; bmpCv.height = S;
  const bg = bmpCv.getContext('2d');

  const px = (th) => headThetaToU(th) * S;
  const py = (y) => (1 - headYToV(y)) * S;

  const lineSoft = 'rgba(116, 52, 34, 0.54)';
  const hairCol = new THREE.Color(hairHex).getStyle();
  const hairEdge = new THREE.Color(hairHex).multiplyScalar(0.52).getStyle();
  const hairStroke = new THREE.Color(hairHex).lerp(new THREE.Color('#5E2E16'), 0.28).getStyle();

  cg.fillStyle = skinHex; cg.fillRect(0, 0, S, S);
  // Matte painterly skin roughness (0.78-0.86) and higher matte beard (0.94)
  rg.fillStyle = 'rgb(206,206,206)'; rg.fillRect(0, 0, S, S);
  bg.fillStyle = 'rgb(122,122,122)'; bg.fillRect(0, 0, S, S);

  // Graphic Marvel What If...? planar cel shading matching 8b7c6a37.jpg!
  // Viewer-left cool-warm cheek/temple shadow plane (sculpted geometric plane, crisp soft-hard edge)
  cg.save();
  cg.fillStyle = 'rgba(138,68,48,0.13)';
  cg.beginPath();
  cg.moveTo(px(-1.05), py(0.205));
  cg.lineTo(px(-0.62), py(0.195));
  cg.quadraticCurveTo(px(-0.52), py(0.165), px(-0.60), py(0.132));
  cg.lineTo(px(-0.50), py(0.102));
  cg.quadraticCurveTo(px(-0.52), py(0.068), px(-0.78), py(0.045));
  cg.lineTo(px(-1.12), py(0.055));
  cg.closePath();
  cg.fill();
  // Subtle blue-grey bounce facet inside far left jaw plane (crisp polygon matching 8b7c6a37.jpg!)
  cg.fillStyle = 'rgba(104,158,208,0.14)';
  cg.beginPath();
  cg.moveTo(px(-0.90), py(0.128));
  cg.lineTo(px(-0.74), py(0.104));
  cg.lineTo(px(-0.76), py(0.050));
  cg.lineTo(px(-0.98), py(0.064));
  cg.closePath();
  cg.fill();
  cg.restore();

  // Subtle warm temple/forehead plane shift + zygomatic blush facets (zero shiny glare!)
  const forePlane = cg.createLinearGradient(px(-0.35), py(0.20), px(0.35), py(0.155));
  forePlane.addColorStop(0, 'rgba(168,94,64,0.14)');
  forePlane.addColorStop(0.45, 'rgba(248,208,176,0.10)');
  forePlane.addColorStop(1, 'rgba(255,222,194,0.14)');
  cg.fillStyle = forePlane; cg.fillRect(px(-0.88), py(0.205), px(0.88) - px(-0.88), py(0.150) - py(0.205));

  for (const s of [-1, 1]) {
    const ch = cg.createRadialGradient(px(s * 0.60), py(0.114), 10, px(s * 0.60), py(0.114), 92);
    ch.addColorStop(0, 'rgba(204,104,76,0.18)');
    ch.addColorStop(1, 'rgba(204,104,76,0)');
    cg.fillStyle = ch; cg.fillRect(0, 0, S, S);
  }

  // Painted matte right-cheekbone warm highlight wedge (8b7c6a37.jpg graphic light shape)
  cg.fillStyle = 'rgba(252,216,184,0.16)';
  cg.beginPath();
  cg.moveTo(px(0.30), py(0.130));
  cg.lineTo(px(0.68), py(0.128));
  cg.lineTo(px(0.74), py(0.096));
  cg.lineTo(px(0.34), py(0.110));
  cg.closePath();
  cg.fill();

  // Soft cast hairline shadow band
  const hlGrad = cg.createLinearGradient(0, py(0.214), 0, py(0.184));
  hlGrad.addColorStop(0, 'rgba(48,18,10,0.44)');
  hlGrad.addColorStop(0.55, 'rgba(116,52,30,0.14)');
  hlGrad.addColorStop(1, 'rgba(116,52,30,0)');
  cg.fillStyle = hlGrad; cg.fillRect(px(-1.05), py(0.218), px(1.05) - px(-1.05), py(0.182) - py(0.218));

  // Crisp left-side brow-socket & nose-bridge planar shadow (8b7c6a37.jpg!)
  cg.fillStyle = 'rgba(118,52,34,0.22)';
  cg.beginPath();
  cg.moveTo(px(-0.02), py(0.148));
  cg.lineTo(px(-0.18), py(0.144));
  cg.lineTo(px(-0.16), py(0.096));
  cg.lineTo(px(-0.01), py(0.094));
  cg.closePath();
  cg.fill();

  // Subtle lower-eyelid tear-trough planes
  for (const s of [-1, 1]) {
    cg.fillStyle = 'rgba(128,58,38,0.14)';
    cg.beginPath();
    cg.ellipse(px(s * 0.405), py(0.1285), 42, 7, s * -0.06, 0, Math.PI * 2);
    cg.fill();
  }

  const lipShade = cg.createRadialGradient(px(0), py(0.056), 2, px(0), py(0.056), 30);
  lipShade.addColorStop(0, 'rgba(98,38,24,0.32)');
  lipShade.addColorStop(1, 'rgba(98,38,24,0)');
  cg.fillStyle = lipShade; cg.fillRect(px(-0.24), py(0.068), px(0.24) - px(-0.24), py(0.048) - py(0.068));

  // Subtle under-nose philtrum cast shadow
  cg.fillStyle = 'rgba(92,36,22,0.24)';
  cg.beginPath();
  cg.ellipse(px(0), py(0.0888), 26, 7, 0, 0, Math.PI * 2);
  cg.fill();

  // Crisp graphic under-chin jaw anchor shade
  cg.save();
  cg.beginPath();
  for (let i = -80; i <= 80; i++) {
    const th = (i / 80) * 1.45;
    const yy = jawRimY(Math.abs(th)) + 0.0025;
    if (i === -80) cg.moveTo(px(th), py(yy));
    else cg.lineTo(px(th), py(yy));
  }
  cg.lineTo(px(1.45), S); cg.lineTo(px(-1.45), S); cg.closePath();
  cg.fillStyle = 'rgba(72,28,18,0.40)';
  cg.fill();
  cg.restore();

  cg.lineCap = 'round'; cg.lineJoin = 'round';

  // Crisp Marvel comic-ink nostrils, alar wings, nose-bridge ink line, nasolabial folds, crow ticks & jaw crease!
  const inkLine = 'rgba(42, 16, 10, 0.72)';
  const inkMid = 'rgba(68, 28, 18, 0.56)';
  for (const s of [-1, 1]) {
    // Nostrils
    cg.fillStyle = '#260E08';
    cg.beginPath();
    cg.moveTo(px(s * 0.036), py(0.0928));
    cg.quadraticCurveTo(px(s * 0.086), py(0.0964), px(s * 0.128), py(0.0920));
    cg.quadraticCurveTo(px(s * 0.088), py(0.0890), px(s * 0.036), py(0.0914));
    cg.closePath();
    cg.fill();
    bg.fillStyle = 'rgb(65,65,65)';
    bg.beginPath();
    bg.ellipse(px(s * 0.086), py(0.093), 8, 4.5, s * -0.2, 0, Math.PI * 2);
    bg.fill();

    // Crisp outer alar wing ink hook
    cg.strokeStyle = inkLine; cg.lineWidth = 2.4;
    cg.beginPath();
    cg.moveTo(px(s * 0.128), py(0.1045));
    cg.quadraticCurveTo(px(s * 0.182), py(0.0980), px(s * 0.142), py(0.0906));
    cg.stroke();

    // Crisp nasolabial fold ink line sweeping outward toward mustache corner
    cg.strokeStyle = inkMid; cg.lineWidth = 2.0;
    cg.beginPath();
    cg.moveTo(px(s * 0.205), py(0.1015));
    cg.quadraticCurveTo(px(s * 0.305), py(0.0890), px(s * 0.376), py(0.0725));
    cg.stroke();

    // Subtle cheekbone planar ink tick (far outer zygomatic edge)
    cg.strokeStyle = 'rgba(72,30,20,0.28)'; cg.lineWidth = 1.6;
    cg.beginPath();
    cg.moveTo(px(s * 0.66), py(0.118));
    cg.quadraticCurveTo(px(s * 0.72), py(0.102), px(s * 0.68), py(0.088));
    cg.stroke();

    // Crisp vertical jaw-angle ink tick right above corner tab (matches 8b7c6a37.jpg!)
    cg.strokeStyle = 'rgba(48,20,12,0.58)'; cg.lineWidth = 2.0;
    cg.beginPath();
    cg.moveTo(px(s * 0.89), py(0.072));
    cg.lineTo(px(s * 0.865), py(0.098));
    cg.stroke();

    // Subtle under-eye outer crease ink tick & lower-lid contour
    cg.strokeStyle = 'rgba(74,32,20,0.46)'; cg.lineWidth = 1.5;
    cg.beginPath();
    cg.moveTo(px(s * 0.25), py(0.1305));
    cg.quadraticCurveTo(px(s * 0.41), py(0.1268), px(s * 0.56), py(0.1312));
    cg.stroke();
    cg.strokeStyle = 'rgba(68,28,18,0.34)'; cg.lineWidth = 1.4;
    cg.beginPath();
    cg.moveTo(px(s * 0.57), py(0.137));
    cg.lineTo(px(s * 0.635), py(0.141));
    cg.stroke();

    // Subtle brow-bone shadow rim line under eyebrow
    cg.strokeStyle = 'rgba(72,30,18,0.24)'; cg.lineWidth = 2.2;
    cg.beginPath();
    cg.moveTo(px(s * 0.12), py(0.1465));
    cg.quadraticCurveTo(px(s * 0.34), py(0.1505), px(s * 0.56), py(0.1465));
    cg.stroke();
  }

  // Left nose-bridge comic ink contour line + subtle painted bridge facet highlight (zero whiteout!)
  cg.strokeStyle = 'rgba(66,26,16,0.54)'; cg.lineWidth = 2.1;
  cg.beginPath();
  cg.moveTo(px(-0.088), py(0.140));
  cg.lineTo(px(-0.106), py(0.104));
  cg.quadraticCurveTo(px(-0.085), py(0.098), px(-0.020), py(0.095));
  cg.stroke();
  cg.strokeStyle = 'rgba(116,52,32,0.26)'; cg.lineWidth = 1.5;
  cg.beginPath();
  cg.moveTo(px(0.095), py(0.138));
  cg.lineTo(px(0.116), py(0.108));
  cg.stroke();

  // Sharp Y-shaped glabella / brow furrow ink lines between brows (8b7c6a37.jpg likeness!)
  cg.strokeStyle = 'rgba(46,18,12,0.68)'; cg.lineWidth = 2.0;
  cg.beginPath();
  cg.moveTo(px(-0.032), py(0.159));
  cg.quadraticCurveTo(px(-0.008), py(0.151), px(0.010), py(0.144));
  cg.stroke();
  cg.strokeStyle = 'rgba(72,30,18,0.44)'; cg.lineWidth = 1.5;
  cg.beginPath();
  cg.moveTo(px(0.036), py(0.158));
  cg.lineTo(px(0.014), py(0.148));
  cg.stroke();

  // Subtle matte forehead micro-crease ticks (character expression craft!)
  cg.strokeStyle = 'rgba(98,42,26,0.18)'; cg.lineWidth = 1.3;
  cg.beginPath();
  cg.moveTo(px(-0.22), py(0.172));
  cg.quadraticCurveTo(px(0), py(0.175), px(0.22), py(0.172));
  cg.stroke();

  // Subtle painted matte bridge highlight strip (not bright glow!)
  cg.strokeStyle = 'rgba(248,212,182,0.26)'; cg.lineWidth = 5.0;
  cg.beginPath();
  cg.moveTo(px(0.016), py(0.138));
  cg.lineTo(px(0.020), py(0.104));
  cg.stroke();

  // Dark mouth recess crease
  cg.fillStyle = '#2B0E10';
  cg.beginPath();
  cg.ellipse(px(0), py(0.0652), 34, 3.8, 0, 0, Math.PI * 2);
  cg.fill();

  // Subtle comic ink line along mandibular jaw edge border!
  cg.strokeStyle = 'rgba(32,12,8,0.48)'; cg.lineWidth = 2.0;
  cg.beginPath();
  for (let i = -70; i <= 70; i++) {
    const th = (i / 70) * 1.25;
    const yy = jawRimY(Math.abs(th)) + 0.0012;
    if (i === -70) cg.moveTo(px(th), py(yy));
    else cg.lineTo(px(th), py(yy));
  }
  cg.stroke();

  // Seamless scalp & tapered masculine sideburns connecting directly into solid pompadour hair cap!
  const paintScalpAndSideburns = (ctx2, fill, stroke = null, strokeW = 0) => {
    ctx2.fillStyle = fill;
    ctx2.beginPath();
    ctx2.moveTo(0, 0);
    ctx2.lineTo(S, 0);
    ctx2.lineTo(S, py(0.088));
    ctx2.lineTo(px(1.42), py(0.096));
    ctx2.lineTo(px(1.22), py(0.158));
    ctx2.quadraticCurveTo(px(1.13), py(0.156), px(1.06), py(0.118));
    ctx2.lineTo(px(1.01), py(0.122));
    ctx2.quadraticCurveTo(px(0.95), py(0.168), px(0.84), py(0.192));
    ctx2.lineTo(px(0.76), py(0.203));
    ctx2.quadraticCurveTo(px(0.0), py(0.209), px(-0.76), py(0.203));
    ctx2.lineTo(px(-0.84), py(0.192));
    ctx2.quadraticCurveTo(px(-0.95), py(0.168), px(-1.01), py(0.122));
    ctx2.lineTo(px(-1.06), py(0.118));
    ctx2.quadraticCurveTo(px(-1.13), py(0.156), px(-1.22), py(0.158));
    ctx2.lineTo(px(-1.42), py(0.096));
    ctx2.lineTo(0, py(0.088));
    ctx2.closePath();
    ctx2.fill();
    if (stroke && strokeW > 0) {
      ctx2.strokeStyle = stroke; ctx2.lineWidth = strokeW; ctx2.stroke();
    }
  };
  paintScalpAndSideburns(cg, hairCol, hairEdge, 2.0);
  paintScalpAndSideburns(rg, 'rgb(218,218,218)');
  paintScalpAndSideburns(bg, 'rgb(185,185,185)');

  cg.save();
  cg.strokeStyle = hairStroke; cg.lineWidth = 1.4;
  for (const s of [-1, 1]) {
    for (let k2 = 0; k2 < 5; k2++) {
      const t = k2 / 4;
      cg.beginPath();
      cg.moveTo(px(s * lerp(0.98, 1.15, t)), py(0.178));
      cg.quadraticCurveTo(px(s * lerp(1.01, 1.14, t)), py(0.150), px(s * lerp(1.02, 1.07, t)), py(0.122));
      cg.stroke();
    }
  }
  cg.restore();

  if (showFacialHair) {
    // ── 1. WIDER FLATTER CONFIDENT CHEVRON MUSTACHE (exact 8b7c6a37.jpg sweep flanking mouth corners!) ──
    const drawMustache = (ctx2, fill, stroke = null, sw = 0) => {
      ctx2.fillStyle = fill;
      ctx2.beginPath();
      ctx2.moveTo(px(0), py(0.0846));
      ctx2.bezierCurveTo(px(0.18), py(0.0852), px(0.36), py(0.0790), px(0.455), py(0.0562));
      ctx2.quadraticCurveTo(px(0.448), py(0.0528), px(0.415), py(0.0578));
      ctx2.bezierCurveTo(px(0.31), py(0.0706), px(0.15), py(0.0728), px(0), py(0.0726));
      ctx2.bezierCurveTo(px(-0.15), py(0.0728), px(-0.31), py(0.0706), px(-0.415), py(0.0578));
      ctx2.quadraticCurveTo(px(-0.448), py(0.0528), px(-0.455), py(0.0562));
      ctx2.bezierCurveTo(px(-0.36), py(0.0790), px(-0.18), py(0.0852), px(0), py(0.0846));
      ctx2.closePath();
      ctx2.fill();
      if (stroke && sw > 0) {
        ctx2.strokeStyle = stroke; ctx2.lineWidth = sw; ctx2.stroke();
      }
    };
    drawMustache(cg, hairCol, hairEdge, 2.2);
    drawMustache(rg, 'rgb(228,228,228)');
    drawMustache(bg, 'rgb(212,212,212)');

    cg.save();
    drawMustache(cg, 'rgba(0,0,0,0)');
    cg.clip();
    cg.strokeStyle = hairStroke; cg.lineWidth = 1.15;
    for (let i = -24; i <= 24; i++) {
      const f = i / 24;
      const th0 = f * 0.36;
      cg.beginPath();
      cg.moveTo(px(th0), py(0.085 - Math.abs(f) * 0.012));
      cg.lineTo(px(th0 + Math.sign(f || 1) * 0.050 * Math.abs(f)), py(0.068 - Math.abs(f) * 0.014));
      cg.stroke();
    }
    cg.restore();

    // ── 2. SINGLE UNBROKEN ANCHOR GOATEE (thicker central hourglass stem + crisp strap + sharp corner tabs!) ──
    const drawAnchorBeard = (ctx2, fill, stroke = null, sw = 0) => {
      ctx2.fillStyle = fill;
      ctx2.beginPath();
      ctx2.moveTo(px(-0.175), py(0.0560));
      ctx2.lineTo(px(0.175), py(0.0560));
      // Fuller inverted-trapezoid soul patch -> solid muscular stem (0.102!) -> broad chin beard
      ctx2.quadraticCurveTo(px(0.148), py(0.0480), px(0.104), py(0.0422));
      ctx2.bezierCurveTo(px(0.098), py(0.0378), px(0.165), py(0.0365), px(0.285), py(0.0342));
      ctx2.quadraticCurveTo(px(0.355), py(0.0285), px(0.400), py(0.0268));
      // Crisp continuous jaw-edge strap sweeping along jawRimY to sharp vertical corner tabs!
      for (let i = 1; i <= 16; i++) {
        const th = lerp(0.400, 0.875, i / 16);
        ctx2.lineTo(px(th), py(jawRimY(th) + 0.0085));
      }
      ctx2.lineTo(px(0.840), py(jawRimY(0.840) + 0.0245));
      ctx2.lineTo(px(0.950), py(jawRimY(0.950) + 0.0190));
      ctx2.lineTo(px(0.998), py(jawRimY(0.998) + 0.0020));
      for (let i = 20; i >= 0; i--) {
        const th = lerp(0, 0.998, i / 20);
        ctx2.lineTo(px(th), py(jawRimY(th) - 0.0110));
      }
      for (let i = 1; i <= 20; i++) {
        const th = lerp(0, 0.998, i / 20);
        ctx2.lineTo(px(-th), py(jawRimY(th) - 0.0110));
      }
      ctx2.lineTo(px(-0.950), py(jawRimY(0.950) + 0.0190));
      ctx2.lineTo(px(-0.840), py(jawRimY(0.840) + 0.0245));
      for (let i = 16; i >= 1; i--) {
        const th = lerp(0.400, 0.875, i / 16);
        ctx2.lineTo(px(-th), py(jawRimY(th) + 0.0085));
      }
      ctx2.quadraticCurveTo(px(-0.355), py(0.0285), px(-0.285), py(0.0342));
      ctx2.bezierCurveTo(px(-0.165), py(0.0365), px(-0.098), py(0.0378), px(-0.104), py(0.0422));
      ctx2.quadraticCurveTo(px(-0.148), py(0.0480), px(-0.175), py(0.0560));
      ctx2.closePath();
      ctx2.fill();
      if (stroke && sw > 0) {
        ctx2.strokeStyle = stroke; ctx2.lineWidth = sw; ctx2.stroke();
      }
    };
    drawAnchorBeard(cg, hairCol, hairEdge, 2.2);
    drawAnchorBeard(rg, 'rgb(228,228,228)');
    drawAnchorBeard(bg, 'rgb(212,212,212)');

    cg.save();
    drawAnchorBeard(cg, 'rgba(0,0,0,0)');
    cg.clip();
    cg.strokeStyle = hairStroke; cg.lineWidth = 1.1;
    for (let i = -28; i <= 28; i++) {
      const th = i * 0.036;
      cg.beginPath();
      cg.moveTo(px(th), py(jawRimY(Math.abs(th)) + 0.056));
      cg.lineTo(px(th * 0.96), py(jawRimY(Math.abs(th)) - 0.008));
      cg.stroke();
    }
    cg.restore();
  }

  const map = new THREE.CanvasTexture(colCv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const roughnessMap = new THREE.CanvasTexture(rghCv); roughnessMap.anisotropy = 4;
  const bumpMap = new THREE.CanvasTexture(bmpCv); bumpMap.anisotropy = 4;
  const out = { map, roughnessMap, bumpMap };
  texCache.set(k, out);
  return out;
}

// ─────────────────────────── 1024x1024 Directional Hair-Strand & Golden Rim Texture ───────────────────────────
function buildHairStrandMaps(hairHex = TONY_PALETTE.hair, hairHiHex = TONY_PALETTE.hairHi, hairRimHex = TONY_PALETTE.hairRim) {
  const k = `tony-hair-maps-v4:${hairHex}:${hairHiHex}:${hairRimHex}`;
  if (texCache.has(k)) return texCache.get(k);

  const S = 1024;
  const colCv = document.createElement('canvas'); colCv.width = S; colCv.height = S;
  const cg = colCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = S; bmpCv.height = S;
  const bg = bmpCv.getContext('2d');

  // Deep espresso base matching #261109
  cg.fillStyle = hairHex; cg.fillRect(0, 0, S, S);
  bg.fillStyle = 'rgb(148,148,148)'; bg.fillRect(0, 0, S, S);

  const cGroove = '#110602';
  const cMid = hairHiHex;
  const cRim = hairRimHex;

  // Sharp parallel longitudinal strand grooves along U (crisp inked Marvel locks + subtle painted warm bevels!)
  for (let i = 0; i < 84; i++) {
    const v = (i / 84) * S;
    const isMajor = i % 7 === 0;
    const w = isMajor ? 5.8 : 2.0 + hash1(i * 3.1) * 1.6;
    const waveOff = (hash1(i * 7.3) - 0.5) * 12;

    cg.strokeStyle = isMajor ? '#0D0402' : 'rgba(14,5,2,0.78)';
    cg.lineWidth = w;
    cg.beginPath();
    cg.moveTo(0, v);
    cg.bezierCurveTo(S * 0.33, v + waveOff, S * 0.66, v - waveOff, S, v);
    cg.stroke();

    bg.strokeStyle = isMajor ? 'rgb(30,30,30)' : 'rgb(78,78,78)';
    bg.lineWidth = w * 1.15;
    bg.beginPath();
    bg.moveTo(0, v);
    bg.bezierCurveTo(S * 0.33, v + waveOff, S * 0.66, v - waveOff, S, v);
    bg.stroke();

    // Rich matte mahogany bevel right next to major groove (sculpted painterly volume!)
    if (i % 7 === 2) {
      cg.strokeStyle = cMid;
      cg.globalAlpha = 0.66 + hash1(i * 5.7) * 0.18;
      cg.lineWidth = 5.4;
      cg.beginPath();
      cg.moveTo(0, v + 5);
      cg.bezierCurveTo(S * 0.33, v + 5 + waveOff, S * 0.66, v + 5 - waveOff, S, v + 5);
      cg.stroke();
      bg.strokeStyle = 'rgb(218,218,218)';
      bg.lineWidth = 4.6;
      bg.beginPath();
      bg.moveTo(0, v + 5);
      bg.bezierCurveTo(S * 0.33, v + 5 + waveOff, S * 0.66, v + 5 - waveOff, S, v + 5);
      bg.stroke();
      cg.globalAlpha = 1.0;
    }
    // Crisp painted warm ochre edge accent along crests (matches 8b7c6a37.jpg WITHOUT emissive!)
    if (i % 10 === 3) {
      cg.strokeStyle = cRim;
      cg.globalAlpha = 0.40;
      cg.lineWidth = 3.2;
      cg.beginPath();
      cg.moveTo(S * 0.42, v + 7);
      cg.bezierCurveTo(S * 0.60, v + 7 + waveOff * 0.5, S * 0.78, v + 7 - waveOff * 0.5, S * 0.98, v + 7);
      cg.stroke();
      cg.globalAlpha = 1.0;
    }
  }

  // Crisp subtle stylized wave bands matching rich espresso #261109 hair (zero washed-out wood plank look!)
  const rg = cg.createLinearGradient(0, S * 0.25, 0, S * 0.75);
  rg.addColorStop(0, 'rgba(14,5,2,0.28)');
  rg.addColorStop(0.45, 'rgba(72,34,14,0.16)');
  rg.addColorStop(0.55, 'rgba(14,5,2,0.22)');
  rg.addColorStop(1, 'rgba(72,34,14,0.10)');
  cg.fillStyle = rg; cg.fillRect(0, 0, S, S);

  // Subtle dark cross-tip fade at roots (u=0)
  const tipG = cg.createLinearGradient(0, 0, S * 0.14, 0);
  tipG.addColorStop(0, 'rgba(16,6,2,0.45)');
  tipG.addColorStop(1, 'rgba(16,6,2,0)');
  cg.fillStyle = tipG; cg.fillRect(0, 0, S * 0.16, S);

  const map = new THREE.CanvasTexture(colCv); map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
  const bumpMap = new THREE.CanvasTexture(bmpCv);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping; bumpMap.anisotropy = 4;
  const out = { map, bumpMap };
  texCache.set(k, out);
  return out;
}

// Crisp clean-white sclera + vivid icy sky-blue radial iris (#7EB5EB -> #4A82BE, sharp #1A2B3E limbal ring!)
function buildEyeTextures(irisHex = TONY_PALETTE.iris) {
  const k = `eye-tex-v6:${irisHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const W = 512, H = 256;
  const colCv = document.createElement('canvas'); colCv.width = W; colCv.height = H;
  const cg = colCv.getContext('2d');
  const emCv = document.createElement('canvas'); emCv.width = W; emCv.height = H;
  const eg = emCv.getContext('2d');

  // Clean pure bright white sclera + subtle Pixar upper-eyelid ambient occlusion shadow band
  cg.fillStyle = '#F3F6FB'; cg.fillRect(0, 0, W, H);
  eg.fillStyle = '#1E232B'; eg.fillRect(0, 0, W, H);

  const cx = W * 0.5, cy = H * 0.5;
  const lidShadow = cg.createLinearGradient(0, cy - 36, 0, cy - 4);
  lidShadow.addColorStop(0, 'rgba(138,154,180,0.34)');
  lidShadow.addColorStop(1, 'rgba(138,154,180,0)');
  cg.fillStyle = lidShadow; cg.fillRect(0, 0, W, H);
  const sclGrad = cg.createRadialGradient(cx, cy, 44, cx, cy, 108);
  sclGrad.addColorStop(0, 'rgba(249,251,254,0)');
  sclGrad.addColorStop(0.84, 'rgba(232,236,244,0.10)');
  sclGrad.addColorStop(1, 'rgba(206,184,186,0.22)');
  cg.fillStyle = sclGrad; cg.fillRect(0, 0, W, H);

  // Calibrated for R=0.0255 eyeball & relaxed 2.4:1 horizontal almond opening
  const rx = 27.5, ry = 27.5;
  cg.save(); cg.translate(cx, cy);
  const custom = irisHex && irisHex !== TONY_PALETTE.iris;
  const cOuter = custom ? new THREE.Color(irisHex).multiplyScalar(0.68).getStyle() : '#4274A8';
  const cMid = custom ? new THREE.Color(irisHex).getStyle() : '#629ED8';
  const cInner = custom ? new THREE.Color(irisHex).lerp(new THREE.Color('#CBE6FF'), 0.45).getStyle() : '#7EB5EB';
  const cRing = '#1A2B3E';

  cg.beginPath(); cg.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  cg.fillStyle = cRing; cg.fill();

  const ig = cg.createRadialGradient(0, 2.5, 4, 0, 0, rx * 0.88);
  ig.addColorStop(0.0, '#B5E2FF');
  ig.addColorStop(0.36, cInner);
  ig.addColorStop(0.70, cMid);
  ig.addColorStop(0.92, cOuter);
  ig.addColorStop(1.0, cRing);
  cg.beginPath(); cg.ellipse(0, 0, rx * 0.88, ry * 0.88, 0, 0, Math.PI * 2);
  cg.fillStyle = ig; cg.fill();

  cg.save(); cg.clip();
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const len = 0.48 + hash1(i * 4.3) * 0.40;
    cg.strokeStyle = i % 2 === 0 ? 'rgba(224,244,255,0.40)' : 'rgba(20,42,68,0.34)';
    cg.lineWidth = i % 3 === 0 ? 1.3 : 0.85;
    cg.beginPath();
    cg.moveTo(Math.cos(a) * rx * 0.30, Math.sin(a) * ry * 0.30);
    cg.lineTo(Math.cos(a) * rx * len, Math.sin(a) * ry * len);
    cg.stroke();
  }
  cg.restore();

  // Signature bright lower-iris icy sky crescent
  cg.beginPath(); cg.ellipse(0, 4.8, rx * 0.56, ry * 0.32, 0, 0.14 * Math.PI, 0.86 * Math.PI);
  cg.strokeStyle = 'rgba(220,242,255,0.84)'; cg.lineWidth = 2.6; cg.stroke();

  // Crisp deep black pupil
  cg.beginPath(); cg.ellipse(0, 0, rx * 0.37, ry * 0.37, 0, 0, Math.PI * 2);
  cg.fillStyle = '#070B12'; cg.fill();

  // Gentle iris & sclera emissive floor so blue eyes stay vibrant and white sclera NEVER greys out
  eg.save(); eg.translate(cx, cy);
  const eig = eg.createRadialGradient(0, 2.5, rx * 0.34, 0, 0, rx * 0.88);
  eig.addColorStop(0.0, '#88C2F5');
  eig.addColorStop(0.60, '#558EC6');
  eig.addColorStop(1.0, '#101C2C');
  eg.beginPath(); eg.ellipse(0, 0, rx * 0.88, ry * 0.88, 0, 0, Math.PI * 2);
  eg.fillStyle = eig; eg.fill();
  eg.beginPath(); eg.ellipse(0, 0, rx * 0.38, ry * 0.38, 0, 0, Math.PI * 2);
  eg.fillStyle = '#000000'; eg.fill();
  eg.restore();

  // Gleaming crisp dual studio catchlights (Pixar/Zack D. life in eyes!)
  for (const ctx2 of [cg, eg]) {
    ctx2.fillStyle = '#FFFFFF';
    ctx2.beginPath(); ctx2.ellipse(rx * 0.30, -ry * 0.24, 6.2, 5.2, -0.35, 0, Math.PI * 2); ctx2.fill();
    ctx2.fillStyle = 'rgba(238,249,255,0.94)';
    ctx2.beginPath(); ctx2.ellipse(-rx * 0.24, ry * 0.25, 2.8, 2.4, 0, 0, Math.PI * 2); ctx2.fill();
  }
  cg.restore();

  const map = new THREE.CanvasTexture(colCv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const emissiveMap = new THREE.CanvasTexture(emCv); emissiveMap.colorSpace = THREE.SRGBColorSpace;
  const out = { map, emissiveMap };
  texCache.set(k, out);
  return out;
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

// ─────────────────────────── Full-Body Marvel 3D Procedural UV Texture Sets ───────────────────────────
function _makeMaps(colCv, rghCv, bmpCv, repX = 1, repY = 1) {
  const wrap = repX > 1 || repY > 1;
  const map = new THREE.CanvasTexture(colCv);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  if (wrap) { map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(repX, repY); }
  const roughnessMap = new THREE.CanvasTexture(rghCv);
  roughnessMap.anisotropy = 4;
  if (wrap) { roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping; roughnessMap.repeat.set(repX, repY); }
  const bumpMap = new THREE.CanvasTexture(bmpCv);
  bumpMap.anisotropy = 4;
  if (wrap) { bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping; bumpMap.repeat.set(repX, repY); }
  return { map, roughnessMap, bumpMap };
}

function _paintJerseyWeave(cg, rg, bg, W, H, baseHex, { pitch = 6, contrast = 0.045, rBase = 218 } = {}) {
  const base = new THREE.Color(baseHex);
  const dk = base.clone().multiplyScalar(1 - contrast * 2.2).getStyle();
  const lt = base.clone().lerp(new THREE.Color('#8BA6C4'), contrast * 1.4).getStyle();
  cg.fillStyle = baseHex; cg.fillRect(0, 0, W, H);
  rg.fillStyle = `rgb(${rBase},${rBase},${rBase})`; rg.fillRect(0, 0, W, H);
  bg.fillStyle = 'rgb(128,128,128)'; bg.fillRect(0, 0, W, H);
  // Subtle fine horizontal jersey knit wales & staggered V-loops
  for (let y = 0; y < H; y += pitch) {
    cg.fillStyle = (y / pitch) % 2 === 0 ? dk : lt;
    cg.globalAlpha = 0.24;
    cg.fillRect(0, y, W, 1.5);
    bg.fillStyle = (y / pitch) % 2 === 0 ? 'rgb(106,106,106)' : 'rgb(148,148,148)';
    bg.fillRect(0, y, W, 1.5);
  }
  for (let x = 0; x < W; x += pitch * 1.5) {
    cg.fillStyle = (Math.floor(x / (pitch * 1.5)) % 2 === 0) ? dk : lt;
    cg.globalAlpha = 0.14;
    cg.fillRect(x, 0, 1.2, H);
  }
  cg.globalAlpha = 1.0;
  // Soft painterly tonal mottling (hand-painted Arcane/Marvel surface feel, never flat digital solid!)
  for (let i = 0; i < 42; i++) {
    const cx = hash1(i * 11.3) * W, cy = hash1(i * 7.9) * H, rad = 40 + hash1(i * 3.7) * 90;
    const gr = cg.createRadialGradient(cx, cy, 4, cx, cy, rad);
    gr.addColorStop(0, i % 2 === 0 ? 'rgba(10,16,28,0.08)' : 'rgba(130,162,200,0.06)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    cg.fillStyle = gr; cg.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }
}

function _stitchLine(cg, bg, pts, { col = '#536A8A', width = 2.0, dash = [7, 5], groove = true } = {}) {
  cg.save(); bg.save();
  cg.lineCap = 'round'; cg.lineJoin = 'round';
  bg.lineCap = 'round'; bg.lineJoin = 'round';
  if (groove) {
    cg.strokeStyle = 'rgba(8,12,20,0.58)'; cg.lineWidth = width + 2.6;
    cg.beginPath(); pts.forEach(([x, y], i) => i ? cg.lineTo(x, y) : cg.moveTo(x, y)); cg.stroke();
    bg.strokeStyle = 'rgb(64,64,64)'; bg.lineWidth = width + 2.2;
    bg.beginPath(); pts.forEach(([x, y], i) => i ? bg.lineTo(x, y) : bg.moveTo(x, y)); bg.stroke();
  }
  cg.strokeStyle = col; cg.lineWidth = width; cg.setLineDash(dash);
  cg.beginPath(); pts.forEach(([x, y], i) => i ? cg.lineTo(x, y) : cg.moveTo(x, y)); cg.stroke();
  bg.strokeStyle = 'rgb(200,200,200)'; bg.lineWidth = width; bg.setLineDash(dash);
  bg.beginPath(); pts.forEach(([x, y], i) => i ? bg.lineTo(x, y) : bg.moveTo(x, y)); bg.stroke();
  cg.restore(); bg.restore();
}

function _comicFold(cg, bg, x0, y0, cx, cy, x1, y1, { alpha = 0.42, w = 3.2, hiAlpha = 0.14 } = {}) {
  cg.save(); cg.lineCap = 'round';
  // Soft shadow wedge
  cg.strokeStyle = `rgba(6,10,18,${alpha * 0.45})`; cg.lineWidth = w * 3.4;
  cg.beginPath(); cg.moveTo(x0, y0); cg.quadraticCurveTo(cx, cy, x1, y1); cg.stroke();
  // Crisp comic ink crease
  cg.strokeStyle = `rgba(6,10,18,${alpha})`; cg.lineWidth = w;
  cg.beginPath(); cg.moveTo(x0, y0); cg.quadraticCurveTo(cx, cy, x1, y1); cg.stroke();
  // Subtle painted cool ridge beside crease
  if (hiAlpha > 0) {
    cg.strokeStyle = `rgba(142,172,208,${hiAlpha})`; cg.lineWidth = w * 0.9;
    cg.beginPath(); cg.moveTo(x0, y0 - w * 1.4); cg.quadraticCurveTo(cx, cy - w * 1.4, x1, y1 - w * 1.4); cg.stroke();
  }
  cg.restore();
  if (bg) {
    bg.save(); bg.lineCap = 'round';
    bg.strokeStyle = 'rgb(62,62,62)'; bg.lineWidth = w * 1.5;
    bg.beginPath(); bg.moveTo(x0, y0); bg.quadraticCurveTo(cx, cy, x1, y1); bg.stroke();
    bg.strokeStyle = 'rgb(186,186,186)'; bg.lineWidth = w * 1.1;
    bg.beginPath(); bg.moveTo(x0, y0 - w * 1.5); bg.quadraticCurveTo(cx, cy - w * 1.5, x1, y1 - w * 1.5); bg.stroke();
    bg.restore();
  }
}

// ── Neck Anatomy Map (512x512): sternocleidomastoid tendons, clavicular notch, Adam's apple, under-chin cel shadow!
function paintNeckMaps(skinHex = TONY_PALETTE.skin) {
  const k = `tony-neck-maps-v1:${skinHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 512;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;

  cg.fillStyle = skinHex; cg.fillRect(0, 0, S, S);
  rg.fillStyle = 'rgb(208,208,208)'; rg.fillRect(0, 0, S, S);
  bg.fillStyle = 'rgb(128,128,128)'; bg.fillRect(0, 0, S, S);

  // Subtle side plane shading (viewer-left -X shadow plane matching 8b7c6a37.jpg!)
  const sideGrad = cg.createLinearGradient(px(0.18), 0, px(0.82), 0);
  sideGrad.addColorStop(0.0, 'rgba(92,38,24,0.34)');
  sideGrad.addColorStop(0.35, 'rgba(130,62,40,0.18)');
  sideGrad.addColorStop(0.54, 'rgba(248,210,180,0.08)');
  sideGrad.addColorStop(0.75, 'rgba(128,58,38,0.10)');
  sideGrad.addColorStop(1.0, 'rgba(92,38,24,0.28)');
  cg.fillStyle = sideGrad; cg.fillRect(0, 0, S, S);

  // Hard-edged graphic cast shadow under jaw/chin sweeping cleanly across top neck (v=0.70..1.0)
  cg.fillStyle = 'rgba(84,32,20,0.44)';
  cg.beginPath();
  cg.moveTo(0, 0); cg.lineTo(S, 0);
  cg.lineTo(S, py(0.72));
  cg.quadraticCurveTo(px(0.68), py(0.68), px(0.50), py(0.64));
  cg.quadraticCurveTo(px(0.32), py(0.68), 0, py(0.72));
  cg.closePath();
  cg.fill();

  // Sternocleidomastoid (SCM) V-tendon bands sweeping from behind ears down to suprasternal notch!
  for (const s of [-1, 1]) {
    // Tendon shadow flank
    cg.strokeStyle = 'rgba(104,44,28,0.38)'; cg.lineWidth = 10; cg.lineCap = 'round';
    cg.beginPath();
    cg.moveTo(px(0.50 + s * 0.145), py(0.86));
    cg.quadraticCurveTo(px(0.50 + s * 0.088), py(0.58), px(0.50 + s * 0.032), py(0.32));
    cg.stroke();
    // Crisp dark ink tendon accent line
    cg.strokeStyle = 'rgba(54,20,12,0.58)'; cg.lineWidth = 2.4;
    cg.beginPath();
    cg.moveTo(px(0.50 + s * 0.132), py(0.82));
    cg.quadraticCurveTo(px(0.50 + s * 0.078), py(0.56), px(0.50 + s * 0.028), py(0.34));
    cg.stroke();
    // Subtle warm ridge highlight on tendon belly
    cg.strokeStyle = 'rgba(248,210,180,0.22)'; cg.lineWidth = 6;
    cg.beginPath();
    cg.moveTo(px(0.50 + s * 0.118), py(0.78));
    cg.quadraticCurveTo(px(0.50 + s * 0.066), py(0.55), px(0.50 + s * 0.020), py(0.36));
    cg.stroke();
    bg.strokeStyle = 'rgb(192,192,192)'; bg.lineWidth = 9; bg.lineCap = 'round';
    bg.beginPath();
    bg.moveTo(px(0.50 + s * 0.118), py(0.78));
    bg.quadraticCurveTo(px(0.50 + s * 0.066), py(0.55), px(0.50 + s * 0.020), py(0.36));
    bg.stroke();
  }

  // Suprasternal (clavicular) notch hollow at base center
  const notch = cg.createRadialGradient(px(0.50), py(0.34), 3, px(0.50), py(0.34), 24);
  notch.addColorStop(0, 'rgba(72,26,18,0.48)');
  notch.addColorStop(1, 'rgba(72,26,18,0)');
  cg.fillStyle = notch; cg.fillRect(px(0.42), py(0.42), px(0.16), py(0.24) - py(0.42));

  // Subtle laryngeal / Adam's apple center diamond shadow + warm edge
  cg.fillStyle = 'rgba(116,48,30,0.26)';
  cg.beginPath();
  cg.ellipse(px(0.50), py(0.56), 11, 14, 0, 0, Math.PI * 2); cg.fill();
  cg.strokeStyle = 'rgba(248,212,182,0.26)'; cg.lineWidth = 2.6;
  cg.beginPath(); cg.moveTo(px(0.49), py(0.60)); cg.lineTo(px(0.51), py(0.55)); cg.stroke();

  // Posterior nape trapezius vertical comic ticks (visible in Panel 04!)
  cg.strokeStyle = 'rgba(66,26,16,0.38)'; cg.lineWidth = 2.4;
  for (const bu of [0.06, 0.94]) {
    cg.beginPath(); cg.moveTo(px(bu), py(0.84)); cg.lineTo(px(bu), py(0.24)); cg.stroke();
  }

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Upper Arm Skin Map (512x512): deltoid insertion V, bicep/tricep plane contours, sleeve-edge AO ──
function paintUpperArmMaps(skinHex = TONY_PALETTE.skin, side = 1) {
  const k = `tony-uarm-maps-v1:${skinHex}:${side}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 512;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;
  const latU = side > 0 ? 0.75 : 0.25; // outer arm
  const medU = side > 0 ? 0.25 : 0.75; // inner arm

  cg.fillStyle = skinHex; cg.fillRect(0, 0, S, S);
  rg.fillStyle = 'rgb(206,206,206)'; rg.fillRect(0, 0, S, S);
  bg.fillStyle = 'rgb(128,128,128)'; bg.fillRect(0, 0, S, S);

  // Graphic muscular tonal plane: warm bicep peak, cooler shaded tricep / medial groove
  const gMed = cg.createRadialGradient(px(medU), py(0.32), 16, px(medU), py(0.32), 140);
  gMed.addColorStop(0, 'rgba(98,42,28,0.28)'); gMed.addColorStop(1, 'rgba(98,42,28,0)');
  cg.fillStyle = gMed; cg.fillRect(0, 0, S, S);

  const gBic = cg.createRadialGradient(px(0.50), py(0.36), 8, px(0.50), py(0.36), 110);
  gBic.addColorStop(0, 'rgba(248,208,176,0.18)'); gBic.addColorStop(1, 'rgba(248,208,176,0)');
  cg.fillStyle = gBic; cg.fillRect(0, 0, S, S);

  // Subtle AO shadow right beneath the short sleeve cuff (v=0.40..0.52)
  const cuffAO = cg.createLinearGradient(0, py(0.54), 0, py(0.36));
  cuffAO.addColorStop(0, 'rgba(62,24,14,0.44)');
  cuffAO.addColorStop(0.5, 'rgba(92,38,22,0.18)');
  cuffAO.addColorStop(1, 'rgba(92,38,22,0)');
  cg.fillStyle = cuffAO; cg.fillRect(0, py(0.56), S, py(0.34) - py(0.56));

  // Lateral intermuscular septum & deltoid V-insertion (inspired by a160e77c.png, clean Marvel ink!)
  cg.lineCap = 'round';
  cg.strokeStyle = 'rgba(72,28,18,0.46)'; cg.lineWidth = 3.2;
  cg.beginPath();
  cg.moveTo(px(latU - side * 0.08), py(0.54));
  cg.quadraticCurveTo(px(latU), py(0.38), px(latU + side * 0.02), py(0.18));
  cg.stroke();
  // Short V-deltoid peek line
  cg.strokeStyle = 'rgba(54,20,12,0.52)'; cg.lineWidth = 2.6;
  cg.beginPath();
  cg.moveTo(px(latU - side * 0.09), py(0.49));
  cg.lineTo(px(latU), py(0.38));
  cg.lineTo(px(latU + side * 0.08), py(0.49));
  cg.stroke();
  bg.strokeStyle = 'rgb(74,74,74)'; bg.lineWidth = 6;
  bg.beginPath();
  bg.moveTo(px(latU), py(0.49)); bg.lineTo(px(latU), py(0.18)); bg.stroke();

  // Anterior bicep short/long head divider & distal tendon contour
  cg.strokeStyle = 'rgba(104,44,28,0.34)'; cg.lineWidth = 2.4;
  cg.beginPath();
  cg.moveTo(px(0.50), py(0.44));
  cg.quadraticCurveTo(px(0.50 + side * 0.03), py(0.28), px(0.50), py(0.14));
  cg.stroke();
  // Distal tricep horseshoe contour on back (u~0.0/1.0)
  for (const bu of [0.04, 0.96]) {
    cg.strokeStyle = 'rgba(68,28,18,0.40)'; cg.lineWidth = 2.6;
    cg.beginPath();
    cg.moveTo(px(bu), py(0.44));
    cg.quadraticCurveTo(px(bu < 0.5 ? 0.12 : 0.88), py(0.28), px(bu), py(0.16));
    cg.stroke();
  }
  // Subtle horizontal inner elbow crease ticks near v=0.07..0.11
  cg.strokeStyle = 'rgba(58,22,14,0.48)'; cg.lineWidth = 2.6;
  cg.beginPath();
  cg.moveTo(px(0.41), py(0.10)); cg.quadraticCurveTo(px(0.50), py(0.08), px(0.59), py(0.10)); cg.stroke();

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Forearm Skin Map (512x512): brachioradialis contour, cubital V-crease, wrist tendons ──
function paintForearmMaps(skinHex = TONY_PALETTE.skin, side = 1) {
  const k = `tony-forearm-maps-v1:${skinHex}:${side}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 512;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;
  const latU = side > 0 ? 0.75 : 0.25;

  cg.fillStyle = skinHex; cg.fillRect(0, 0, S, S);
  rg.fillStyle = 'rgb(208,208,208)'; rg.fillRect(0, 0, S, S);
  bg.fillStyle = 'rgb(128,128,128)'; bg.fillRect(0, 0, S, S);

  // Graphic muscular planes (brachioradialis highlight ridge + ulnar shadow underside!)
  const brachHi = cg.createLinearGradient(px(latU - 0.10), py(0.82), px(0.56), py(0.22));
  brachHi.addColorStop(0, 'rgba(248,210,180,0.16)');
  brachHi.addColorStop(1, 'rgba(248,210,180,0.0)');
  cg.fillStyle = brachHi; cg.fillRect(0, 0, S, S);

  const ulnaSh = cg.createLinearGradient(0, py(0.90), 0, py(0.10));
  ulnaSh.addColorStop(0, 'rgba(98,42,28,0.18)');
  ulnaSh.addColorStop(1, 'rgba(98,42,28,0.08)');
  cg.fillStyle = ulnaSh; cg.fillRect(px(0.86), 0, px(0.14), S); cg.fillRect(0, 0, px(0.14), S);

  cg.lineCap = 'round';
  // Sweeping brachioradialis comic ink separation line (a160e77c.png forearm anatomy!)
  cg.strokeStyle = 'rgba(66,26,16,0.46)'; cg.lineWidth = 2.8;
  cg.beginPath();
  cg.moveTo(px(latU), py(0.86));
  cg.quadraticCurveTo(px(lerp(latU, 0.50, 0.45)), py(0.58), px(lerp(latU, 0.50, 0.80)), py(0.14));
  cg.stroke();
  bg.strokeStyle = 'rgb(76,76,76)'; bg.lineWidth = 5;
  bg.beginPath();
  bg.moveTo(px(latU), py(0.86));
  bg.quadraticCurveTo(px(lerp(latU, 0.50, 0.45)), py(0.58), px(lerp(latU, 0.50, 0.80)), py(0.14));
  bg.stroke();

  // Secondary forearm extensor muscle contour
  cg.strokeStyle = 'rgba(84,34,20,0.34)'; cg.lineWidth = 2.2;
  cg.beginPath();
  cg.moveTo(px(latU + side * 0.06), py(0.76));
  cg.quadraticCurveTo(px(latU + side * 0.03), py(0.46), px(latU), py(0.16));
  cg.stroke();

  // Inner-elbow cubital fossa V-crease tick
  cg.strokeStyle = 'rgba(54,20,12,0.52)'; cg.lineWidth = 2.8;
  cg.beginPath();
  cg.moveTo(px(0.40), py(0.86));
  cg.quadraticCurveTo(px(0.50), py(0.78), px(0.60), py(0.86));
  cg.stroke();

  // Subtle palmaris longus / flexor wrist tendon ridges near wrist (v=0.05..0.32)
  for (const off of [-0.022, 0.018]) {
    cg.strokeStyle = 'rgba(72,28,18,0.34)'; cg.lineWidth = 1.9;
    cg.beginPath();
    cg.moveTo(px(0.50 + off), py(0.32));
    cg.lineTo(px(0.50 + off * 0.85), py(0.06));
    cg.stroke();
    bg.strokeStyle = 'rgb(176,176,176)'; bg.lineWidth = 3.2;
    bg.beginPath();
    bg.moveTo(px(0.50 + off), py(0.32));
    bg.lineTo(px(0.50 + off * 0.85), py(0.06));
    bg.stroke();
  }
  // Subtle wrist crease ticks
  cg.strokeStyle = 'rgba(66,26,16,0.36)'; cg.lineWidth = 2.0;
  cg.beginPath(); cg.moveTo(px(0.42), py(0.05)); cg.quadraticCurveTo(px(0.50), py(0.035), px(0.58), py(0.05)); cg.stroke();

  // Subtle dorsal olecranon (elbow point) crease on back
  for (const bu of [0.0, 1.0]) {
    cg.strokeStyle = 'rgba(66,26,16,0.38)'; cg.lineWidth = 2.2;
    cg.beginPath(); cg.moveTo(px(bu === 0 ? 0.02 : 0.92), py(0.88)); cg.lineTo(px(bu === 0 ? 0.08 : 0.98), py(0.82)); cg.stroke();
  }

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Hand Palm / Dorsal Tendon Map (256x256) ──
function paintPalmMaps(skinHex = TONY_PALETTE.skin) {
  const k = `tony-palm-maps-v1:${skinHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 256;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  cg.fillStyle = skinHex; cg.fillRect(0, 0, S, S);
  rg.fillStyle = 'rgb(212,212,212)'; rg.fillRect(0, 0, S, S);
  bg.fillStyle = 'rgb(128,128,128)'; bg.fillRect(0, 0, S, S);

  // Subtle extensor tendons & metacarpal shadow ticks fanning toward knuckles
  cg.lineCap = 'round';
  for (const kx of [0.22, 0.40, 0.60, 0.78]) {
    cg.strokeStyle = 'rgba(84,34,20,0.32)'; cg.lineWidth = 2.0;
    cg.beginPath(); cg.moveTo(S * lerp(0.50, kx, 0.35), S * 0.88); cg.lineTo(S * kx, S * 0.24); cg.stroke();
    bg.strokeStyle = 'rgb(178,178,178)'; bg.lineWidth = 3.0;
    bg.beginPath(); bg.moveTo(S * lerp(0.50, kx, 0.35), S * 0.88); bg.lineTo(S * kx, S * 0.24); bg.stroke();
    // Knuckle ridge ticks
    cg.strokeStyle = 'rgba(54,20,12,0.44)'; cg.lineWidth = 2.2;
    cg.beginPath(); cg.moveTo(S * (kx - 0.05), S * 0.22); cg.quadraticCurveTo(S * kx, S * 0.18, S * (kx + 0.05), S * 0.22); cg.stroke();
  }
  // Center hollow palm crease arc
  cg.strokeStyle = 'rgba(72,28,18,0.28)'; cg.lineWidth = 2.2;
  cg.beginPath(); cg.moveTo(S * 0.24, S * 0.46); cg.quadraticCurveTo(S * 0.50, S * 0.38, S * 0.76, S * 0.52); cg.stroke();
  cg.beginPath(); cg.moveTo(S * 0.62, S * 0.78); cg.quadraticCurveTo(S * 0.48, S * 0.56, S * 0.26, S * 0.42); cg.stroke();

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Fitted Navy Crew Tee Map (1024x1024): knitted jersey weave, double-stitch seams, pec/rib tension folds! ──
function paintShirtMaps(shirtHex = TONY_PALETTE.shirt) {
  const k = `tony-shirt-maps-v1:${shirtHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 1024;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;

  _paintJerseyWeave(cg, rg, bg, S, S, shirtHex, { pitch: 6, contrast: 0.05, rBase: 224 });

  // Graphic underarm / waist / lower-chest Marvel ambient occlusion planes!
  for (const sU of [0.25, 0.75]) {
    const pitAO = cg.createRadialGradient(px(sU), py(0.76), 14, px(sU), py(0.76), 150);
    pitAO.addColorStop(0, 'rgba(6,10,18,0.34)'); pitAO.addColorStop(1, 'rgba(6,10,18,0)');
    cg.fillStyle = pitAO; cg.fillRect(px(sU - 0.16), py(0.95), px(0.32), py(0.54) - py(0.95));
  }
  const hemAO = cg.createLinearGradient(0, py(0.18), 0, py(0.0));
  hemAO.addColorStop(0, 'rgba(6,10,18,0)'); hemAO.addColorStop(1, 'rgba(6,10,18,0.42)');
  cg.fillStyle = hemAO; cg.fillRect(0, py(0.18), S, py(0.0) - py(0.18));

  // Ribbed crew-neck top-stitch collar shadow arc (subtle real garment top-stitching!)
  cg.fillStyle = 'rgba(10,16,28,0.28)';
  cg.fillRect(0, py(1.0), S, py(0.915) - py(1.0));
  _stitchLine(cg, bg, [[0, py(0.935)], [S, py(0.935)]], { col: '#5B769B', width: 1.8, dash: [4, 4] });
  _stitchLine(cg, bg, [[0, py(0.922)], [S, py(0.922)]], { col: '#4A6386', width: 1.4, dash: [4, 4] });

  // Bottom hem twin-needle stitch band
  cg.fillStyle = 'rgba(10,16,28,0.22)'; cg.fillRect(0, py(0.068), S, py(0.0) - py(0.068));
  _stitchLine(cg, bg, [[0, py(0.056)], [S, py(0.056)]], { col: '#607BA0', width: 2.0, dash: [5, 4] });
  _stitchLine(cg, bg, [[0, py(0.040)], [S, py(0.040)]], { col: '#50698B', width: 1.6, dash: [5, 4] });

  // Vertical side torso seams + curved raglan / armhole shoulder seams!
  for (const sU of [0.25, 0.75]) {
    _stitchLine(cg, bg, [[px(sU), py(0.78)], [px(sU), py(0.05)]], { col: '#5B7599', width: 2.2, dash: [6, 5] });
    // Armhole raglan seam curves wrapping over shoulder!
    const dSign = sU > 0.5 ? -1 : 1;
    _stitchLine(cg, bg, [
      [px(sU), py(0.74)],
      [px(sU + dSign * 0.045), py(0.84)],
      [px(sU + dSign * 0.065), py(0.96)],
    ], { col: '#617BA0', width: 1.9, dash: [4, 4] });
    _stitchLine(cg, bg, [
      [px(sU), py(0.74)],
      [px(sU - dSign * 0.045), py(0.84)],
      [px(sU - dSign * 0.065), py(0.96)],
    ], { col: '#617BA0', width: 1.9, dash: [4, 4] });
  }

  // Heroic Marvel pectoral plate planes & tension folds (FRONT: u=0.50 center!)
  for (const s of [-1, 1]) {
    // Under-pec comic cel shadow crescent
    cg.fillStyle = 'rgba(8,12,22,0.34)';
    cg.beginPath();
    cg.moveTo(px(0.50 + s * 0.014), py(0.62));
    cg.quadraticCurveTo(px(0.50 + s * 0.088), py(0.545), px(0.50 + s * 0.175), py(0.64));
    cg.lineTo(px(0.50 + s * 0.165), py(0.59));
    cg.quadraticCurveTo(px(0.50 + s * 0.088), py(0.515), px(0.50 + s * 0.012), py(0.59));
    cg.closePath();
    cg.fill();
    _comicFold(cg, bg, px(0.50 + s * 0.016), py(0.608), px(0.50 + s * 0.088), py(0.556), px(0.50 + s * 0.172), py(0.635), { alpha: 0.48, w: 3.4, hiAlpha: 0.18 });
    // Upper chest subtle cool fabric highlight wedge
    cg.fillStyle = 'rgba(130,162,202,0.10)';
    cg.beginPath();
    cg.ellipse(px(0.50 + s * 0.085), py(0.73), 68, 42, s * -0.18, 0, Math.PI * 2);
    cg.fill();
    // Diagonal fabric pull creases radiating from armpit toward sternum / pec
    _comicFold(cg, bg, px(0.50 + s * 0.215), py(0.72), px(0.50 + s * 0.165), py(0.69), px(0.50 + s * 0.125), py(0.66), { alpha: 0.36, w: 2.6, hiAlpha: 0.10 });
    // Oblique / ribcage tension folds sweeping cleanly down toward waist!
    _comicFold(cg, bg, px(0.50 + s * 0.210), py(0.46), px(0.50 + s * 0.130), py(0.41), px(0.50 + s * 0.075), py(0.35), { alpha: 0.34, w: 2.8, hiAlpha: 0.12 });
    _comicFold(cg, bg, px(0.50 + s * 0.195), py(0.30), px(0.50 + s * 0.115), py(0.25), px(0.50 + s * 0.055), py(0.21), { alpha: 0.32, w: 2.6, hiAlpha: 0.10 });
    _comicFold(cg, bg, px(0.50 + s * 0.175), py(0.16), px(0.50 + s * 0.110), py(0.13), px(0.50 + s * 0.045), py(0.11), { alpha: 0.28, w: 2.4, hiAlpha: 0.08 });
  }
  // Center sternum valley fold
  _comicFold(cg, bg, px(0.50), py(0.75), px(0.502), py(0.64), px(0.50), py(0.56), { alpha: 0.36, w: 2.6, hiAlpha: 0.08 });
  // Faint ab-contour vertical drape creases
  _comicFold(cg, bg, px(0.46), py(0.48), px(0.455), py(0.34), px(0.465), py(0.22), { alpha: 0.22, w: 2.2, hiAlpha: 0.08 });
  _comicFold(cg, bg, px(0.54), py(0.48), px(0.545), py(0.34), px(0.535), py(0.22), { alpha: 0.22, w: 2.2, hiAlpha: 0.08 });

  // Back Panel Detail (u near 0.0 and 1.0 — visible cleanly in Panel 04!)
  _stitchLine(cg, bg, [[0, py(0.84)], [px(0.25), py(0.84)]], { col: '#4F6788', width: 2.0, dash: [6, 5] });
  _stitchLine(cg, bg, [[px(0.75), py(0.84)], [S, py(0.84)]], { col: '#4F6788', width: 2.0, dash: [6, 5] });
  // Central back spine crease & scapular tension lines
  _comicFold(cg, bg, px(0.008), py(0.84), px(0.006), py(0.52), px(0.008), py(0.18), { alpha: 0.42, w: 3.0, hiAlpha: 0.12 });
  _comicFold(cg, bg, px(0.992), py(0.84), px(0.994), py(0.52), px(0.992), py(0.18), { alpha: 0.42, w: 3.0, hiAlpha: 0.12 });
  _comicFold(cg, bg, px(0.18), py(0.72), px(0.11), py(0.65), px(0.04), py(0.58), { alpha: 0.34, w: 2.8, hiAlpha: 0.12 });
  _comicFold(cg, bg, px(0.82), py(0.72), px(0.89), py(0.65), px(0.96), py(0.58), { alpha: 0.34, w: 2.8, hiAlpha: 0.12 });
  _comicFold(cg, bg, px(0.16), py(0.32), px(0.09), py(0.27), px(0.03), py(0.23), { alpha: 0.28, w: 2.4, hiAlpha: 0.08 });
  _comicFold(cg, bg, px(0.84), py(0.32), px(0.91), py(0.27), px(0.97), py(0.23), { alpha: 0.28, w: 2.4, hiAlpha: 0.08 });

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Short Sleeve Map (512x512): jersey weave, double-stitched cuff hem, deltoid pull folds ──
function paintSleeveMaps(shirtHex = TONY_PALETTE.shirt, side = 1) {
  const k = `tony-sleeve-maps-v1:${shirtHex}:${side}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 512;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;
  const medU = side > 0 ? 0.25 : 0.75;

  _paintJerseyWeave(cg, rg, bg, S, S, shirtHex, { pitch: 5, contrast: 0.055, rBase: 224 });

  // Double-stitched sleeve cuff hem band
  cg.fillStyle = 'rgba(8,12,22,0.34)'; cg.fillRect(0, py(0.14), S, py(0.0) - py(0.14));
  _stitchLine(cg, bg, [[0, py(0.125)], [S, py(0.125)]], { col: '#5C7498', width: 2.4, dash: [6, 5] });
  _stitchLine(cg, bg, [[0, py(0.095)], [S, py(0.095)]], { col: '#4A6282', width: 2.0, dash: [6, 5] });

  // Inner underarm seam & AO
  const ao = cg.createRadialGradient(px(medU), py(0.56), 12, px(medU), py(0.56), 120);
  ao.addColorStop(0, 'rgba(6,10,18,0.46)'); ao.addColorStop(1, 'rgba(6,10,18,0)');
  cg.fillStyle = ao; cg.fillRect(0, 0, S, S);
  _stitchLine(cg, bg, [[px(medU), py(0.92)], [px(medU), py(0.04)]], { col: '#4E6586', width: 2.2, dash: [6, 5] });

  // Deltoid tension folds across outer sleeve!
  _comicFold(cg, bg, px(0.32), py(0.52), px(0.52), py(0.46), px(0.72), py(0.54), { alpha: 0.34, w: 2.8, hiAlpha: 0.14 });
  _comicFold(cg, bg, px(0.28), py(0.32), px(0.50), py(0.27), px(0.72), py(0.33), { alpha: 0.30, w: 2.4, hiAlpha: 0.10 });

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Tailored Navy Pants Pelvis Map (512x512): waistband, belt loops, front fly, slant pockets, rear pockets! ──
function paintPelvisMaps(pantsHex = TONY_PALETTE.pants) {
  const k = `tony-pelvis-maps-v1:${pantsHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 512;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;

  _paintJerseyWeave(cg, rg, bg, S, S, pantsHex, { pitch: 5, contrast: 0.055, rBase: 220 });

  // Tailored structured waistband band (matches waistBand torus y=0.044 -> v~0.79)
  cg.fillStyle = 'rgba(8,12,24,0.34)'; cg.fillRect(0, py(0.92), S, py(0.72) - py(0.92));
  _stitchLine(cg, bg, [[0, py(0.74)], [S, py(0.74)]], { col: '#4F6892', width: 2.2, dash: [6, 4] });
  _stitchLine(cg, bg, [[0, py(0.88)], [S, py(0.88)]], { col: '#4F6892', width: 2.0, dash: [6, 4] });

  // 5 Crisp stitched belt loops!
  for (const lu of [0.14, 0.36, 0.64, 0.86, 0.0]) {
    cg.fillStyle = 'rgba(20,28,48,0.88)';
    cg.fillRect(px(lu) - 6, py(0.90), 12, py(0.70) - py(0.90));
    cg.strokeStyle = 'rgba(8,12,22,0.72)'; cg.lineWidth = 1.6;
    cg.strokeRect(px(lu) - 6, py(0.90), 12, py(0.70) - py(0.90));
    _stitchLine(cg, bg, [[px(lu) - 3, py(0.89)], [px(lu) - 3, py(0.71)]], { col: '#56709B', width: 1.0, dash: [3, 3], groove: false });
    _stitchLine(cg, bg, [[px(lu) + 3, py(0.89)], [px(lu) + 3, py(0.71)]], { col: '#56709B', width: 1.0, dash: [3, 3], groove: false });
  }

  // Front gunmetal button + zipper fly J-stitch (u=0.50!)
  cg.fillStyle = '#3B4A62'; cg.beginPath(); cg.arc(px(0.50), py(0.81), 6.5, 0, Math.PI * 2); cg.fill();
  cg.strokeStyle = '#0D1320'; cg.lineWidth = 1.8; cg.stroke();
  cg.strokeStyle = '#7C94B8'; cg.lineWidth = 1.4;
  cg.beginPath(); cg.arc(px(0.50), py(0.81), 3.6, -0.6, 1.8); cg.stroke();
  _stitchLine(cg, bg, [
    [px(0.502), py(0.74)], [px(0.502), py(0.32)],
  ], { col: '#0A0F1A', width: 2.0, dash: [], groove: false });
  _stitchLine(cg, bg, [
    [px(0.526), py(0.73)], [px(0.526), py(0.38)], [px(0.514), py(0.31)], [px(0.500), py(0.28)],
  ], { col: '#56709B', width: 2.0, dash: [5, 4] });

  // Front slant pockets & bar-tack reinforcement stitches!
  for (const s of [-1, 1]) {
    _stitchLine(cg, bg, [
      [px(0.50 + s * 0.145), py(0.72)],
      [px(0.50 + s * 0.205), py(0.42)],
    ], { col: '#5B76A2', width: 2.4, dash: [6, 4] });
    // Diagonal inner hip fold crease
    _comicFold(cg, bg, px(0.50 + s * 0.04), py(0.26), px(0.50 + s * 0.14), py(0.20), px(0.50 + s * 0.22), py(0.14), { alpha: 0.44, w: 3.0, hiAlpha: 0.14 });
  }

  // Side outseams (u=0.25, 0.75)
  for (const sU of [0.25, 0.75]) {
    _stitchLine(cg, bg, [[px(sU), py(0.74)], [px(sU), py(0.02)]], { col: '#4F6892', width: 2.2, dash: [6, 5] });
  }

  // Rear yoke & stitched back patch pockets (visible cleanly in Panel 04!)
  _stitchLine(cg, bg, [[0, py(0.64)], [px(0.25), py(0.70)]], { col: '#546E98', width: 2.0, dash: [6, 4] });
  _stitchLine(cg, bg, [[px(0.75), py(0.70)], [S, py(0.64)]], { col: '#546E98', width: 2.0, dash: [6, 4] });
  for (const pu of [0.11, 0.89]) {
    const pw = 0.072;
    _stitchLine(cg, bg, [
      [px(pu - pw), py(0.58)], [px(pu + pw), py(0.58)],
      [px(pu + pw), py(0.28)], [px(pu), py(0.23)], [px(pu - pw), py(0.28)], [px(pu - pw), py(0.58)],
    ], { col: '#5B76A2', width: 2.0, dash: [5, 4] });
    _comicFold(cg, bg, px(pu - pw), py(0.54), px(pu), py(0.52), px(pu + pw), py(0.54), { alpha: 0.34, w: 2.4, hiAlpha: 0.10 });
  }
  // Rear center seam
  _stitchLine(cg, bg, [[px(0.004), py(0.72)], [px(0.004), py(0.04)]], { col: '#4E6790', width: 2.2, dash: [6, 5] });
  _stitchLine(cg, bg, [[px(0.996), py(0.72)], [px(0.996), py(0.04)]], { col: '#4E6790', width: 2.2, dash: [6, 5] });

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Thigh Pants Map (512x512): twill weave, double-stitch seams, quad/hip articulation creases ──
function paintThighMaps(pantsHex = TONY_PALETTE.pants, side = 1) {
  const k = `tony-thigh-maps-v1:${pantsHex}:${side}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 512;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;
  const outU = side > 0 ? 0.75 : 0.25;
  const inU = side > 0 ? 0.25 : 0.75;

  _paintJerseyWeave(cg, rg, bg, S, S, pantsHex, { pitch: 5, contrast: 0.055, rBase: 220 });

  // Double-stitched outer seam & clean inseam
  _stitchLine(cg, bg, [[px(outU - 0.008), py(0.98)], [px(outU - 0.008), py(0.02)]], { col: '#56709B', width: 2.2, dash: [7, 5] });
  _stitchLine(cg, bg, [[px(outU + 0.008), py(0.98)], [px(outU + 0.008), py(0.02)]], { col: '#486086', width: 1.8, dash: [7, 5] });
  _stitchLine(cg, bg, [[px(inU), py(0.96)], [px(inU), py(0.02)]], { col: '#4B638B', width: 2.0, dash: [7, 5] });

  // Quadriceps subtle sculpted plane highlight & lateral sweep shadow (a160e77c.png!)
  const qHi = cg.createRadialGradient(px(0.50 + side * 0.04), py(0.58), 10, px(0.50 + side * 0.04), py(0.58), 130);
  qHi.addColorStop(0, 'rgba(130,162,208,0.12)'); qHi.addColorStop(1, 'rgba(130,162,208,0)');
  cg.fillStyle = qHi; cg.fillRect(0, 0, S, S);
  // Hip-flexor whisker folds & distal knee tension line
  _comicFold(cg, bg, px(inU), py(0.84), px(lerp(inU, 0.50, 0.6)), py(0.76), px(0.50 + side * 0.08), py(0.72), { alpha: 0.42, w: 3.0, hiAlpha: 0.14 });
  _comicFold(cg, bg, px(inU), py(0.68), px(lerp(inU, 0.50, 0.5)), py(0.62), px(0.50), py(0.60), { alpha: 0.30, w: 2.4, hiAlpha: 0.10 });
  _comicFold(cg, bg, px(0.40), py(0.14), px(0.50), py(0.11), px(0.60), py(0.14), { alpha: 0.34, w: 2.6, hiAlpha: 0.10 });
  // Hamstring back crease near top
  for (const bu of [0.06, 0.94]) {
    _comicFold(cg, bg, px(bu), py(0.80), px(bu < 0.5 ? 0.14 : 0.86), py(0.76), px(bu < 0.5 ? 0.22 : 0.78), py(0.78), { alpha: 0.36, w: 2.8, hiAlpha: 0.10 });
  }

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Shin Pants Map (512x512): knee articulation folds, back-of-knee creases, calf contour, ankle taper ──
function paintShinMaps(pantsHex = TONY_PALETTE.pants, side = 1) {
  const k = `tony-shin-maps-v1:${pantsHex}:${side}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 512;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;
  const outU = side > 0 ? 0.75 : 0.25;
  const inU = side > 0 ? 0.25 : 0.75;

  _paintJerseyWeave(cg, rg, bg, S, S, pantsHex, { pitch: 5, contrast: 0.055, rBase: 220 });
  _stitchLine(cg, bg, [[px(outU - 0.008), py(0.98)], [px(outU - 0.008), py(0.04)]], { col: '#56709B', width: 2.2, dash: [7, 5] });
  _stitchLine(cg, bg, [[px(outU + 0.008), py(0.98)], [px(outU + 0.008), py(0.04)]], { col: '#486086', width: 1.8, dash: [7, 5] });
  _stitchLine(cg, bg, [[px(inU), py(0.96)], [px(inU), py(0.04)]], { col: '#4B638B', width: 2.0, dash: [7, 5] });

  // Front knee patella framing crescent creases
  _comicFold(cg, bg, px(0.38), py(0.84), px(0.50), py(0.80), px(0.62), py(0.84), { alpha: 0.42, w: 3.0, hiAlpha: 0.14 });
  _comicFold(cg, bg, px(0.41), py(0.75), px(0.50), py(0.73), px(0.59), py(0.75), { alpha: 0.30, w: 2.4, hiAlpha: 0.10 });
  // Back-of-knee popliteal horizontal folds (visible in Panel 04!)
  for (const bu of [0.0, 1.0]) {
    const dx = bu === 0 ? 0.14 : -0.14;
    _comicFold(cg, bg, px(bu), py(0.86), px(bu + dx * 0.5), py(0.84), px(bu + dx), py(0.87), { alpha: 0.44, w: 3.0, hiAlpha: 0.10 });
    _comicFold(cg, bg, px(bu), py(0.77), px(bu + dx * 0.4), py(0.76), px(bu + dx * 0.8), py(0.78), { alpha: 0.32, w: 2.4, hiAlpha: 0.08 });
    // Calf gastrocnemius plane shadow divider
    _comicFold(cg, bg, px(bu + dx * 0.25), py(0.62), px(bu + dx * 0.15), py(0.46), px(bu), py(0.32), { alpha: 0.34, w: 2.6, hiAlpha: 0.10 });
  }
  // Ankle stacking folds + ribbed hem cuff stitch
  _comicFold(cg, bg, px(0.28), py(0.20), px(0.50), py(0.16), px(0.72), py(0.21), { alpha: 0.38, w: 2.6, hiAlpha: 0.12 });
  _comicFold(cg, bg, px(0.26), py(0.11), px(0.50), py(0.08), px(0.74), py(0.12), { alpha: 0.42, w: 2.8, hiAlpha: 0.12 });
  _stitchLine(cg, bg, [[0, py(0.065)], [S, py(0.065)]], { col: '#5B76A2', width: 2.2, dash: [6, 4] });

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Layered Sneaker Upper Map (512x512): vamp perforations, stitched quarter panels, cyan wing piping, heel counter! ──
function paintShoeMaps(shoeHex = TONY_PALETTE.shoes, cyanHex = TONY_PALETTE.cyan) {
  const k = `tony-shoe-maps-v1:${shoeHex}:${cyanHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const S = 512;
  const colCv = document.createElement('canvas'); colCv.width = colCv.height = S; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = rghCv.height = S; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = bmpCv.height = S; const bg = bmpCv.getContext('2d');
  const px = (u) => u * S, py = (v) => (1 - v) * S;

  _paintJerseyWeave(cg, rg, bg, S, S, shoeHex, { pitch: 4, contrast: 0.045, rBase: 196 });

  // Stitched dark mudguard rim along base (v=0..0.20)
  cg.fillStyle = '#151E2E'; cg.fillRect(0, py(0.20), S, py(0.0) - py(0.20));
  _stitchLine(cg, bg, [[0, py(0.20)], [S, py(0.20)]], { col: '#5C7498', width: 2.4, dash: [6, 5] });

  // Front toe-box vamp overlay + subtle micro-perforation dots (u=0.66..0.98)
  cg.fillStyle = 'rgba(18,26,40,0.45)';
  cg.beginPath(); cg.moveTo(px(0.64), py(0.20)); cg.quadraticCurveTo(px(0.72), py(0.56), px(0.98), py(0.46));
  cg.lineTo(px(1.0), py(0.20)); cg.closePath(); cg.fill();
  _stitchLine(cg, bg, [[px(0.64), py(0.20)], [px(0.74), py(0.52)], [px(0.94), py(0.46)]], { col: '#627CA2', width: 2.2, dash: [5, 4] });
  cg.fillStyle = 'rgba(8,12,20,0.72)';
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
    cg.beginPath(); cg.arc(px(0.74 + c * 0.045), py(0.30 + r * 0.055), 2.8, 0, Math.PI * 2); cg.fill();
  }

  // Sharp athletic quarter wing stripe with matte muted cyan accent!
  cg.fillStyle = '#182334';
  cg.beginPath();
  cg.moveTo(px(0.28), py(0.24)); cg.lineTo(px(0.62), py(0.58)); cg.lineTo(px(0.56), py(0.66)); cg.lineTo(px(0.20), py(0.32)); cg.closePath(); cg.fill();
  cg.strokeStyle = cyanHex; cg.globalAlpha = 0.78; cg.lineWidth = 5.5;
  cg.beginPath(); cg.moveTo(px(0.26), py(0.26)); cg.lineTo(px(0.61), py(0.60)); cg.stroke();
  cg.globalAlpha = 1.0;

  // Structured heel counter panel + collar padding stitch (u=0..0.30)
  cg.fillStyle = '#162030';
  cg.beginPath(); cg.moveTo(0, py(0.20)); cg.lineTo(px(0.26), py(0.20)); cg.quadraticCurveTo(px(0.30), py(0.58), px(0.20), py(0.86)); cg.lineTo(0, py(0.86)); cg.closePath(); cg.fill();
  _stitchLine(cg, bg, [[px(0.26), py(0.20)], [px(0.28), py(0.58)], [px(0.20), py(0.84)]], { col: '#607BA0', width: 2.2, dash: [5, 4] });
  _stitchLine(cg, bg, [[0, py(0.88)], [px(0.46), py(0.82)]], { col: '#6A84AA', width: 2.4, dash: [6, 4] });

  // Eyestay metallic eyelet rings along lace ridge
  for (const eu of [0.46, 0.56, 0.66]) {
    const ey = lerp(0.80, 0.62, (eu - 0.46) / 0.20);
    cg.fillStyle = '#4B5E78'; cg.beginPath(); cg.arc(px(eu), py(ey), 6.5, 0, Math.PI * 2); cg.fill();
    cg.fillStyle = '#101622'; cg.beginPath(); cg.arc(px(eu), py(ey), 3.4, 0, Math.PI * 2); cg.fill();
  }

  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

// ── Sneaker Midsole Groove Map (512x128): matte off-white rubber bevel & vertical foxing ticks! ──
function paintSoleMaps(soleHex = TONY_PALETTE.shoeSole) {
  const k = `tony-sole-maps-v1:${soleHex}`;
  if (texCache.has(k)) return texCache.get(k);
  const W = 512, H = 128;
  const colCv = document.createElement('canvas'); colCv.width = W; colCv.height = H; const cg = colCv.getContext('2d');
  const rghCv = document.createElement('canvas'); rghCv.width = W; rghCv.height = H; const rg = rghCv.getContext('2d');
  const bmpCv = document.createElement('canvas'); bmpCv.width = W; bmpCv.height = H; const bg = bmpCv.getContext('2d');

  cg.fillStyle = soleHex; cg.fillRect(0, 0, W, H);
  rg.fillStyle = 'rgb(208,208,208)'; rg.fillRect(0, 0, W, H);
  bg.fillStyle = 'rgb(142,142,142)'; bg.fillRect(0, 0, W, H);

  // Recessed horizontal midsole accent groove
  cg.fillStyle = 'rgba(42,56,74,0.34)'; cg.fillRect(0, H * 0.42, W, H * 0.14);
  bg.fillStyle = 'rgb(64,64,64)'; bg.fillRect(0, H * 0.42, W, H * 0.14);
  // Subtle vertical foxing rib grooves along sole
  for (let x = 16; x < W; x += 22) {
    cg.fillStyle = 'rgba(38,50,66,0.22)'; cg.fillRect(x, H * 0.58, 3.5, H * 0.36);
    bg.fillStyle = 'rgb(76,76,76)'; bg.fillRect(x, H * 0.58, 3.5, H * 0.36);
  }
  const out = _makeMaps(colCv, rghCv, bmpCv);
  texCache.set(k, out);
  return out;
}

export const SKIN_MAT = (color = TONY_PALETTE.skin) => {
  const skinMaps = proceduralMaps('skin', { size: 128, repeat: [2, 2], strength: 0.08 });
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.80,
    metalness: 0.0,
    specularIntensity: 0.08,
    normalMap: skinMaps.normalMap,
    normalScale: new THREE.Vector2(0.025, 0.025),
    sheen: 0.04,
    sheenRoughness: 0.90,
    sheenColor: new THREE.Color('#E8BEA2'),
    clearcoat: 0.0,
    envMapIntensity: 0.14,
  });
  return applyArcaneCelRamp(mat, {
    shadowTint: '#D6947A',
    warmRim: '#ECC09E',
    coolRim: '#6BA2CF',
    sssColor: '#F4865E',
    sssStr: 0.22,
    rimStr: 0.14,
    specScale: 0.06,
    inkCol: '#1A0E0A',
    inkStr: 0.42,
    inkLo: 0.82,
    inkHi: 0.94,
    rampLo: 0.18,
    rampHi: 0.34,
    blend: 0.74,
    cacheKey: 'marvel-skin-body-v7',
  });
};

// ─────────────────────────── Clean Parametric Geometry Builders ───────────────────────────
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
  const sC = pos.length / 3; c0.copy(centers[0]); pos.push(c0.x, c0.y, c0.z); uv.push(0, 0.5);
  const eC = pos.length / 3; c0.copy(centers[tubularSegs]); pos.push(c0.x, c0.y, c0.z); uv.push(1, 0.5);
  for (let j = 0; j < radialSegs; j++) {
    if (flip) { idx.push(sC, j, j + 1); idx.push(eC, tubularSegs * stride + j + 1, tubularSegs * stride + j); }
    else { idx.push(sC, j + 1, j); idx.push(eC, tubularSegs * stride + j, tubularSegs * stride + j + 1); }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Compute outward surface normal on our parametric head analytically via finite differences
function evalHeadNormal(theta, y, face = true) {
  const eT = 0.004, eY = 0.0008;
  const p = evalHeadPoint(theta, y, face);
  const pT = evalHeadPoint(theta + eT, y, face);
  const pY = evalHeadPoint(theta, y + eY, face);
  const tx = pT[0] - p[0], ty = pT[1] - p[1], tz = pT[2] - p[2];
  const ux = pY[0] - p[0], uy = pY[1] - p[1], uz = pY[2] - p[2];
  let nx = ty * uz - tz * uy, ny = tz * ux - tx * uz, nz = tx * uy - ty * ux;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

// Flush sculpted brow slab hugging exact parametric head surface (calm bold confident Image-7 brow line!)
function buildBrowRibbonGeo(s) {
  const uSteps = 22, vSteps = 5;
  const W = uSteps + 1, H = vSteps + 1;
  const frontPos = [], backPos = [], uvs = [], idx = [];
  const fIdx = (i, j) => i * H + j;
  for (let i = 0; i <= uSteps; i++) {
    const u = i / uSteps;
    // Viewer-left (-1) calm firm slightly sloped bar; viewer-right (+1) subtle smooth outer arch (ZERO sharp /\ peak!)
    const theta = s * lerp(0.072, 0.565, u);
    const yMid = s > 0
      ? (u < 0.72
          ? lerp(0.1538, 0.1636, Math.pow(u / 0.72, 0.95))
          : lerp(0.1636, 0.1592, (u - 0.72) / 0.28))
      : (u < 0.72
          ? lerp(0.1532, 0.1578, u / 0.72)
          : lerp(0.1578, 0.1558, (u - 0.72) / 0.28));
    const halfH = u < 0.72
      ? lerp(0.0066, 0.0052, u / 0.72)
      : lerp(0.0052, 0.0014, Math.pow((u - 0.72) / 0.28, 0.90));
    const innerSkew = sstep(0.10, 0.0, u) * 0.016 * s;
    for (let j = 0; j <= vSteps; j++) {
      const v = j / vSteps;
      const thOff = innerSkew * (v - 0.5);
      const y = yMid + (v - 0.5) * 2 * halfH;
      const p = evalHeadPoint(theta + thOff, y, true);
      const n = evalHeadNormal(theta + thOff, y, true);
      const edgeV = Math.sin(v * Math.PI);
      const edgeU = sstep(0.0, 0.05, u) * (1 - sstep(0.90, 1.0, u));
      const h = 0.0005 + 0.0019 * Math.pow(edgeV, 0.45) * edgeU;
      frontPos.push(p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h);
      backPos.push(p[0] - n[0] * 0.0012, p[1] - n[1] * 0.0012, p[2] - n[2] * 0.0012);
      uvs.push(u, v);
    }
  }
  const nV = W * H;
  const pos = [...frontPos, ...backPos];
  const uv = [...uvs, ...uvs];
  const flip = s < 0;
  const qF = (a, b, c, d) => flip ? idx.push(a, d, b, b, d, c) : idx.push(a, b, d, b, c, d);
  for (let i = 0; i < uSteps; i++) {
    for (let j = 0; j < vSteps; j++) {
      const a = fIdx(i, j), b = fIdx(i + 1, j), c = fIdx(i + 1, j + 1), d = fIdx(i, j + 1);
      qF(a, b, c, d);
      if (flip) idx.push(a + nV, b + nV, d + nV, b + nV, c + nV, d + nV);
      else idx.push(a + nV, d + nV, b + nV, b + nV, d + nV, c + nV);
    }
  }
  for (let i = 0; i < uSteps; i++) {
    qF(fIdx(i + 1, 0), fIdx(i, 0), fIdx(i, 0) + nV, fIdx(i + 1, 0) + nV);
    qF(fIdx(i, vSteps), fIdx(i + 1, vSteps), fIdx(i + 1, vSteps) + nV, fIdx(i, vSteps) + nV);
  }
  for (let j = 0; j < vSteps; j++) {
    qF(fIdx(0, j), fIdx(0, j + 1), fIdx(0, j + 1) + nV, fIdx(0, j) + nV);
    qF(fIdx(uSteps, j + 1), fIdx(uSteps, j), fIdx(uSteps, j) + nV, fIdx(uSteps, j + 1) + nV);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Smooth anatomical sculpted ear (torus rotated strictly into YZ plane — ZERO sideways horn spikes!)
function buildSculptedEar(s, skinMat) {
  const g = new THREE.Group();
  const earGeo = sculpt(`tony-ear-v5-${s}`, (p) => {
    const x = p[0] * s;
    const y = p[1], z = p[2];
    let d = ellipsoid([x, y, z], [0.004, 0.000, -0.002], [0.011, 0.036, 0.022]);
    // Outer helix rim strictly in the YZ plane (axis along X!)
    d = smin(d, torus([y, x - 0.007, z + 0.002], [0.004, 0.0, 0.0], 0.019, 0.0052), 0.006);
    // Smooth ear lobe tucked naturally underneath
    d = smin(d, ellipsoid([x, y, z], [0.005, -0.028, 0.001], [0.0075, 0.011, 0.010]), 0.006);
    // Recessed concha bowl facing smoothly outward/forward
    d = ssub(d, ellipsoid([x, y, z], [0.014, -0.002, 0.002], [0.0082, 0.016, 0.010]), 0.0045);
    // Flat clean attachment back face flush against head side
    d = smax(d, -x - 0.008, 0.005);
    return d;
  }, [[-0.022, -0.048, -0.034], [0.024, 0.048, 0.030]], 0.0024, null, { smooth: 2 });
  const earMesh = new THREE.Mesh(earGeo, skinMat);
  earMesh.castShadow = false; earMesh.receiveShadow = true;
  g.add(earMesh);

  // Painted inner ear concha shadow + subtle comic ink antihelix/tragus matching 8b7c6a37.jpg!
  const inkMat = new THREE.MeshBasicMaterial({ color: '#38160C' });
  const conchaShade = new THREE.Mesh(
    new THREE.SphereGeometry(0.011, 10, 8),
    new THREE.MeshBasicMaterial({ color: '#6E3224', transparent: true, opacity: 0.42 })
  );
  conchaShade.scale.set(0.32, 1.12, 0.86);
  conchaShade.position.set(s * 0.0082, -0.001, 0.001);
  g.add(conchaShade);
  const antiHelixPts = [
    [s * 0.0092, 0.020, 0.005],
    [s * 0.0124, 0.011, -0.005],
    [s * 0.0115, -0.004, -0.006],
    [s * 0.0092, -0.016, 0.001],
  ];
  const ah = new THREE.Mesh(taperedTube(antiHelixPts, (u) => [0.0008 + 0.0004 * Math.sin(u * Math.PI), 0.0006], 12, 5), inkMat);
  const helixPts = [
    [s * 0.0068, 0.024, 0.003],
    [s * 0.0086, 0.019, -0.010],
    [s * 0.0080, 0.000, -0.014],
    [s * 0.0066, -0.019, -0.008],
  ];
  const hlx = new THREE.Mesh(taperedTube(helixPts, (u) => [0.00065, 0.0005], 12, 5), inkMat);
  const tragusPts = [
    [s * 0.0094, 0.005, 0.009],
    [s * 0.0102, -0.002, 0.008],
    [s * 0.0092, -0.009, 0.008],
  ];
  const tr = new THREE.Mesh(taperedTube(tragusPts, () => [0.0006, 0.0005], 8, 5), inkMat);
  g.add(ah, hlx, tr);
  return { group: g, meshes: [earMesh, conchaShade, ah, hlx, tr] };
}

// Sculpted smooth beveled hair wave ribbon with clean longitudinal UVs (u along length, v across crest!)
function sculptedHairLock(points, widthFn, heightFn, tubularSegs = 28) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const radialProfile = [
    [-1.00, -0.36],
    [-0.86, 0.14],
    [-0.56, 0.68],
    [-0.22, 0.96],
    [0.00, 1.00],
    [0.22, 0.96],
    [0.56, 0.68],
    [0.86, 0.14],
    [1.00, -0.36],
    [0.00, -0.72],
  ];
  const radialSegs = radialProfile.length;
  const pos = [], uv = [], idx = [], centers = [];
  const upRef = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    const c = curve.getPointAt(u);
    const tan = curve.getTangentAt(u).normalize();
    const out = new THREE.Vector3(c.x, c.y - 0.170, c.z + 0.014);
    if (out.lengthSq() < 1e-4) out.copy(upRef);
    out.normalize();
    const side = new THREE.Vector3().crossVectors(out, tan).normalize();
    const ridge = new THREE.Vector3().crossVectors(tan, side).normalize();
    if (ridge.dot(out) < 0) ridge.negate();
    centers.push(c.clone());
    const w = Math.max(0.0008, widthFn(u));
    const h = Math.max(0.0008, heightFn(u));
    for (let j = 0; j < radialSegs; j++) {
      const [px, py] = radialProfile[j];
      pos.push(
        c.x + side.x * (px * w) + ridge.x * (py * h),
        c.y + side.y * (px * w) + ridge.y * (py * h),
        c.z + side.z * (px * w) + ridge.z * (py * h),
      );
      uv.push(u, j / radialSegs);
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
  const sC = pos.length / 3; pos.push(centers[0].x, centers[0].y, centers[0].z); uv.push(0, 0.5);
  const eC = pos.length / 3; pos.push(centers[tubularSegs].x, centers[tubularSegs].y, centers[tubularSegs].z); uv.push(1, 0.5);
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    const base = tubularSegs * radialSegs;
    if (flip) { idx.push(sC, j, jn); idx.push(eC, base + jn, base + j); }
    else { idx.push(sC, jn, j); idx.push(eC, base + j, base + jn); }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Build ONE cohesive solid sculpted pompadour hair mass (ZERO detached worm tubes or slits!),
// sculpted with lush sweeping arcs & rounded clean temple transition matching 8b7c6a37.jpg!
function buildCohesivePompadourGeo() {
  const k = 'tony-pompadour-solid-v6';
  if (geoCache.has(k)) return geoCache.get(k);

  const geo = mesh((p) => {
    const x = p[0], y = p[1], z = p[2];
    const ax = Math.abs(x);

    // Core thick smooth skull dome hugging widened cranium & temples cleanly
    let d = ellipsoid(p, [0, 0.178, -0.012], [0.100, 0.104, 0.112]);
    // Lush sweeping asymmetric pompadour waves (zero flat box shelf!)
    d = smin(d, ellipsoid(p, [0.004, 0.244, 0.016], [0.094, 0.048, 0.088]), 0.032);
    d = smin(d, ellipsoid(p, [0.044, 0.248, 0.008], [0.068, 0.046, 0.078]), 0.028);
    d = smin(d, ellipsoid(p, [-0.046, 0.236, 0.012], [0.058, 0.044, 0.074]), 0.028);
    d = smin(d, ellipsoid(p, [0.000, 0.244, 0.056], [0.078, 0.036, 0.040]), 0.028);
    // Flush side temple hair tapering seamlessly into painted sideburns (ZERO hanging side flaps!)
    for (const s of [-1, 1]) {
      d = smin(d, ellipsoid(p, [s * 0.080, 0.176, 0.010], [0.020, 0.048, 0.044]), 0.020);
      d = smin(d, capsule(p, [s * 0.078, 0.174, 0.020], [s * 0.078, 0.128, 0.012], 0.012, 0.006), 0.014);
    }
    // Smooth occipital back volume tapering cleanly into nape
    d = smin(d, ellipsoid(p, [0, 0.148, -0.068], [0.085, 0.066, 0.056]), 0.028);

    // Rich carved sweeping diagonal wave channels matching 8b7c6a37.jpg pompadour texture!
    const frontCrown = sstep(0.198, 0.228, y) * sstep(-0.08, 0.06, z + 0.03);
    const waveCoord = (x * 58 - y * 24 + z * 28) + Math.sin(z * 18 + x * 12) * 1.1;
    d += 0.0048 * Math.pow(Math.abs(Math.sin(waveCoord * 0.92)), 1.55) * frontCrown;
    // Secondary crisp side sweep grooves along temples
    const sideMask = sstep(0.066, 0.084, ax) * sstep(0.145, 0.225, y) * (1 - sstep(0.24, 0.27, y));
    d += 0.0020 * Math.pow(Math.sin(y * 84 + z * 30), 2.0) * sideMask;

    // Crisp slightly-squared masculine forehead hairline matching paintTonyFaceMaps()!
    const frontMask = sstep(0.010, 0.056, z);
    const templeDrop = sstep(0.066, 0.082, ax) * 0.044 + sstep(0.082, 0.098, ax) * 0.038;
    const backNapeY = 0.084 + 0.118 * sstep(-0.064, 0.054, z);
    const frontLineY = 0.203 - templeDrop * frontMask;
    const hairlineY = lerp(backNapeY, frontLineY, frontMask);
    d = smax(d, -(y - hairlineY), 0.0085);

    // Clean cutouts behind/around both sculpted ears
    for (const s of [-1, 1]) {
      d = ssub(d, ellipsoid(p, [s * 0.096, 0.132, -0.010], [0.029, 0.044, 0.030]), 0.0080);
    }
    return d;
  }, [[-0.130, 0.068, -0.146], [0.130, 0.312, 0.132]], 0.0036, null, { smooth: 2 });

  const pArr = geo.getAttribute('position').array;
  const nV = pArr.length / 3;
  const uv = new Float32Array(nV * 2);
  for (let i = 0; i < nV; i++) {
    const px = pArr[i * 3], py = pArr[i * 3 + 1], pz = pArr[i * 3 + 2];
    uv[i * 2] = (px * 2.4 - pz * 2.6) + 0.5;
    uv[i * 2 + 1] = (py * 4.4 + px * 1.6) + 0.5;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geoCache.set(k, geo);
  return geo;
}

// Relaxed horizontal almond eyelid shell sealed tightly around eyeball (ZERO sclera ring peeking under eye!)
function buildAlmondLidGeo(s, isUpper, { R = 0.0262, hw = 0.0205, openY = 0.0052, lowY = -0.0044, thick = 0.0014, uSegs = 24, vSegs = 8 } = {}) {
  const outerPos = [], innerPos = [], idx = [];
  const W = uSegs + 1, H = vSegs + 1;
  const fIdx = (i, j) => i * H + j;

  const evalRimY = (t) => {
    const tilt = lerp(-0.0012, 0.0012, t);
    const skewArch = Math.pow(Math.sin(Math.pow(t, isUpper ? 0.88 : 1.08) * Math.PI), 0.78);
    if (isUpper) return tilt + openY * skewArch;
    return tilt + lowY * skewArch;
  };
  const evalOuterY = (t) => {
    const rimY = evalRimY(t);
    const span = isUpper ? 0.0175 : 0.0145;
    return rimY + (isUpper ? span : -span) * (0.76 + 0.24 * Math.sin(t * Math.PI));
  };

  for (let i = 0; i <= uSegs; i++) {
    const u = i / Math.max(1, uSegs);
    const tx = lerp(-1.32, 1.32, u);
    const xLocal = s * tx * hw;
    const tClamped = clamp((tx + 1) * 0.5, 0, 1);
    const yRim = evalRimY(tClamped);
    const yOut = evalOuterY(tClamped);
    for (let j = 0; j <= vSegs; j++) {
      const v = j / vSegs;
      const y = lerp(yRim, yOut, v);
      const cornerWrap = Math.max(0, Math.abs(tx) - 0.94) * 0.015;
      const rr = lerp(R, R * 0.95, v * v);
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

function buildLashRibbonGeo(s, isUpper, { R = 0.0266, hw = 0.0184, openY = 0.0052, lowY = -0.0044, segs = 22 } = {}) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const tx = lerp(-1.02, 1.08, t);
    const x = s * tx * hw;
    const tC = clamp((tx + 1) * 0.5, 0, 1);
    const tilt = lerp(-0.0012, 0.0012, tC);
    const skewArch = Math.pow(Math.sin(Math.pow(tC, isUpper ? 0.88 : 1.08) * Math.PI), 0.78);
    // Subtle graceful outer wing flick on upper lash line matching Image 7!
    const wing = isUpper ? sstep(0.92, 1.08, tx) * 0.0014 : 0;
    const y = (isUpper ? tilt + openY * skewArch : tilt + lowY * skewArch) + wing;
    const z = Math.sqrt(Math.max(0.00001, R * R - x * x - y * y));
    pts.push([x, y, z + 0.0004]);
  }
  return taperedTube(pts, (u) => {
    if (isUpper) {
      const outerBoost = lerp(0.55, 1.25, sstep(0, 1, u));
      return [0.00075 + 0.00090 * Math.sin(u * Math.PI) * outerBoost, 0.00065 + 0.00055 * Math.sin(u * Math.PI)];
    }
    return [0.00018 + 0.00038 * sstep(0.36, 0.96, u) * Math.sin(u * Math.PI), 0.00028];
  }, segs, 6);
}

function buildLidCreaseGeo(s, { R = 0.0268, hw = 0.0184, openY = 0.0052, segs = 18 } = {}) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const tx = lerp(-0.88, 1.08, t);
    const x = s * tx * hw;
    const tC = clamp((tx + 1) * 0.5, 0, 1);
    const tilt = lerp(-0.0008, 0.0014, tC);
    const y = tilt + (openY + 0.0038) * Math.sin(Math.pow(tC, 0.90) * Math.PI * 0.94 + 0.08);
    const z = Math.sqrt(Math.max(0.00001, R * R - x * x - y * y));
    pts.push([x, y, z + 0.0004]);
  }
  return taperedTube(pts, (u) => [0.00028 + 0.00028 * Math.sin(u * Math.PI), 0.00022], segs, 5);
}

// ─────────────────────────── Athletic Body SDF Definitions ───────────────────────────
function torsoShirtSDF(p) {
  const x = p[0], y = p[1], z = p[2];
  let d = ellipsoid(p, [0, 0.352, 0.002], [0.194, 0.146, 0.118]);
  d = smin(d, ellipsoid(p, [0, 0.215, 0.004], [0.160, 0.130, 0.106]), 0.075);
  d = smin(d, ellipsoid(p, [0, 0.092, 0.004], [0.152, 0.104, 0.100]), 0.068);
  d = smin(d, ellipsoid(p, [0, 0.022, 0.002], [0.160, 0.062, 0.102]), 0.056);
  for (const s of [-1, 1]) {
    d = smin(d, capsule(p, [s * 0.056, 0.506, -0.012], [s * 0.198, 0.436, -0.006], 0.044, 0.052), 0.052);
    d = smin(d, ellipsoid(p, [s * 0.084, 0.362, 0.044], [0.096, 0.068, 0.080]), 0.052);
    d = smin(d, capsule(p, [s * 0.162, 0.398, -0.028], [s * 0.106, 0.148, -0.022], 0.064, 0.048), 0.056);
    d = smin(d, capsule(p, [s * 0.060, 0.468, 0.022], [s * 0.196, 0.432, 0.002], 0.038, 0.048), 0.048);
  }
  d = ssub(d, capsule(p, [0, 0.10, -0.138], [0, 0.41, -0.136], 0.022, 0.018), 0.026);
  d = ssub(d, ellipsoid(p, [0, 0.522, 0.052], [0.068, 0.050, 0.060]), 0.018);
  d = smax(d, -(y - 0.004), 0.014);
  d = smax(d, y - 0.514, 0.018);
  return d;
}

// Continuous viseme morph baselines — readable Zack D. Films / Pixar articulation inside mustache & anchor beard bounds.
const MOUTH_SPEC = {
  closed: { active: 0, open: 0.00, width: 0.96, round: 0.00, wide: 0.00, smile: 0.00, press: 0.25, tuck: 0.00, teeth: 0.00, lowerTeeth: 0.00, tongue: 0.00, jawDrop: 0.00, skew: 0.000, curl: 0.06 },
  narrow: { active: 1, open: 0.20, width: 0.97, round: 0.00, wide: 0.14, smile: 0.10, press: 0.00, tuck: 0.00, teeth: 0.46, lowerTeeth: 0.08, tongue: 0.10, jawDrop: 0.16, skew: 0.000, curl: 0.08 },
  open:   { active: 1, open: 0.72, width: 0.99, round: 0.06, wide: 0.06, smile: 0.06, press: 0.00, tuck: 0.00, teeth: 0.72, lowerTeeth: 0.28, tongue: 0.42, jawDrop: 0.70, skew: 0.000, curl: 0.06 },
  wide:   { active: 1, open: 0.56, width: 1.07, round: 0.00, wide: 0.76, smile: 0.24, press: 0.00, tuck: 0.00, teeth: 0.84, lowerTeeth: 0.34, tongue: 0.38, jawDrop: 0.48, skew: 0.000, curl: 0.18 },
  o:      { active: 1, open: 0.56, width: 0.58, round: 0.96, wide: 0.00, smile: 0.00, press: 0.00, tuck: 0.00, teeth: 0.26, lowerTeeth: 0.10, tongue: 0.20, jawDrop: 0.52, skew: 0.000, curl: -0.10 },
  smile:  { active: 0, open: 0.16, width: 1.04, round: 0.00, wide: 0.38, smile: 0.54, press: 0.00, tuck: 0.00, teeth: 0.58, lowerTeeth: 0.00, tongue: 0.00, jawDrop: 0.12, skew: 0.000, curl: 0.48 },
  smirk:  { active: 0, open: 0.08, width: 0.98, round: 0.00, wide: 0.18, smile: 0.36, press: 0.00, tuck: 0.00, teeth: 0.28, lowerTeeth: 0.00, tongue: 0.00, jawDrop: 0.06, skew: 0.340, curl: 0.32 },
  grin:   { active: 1, open: 0.46, width: 1.08, round: 0.00, wide: 0.68, smile: 0.72, press: 0.00, tuck: 0.00, teeth: 0.92, lowerTeeth: 0.30, tongue: 0.32, jawDrop: 0.38, skew: 0.000, curl: 0.66 },
  flat:   { active: 0, open: 0.00, width: 0.92, round: 0.00, wide: 0.00, smile: -0.08, press: 0.65, tuck: 0.00, teeth: 0.00, lowerTeeth: 0.00, tongue: 0.00, jawDrop: 0.00, skew: 0.000, curl: -0.10 },
};

// ─────────────────────────── X-Ray Skeletal Bone Primitives ───────────────────────────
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
function buildArticulatedHand(side, skinMat, boneMat, palmMat = null, nailMat = null) {
  const s = side;
  const wrist = new THREE.Group();
  const handScale = 1.28;
  const bodyMeshes = [];
  const boneGroup = new THREE.Group();
  boneGroup.visible = false;

  const wristCap = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 12), skinMat);
  wristCap.scale.set(1.06, 0.76, 0.84);
  wristCap.castShadow = true; wristCap.receiveShadow = true;
  wrist.add(wristCap);
  bodyMeshes.push(wristCap);

  const inner = new THREE.Group();
  inner.scale.setScalar(handScale);
  wrist.add(inner);

  const palm = new THREE.Mesh(
    applyPalmUV(sculpt('tony-palm-v4', (p) => {
      let d = rbox(p, [0, -0.032, 0.002], [0.025, 0.029, 0.010], 0.0085);
      d = smin(d, ellipsoid(p, [0.014, -0.022, 0.007], [0.013, 0.019, 0.011]), 0.010);
      return d;
    }, [[-0.046, -0.076, -0.026], [0.046, 0.016, 0.028]], 0.004, null, { smooth: 1 })),
    palmMat || skinMat
  );
  palm.castShadow = true; palm.receiveShadow = true;
  // Anatomically correct handedness: s=+1 (viewer-right = Tony's anatomical left arm) puts thumb at +X when palm faces +Z!
  palm.scale.x = s;
  inner.add(palm);
  bodyMeshes.push(palm);

  const _nailM = nailMat || new THREE.MeshStandardMaterial({ color: '#E2B49F', roughness: 0.62, metalness: 0.0 });
  const _jointInkMat = new THREE.MeshBasicMaterial({ color: '#5A281A' });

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
    const mc = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0033, 0.048, 8), boneMat);
    mc.position.set(fx * s * 0.85, -0.032, 0.002);
    mc.rotation.z = -fx * s * 2.8;
    boneGroup.add(mc);
    const kn = new THREE.Mesh(new THREE.SphereGeometry(0.0040, 8, 6), boneMat);
    kn.position.set(fx * s, fy, 0.002);
    boneGroup.add(kn);

    const base = new THREE.Group();
    base.position.set(fx * s, fy, 0.002);
    const p1 = new THREE.Mesh(new THREE.CapsuleGeometry(r1, Math.max(0.004, l1 - r1 * 1.4), 4, 10), skinMat);
    p1.position.y = -l1 * 0.5; p1.castShadow = true; p1.receiveShadow = true;
    base.add(p1);
    bodyMeshes.push(p1);

    // Subtle dorsal PIP finger joint crease tick!
    const j1 = new THREE.Mesh(new THREE.TorusGeometry(r1 * 0.96, 0.00045, 4, 10, Math.PI * 0.72), _jointInkMat);
    j1.rotation.x = Math.PI / 2; j1.rotation.z = Math.PI * 1.14;
    j1.position.set(0, -l1 * 0.92, -0.0006);
    base.add(j1); bodyMeshes.push(j1);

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

    // Matte fingernail plate on dorsal (-Z) side of fingertip!
    const nail = new THREE.Mesh(new THREE.BoxGeometry(r2 * 1.12, l2 * 0.36, r2 * 0.36), _nailM);
    nail.position.set(0, -l2 * 0.78, -r2 * 0.78);
    mid.add(nail); bodyMeshes.push(nail);

    const b2 = new THREE.Mesh(buildLongBoneGeo(l2 * 0.92, 0.0020, 0.0030, 0.0024, { distCondyles: false }), boneMat);
    b2.visible = false;
    mid.add(b2);
    handBones.push(b2);

    base.add(mid);
    inner.add(base);
    fingers.push({ base, mid, fx });
  }

  const tmc = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0038, 0.028, 8), boneMat);
  tmc.position.set(0.015 * s, -0.018, 0.006);
  tmc.rotation.z = -0.58 * s;
  boneGroup.add(tmc);

  const thumbBase = new THREE.Group();
  thumbBase.position.set(0.024 * s, -0.025, 0.010);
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

  const tNail = new THREE.Mesh(new THREE.BoxGeometry(0.0084, 0.0076, 0.0028), _nailM);
  tNail.position.set(0, -0.015, -0.0056);
  thumbTip.add(tNail); bodyMeshes.push(tNail);

  const tb2 = new THREE.Mesh(buildLongBoneGeo(0.020, 0.0024, 0.0034, 0.0025, { distCondyles: false }), boneMat);
  tb2.visible = false;
  thumbTip.add(tb2);
  handBones.push(tb2);

  thumbBase.add(thumbTip);
  inner.add(thumbBase);

  return { wrist, palm, fingers, thumbBase, thumbTip, side: s, meshes: bodyMeshes, bones: handBones };
}

// Organic staggered finger curl presets — ZERO flat mannequin plank paddles!
// Sign convention after anatomical L/R fix (thumb at +s*X, palm at +Z, fingers at -Y):
//   -fg.base.rotation.x > 0 curls fingers forward toward palm (+Z)
//   +fg.base.rotation.z * s splays outward toward thumb side (+s*X)
//   +thumbBase.rotation.z * s abducts thumb outward away from palm (+s*X)
const HAND_PRESETS = {
  relax: { f: [[0.26, 0.34], [0.38, 0.46], [0.50, 0.58], [0.62, 0.68]], splay: 0.045, th: [0.28, 0.24, 0.34] },
  open:  { f: [[0.10, 0.14], [0.18, 0.22], [0.28, 0.32], [0.40, 0.42]], splay: 0.105, th: [0.24, 0.18, 0.62] },
  point: { f: [[0.04, 0.08], [1.18, 1.24], [1.30, 1.32], [1.40, 1.34]], splay: 0.028, th: [0.62, 0.46, 0.16] },
  fist:  { f: [[1.12, 1.22], [1.20, 1.28], [1.26, 1.32], [1.32, 1.28]], splay: 0.000, th: [0.74, 0.62, 0.12] },
  chin:  { f: [[0.58, 0.48], [0.88, 0.78], [1.04, 0.94], [1.14, 1.00]], splay: 0.030, th: [0.36, 0.28, 0.42] },
  cup:   { f: [[0.34, 0.42], [0.44, 0.52], [0.54, 0.62], [0.64, 0.68]], splay: 0.060, th: [0.38, 0.26, 0.50] },
  count: { f: [[0.06, 0.10], [0.16, 0.22], [1.18, 1.22], [1.30, 1.28]], splay: 0.075, th: [0.64, 0.42, 0.20] },
  hold:  { f: [[0.62, 0.74], [0.70, 0.80], [0.76, 0.84], [0.84, 0.88]], splay: 0.028, th: [0.46, 0.34, 0.40] },
};

function resolveHandSpec(mode) {
  if (typeof mode === 'string') return HAND_PRESETS[mode] || HAND_PRESETS.relax;
  if (mode && typeof mode === 'object') {
    if (mode.from != null && mode.to != null) {
      const a = resolveHandSpec(mode.from);
      const b = resolveHandSpec(mode.to);
      const k = sstep(0, 1, mode.t ?? 0);
      return {
        f: a.f.map((pair, i) => [lerp(pair[0], b.f[i][0], k), lerp(pair[1], b.f[i][1], k)]),
        splay: lerp(a.splay, b.splay, k),
        th: [lerp(a.th[0], b.th[0], k), lerp(a.th[1], b.th[1], k), lerp(a.th[2], b.th[2], k)],
      };
    }
    if (Array.isArray(mode.f) && mode.th) return mode;
  }
  return HAND_PRESETS.relax;
}

function setHandPose(hand, mode = 'relax', wave = 0) {
  if (!hand) return;
  const s = hand.side;
  const curls = resolveHandSpec(mode);
  const wv = Number(wave) || 0;

  hand.fingers.forEach((fg, idx) => {
    const fWave = wv * (0.45 + idx * 0.22);
    const spread = (1.5 - idx) * curls.splay * s;
    fg.base.rotation.set(-(curls.f[idx][0] + fWave * 0.65), 0, spread);
    fg.mid.rotation.set(-(curls.f[idx][1] + fWave * 0.45), 0, 0);
  });
  hand.thumbBase.rotation.set(-(curls.th[0] + wv * 0.20), -0.26 * s, curls.th[2] * s);
  hand.thumbTip.rotation.set(-(curls.th[1] + wv * 0.14), 0, 0);
}

// ─────────────────────────── Pure Organic Motion & Choreography Helpers ───────────────────────────
// Non-harmonic layered drift (incommensurate frequencies, golden-phase offsets — zero robotic sine looping!)
function _organic(t, seed = 0) {
  const s = seed * 1.6180339;
  return (
    Math.sin(t * 0.37 + s * 2.13) * 0.48 +
    Math.sin(t * 0.71 + s * 4.79 + 1.1) * 0.32 +
    Math.sin(t * 1.19 + s * 7.31 + 2.7) * 0.20
  );
}

// Smooth C1 multi-beat pose track evaluator (holds softly on each gesture beat with eased transitions!)
function _beatEval(t, beats, period, { holdFrac = 0.56 } = {}) {
  const n = beats.length;
  if (n === 1) return { ...beats[0], turnVel: 0 };
  const cyc = ((t % period) + period) % period;
  const segDur = period / n;
  const idx = Math.floor(cyc / segDur) % n;
  const nextIdx = (idx + 1) % n;
  const u = (cyc - idx * segDur) / segDur;
  const tr = sstep(holdFrac, 1.0, u);
  const a = beats[idx], b = beats[nextIdx];
  const out = {};
  for (const key of Object.keys(a)) {
    const va = a[key], vb = b[key];
    if (Array.isArray(va) && Array.isArray(vb)) {
      out[key] = va.map((x, i) => lerp(x, vb[i], tr));
    } else if (typeof va === 'number' && typeof vb === 'number') {
      out[key] = lerp(va, vb, tr);
    } else if (typeof va === 'string' && typeof vb === 'string') {
      out[key] = va === vb ? va : { from: va, to: vb, t: tr };
    } else {
      out[key] = tr < 0.5 ? va : vb;
    }
  }
  return out;
}

// Irregular asymmetric organic blink (fast ~55ms close, brief hold, smooth ~125ms ease-open + pre-turn blinks!)
function _blinkEnvelope(dt, closeDur = 0.055, holdDur = 0.025, openDur = 0.125) {
  if (dt < 0 || dt > closeDur + holdDur + openDur) return 0;
  if (dt < closeDur) {
    const u = dt / closeDur;
    return u * u * (3 - 2 * u);
  }
  if (dt < closeDur + holdDur) return 1;
  const u = (dt - closeDur - holdDur) / openDur;
  return 1 - (1 - Math.pow(1 - u, 2.2));
}

function _organicBlink(t, seed = 41, period = null, nBeats = 0, holdFrac = 0.56) {
  let b = 0;
  // Irregular natural blink schedule (2.4s .. 4.9s spacing, occasional natural double-blink!)
  const slotLen = 3.6;
  const slot = Math.floor(t / slotLen);
  for (let s = slot - 1; s <= slot + 1; s++) {
    const base = s * slotLen;
    const at = base + 0.65 + hash1(s * 1.37 + seed) * 2.35;
    b = Math.max(b, _blinkEnvelope(t - at));
    if (hash1(s * 3.91 + seed + 7) > 0.80) {
      b = Math.max(b, _blinkEnvelope(t - (at + 0.28), 0.050, 0.015, 0.105) * 0.92);
    }
  }
  // Natural anticipation blink right as a larger multi-beat head turn begins!
  if (period && nBeats > 1) {
    const segDur = period / nBeats;
    const kNear = Math.round(t / segDur);
    const turnStart = (kNear - 1 + holdFrac) * segDur + 0.06;
    b = Math.max(b, _blinkEnvelope(t - (turnStart - 0.04), 0.055, 0.020, 0.120) * 0.92);
  }
  return clamp(b, 0, 1);
}

// Exact vertical distance from hip pivot to bottom of sneaker sole (L1=0.422 thigh, L2=0.462 shin+outsole)
function _legDrop(hipDeg, knDeg, hipZDeg = 2) {
  const hp = D(hipDeg || 0);
  const kn = D(knDeg || 0);
  const hz = D(hipZDeg || 0);
  return (0.422 * Math.cos(hp) + 0.462 * Math.cos(kn - hp)) * Math.cos(hz);
}

function _add3(a, b) {
  return [(a?.[0] || 0) + (b?.[0] || 0), (a?.[1] || 0) + (b?.[1] || 0), (a?.[2] || 0) + (b?.[2] || 0)];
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

    this.mat = SKIN_MAT(skinCol);
    this.skinMat = this.mat;

    // 1024x1024 UV Face Map + Roughness + Bump with live uJawDrop vertex-shader hook! (Zero shining glare!)
    const faceMaps = face ? paintTonyFaceMaps(skinCol, hairCol, showFacialHair) : null;
    this._jawUniforms = { uJawDrop: { value: 0.0 } };
    this.headSkinMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      map: faceMaps ? faceMaps.map : null,
      roughnessMap: faceMaps ? faceMaps.roughnessMap : null,
      bumpMap: faceMaps ? faceMaps.bumpMap : null,
      bumpScale: 0.0022,
      roughness: 1.0, // multiplied by roughnessMap (~0.81 matte skin, ~0.94 matte beard)
      metalness: 0.0,
      specularIntensity: 0.06,
      sheen: 0.04,
      sheenRoughness: 0.90,
      sheenColor: new THREE.Color('#E8BEA2'),
      clearcoat: 0.0,
      envMapIntensity: 0.14,
    }), {
      shadowTint: '#D6947A',
      warmRim: '#ECC09E',
      coolRim: '#6BA2CF',
      sssColor: '#F4865E',
      sssStr: 0.22,
      rimStr: 0.16,
      rimPow: 2.5,
      specScale: 0.06,
      inkCol: '#1A0E0A',
      inkStr: 0.42,
      inkLo: 0.82,
      inkHi: 0.94,
      rampLo: 0.18,
      rampHi: 0.33,
      blend: 0.74,
      jawDrop: true,
      jawUniformRef: this._jawUniforms,
      cacheKey: 'marvel-skin-head-uv-v7',
    });
    if (!face) this.headSkinMat.color.set(skinCol);

    // 1024x1024 directional hair-strand groove CanvasTexture! (Rich deep espresso #2B130A, ZERO emissive glow!)
    const hairMaps = buildHairStrandMaps(hairCol, hairHiCol, TONY_PALETTE.hairRim);
    this.hairMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: '#F2DAC2',
      map: hairMaps.map,
      bumpMap: hairMaps.bumpMap,
      bumpScale: 0.0090,
      roughness: 0.82,
      metalness: 0.0,
      specularIntensity: 0.08,
      sheen: 0.12,
      sheenRoughness: 0.82,
      sheenColor: new THREE.Color(TONY_PALETTE.hairRim),
      clearcoat: 0.0,
      envMapIntensity: 0.16,
      emissive: new THREE.Color('#160804'),
      emissiveIntensity: 0.03,
    }), {
      shadowTint: '#72422C',
      warmRim: showHighlights ? '#F2B84E' : '#703D22',
      coolRim: '#589ED0',
      rimStr: showHighlights ? 0.46 : 0.16,
      rimPow: 2.3,
      rimSharp: true,
      specScale: 0.06,
      inkCol: '#120603',
      inkStr: 0.62,
      inkLo: 0.78,
      inkHi: 0.92,
      rampLo: 0.22,
      rampHi: 0.42,
      blend: 0.72,
      topBias: 0.55,
      cacheKey: `marvel-hair-uv-v7-${showHighlights}`,
    });

    // Matte espresso eyebrows & subtle hairline details (ZERO emissive glow!)
    this.facialHairMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: hairCol,
      roughness: 0.90,
      metalness: 0.0,
      specularIntensity: 0.04,
      sheen: 0.02,
      sheenRoughness: 0.92,
      clearcoat: 0.0,
      envMapIntensity: 0.10,
      emissive: new THREE.Color('#000000'),
      emissiveIntensity: 0.0,
    }), {
      shadowTint: '#100603',
      warmRim: '#582E14',
      coolRim: '#2E4C66',
      rimStr: 0.06,
      specScale: 0.04,
      inkCol: '#0E0502',
      inkStr: 0.65,
      cacheKey: 'marvel-brow-v6',
    });
    this.hairHiMat = new THREE.MeshPhysicalMaterial({ color: hairHiCol, roughness: 0.82, envMapIntensity: 0.12 });
    this.hairRimMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.hairRim, roughness: 0.78, emissive: '#000000', emissiveIntensity: 0.0, envMapIntensity: 0.12 });

    // Dedicated Marvel skin anatomy maps (neck SCM tendons, upper-arm deltoid/bicep, forearm brachioradialis, palm/nails)
    const _skinCelOpts = (key, rimStr = 0.14) => ({
      shadowTint: '#D6947A',
      warmRim: '#ECC09E',
      coolRim: '#6BA2CF',
      sssColor: '#F4865E',
      sssStr: 0.22,
      rimStr,
      rimPow: 2.5,
      specScale: 0.06,
      inkCol: '#1A0E0A',
      inkStr: 0.42,
      inkLo: 0.82,
      inkHi: 0.94,
      rampLo: 0.18,
      rampHi: 0.33,
      blend: 0.74,
      cacheKey: `${key}-v7`,
    });
    const _makeSkinPartMat = (maps, key) => applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      map: maps.map,
      roughnessMap: maps.roughnessMap,
      bumpMap: maps.bumpMap,
      bumpScale: 0.0024,
      roughness: 1.0,
      metalness: 0.0,
      specularIntensity: 0.06,
      sheen: 0.04,
      sheenRoughness: 0.90,
      clearcoat: 0.0,
      envMapIntensity: 0.14,
    }), _skinCelOpts(key, 0.10));

    const neckMaps = paintNeckMaps(skinCol);
    this.neckSkinMat = _makeSkinPartMat(neckMaps, 'marvel-skin-uv-v6');
    const palmMaps = paintPalmMaps(skinCol);
    this.palmSkinMat = _makeSkinPartMat(palmMaps, 'marvel-skin-uv-v6');
    this.nailMat = new THREE.MeshPhysicalMaterial({ color: '#DFB39E', roughness: 0.66, metalness: 0.0, specularIntensity: 0.10, clearcoat: 0.0, envMapIntensity: 0.14 });
    this._upperArmMats = { '-1': _makeSkinPartMat(paintUpperArmMaps(skinCol, -1), 'marvel-skin-uv-v6'), '1': _makeSkinPartMat(paintUpperArmMaps(skinCol, 1), 'marvel-skin-uv-v6') };
    this._forearmMats = { '-1': _makeSkinPartMat(paintForearmMaps(skinCol, -1), 'marvel-skin-uv-v6'), '1': _makeSkinPartMat(paintForearmMaps(skinCol, 1), 'marvel-skin-uv-v6') };

    // Dedicated Marvel knitted jersey / twill fabric cel-ramp materials (rich slate-navy readability, ZERO plastic!)
    const _clothCelOpts = (key, shadowHex = '#6E86AC', inkHex = '#0A101C', rimStr = 0.18) => ({
      shadowTint: shadowHex,
      warmRim: '#9AB4D6',
      coolRim: '#5892C4',
      rimStr,
      rimPow: 2.5,
      specScale: 0.06,
      inkCol: inkHex,
      inkStr: 0.52,
      inkLo: 0.80,
      inkHi: 0.93,
      rampLo: 0.18,
      rampHi: 0.34,
      blend: 0.76,
      cacheKey: `${key}-v7`,
    });
    const _makeClothMat = (maps, key, emissiveHex, shadowHex, inkHex) => applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      map: maps.map,
      roughnessMap: maps.roughnessMap,
      bumpMap: maps.bumpMap,
      bumpScale: 0.0030,
      roughness: 1.0,
      metalness: 0.0,
      specularIntensity: 0.06,
      sheen: 0.08,
      sheenRoughness: 0.90,
      sheenColor: new THREE.Color('#6F89AA'),
      clearcoat: 0.0,
      envMapIntensity: 0.13,
      emissive: new THREE.Color(emissiveHex),
      emissiveIntensity: 0.02,
    }), _clothCelOpts(key, shadowHex, inkHex, 0.12));

    const shirtMaps = paintShirtMaps(shirtCol);
    this.shirtMat = _makeClothMat(shirtMaps, 'marvel-cloth-uv-v6', shirtCol, '#647C9E', '#0A101C');
    // Plain knitted jersey material (no chest/pec print) for seamless collar skirt / back cap
    const _plainShirtKey = `tony-shirt-plain-v1:${shirtCol}`;
    if (!texCache.has(_plainShirtKey)) {
      const S0 = 256;
      const c0 = document.createElement('canvas'); c0.width = c0.height = S0;
      const r0 = document.createElement('canvas'); r0.width = r0.height = S0;
      const b0 = document.createElement('canvas'); b0.width = b0.height = S0;
      _paintJerseyWeave(c0.getContext('2d'), r0.getContext('2d'), b0.getContext('2d'), S0, S0, shirtCol, { pitch: 4, contrast: 0.045, rBase: 224 });
      texCache.set(_plainShirtKey, _makeMaps(c0, r0, b0, 2, 2));
    }
    this.shirtPlainMat = _makeClothMat(texCache.get(_plainShirtKey), 'marvel-cloth-uv-v6', shirtCol, '#647C9E', '#0A101C');
    this._sleeveMats = {
      '-1': _makeClothMat(paintSleeveMaps(shirtCol, -1), 'marvel-cloth-uv-v6', shirtCol, '#647C9E', '#0A101C'),
      '1': _makeClothMat(paintSleeveMaps(shirtCol, 1), 'marvel-cloth-uv-v6', shirtCol, '#647C9E', '#0A101C'),
    };
    this.shirtTrimMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(shirtCol).multiplyScalar(0.84),
      roughness: 0.90,
      metalness: 0.0,
      specularIntensity: 0.05,
      normalMap: fabNrm,
      normalScale: new THREE.Vector2(0.18, 0.18),
      clearcoat: 0.0,
      envMapIntensity: 0.12,
      emissive: new THREE.Color(shirtCol).multiplyScalar(0.45),
      emissiveIntensity: 0.03,
    }), _clothCelOpts('marvel-cloth-trim-v6', '#5B7292', '#080D16', 0.10));

    const pelvisMaps = paintPelvisMaps(pantsCol);
    this.pelvisMat = _makeClothMat(pelvisMaps, 'marvel-cloth-uv-v6', pantsCol, '#647CA2', '#0A101C');
    this._thighMats = {
      '-1': _makeClothMat(paintThighMaps(pantsCol, -1), 'marvel-cloth-uv-v6', pantsCol, '#647CA2', '#0A101C'),
      '1': _makeClothMat(paintThighMaps(pantsCol, 1), 'marvel-cloth-uv-v6', pantsCol, '#647CA2', '#0A101C'),
    };
    this._shinMats = {
      '-1': _makeClothMat(paintShinMaps(pantsCol, -1), 'marvel-cloth-uv-v6', pantsCol, '#647CA2', '#0A101C'),
      '1': _makeClothMat(paintShinMaps(pantsCol, 1), 'marvel-cloth-uv-v6', pantsCol, '#647CA2', '#0A101C'),
    };
    this.pantsMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: pantsCol,
      roughness: 0.88,
      metalness: 0.0,
      specularIntensity: 0.06,
      normalMap: twillNrm,
      normalScale: new THREE.Vector2(0.14, 0.14),
      sheen: 0.08,
      sheenRoughness: 0.90,
      clearcoat: 0.0,
      envMapIntensity: 0.13,
      emissive: new THREE.Color(pantsCol),
      emissiveIntensity: 0.03,
    }), _clothCelOpts('marvel-cloth-trim-v6', '#5B7292', '#080D16', 0.10));
    this.pantsTrimMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(pantsCol).multiplyScalar(0.84),
      roughness: 0.90,
      metalness: 0.0,
      specularIntensity: 0.05,
      clearcoat: 0.0,
      envMapIntensity: 0.12,
      emissive: new THREE.Color(pantsCol).multiplyScalar(0.45),
      emissiveIntensity: 0.03,
    }), _clothCelOpts('marvel-cloth-trim-v6', '#5B7292', '#080D16', 0.10));

    const shoeMaps = paintShoeMaps(shoeCol, cyanCol);
    this.shoeMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      map: shoeMaps.map,
      roughnessMap: shoeMaps.roughnessMap,
      bumpMap: shoeMaps.bumpMap,
      bumpScale: 0.0028,
      roughness: 0.96,
      metalness: 0.0,
      specularIntensity: 0.08,
      clearcoat: 0.0,
      envMapIntensity: 0.15,
      emissive: new THREE.Color(shoeCol),
      emissiveIntensity: 0.03,
    }), _clothCelOpts('marvel-cloth-uv-v6', '#667EA2', '#0A101C', 0.14));

    const soleMaps = paintSoleMaps(TONY_PALETTE.shoeSole);
    this.soleMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      map: soleMaps.map,
      roughnessMap: soleMaps.roughnessMap,
      bumpMap: soleMaps.bumpMap,
      bumpScale: 0.0022,
      roughness: 0.94,
      metalness: 0.0,
      specularIntensity: 0.08,
      clearcoat: 0.0,
      envMapIntensity: 0.14,
    }), {
      shadowTint: '#8A94A2',
      warmRim: '#D8DEE6',
      coolRim: '#8FA4B8',
      rimStr: 0.08,
      specScale: 0.06,
      inkCol: '#1C2430',
      inkStr: 0.68,
      cacheKey: 'marvel-sole-v6',
    });
    this.outsoleMat = new THREE.MeshStandardMaterial({ color: TONY_PALETTE.outsole, roughness: 0.88, envMapIntensity: 0.10 });

    // Calm matte-satin lab accents (ZERO emissive blowout!)
    this.cyanEmblemMat = new THREE.MeshStandardMaterial({
      color: cyanCol,
      emissive: new THREE.Color(cyanCol),
      emissiveIntensity: 0.16,
      roughness: 0.42,
      metalness: 0.05,
    });
    this.cyanLaceMat = new THREE.MeshStandardMaterial({
      color: cyanCol,
      emissive: new THREE.Color(cyanCol),
      emissiveIntensity: 0.10,
      roughness: 0.56,
    });
    // Matte ceramic-ivory/pale-blue medical bone shading (zero cyan flood!)
    this.xrayBoneMat = new THREE.MeshPhysicalMaterial({
      color: '#DCE4EB',
      emissive: '#7EA8BF',
      emissiveIntensity: 0.14,
      roughness: 0.68,
      metalness: 0.0,
      clearcoat: 0.0,
    });
    this._defaultXraySkullMat = makeInternalXrayMat(cyanCol, 0.72);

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

    // ── Tailored Athletic Pelvis / Hips (seam-safe UV + waistband/belt loops/pockets!) ──
    add(
      this.hips,
      applySeamSafeCylUV(
        sculpt('tony-pelvis-v4', (p) => {
          let d = ellipsoid(p, [0, 0.006, -0.002], [0.164, 0.098, 0.106]);
          for (const s of [-1, 1]) {
            d = smin(d, ellipsoid(p, [s * 0.072, -0.022, -0.044], [0.078, 0.074, 0.074]), 0.040);
            d = smin(d, capsule(p, [s * 0.088, 0.014, 0.000], [s * 0.092, -0.098, 0.000], 0.084, 0.080), 0.044);
          }
          d = smin(d, ellipsoid(p, [0, -0.056, -0.002], [0.070, 0.052, 0.078]), 0.032);
          d = smax(d, -(p[1] + 0.114), 0.016);
          d = smax(d, p[1] - 0.086, 0.014);
          return d;
        }, [[-0.21, -0.14, -0.15], [0.21, 0.11, 0.14]], 0.0085, null, { smooth: 2 }),
        -0.114, 0.086
      ),
      this.pelvisMat,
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

    // X-Ray Pelvis hip-joint acetabulum sockets flanking SETS.insides()
    const pelvisBoneGroup = new THREE.Group();
    pelvisBoneGroup.name = 'xray-pelvis-sockets';
    for (const s of [-1, 1]) {
      const socket = new THREE.Mesh(new THREE.TorusGeometry(0.020, 0.0052, 8, 20), this.xrayBoneMat);
      socket.position.set(s * 0.090, -0.040, 0.002);
      socket.rotation.y = s * Math.PI * 0.35;
      pelvisBoneGroup.add(socket);
    }
    addBone(this.hips, pelvisBoneGroup);

    // ── Athletic V-Taper Torso (seam-safe UV + 1024px knit/stitch/pec fold map!) ──
    this.spine = G(this.hips, [0, 0.04, 0]);
    add(
      this.spine,
      applySeamSafeCylUV(
        sculpt('tony-torso-v4', torsoShirtSDF, [[-0.27, -0.02, -0.15], [0.27, 0.54, 0.17]], 0.0080, null, { smooth: 2 }),
        0.004, 0.514
      ),
      this.shirtMat,
      { body: true }
    );
    // Short inner neck-bridge (stays inside neck & above collar, bottom y=0.508) + 360° collar skirt sealing into chest/back even under head pitch
    add(
      this.spine,
      new THREE.CylinderGeometry(0.048, 0.052, 0.072, 28),
      this.skinMat,
      { pos: [0, 0.544, -0.010], body: true }
    );
    const backCollarCap = add(
      this.spine,
      new THREE.CylinderGeometry(0.072, 0.086, 0.064, 36),
      this.shirtPlainMat,
      { pos: [0, 0.482, -0.008], body: true, decor: true }
    );
    backCollarCap.rotation.x = 0.08;
    backCollarCap.scale.set(1.05, 1.0, 0.99);
    const collar = add(
      this.spine,
      new THREE.TorusGeometry(0.069, 0.0175, 14, 42),
      this.shirtTrimMat,
      { pos: [0, 0.506, -0.004], cast: false, decor: true }
    );
    collar.rotation.x = Math.PI / 2 + 0.08;
    collar.scale.set(1.02, 0.94, 0.94);

    const hem = add(
      this.spine,
      new THREE.TorusGeometry(0.146, 0.008, 8, 40),
      this.shirtTrimMat,
      { pos: [0, 0.014, 0.003], cast: false, decor: true }
    );
    hem.rotation.x = Math.PI / 2;
    hem.scale.set(1.09, 0.72, 1.0);

    // Glowing crisp cyan pulse-wave ECG chest emblem
    this.emblemGroup = new THREE.Group();
    if (showEmblem) {
      const ecgPts2D = [
        [0.032, 0.366], [0.050, 0.366], [0.058, 0.390], [0.068, 0.340],
        [0.078, 0.404], [0.088, 0.352], [0.097, 0.366], [0.118, 0.366],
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

    // ── Head: High-Res Parametric Anatomical Mesh + 1024x1024 UV Face Map (lowered for solid athletic neck!) ──
    this.head = G(this.spine, [0, 0.542, 0]);
    this.headMesh = add(
      this.head,
      buildParametricHeadGeo(face, 160, 104),
      this.headSkinMat,
      { cast: true, recv: true }
    );
    this.neckColMesh = add(this.head, buildNeckGeo(), this.neckSkinMat, { cast: true, recv: true, body: true });

    // Dedicated smooth sculpted masculine ears (YZ-plane helix, ZERO sideways spikes!)
    if (face) {
      for (const s of [-1, 1]) {
        const ear = buildSculptedEar(s, this.skinMat);
        ear.group.position.set(s * 0.086, 0.124, -0.008);
        ear.group.rotation.set(0.04, s * -0.20, s * -0.06);
        this.head.add(ear.group);
        for (const em of ear.meshes) track(em, false, false, true);
      }
    }

    // X-Ray Cervical Vertebrae (C1-C3 inside upper neck!)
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
        let d = ellipsoid(p, [0, 0.174, -0.010], [0.074, 0.086, 0.088]);
        d = smin(d, ellipsoid(p, [0, 0.096, 0.036], [0.042, 0.034, 0.038]), 0.022);
        for (const s of [-1, 1]) {
          d = smin(d, capsule(p, [s * 0.040, 0.122, 0.052], [s * 0.064, 0.126, 0.008], 0.011, 0.010), 0.012);
          d = ssub(d, sphere(p, [s * 0.033, 0.146, 0.072], 0.020), 0.007);
        }
        d = ssub(d, ellipsoid(p, [0, 0.114, 0.076], [0.010, 0.016, 0.016]), 0.005);
        return d;
      }, [[-0.10, 0.04, -0.11], [0.10, 0.27, 0.10]], 0.0070, null, { smooth: 2 }),
      this.xrayBoneMat
    );
    const mandibleBone = new THREE.Mesh(
      sculpt('tony-xray-mandible-v2', (p) => {
        let d = rbox(p, [0, 0.028, 0.044], [0.024, 0.013, 0.020], 0.009);
        for (const s of [-1, 1]) {
          d = smin(d, capsule(p, [s * 0.052, 0.066, 0.004], [s * 0.024, 0.028, 0.046], 0.009, 0.011), 0.012);
          d = smin(d, capsule(p, [s * 0.052, 0.066, 0.004], [s * 0.054, 0.106, -0.004], 0.009, 0.008), 0.010);
        }
        return d;
      }, [[-0.08, 0.00, -0.04], [0.08, 0.13, 0.08]], 0.0070, null, { smooth: 2 }),
      this.xrayBoneMat
    );
    this.xraySkullGroup.add(craniumBone, mandibleBone);
    this.head.add(this.xraySkullGroup);

    if (face) {
      // ── Calm Confident Almond Icy-Blue Eyes (subtle cornea catchlight, zero emissive glow!) ──
      const eyeTex = buildEyeTextures(c.iris);
      const eyeMat = new THREE.MeshPhysicalMaterial({
        map: eyeTex.map,
        emissiveMap: eyeTex.emissiveMap,
        emissive: new THREE.Color('#FFFFFF'),
        emissiveIntensity: 0.14,
        roughness: 0.10,
        clearcoat: 0.55,
        clearcoatRoughness: 0.08,
      });
      const lidMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({
        color: skinCol,
        roughness: 0.80,
        metalness: 0.0,
        specularIntensity: 0.06,
        sheen: 0.04,
        sheenRoughness: 0.90,
        clearcoat: 0.0,
        envMapIntensity: 0.14,
      }), {
        shadowTint: '#B2624A',
        warmRim: '#DCA47E',
        coolRim: '#4E82AD',
        rimStr: 0.08,
        specScale: 0.06,
        inkCol: '#1A0E0A',
        inkStr: 0.52,
        rampLo: 0.20,
        rampHi: 0.35,
        blend: 0.72,
        cacheKey: 'marvel-lid-v6',
      });
      const lashMat = new THREE.MeshStandardMaterial({ color: '#180B07', roughness: 0.82 });
      const creaseMat = new THREE.MeshStandardMaterial({ color: '#8A4732', roughness: 0.82 });
      const caruncleMat = new THREE.MeshStandardMaterial({ color: '#C67668', roughness: 0.65 });

      this.eyes = [];
      this.lids = [];
      this.lowerLids = [];
      this.blinkLids = [];
      for (const s of [-1, 1]) {
        const eyeTheta = s * 0.405, eyeY = 0.139;
        const surfPt = evalHeadPoint(eyeTheta, eyeY, true);
        const eyeR = 0.0252;
        const eyeSocket = new THREE.Group();
        eyeSocket.position.set(surfPt[0], surfPt[1], surfPt[2] - 0.0216);
        eyeSocket.rotation.y = s * 0.13;
        this.head.add(eyeSocket);

        const e = new THREE.Group();
        eyeSocket.add(e);
        this.eyes.push(e);

        const ball = new THREE.Mesh(new THREE.SphereGeometry(eyeR, 32, 24), eyeMat);
        ball.rotation.y = -Math.PI / 2;
        ball.castShadow = false; ball.receiveShadow = false;
        e.add(ball); track(ball, false, false, true);

        const lidOpts = { R: 0.0259, hw: 0.0205, openY: 0.0054, lowY: -0.0046, thick: 0.0014 };
        const lidPivot = new THREE.Group();
        eyeSocket.add(lidPivot);
        const upLid = new THREE.Mesh(buildAlmondLidGeo(s, true, lidOpts), lidMat);
        upLid.castShadow = false; upLid.receiveShadow = false;
        lidPivot.add(upLid); track(upLid, false, false, true);

        const upLash = new THREE.Mesh(buildLashRibbonGeo(s, true, lidOpts), lashMat);
        upLash.castShadow = false; upLash.receiveShadow = false;
        lidPivot.add(upLash); track(upLash, false, false, true);
        this.lids.push(lidPivot);

        const crease = new THREE.Mesh(buildLidCreaseGeo(s, { R: 0.0265, hw: 0.0205, openY: 0.0056 }), creaseMat);
        crease.castShadow = false; crease.receiveShadow = false;
        eyeSocket.add(crease); track(crease, false, false, true);

        const blinkShell = new THREE.Mesh(
          new THREE.SphereGeometry(0.0258, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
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

        const lowLash = new THREE.Mesh(buildLashRibbonGeo(s, false, lidOpts), lashMat);
        lowLash.castShadow = false; lowLash.receiveShadow = false;
        lowLidPivot.add(lowLash); track(lowLash, false, false, true);
        this.lowerLids.push(lowLidPivot);

        const caruncle = new THREE.Mesh(new THREE.SphereGeometry(0.0017, 10, 8), caruncleMat);
        caruncle.scale.set(1.2, 0.85, 0.7);
        caruncle.position.set(-s * 0.0186, -0.0012, 0.0180);
        caruncle.castShadow = false;
        eyeSocket.add(caruncle); track(caruncle, false, false, true);
      }

      // ── Bold Matte Espresso Brows (exact Image 7 calm glabella tilt & subtle right arch!) ──
      this.brows = [];
      for (const s of [-1, 1]) {
        const bg = new THREE.Group();
        const bm = new THREE.Mesh(buildBrowRibbonGeo(s), this.facialHairMat);
        bm.castShadow = false; bm.receiveShadow = false;
        bg.add(bm); track(bm, false, false, true);
        this.head.add(bg);
        this.brows.push({ group: bg, side: s, baseY: 0, baseX: 0, pivotY: 0.158, pivotX: s * 0.036 });
      }

      // ── ONE Solid Cohesive Sculpted Pompadour Hair Volume (ZERO detached worm tubes or slits!) ──
      add(this.head, buildCohesivePompadourGeo(), this.hairMat, { cast: true, recv: true, faceFeat: true });

      // Single signature slender curved forehead lock emerging seamlessly left-of-center (-X), curling gracefully above left brow!
      const lockCoords = [
        [-0.20, 0.214, 0.0060],
        [-0.28, 0.198, 0.0032],
        [-0.35, 0.184, 0.0018],
        [-0.37, 0.172, 0.0010],
      ];
      const strandPts = lockCoords.map(([th, sy, off]) => {
        const pt = evalHeadPoint(th, sy, true);
        const n = evalHeadNormal(th, sy, true);
        return [pt[0] + n[0] * off, pt[1] + n[1] * off, pt[2] + n[2] * off];
      });
      const strandGeo = sculptedHairLock(
        strandPts,
        (u) => lerp(0.0056, 0.0008, Math.pow(u, 1.18)),
        (u) => lerp(0.0034, 0.0008, Math.pow(u, 1.18)),
        20
      );
      add(this.head, strandGeo, this.facialHairMat, { cast: false, recv: false, faceFeat: true });

      // ── Recessed Curved 3D Oral Cavity + Curved Dental Arc + Tight Contained Natural Lips (ZERO tongue bulge!) ──
      this.jawGroup = new THREE.Group();
      this.head.add(this.jawGroup);

      const mouthCenterY = 0.0652;
      const mouthSurf = evalHeadPoint(0, mouthCenterY, true);
      this.mouthGroup = new THREE.Group();
      this.mouthGroup.position.set(0, mouthCenterY, mouthSurf[2] + 0.0004);
      this.head.add(this.mouthGroup);

      const cavityMat = new THREE.MeshBasicMaterial({ color: TONY_PALETTE.mouthDark, side: THREE.DoubleSide });
      const teethMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.teeth, roughness: 0.48, clearcoat: 0.04, emissive: '#000000', emissiveIntensity: 0.0, side: THREE.DoubleSide });
      const lowTeethMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.teethLow, roughness: 0.52, clearcoat: 0.0, side: THREE.DoubleSide });
      const tongueMat = new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.tongue, roughness: 0.72, clearcoat: 0.0, emissive: '#000000', emissiveIntensity: 0.0 });
      const lipUpMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.lipUpper, roughness: 0.76, specularIntensity: 0.06, clearcoat: 0.0, envMapIntensity: 0.14 }), { shadowTint: '#7A3A2B', warmRim: '#DE9F84', coolRim: '#5A7898', rimStr: 0.07, specScale: 0.06, inkCol: '#2A100A', inkStr: 0.60, cacheKey: 'marvel-lip-v6' });
      const lipLoMat = applyArcaneCelRamp(new THREE.MeshPhysicalMaterial({ color: TONY_PALETTE.lipLower, roughness: 0.68, specularIntensity: 0.06, clearcoat: 0.0, envMapIntensity: 0.14 }), { shadowTint: '#7A3A2B', warmRim: '#DE9F84', coolRim: '#5A7898', rimStr: 0.07, specScale: 0.06, inkCol: '#2A100A', inkStr: 0.60, cacheKey: 'marvel-lip-v6' });
      const lipSeamMat = new THREE.MeshBasicMaterial({ color: '#381610' });

      const rMouthArc = 0.025;
      this.mouthCavity = new THREE.Mesh(
        new THREE.CylinderGeometry(rMouthArc, rMouthArc, 1.0, 22, 1, true, -0.78, 1.56),
        cavityMat
      );
      this.mouthCavity.position.set(0, -0.0002, -rMouthArc + 0.0008);
      this.mouthGroup.add(this.mouthCavity); track(this.mouthCavity, false, false, true);

      const rDental = 0.0235;
      this.upperTeeth = new THREE.Mesh(
        new THREE.CylinderGeometry(rDental, rDental, 0.0028, 22, 1, true, -0.60, 1.20),
        teethMat
      );
      this.upperTeeth.position.set(0, 0.0008, -rDental + 0.0013);
      this.mouthGroup.add(this.upperTeeth); track(this.upperTeeth, false, false, true);

      this.lowerTeeth = new THREE.Mesh(
        new THREE.CylinderGeometry(rDental * 0.96, rDental * 0.96, 0.0022, 20, 1, true, -0.50, 1.00),
        lowTeethMat
      );
      this.lowerTeeth.position.set(0, -0.0020, -rDental * 0.96 + 0.0011);
      this.mouthGroup.add(this.lowerTeeth); track(this.lowerTeeth, false, false, true);

      // Tucked strictly deep inside the oral cavity (never bulges past lower lip in O / GRIN!)
      this.tongue = new THREE.Mesh(new THREE.SphereGeometry(0.0068, 16, 12), tongueMat);
      this.tongue.scale.set(0.95, 0.24, 0.30);
      this.tongue.position.set(0, -0.0022, -0.0092);
      this.mouthGroup.add(this.tongue); track(this.tongue, false, false, true);

      const lipPts = [-0.26, -0.15, -0.05, 0.0, 0.05, 0.15, 0.26].map((th) => {
        const pt = evalHeadPoint(th, mouthCenterY, true);
        return [pt[0], 0.0, pt[2] - mouthSurf[2]];
      });
      this.upperLip = new THREE.Mesh(
        taperedTube(lipPts, (u) => {
          const bow = Math.sin(u * Math.PI);
          const cupid = 1.0 - 0.14 * Math.exp(-Math.pow((u - 0.5) / 0.07, 2));
          return [0.0008 + 0.0013 * bow * cupid, 0.0007 + 0.0009 * bow];
        }, 20, 8),
        lipUpMat
      );
      this.upperLip.position.set(0, 0.0014, 0.0008);
      this.upperLip.castShadow = false;
      this.mouthGroup.add(this.upperLip); track(this.upperLip, false, false, true);

      this.lowerLip = new THREE.Mesh(
        taperedTube(lipPts, (u) => {
          const bow = Math.sin(u * Math.PI);
          return [0.0009 + 0.0019 * Math.pow(bow, 0.85), 0.0008 + 0.0011 * bow];
        }, 20, 8),
        lipLoMat
      );
      this.lowerLip.position.set(0, -0.0016, 0.0008);
      this.lowerLip.castShadow = false;
      this.mouthGroup.add(this.lowerLip); track(this.lowerLip, false, false, true);

      this.lipSeam = new THREE.Mesh(
        taperedTube(lipPts, (u) => [0.00038 + 0.00022 * Math.sin(u * Math.PI), 0.00036], 16, 6),
        lipSeamMat
      );
      this.lipSeam.position.set(0, -0.0001, 0.0017);
      this.mouthGroup.add(this.lipSeam); track(this.lipSeam, false, false, true);
    }

    // ── Seamless Anatomical Arms (zero inner-elbow pinch!), Sculpted Sleeves, Hero Hands & X-Ray Bones ──
    this.arm = {};
    this.hands = {};
    for (const s of [-1, 1]) {
      const k = s < 0 ? 'L' : 'R';
      const sh = G(this.spine, [s * 0.215, 0.430, -0.004]);

      add(
        sh,
        applySeamSafeCylUV(
          sculpt(`tony-uarm-v6-${s}`, (p) => {
            // Extended smoothly to elbow center -0.278 so deep bends (84°–118°) stay plump with zero inner crease step!
            let d = capsule(p, [0, 0.010, 0], [0, -0.278, 0], 0.044, 0.0385);
            d = smin(d, ellipsoid(p, [0, -0.165, 0.015], [0.039, 0.068, 0.034]), 0.030);
            d = smin(d, ellipsoid(p, [0, -0.135, -0.014], [0.039, 0.064, 0.033]), 0.030);
            return d;
          }, [[-0.070, -0.335, -0.070], [0.070, 0.068, 0.070]], 0.0062, null, { smooth: 2 }),
          -0.317, 0.054
        ),
        this._upperArmMats[String(s)],
        { body: true }
      );

      add(
        sh,
        applySeamSafeCylUV(
          sculpt(`tony-sleeve-v5-${s}`, (p) => {
            let d = ellipsoid(p, [s * -0.004, -0.012, 0.000], [0.060, 0.068, 0.060]);
            d = smin(d, capsule(p, [0, -0.008, 0.000], [0, -0.144, 0], 0.059, 0.053), 0.026);
            d = smin(d, torus(p, [0, -0.142, 0], 0.048, 0.0085), 0.008);
            d = smax(d, -(p[1] + 0.151), 0.007);
            return d;
          }, [[-0.092, -0.172, -0.088], [0.092, 0.078, 0.088]], 0.0060, null, { smooth: 2 }),
          -0.151, 0.056
        ),
        this._sleeveMats[String(s)],
        { body: true, decor: true }
      );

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
      // Larger flush elbow sphere matching exact 0.0385 upper/forearm blend (zero pinch on 84° point & back view!)
      add(el, new THREE.SphereGeometry(0.0385, 22, 18), this.skinMat, { pos: [0, 0, -0.001], body: true });

      add(
        el,
        applySeamSafeCylUV(
          sculpt(`tony-forearm-v5-${s}`, (p) => {
            // Overlaps smoothly upward (+0.014) across elbow hinge pivot for continuous anatomical flexion!
            let d = capsule(p, [0, 0.014, 0], [0, -0.232, 0.003], 0.0385, 0.0225);
            d = smin(d, ellipsoid(p, [s * 0.006, -0.064, 0.002], [0.040, 0.066, 0.036]), 0.030);
            return d;
          }, [[-0.062, -0.268, -0.056], [0.062, 0.056, 0.056]], 0.0058, null, { smooth: 2 }),
          -0.255, 0.052
        ),
        this._forearmMats[String(s)],
        { body: true }
      );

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

      const handObj = buildArticulatedHand(s, this.skinMat, this.xrayBoneMat, this.palmSkinMat, this.nailMat);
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

    // ── Athletic Tapered Legs + Full X-Ray Leg Bones ──
    this.leg = {};
    for (const s of [-1, 1]) {
      const k = s < 0 ? 'L' : 'R';
      const hip = G(this.hips, [s * 0.090, -0.042, 0.000]);

      add(
        hip,
        applySeamSafeCylUV(
          sculpt(`tony-thigh-v4-${s}`, (p) => {
            let d = capsule(p, [0, 0.036, 0], [0, -0.422, 0.004], 0.084, 0.056);
            d = smin(d, ellipsoid(p, [0, -0.175, 0.022], [0.072, 0.145, 0.068]), 0.046);
            d = smin(d, ellipsoid(p, [s * 0.022, -0.195, -0.002], [0.066, 0.135, 0.068]), 0.046);
            d = smin(d, ellipsoid(p, [0, -0.165, -0.024], [0.068, 0.130, 0.064]), 0.044);
            return d;
          }, [[-0.115, -0.49, -0.115], [0.115, 0.125, 0.115]], 0.0076, null, { smooth: 2 }),
          -0.478, 0.105
        ),
        this._thighMats[String(s)],
        { body: true }
      );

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
      add(kn, new THREE.SphereGeometry(0.056, 20, 16), this.pantsMat, { pos: [0, 0, 0.002], body: true });

      add(
        kn,
        applySeamSafeCylUV(
          sculpt(`tony-shin-v4-${s}`, (p) => {
            let d = capsule(p, [0, 0.024, 0], [0, -0.352, -0.004], 0.056, 0.040);
            d = smin(d, ellipsoid(p, [s * 0.004, -0.118, -0.018], [0.058, 0.098, 0.060]), 0.040);
            return smax(d, -(p[1] + 0.365), 0.010);
          }, [[-0.092, -0.39, -0.098], [0.092, 0.095, 0.090]], 0.0068, null, { smooth: 2 }),
          -0.365, 0.056
        ),
        this._shinMats[String(s)],
        { body: true }
      );
      const pCuff = add(
        kn,
        new THREE.TorusGeometry(0.042, 0.0068, 8, 28),
        this.pantsTrimMat,
        { pos: [0, -0.352, -0.004], cast: false, decor: true }
      );
      pCuff.rotation.x = Math.PI / 2;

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

      add(
        kn,
        applyShoeUV(
          sculpt('tony-shoe-upper-v4', (p) => {
            let d = ellipsoid(p, [0, -0.394, 0.046], [0.053, 0.044, 0.108]);
            d = smin(d, ellipsoid(p, [0, -0.366, -0.008], [0.043, 0.032, 0.048]), 0.022);
            d = smax(d, -(p[1] + 0.420), 0.007);
            d = ssub(d, rbox(p, [0, -0.335, 0.145], [0.08, 0.04, 0.06], 0.01), 0.018);
            return d;
          }, [[-0.075, -0.435, -0.075], [0.075, -0.325, 0.17]], 0.006, null, { smooth: 1 }),
          { zMin: -0.068, zMax: 0.156, yMin: -0.422, yMax: -0.336 }
        ),
        this.shoeMat,
        { body: true }
      );
      add(
        kn,
        applyShoeUV(
          sculpt('tony-shoe-midsole', (p) => {
            let d = ellipsoid(p, [0, -0.434, 0.046], [0.057, 0.020, 0.114]);
            d = smax(d, -(p[1] + 0.448), 0.003);
            d = smax(d, p[1] + 0.418, 0.003);
            return d;
          }, [[-0.075, -0.460, -0.08], [0.075, -0.405, 0.175]], 0.0055),
          { zMin: -0.070, zMax: 0.162, yMin: -0.449, yMax: -0.418 }
        ),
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

    this._lastMouth = 'narrow';
    this._baseHeadRot = [0, 0, 0];
    this._baseBrow = { brow: 0, smirk: 0, frown: 0 };
    this.setMouth('narrow');
    this.pose({ mouth: 'narrow' });
  }

  _applyBrows(br = 0, sm = 0, fr = 0) {
    if (!this.brows) return;
    for (const b of this.brows) {
      const s = b.side;
      const dy = br * 0.0062 + (s > 0 ? sm * 0.0044 : -sm * 0.0012) - fr * 0.0032;
      const tilt = (s * fr * 0.11) + (s > 0 ? -sm * 0.055 : sm * 0.045) + (s * -br * 0.032);
      b.group.position.set(b.pivotX, b.pivotY + dy, 0);
      b.group.rotation.z = tilt;
      if (!b.group.userData.centered) {
        b.group.children.forEach((ch) => ch.position.set(-b.pivotX, -b.pivotY, 0));
        b.group.userData.centered = true;
      }
    }
  }

  /**
   * Set articulated mouth shape using EITHER a discrete preset name
   * ('closed' | 'narrow' | 'open' | 'wide' | 'o' | 'smile' | 'smirk' | 'grin' | 'flat')
   * OR a continuous coarticulated speechStateAt(t) parameter object
   * { active, open, width, round, smile, press, tuck, teeth, lowerTeeth, tongue, jawDrop, skew }.
   */
  setMouth(shapeOrState = 'closed', openOverride = null) {
    if (!this.mouthGroup) return;
    let sp;
    if (shapeOrState && typeof shapeOrState === 'object') {
      const st = shapeOrState;
      const smile = clamp(st.smile ?? 0.08, -0.2, 0.9);
      const round = clamp(st.round ?? 0, 0, 1);
      const wide = clamp(st.wide ?? 0, 0, 1);
      const press = clamp(st.press ?? 0, 0, 1);
      const tuck = clamp(st.tuck ?? 0, 0, 1);
      const open = openOverride != null ? clamp(openOverride, 0, 1) : clamp(st.open ?? 0, 0, 1);
      const jawDrop = openOverride != null ? open : clamp(st.jawDrop ?? open, 0, 1);
      sp = {
        active: clamp(st.active ?? (open > 0.02 || press > 0.1 || tuck > 0.1 ? 1 : 0), 0, 1),
        open,
        width: clamp(st.width ?? lerp(0.97, 0.58, round), 0.54, 1.12),
        round,
        wide,
        smile,
        press,
        tuck,
        teeth: clamp(st.teeth ?? (open > 0.12 ? 0.55 : 0), 0, 1),
        lowerTeeth: clamp(st.lowerTeeth ?? (open > 0.45 ? 0.25 : 0), 0, 1),
        tongue: clamp(st.tongue ?? 0, 0, 1),
        jawDrop,
        skew: clamp(st.skew ?? 0, -0.6, 0.6),
        curl: clamp((smile - 0.04) * 0.72 + wide * 0.12 - round * 0.22 - press * 0.14, -0.28, 0.72),
      };
      this._lastMouth = st.label || (press > 0.55 ? 'closed' : round > 0.52 ? 'o' : open > 0.54 ? 'open' : wide > 0.46 ? 'wide' : open > 0.10 ? 'narrow' : 'closed');
    } else {
      const key = MOUTH_SPEC[shapeOrState] ? shapeOrState : 'closed';
      const base = MOUTH_SPEC[key];
      const op = openOverride != null ? clamp(openOverride, 0, 1) : base.open;
      sp = {
        ...base,
        open: op,
        jawDrop: openOverride != null ? op : base.jawDrop,
        teeth: openOverride != null ? clamp(op * 0.95, 0, 0.92) : base.teeth,
        lowerTeeth: openOverride != null ? (op > 0.44 ? clamp((op - 0.3) * 0.6, 0, 0.38) : 0) : base.lowerTeeth,
        tongue: openOverride != null ? (op > 0.36 ? clamp(op * 0.55, 0, 0.55) : 0) : base.tongue,
      };
      this._lastMouth = key;
    }

    // Seamless vertex-shader jaw drop moves chin & painted anchor beard together without seams/cracks.
    if (this._jawUniforms?.uJawDrop) {
      this._jawUniforms.uJawDrop.value = sp.jawDrop * (1 - sp.press * 0.92) * 0.0110;
    }

    const effOpen = sp.open * (1 - sp.press * 0.96);
    // On F/V (tuck), lift upper lip slightly so upper teeth visibly rest onto the tucked-in lower lip!
    const upLipY = 0.0014 + effOpen * 0.0028 + sp.wide * 0.0005 + sp.smile * 0.0005 + sp.tuck * 0.0015 - sp.press * 0.0007;
    const rawLoY = -0.0014 - effOpen * 0.0064 - sp.round * 0.0004 + sp.press * 0.0007;
    const loLipY = lerp(rawLoY, -0.0012, sp.tuck * 0.88);
    const upInner = upLipY - 0.0012;
    const loInner = loLipY + 0.0012;
    const cavSpan = Math.max(0.0004, upInner - loInner);
    const showInterior = cavSpan > 0.0008 && sp.press < 0.72 && (effOpen > 0.06 || sp.tuck > 0.18 || sp.teeth > 0.18);

    // Rounded O/W purses forward; M/B/P presses slightly inward; F/V tucks lower lip inward!
    const lipZRound = sp.round * 0.0017;
    const lipZPress = -sp.press * 0.00055;
    const lipThickZ = 1.0 + sp.round * 0.28 + sp.press * 0.12;
    const upZ = 0.0008 + lipZRound + lipZPress;
    const loZ = 0.0008 + lipZRound + lipZPress - sp.tuck * 0.00135;

    this.mouthCavity.visible = showInterior;
    this.mouthCavity.scale.set(sp.width * 0.88, cavSpan, 1.0);
    this.mouthCavity.position.set(sp.skew * 0.0010, 0.5 * (upInner + loInner), -0.025 + 0.0008);

    // Upper dental arc strictly clipped inside mouth aperture (zero white bar popping outside lips!)
    const teethWant = sp.teeth * (1 - sp.press * 0.98);
    const teethVis = showInterior && teethWant > 0.10;
    const maxToothScale = clamp(cavSpan / 0.0024, 0.24, 0.92);
    const toothScaleY = clamp(Math.max(teethWant * 0.85, sp.tuck * 0.58), 0.18, maxToothScale);
    this.upperTeeth.visible = teethVis;
    this.upperTeeth.scale.set(sp.width * 0.84, toothScaleY, 1.0);
    this.upperTeeth.position.set(sp.skew * 0.0006, upInner - 0.0014 * toothScaleY, -0.0235 + 0.00135 + sp.tuck * 0.0004);

    // Subtle recessed lower teeth only on wider vowel openings
    const lowTeethVis = showInterior && sp.lowerTeeth > 0.12 && effOpen > 0.38 && sp.tuck < 0.35;
    const lowToothScale = clamp(Math.min(sp.lowerTeeth * 0.85, cavSpan / 0.0036), 0.15, 0.72);
    this.lowerTeeth.visible = lowTeethVis;
    this.lowerTeeth.scale.set(sp.width * 0.74, lowToothScale, 1.0);
    this.lowerTeeth.position.set(sp.skew * 0.0006, loInner + 0.0011 * lowToothScale, -0.0235 * 0.96 + 0.0011);

    // Tongue stays recessed deep inside oral cavity; rises softly for TH/T/D/N/L
    const tongueVis = showInterior && sp.tongue > 0.18 && effOpen > 0.16 && sp.tuck < 0.45;
    this.tongue.visible = tongueVis;
    this.tongue.scale.set(sp.width * 0.64, clamp(0.18 + effOpen * 0.10 + sp.tongue * 0.08, 0.16, 0.34), 0.26);
    this.tongue.position.set(0, Math.min(upInner - 0.0018, loInner + 0.0016 + sp.tongue * 0.0012), -0.0092 + (sp.tongue > 0.55 ? 0.0009 : 0));

    this.upperLip.scale.set(sp.width, 1.0 + sp.press * 0.10 + sp.round * 0.08, lipThickZ);
    this.upperLip.position.set(sp.skew * 0.0009, upLipY, upZ);
    this.upperLip.rotation.z = sp.skew * 0.09;
    this.upperLip.rotation.x = -sp.curl * 0.13 - sp.round * 0.16 + sp.press * 0.18;

    this.lowerLip.scale.set(sp.width * 0.96, 1.0 + sp.press * 0.10 + sp.round * 0.10, lipThickZ);
    this.lowerLip.position.set(sp.skew * 0.0009, loLipY, loZ);
    this.lowerLip.rotation.z = sp.skew * 0.09;
    this.lowerLip.rotation.x = -sp.curl * 0.14 + sp.tuck * 0.36 - sp.round * 0.18 - sp.press * 0.16;

    const showSeam = !showInterior || cavSpan < 0.0020 || sp.press > 0.35;
    this.lipSeam.visible = showSeam;
    this.lipSeam.scale.set(sp.width * 0.94, 1.0 + sp.press * 0.45, 1.0);
    this.lipSeam.position.set(sp.skew * 0.0010, (upLipY + loLipY) * 0.5 + sp.curl * 0.0004, 0.0016 + lipZRound * 0.8 + lipZPress);
    this.lipSeam.rotation.z = sp.skew * 0.10;
    this.lipSeam.rotation.x = -sp.curl * 0.18;
  }

  /**
   * Pure coarticulated lip-sync + phrase-emphasis head/brow acting at narration clock t.
   * Honors custom mouthShapeFn callbacks (e.g. () => 'open' in sheet.js), and uses continuous
   * speechStateAt(t) when omitted or set to mouthShapeAt. Idempotent on base pose (no double-stacking).
   */
  talkAt(t = 0, mouthShapeFn = null, opts = {}) {
    const useContinuous = mouthShapeFn == null || mouthShapeFn === mouthShapeAt || mouthShapeFn === speechStateAt;
    const hasWords = Array.isArray(T?.words) && T.words.length > 0;
    let outShape = 'closed';

    if (useContinuous && hasWords && typeof speechStateAt === 'function') {
      const st = speechStateAt(t);
      if (st.active <= 0.02 && opts.rest && opts.rest !== 'narrow') {
        this.setMouth(opts.rest, opts.mouthOpen ?? null);
        outShape = opts.rest;
      } else if (opts.rest && MOUTH_SPEC[opts.rest] && st.active < 0.99 && opts.rest !== 'closed') {
        const rs = MOUTH_SPEC[opts.rest];
        const a = st.active;
        const blended = {
          ...st,
          open: lerp(rs.open, st.open, a),
          width: lerp(rs.width, st.width, a),
          round: lerp(rs.round, st.round, a),
          wide: lerp(rs.wide, st.wide, a),
          smile: lerp(rs.smile, st.smile, a),
          teeth: lerp(rs.teeth, st.teeth, a),
          lowerTeeth: lerp(rs.lowerTeeth, st.lowerTeeth, a),
          tongue: lerp(rs.tongue, st.tongue, a),
          jawDrop: lerp(rs.jawDrop, st.jawDrop, a),
          skew: lerp(rs.skew, st.skew, a),
        };
        this.setMouth(blended, opts.mouthOpen ?? null);
        outShape = a < 0.16 ? opts.rest : st.label;
      } else {
        this.setMouth(st, opts.mouthOpen ?? null);
        outShape = st.label;
      }

      // Natural phrase-emphasis head nod (±2.5°), conversational tilt (±1.8°), brow lift & pre-breath head lift!
      // (Replaces the robotic 14 rad/s oscillator completely; sets base + accent idempotently.)
      if (opts.headBob !== false && this.head) {
        const base = this._baseHeadRot || [this.head.rotation.x, this.head.rotation.y, this.head.rotation.z];
        const emp = st.emphasis || 0;
        const tilt = st.emphasisTilt || 0;
        const pb = st.preBreath || 0;
        this.head.rotation.set(
          base[0] + D(emp * 2.5 - pb * 1.4),
          base[1] + D(tilt * 1.1),
          base[2] + D(tilt * 1.8)
        );
        if (this.brows && this._baseBrow) {
          this._applyBrows(this._baseBrow.brow + emp * 0.25 + pb * 0.10, this._baseBrow.smirk, this._baseBrow.frown);
        }
      }
    } else {
      const shape = resolveMouthShape(t, mouthShapeFn);
      outShape = shape === 'closed' && opts.rest ? opts.rest : shape;
      this.setMouth(outShape, opts.mouthOpen ?? null);
    }

    this.group.updateMatrixWorld(true);
    return outShape;
  }

  pose(q = {}) {
    const r3 = (g, a = [0, 0, 0]) => g.rotation.set(D(a[0] || 0), D(a[1] || 0), D(a[2] || 0));
    if (q.hips) this.hips.position.set(q.hips[0] ?? 0, q.hips[1] ?? 0.93, q.hips[2] ?? 0);
    if (q.hipsRot) r3(this.hips, q.hipsRot);
    r3(this.spine, q.spine || q.chest);
    r3(this.head, q.head);
    this._baseHeadRot = [this.head.rotation.x, this.head.rotation.y, this.head.rotation.z];

    r3(this.arm.L.sh, [-(q.shL?.[0] ?? 4), q.shL?.[1] ?? 0, -(q.shL?.[2] ?? 7)]);
    this.arm.L.el.rotation.set(-D(q.elL ?? 18), 0, 0);
    r3(this.arm.R.sh, [-(q.shR?.[0] ?? 4), q.shR?.[1] ?? 0, q.shR?.[2] ?? 7]);
    this.arm.R.el.rotation.set(-D(q.elR ?? 18), 0, 0);
    // Natural default rest wrist pronation: palms gently inward toward thighs, thumbs pointing forward (+Z)!
    if (q.wrL) r3(this.hands.L.wrist, q.wrL); else this.hands.L.wrist.rotation.set(D(-4), D(68), 0);
    if (q.wrR) r3(this.hands.R.wrist, q.wrR); else this.hands.R.wrist.rotation.set(D(-4), D(-68), 0);
    if (q.handL) setHandPose(this.hands.L, q.handL, q.handWaveL || 0);
    if (q.handR) setHandPose(this.hands.R, q.handR, q.handWaveR || 0);

    r3(this.leg.L.hip, [-(q.hipL?.[0] ?? 0), q.hipL?.[1] ?? 0, -(q.hipL?.[2] ?? 2)]);
    this.leg.L.kn.rotation.set(D(q.knL ?? 2), 0, 0);
    r3(this.leg.R.hip, [-(q.hipR?.[0] ?? 0), q.hipR?.[1] ?? 0, q.hipR?.[2] ?? 2]);
    this.leg.R.kn.rotation.set(D(q.knR ?? 2), 0, 0);

    // Calm confident almond lids (subtle natural rest drape over TOP 25-30% of iris!)
    if (this.lids) {
      let lidL = q.lid ?? 0.08, lidR = q.lid ?? 0.04;
      if (q.eyes === 'wide') { lidL = -0.35; lidR = -0.35; }
      else if (q.eyes === 'closed') { lidL = 1.0; lidR = 1.0; }
      else if (q.eyes === 'squint') { lidL = 0.36; lidR = 0.34; }
      else if (q.eyes === 'wink') { lidR = 1.0; }
      const lidAng = (v) => v < 0 ? Math.max(-0.14, v * 0.26) : Math.min(0.45, v * 0.42);
      this.lids[0].rotation.x = lidAng(lidL);
      this.lids[1].rotation.x = lidAng(lidR);
      if (this.blinkLids) {
        this.blinkLids[0].visible = lidL > 0.28;
        this.blinkLids[0].rotation.x = -Math.PI * 0.45 + clamp((lidL - 0.28) / 0.72, 0, 1) * 0.85;
        this.blinkLids[1].visible = lidR > 0.28;
        this.blinkLids[1].rotation.x = -Math.PI * 0.45 + clamp((lidR - 0.28) / 0.72, 0, 1) * 0.85;
      }
      if (this.lowerLids) {
        this.lowerLids[0].rotation.x = lidL < 0 ? Math.min(0.06, -lidL * 0.10) : Math.max(-0.10, -lidL * 0.10);
        this.lowerLids[1].rotation.x = lidR < 0 ? Math.min(0.06, -lidR * 0.10) : Math.max(-0.10, -lidR * 0.10);
      }
    }

    if (q.look != null && this.eyes) {
      const lx = Array.isArray(q.look) ? (q.look[0] || 0) : q.look * 10;
      const ly = Array.isArray(q.look) ? (q.look[1] || 0) : 0;
      this.eyes.forEach((e) => e.rotation.set(D(ly), D(lx), 0));
    }

    const br = q.brow ?? 0;
    const sm = q.smirk ? (typeof q.smirk === 'number' ? q.smirk : 1) : 0;
    const fr = q.frown ? (typeof q.frown === 'number' ? q.frown : 1) : 0;
    this._baseBrow = { brow: br, smirk: sm, frown: fr };
    this._applyBrows(br, sm, fr);

    if (q.mouth != null || q.mouthOpen != null) {
      this.setMouth(q.mouth ?? this._lastMouth, q.mouthOpen ?? null);
    } else if (q.smirk && !q.frown) {
      this.setMouth('smirk');
    }

    this.group.updateMatrixWorld(true);
  }

  /**
   * Pure choreographed acting presets with Zack D. Films-style contrapposto grounding,
   * multi-beat smooth Hermite phrases, non-harmonic living micro-motion, asymmetric hands,
   * irregular fast-close/ease-open blinks, and hierarchical overlapping lag:
   *   eyes (-0.12s) -> head (0s) -> spine (+0.06s) -> shoulders (+0.09s) -> elbows (+0.14s) -> wrists/fingers (+0.20s)
   */
  act(preset = 'idle', t = 0, opts = {}) {
    const k = opts.intensity ?? 1;
    const time = Number(t) || 0;
    const preBreath = (Array.isArray(T?.words) && T.words.length > 0 && typeof speechStateAt === 'function')
      ? speechStateAt(time).preBreath
      : 0;

    // Non-harmonic chest breathing + subtle organic drift (never a single-frequency robot loop!)
    const breathRaw = Math.sin(time * 1.48) * 0.65 + Math.sin(time * 0.63 + 1.2) * 0.35;
    const breath = breathRaw + preBreath * 0.75;
    const driftA = _organic(time, 3.1);
    const driftB = _organic(time, 9.7);
    const driftC = _organic(time, 17.3);

    // Helper evaluates any preset's multi-beat gesture curve at staggered lag timestamps!
    let beats, period = 6.8, holdFrac = 0.56, seed = 41, contrapposto = 1, lookBase = [0, 0];
    let eyeMode = null;

    switch (preset) {
      case 'present':
        // Beat 0 (t=0..1.7, showcase t=0.8..0.9!): crisp confident asymmetric presenter offer (R leads open-up, L rests calm!)
        period = 6.8; holdFrac = 0.54; seed = 41;
        beats = [
          {
            shift: 0.72, spine: [1.8, -3.5, -1.8], head: [-1.5, 3.2, 1.4],
            shL: [12, 8, 9], elL: 34, shR: [20 * k, -10, 15 * k], elR: 48,
            wrL: [-6, 62, 4], wrR: [-14, 14, -8], handL: 'relax', handR: 'open',
            brow: 0.22, smirk: 0.42, look: [-1.5, 0.5], mouth: 'smile',
          },
          {
            shift: 0.38, spine: [2.4, 2.2, -0.8], head: [-0.8, -2.6, -1.2],
            shL: [18, -6, 11], elL: 48, shR: [30 * k, -16, 18 * k], elR: 62,
            wrL: [-10, 48, 8], wrR: [-18, 22, -10], handL: 'cup', handR: 'count',
            brow: 0.30, smirk: 0.34, look: [2.0, 0.8], mouth: 'narrow',
          },
          {
            shift: -0.46, spine: [1.6, 3.8, 1.2], head: [-1.8, -3.0, 1.6],
            shL: [15, -4, 10], elL: 42, shR: [26 * k, -6, 20 * k], elR: 58,
            wrL: [-8, 56, 6], wrR: [-14, 8, -10], handL: 'relax', handR: 'open',
            brow: 0.18, smirk: 0.46, look: [1.2, -0.4], mouth: 'smile',
          },
          {
            shift: 0.20, spine: [2.0, -1.6, -0.5], head: [-1.0, 1.8, -0.8],
            shL: [10, 6, 8], elL: 28, shR: [18 * k, -8, 13 * k], elR: 46,
            wrL: [-5, 66, 3], wrR: [-12, -24, -6], handL: 'relax', handR: 'cup',
            brow: 0.14, smirk: 0.38, look: [-0.8, 0.2], mouth: 'narrow',
          },
        ];
        break;
      case 'explain':
        // Asymmetric conversational storytelling — R leads slightly higher/forward, L counterbalances lower (never mirrored twins!)
        period = 7.2; holdFrac = 0.52; seed = 53;
        beats = [
          {
            shift: 0.58, spine: [2.2, -3.2, -1.4], head: [-1.2, 2.8, 1.2],
            shL: [16, -6, 10], elL: 44, shR: [28 * k, -14, 16 * k], elR: 60,
            wrL: [-10, 44, 6], wrR: [-16, 18, -10], handL: 'cup', handR: 'open',
            brow: 0.26, smirk: 0.32, look: [1.0, 0.4], mouth: 'narrow',
          },
          {
            shift: -0.35, spine: [2.8, 3.0, 1.0], head: [-0.6, -3.2, -1.5],
            shL: [24 * k, -10, 13 * k], elL: 58, shR: [16, 6, 11], elR: 46,
            wrL: [-14, 24, 10], wrR: [-10, -48, -6], handL: 'open', handR: 'relax',
            brow: 0.34, smirk: 0.28, look: [-2.2, 0.6], mouth: 'narrow',
          },
          {
            shift: 0.42, spine: [1.8, -1.8, -1.0], head: [-2.0, 1.6, 1.4],
            shL: [14, 4, 9], elL: 38, shR: [32 * k, -18, 14 * k], elR: 64,
            wrL: [-8, 56, 4], wrR: [-18, 10, -12], handL: 'relax', handR: 'count',
            brow: 0.28, smirk: 0.38, look: [0.5, 0.9], mouth: 'narrow',
          },
          {
            shift: -0.18, spine: [2.0, 1.4, 0.4], head: [-1.0, -1.2, -0.8],
            shL: [18, -4, 10], elL: 48, shR: [24 * k, -10, 14 * k], elR: 54,
            wrL: [-10, 50, 6], wrR: [-14, -22, -8], handL: 'relax', handR: 'cup',
            brow: 0.16, smirk: 0.34, look: [-1.0, 0.0], mouth: 'narrow',
          },
        ];
        break;
      case 'point': {
        const isL = opts.side === 'L';
        const dSign = isL ? -1 : 1;
        period = 5.6; holdFrac = 0.58; seed = 67;
        beats = [
          {
            shift: dSign * 0.62,
            spine: [2.2, -dSign * 4.5, -dSign * 1.4],
            head: [-1.8, dSign * 3.8, dSign * 1.4],
            shL: isL ? [44 * k, 14, 24 * k] : [10, 6, 8],
            elL: isL ? 68 : 26,
            shR: isL ? [10, -6, 8] : [44 * k, -14, 24 * k],
            elR: isL ? 26 : 68,
            wrL: isL ? [-16, 18, 8] : [-5, 68, 2],
            wrR: isL ? [-5, -68, -2] : [-16, -18, -8],
            handL: isL ? 'point' : 'relax', handR: isL ? 'relax' : 'point',
            brow: 0.28, smirk: 0.46, look: [dSign * 2.5, 0.6], mouth: 'smirk',
          },
          {
            shift: dSign * 0.40,
            spine: [2.8, -dSign * 3.2, -dSign * 0.8],
            head: [-1.0, dSign * 2.2, dSign * 0.8],
            shL: isL ? [38 * k, 10, 20 * k] : [12, 8, 9],
            elL: isL ? 62 : 30,
            shR: isL ? [12, -8, 9] : [38 * k, -10, 20 * k],
            elR: isL ? 30 : 62,
            wrL: isL ? [-12, 24, 6] : [-6, 66, 2],
            wrR: isL ? [-6, -66, -2] : [-12, -24, -6],
            handL: isL ? 'point' : 'relax', handR: isL ? 'relax' : 'point',
            brow: 0.20, smirk: 0.40, look: [dSign * 1.4, 0.2], mouth: 'smirk',
          },
        ];
        break;
      }
      case 'shrug':
        period = 5.4; holdFrac = 0.56; seed = 73;
        beats = [
          {
            shift: -0.45, spine: [-1.4, -2.5, 2.0], head: [-2.0, 2.2, 6.2 * k],
            shL: [15 * k, -10, 20 * k], elL: 64, shR: [20 * k, 12, 24 * k], elR: 72,
            wrL: [-18, 22, 16], wrR: [-22, -20, -20], handL: 'cup', handR: 'open',
            brow: 0.54, smirk: 0.50, look: [1.5, 1.0], mouth: 'smirk',
          },
          {
            shift: 0.30, spine: [-0.8, 1.8, -1.2], head: [-1.2, -1.8, 4.4 * k],
            shL: [12 * k, -8, 16 * k], elL: 54, shR: [17 * k, 10, 20 * k], elR: 62,
            wrL: [-14, 30, 12], wrR: [-18, -28, -14], handL: 'cup', handR: 'cup',
            brow: 0.42, smirk: 0.44, look: [-1.0, 0.4], mouth: 'smirk',
          },
        ];
        break;
      case 'think':
        period = 7.6; holdFrac = 0.62; seed = 89;
        beats = [
          {
            shift: -0.58, spine: [3.0, -4.0, -1.6], head: [3.5, 4.5, -4.8 * k],
            shL: [26, 22, 9], elL: 84, shR: [58 * k, -24 * k, 6], elR: 112 * k,
            wrL: [-8, 48, 8], wrR: [-14, 22, -6], handL: 'relax', handR: 'chin',
            brow: -0.06, smirk: 0.72, frown: 0.32, look: [4.8, 5.2], mouth: 'closed',
          },
          {
            shift: -0.42, spine: [3.6, -2.8, -1.0], head: [2.4, 2.2, -3.4 * k],
            shL: [24, 20, 8], elL: 80, shR: [56 * k, -22 * k, 7], elR: 108 * k,
            wrL: [-6, 52, 6], wrR: [-12, 26, -8], handL: 'hold', handR: 'chin',
            brow: 0.04, smirk: 0.58, frown: 0.22, look: [2.6, 3.8], mouth: 'closed',
          },
        ];
        break;
      case 'demonstrate':
        // Dynamic 3/4 teacher stance: torso angled toward co-star prop, active presenting hands
        period = 6.2; holdFrac = 0.52; seed = 43;
        beats = [
          {
            shift: 0.64, spine: [3.2, -10.5, -1.8], head: [-1.8, 8.2, 1.5],
            shL: [22 * k, 8, 12], elL: 58, shR: [42 * k, -18, 22 * k], elR: 62,
            wrL: [-12, 34, 8], wrR: [-18, -16, -12], handL: 'cup', handR: 'open',
            brow: 0.32, smirk: 0.44, look: [3.2, 0.4], mouth: 'narrow',
          },
          {
            shift: -0.24, spine: [2.4, -7.2, 0.8], head: [-1.2, 5.4, -0.8],
            shL: [26 * k, 6, 14], elL: 64, shR: [36 * k, -14, 18 * k], elR: 54,
            wrL: [-14, 28, 10], wrR: [-14, -24, -10], handL: 'open', handR: 'point',
            brow: 0.24, smirk: 0.36, look: [2.2, 0.8], mouth: 'narrow',
          },
        ];
        break;
      case 'brace':
        // Defensive impact stance: hunched shoulders, forearms guarding chest, tense squinted brow
        period = 4.4; holdFrac = 0.58; seed = 61; contrapposto = 0.72;
        beats = [
          {
            shift: -0.58, spine: [8.5, -6.2, 2.2], head: [5.5, 4.8, -2.5],
            shL: [54 * k, 22, 16], elL: 102, shR: [62 * k, -26, 18], elR: 108,
            wrL: [-18, 28, 14], wrR: [-20, -30, -14], handL: 'fist', handR: 'fist',
            brow: -0.18, frown: 0.68, smirk: 0.0, look: [1.5, 1.8], mouth: 'closed',
          },
          {
            shift: -0.44, spine: [7.2, -4.5, 1.4], head: [4.2, 3.2, -1.6],
            shL: [48 * k, 18, 14], elL: 96, shR: [56 * k, -22, 16], elR: 100,
            wrL: [-14, 24, 12], wrR: [-16, -26, -12], handL: 'hold', handR: 'fist',
            brow: -0.12, frown: 0.56, smirk: 0.0, look: [-0.8, 1.2], mouth: 'closed',
          },
        ];
        eyeMode = 'squint';
        break;
      case 'recoil':
        // Sudden shock recoil leaning back with flared hands
        period = 4.0; holdFrac = 0.55; seed = 79; contrapposto = 0.65;
        beats = [
          {
            shift: -0.72, spine: [-7.5, -4.2, 2.4], head: [-6.5, 3.5, -3.2],
            shL: [34 * k, -14, 30 * k], elL: 78, shR: [40 * k, 16, 34 * k], elR: 82,
            wrL: [-22, 14, 10], wrR: [-24, -14, -10], handL: 'open', handR: 'open',
            brow: 0.92, smirk: 0.0, frown: 0.0, look: [0.0, 2.2], mouth: 'o',
          },
          {
            shift: -0.52, spine: [-5.2, -2.5, 1.4], head: [-4.5, 2.0, -1.8],
            shL: [28 * k, -10, 24 * k], elL: 70, shR: [34 * k, 12, 28 * k], elR: 74,
            wrL: [-18, 18, 8], wrR: [-20, -18, -8], handL: 'open', handR: 'cup',
            brow: 0.78, smirk: 0.0, frown: 0.0, look: [-1.0, 1.6], mouth: 'o',
          },
        ];
        eyeMode = 'wide';
        break;
      case 'float':
        // Weightless zero-G / underwater drift
        period = 6.8; holdFrac = 0.48; seed = 83; contrapposto = 0.35;
        beats = [
          {
            shift: 0.30, spine: [3.8, -5.5, 4.2], head: [-3.2, 4.2, 3.5],
            shL: [26 * k, -14, 24 * k], elL: 48, shR: [34 * k, 12, 28 * k], elR: 54,
            wrL: [-14, 24, 12], wrR: [-18, -22, -14], handL: 'relax', handR: 'open',
            brow: 0.24, smirk: 0.08, look: [2.4, 2.2], mouth: 'closed',
          },
          {
            shift: -0.30, spine: [-2.4, 5.2, -3.8], head: [2.2, -4.0, -3.0],
            shL: [32 * k, -10, 28 * k], elL: 56, shR: [24 * k, 14, 22 * k], elR: 46,
            wrL: [-18, 20, 10], wrR: [-12, -26, -12], handL: 'open', handR: 'relax',
            brow: 0.32, smirk: 0.06, look: [-2.2, 1.8], mouth: 'closed',
          },
        ];
        break;
      case 'inspect':
        // Leaning forward intently with tilted head inspecting a 3D specimen
        period = 6.4; holdFrac = 0.56; seed = 91;
        beats = [
          {
            shift: 0.52, spine: [6.8, -5.2, -2.0], head: [4.5, 5.8, -5.2 * k],
            shL: [34 * k, 16, 10], elL: 86, shR: [44 * k, -18, 12], elR: 92,
            wrL: [-12, 42, 6], wrR: [-16, -24, -8], handL: 'hold', handR: 'point',
            brow: -0.04, smirk: 0.34, frown: 0.22, look: [2.8, -2.2], mouth: 'closed',
          },
          {
            shift: 0.36, spine: [5.6, -3.4, -1.2], head: [3.2, 3.8, -3.4 * k],
            shL: [30 * k, 14, 10], elL: 80, shR: [40 * k, -14, 12], elR: 86,
            wrL: [-10, 46, 6], wrR: [-14, -20, -6], handL: 'cup', handR: 'point',
            brow: 0.08, smirk: 0.30, frown: 0.14, look: [1.8, -1.6], mouth: 'closed',
          },
        ];
        break;
      case 'shock':
        period = 4.6; holdFrac = 0.60; seed = 97; contrapposto = 0.6;
        beats = [
          {
            shift: -0.60, spine: [-4.5, -2.4, 1.2], head: [-4.5, 2.0, -1.8],
            shL: [26 * k, -10, 26 * k], elL: 66, shR: [32 * k, 12, 30 * k], elR: 74,
            wrL: [-16, 16, 8], wrR: [-20, -18, -10], handL: 'open', handR: 'open',
            brow: 0.86, smirk: 0.0, frown: 0.0, look: [0.6, 1.8], mouth: 'o',
          },
          {
            shift: -0.48, spine: [-3.2, 1.6, -0.8], head: [-3.2, -1.4, 1.2],
            shL: [22 * k, -8, 22 * k], elL: 60, shR: [28 * k, 10, 26 * k], elR: 68,
            wrL: [-12, 20, 6], wrR: [-16, -22, -8], handL: 'cup', handR: 'open',
            brow: 0.72, smirk: 0.0, frown: 0.0, look: [-1.2, 1.0], mouth: 'o',
          },
        ];
        eyeMode = 'wide';
        break;
      case 'idle':
      default:
        // Charismatic creator-host resting stance (asymmetric natural arm bends & inward palms — never stiff mannequin!)
        period = 8.4; holdFrac = 0.58; seed = 109;
        beats = [
          {
            shift: 0.58, spine: [1.6, -2.8, -1.4], head: [-1.0, 2.8, 1.2],
            shL: [8, 4, 9], elL: 32, shR: [18, -8, 12], elR: 48,
            wrL: [-6, 48, 4], wrR: [-10, -40, -6], handL: 'relax', handR: 'cup',
            brow: 0.12, smirk: 0.38, look: [1.0, 0.2], mouth: 'narrow',
          },
          {
            shift: -0.44, spine: [2.0, 2.4, 1.2], head: [-1.2, -2.2, -1.0],
            shL: [14, -4, 11], elL: 42, shR: [10, -4, 9], elR: 34,
            wrL: [-8, 44, 6], wrR: [-6, -50, -4], handL: 'cup', handR: 'relax',
            brow: 0.10, smirk: 0.32, look: [-1.2, -0.1], mouth: 'narrow',
          },
        ];
        break;
    }

    // Hierarchical overlapping action — eyes lead (-0.12s), spine/arms/wrists/fingers follow smoothly!
    const bEye = _beatEval(time + 0.12, beats, period, { holdFrac });
    const bHead = _beatEval(time, beats, period, { holdFrac });
    const bSpine = _beatEval(time - 0.06, beats, period, { holdFrac });
    const bSh = _beatEval(time - 0.09, beats, period, { holdFrac });
    const bEl = _beatEval(time - 0.14, beats, period, { holdFrac });
    const bWr = _beatEval(time - 0.20, beats, period, { holdFrac });
    const bShPrev = _beatEval(time - 0.22, beats, period, { holdFrac });

    // Analytic soft wrist drag lagging behind shoulder vertical velocity
    const shVelL = (bSh.shL[0] - bShPrev.shL[0]);
    const shVelR = (bSh.shR[0] - bShPrev.shR[0]);
    const wrDragL = clamp(-shVelL * 0.45, -10, 10);
    const wrDragR = clamp(-shVelR * 0.45, -10, 10);

    // Contrapposto weight shift + counterbalanced pelvis/spine + exact grounded sneaker compensation!
    const shift = clamp((bSpine.shift + driftA * 0.20) * contrapposto, -1, 1);
    const hipsX = shift * 0.016;
    const hipsZ = preset === 'shock' ? -0.022 * k : driftB * 0.004;
    const pelvRoll = shift * 2.2;
    const pelvYaw = -shift * 3.0;
    const wR = clamp(0.5 + shift * 0.5, 0, 1);
    const hipLFlex = lerp(1.5, 4.8, wR);
    const hipRFlex = lerp(4.8, 1.5, wR);
    const knL = lerp(2.2, 7.6, wR);
    const knR = lerp(7.6, 2.2, wR);
    const hipLOut = 2.0 - shift * 0.6;
    const hipROut = 2.0 + shift * 0.6;
    const dropL = _legDrop(hipLFlex, knL, hipLOut) + Math.sin(D(pelvRoll)) * -0.090;
    const dropR = _legDrop(hipRFlex, knR, hipROut) + Math.sin(D(pelvRoll)) * 0.090;
    const hipsY = 0.044 + Math.max(dropL, dropR) + breath * 0.003 + preBreath * 0.003;

    // Asymmetric irregular blink + pre-turn anticipation blink (preserving calm almond resting drape!)
    let lidVal = 0.06;
    if (preset === 'shock') {
      lidVal = -0.35;
    } else if (opts.blink !== false) {
      const bl = _organicBlink(time, seed, period, beats.length, holdFrac);
      lidVal = clamp(lerp(0.06, 1.0, bl), 0.06, 1.0);
    }

    // Subtle living micro-saccades (never deadpan stare!)
    const look = opts.look != null ? opts.look : [
      bEye.look[0] + driftC * 1.6,
      bEye.look[1] + driftB * 0.85,
    ];

    const microTrem = preset === 'shock' ? _organic(time * 3.8, 2.3) * 0.55 : 0;
    const p = {
      hips: [hipsX, hipsY, hipsZ],
      hipsRot: [0, pelvYaw, pelvRoll],
      spine: _add3(bSpine.spine, [breath * 1.0 - preBreath * 1.4 + microTrem, pelvYaw * -0.45 + driftA * 1.4, -pelvRoll * 0.72]),
      head: _add3(bHead.head, [driftB * 1.1 - preBreath * 0.8, driftA * 1.6, driftC * 0.9]),
      shL: _add3(bSh.shL, [driftB * 1.1 + breath * 0.8, driftA * 0.8, preBreath * 1.1 + Math.max(0, driftC) * 0.7]),
      shR: _add3(bSh.shR, [driftC * 1.1 - breath * 0.6, driftB * 0.8, preBreath * 1.1 + Math.max(0, -driftA) * 0.7]),
      elL: bEl.elL + driftA * 1.8 - breath * 0.9,
      elR: bEl.elR + driftB * 1.8 + breath * 0.9,
      wrL: _add3(bWr.wrL, [wrDragL + driftC * 2.2, driftA * 3.5, driftB * 1.8]),
      wrR: _add3(bWr.wrR, [wrDragR + driftB * 2.2, driftC * 3.5, -driftA * 1.8]),
      handL: bWr.handL,
      handR: bWr.handR,
      handWaveL: driftB * 0.055 + (preset === 'shock' ? microTrem * 0.04 : 0),
      handWaveR: driftC * 0.065 + (preset === 'shock' ? -microTrem * 0.04 : 0),
      hipL: [hipLFlex, -shift * 2.4 - 2.0, hipLOut],
      hipR: [hipRFlex, -shift * 2.4 + 2.0, hipROut],
      knL,
      knR,
      brow: bHead.brow + preBreath * 0.12 + driftB * 0.04,
      smirk: bHead.smirk ?? 0,
      frown: bHead.frown ?? 0,
      look,
      mouth: bHead.mouth,
      lid: lidVal,
    };

    if (eyeMode && !opts.eyes) p.eyes = eyeMode;
    if (opts.headBias && Array.isArray(opts.headBias)) {
      p.head = [p.head[0] + (opts.headBias[0] || 0), p.head[1] + (opts.headBias[1] || 0), p.head[2] + (opts.headBias[2] || 0)];
    }
    if (opts.eyes) p.eyes = opts.eyes;
    if (opts.mouth) p.mouth = opts.mouth;
    this.pose(p);
    if (opts.lipSync) this.talkAt(time, opts.mouthShapeFn, { rest: p.mouth, headBob: false });
    return p;
  }

  /** Smoothly cross-blend between any two acting presets (`0..1` eased transition) so multi-beat choreography never snaps. */
  actBlend(presetA, presetB, blend = 0, t = 0, opts = {}) {
    const u = clamp(blend, 0, 1);
    if (u <= 0.001) return this.act(presetA, t, opts);
    if (u >= 0.999) return this.act(presetB, t, opts);
    const e = u * u * (3 - 2 * u);
    const a = this.act(presetA, t, { ...opts, lipSync: false });
    const b = this.act(presetB, t, { ...opts, lipSync: false });
    const l3 = (x, y) => [lerp(x[0], y[0], e), lerp(x[1], y[1], e), lerp(x[2], y[2], e)];
    const l2 = (x, y) => [lerp(x[0], y[0], e), lerp(x[1], y[1], e)];
    const p = {
      hips: l3(a.hips, b.hips),
      hipsRot: l3(a.hipsRot, b.hipsRot),
      spine: l3(a.spine, b.spine),
      head: l3(a.head, b.head),
      shL: l3(a.shL, b.shL),
      shR: l3(a.shR, b.shR),
      elL: lerp(a.elL, b.elL, e),
      elR: lerp(a.elR, b.elR, e),
      wrL: l3(a.wrL, b.wrL),
      wrR: l3(a.wrR, b.wrR),
      handL: e < 0.5 ? a.handL : b.handL,
      handR: e < 0.5 ? a.handR : b.handR,
      handWaveL: lerp(a.handWaveL, b.handWaveL, e),
      handWaveR: lerp(a.handWaveR, b.handWaveR, e),
      hipL: l3(a.hipL, b.hipL),
      hipR: l3(a.hipR, b.hipR),
      knL: lerp(a.knL, b.knL, e),
      knR: lerp(a.knR, b.knR, e),
      brow: lerp(a.brow, b.brow, e),
      smirk: lerp(a.smirk, b.smirk, e),
      frown: lerp(a.frown, b.frown, e),
      look: l2(a.look, b.look),
      mouth: e < 0.5 ? a.mouth : b.mouth,
      lid: lerp(a.lid, b.lid, e),
    };
    this.pose(p);
    if (opts.lipSync) this.talkAt(t, opts.mouthShapeFn, { rest: p.mouth, headBob: false });
    return p;
  }

  walk(ph, amt = 1) {
    const s = Math.sin(ph) * amt;
    const c = Math.cos(ph) * amt;
    const knL = Math.max(0, -Math.sin(ph + 0.6)) * 40 * amt + 4;
    const knR = Math.max(0, Math.sin(ph + 0.6)) * 40 * amt + 4;
    const dropL = _legDrop(s * 26, knL, 2);
    const dropR = _legDrop(-s * 26, knR, 2);
    const hipY = 0.044 + Math.max(dropL, dropR) - Math.abs(c) * 0.008 * amt;
    this.pose({
      hips: [0, hipY, 0],
      hipsRot: [0, -s * 4.5, c * 1.8],
      hipL: [s * 26, 0, 2], hipR: [-s * 26, 0, 2],
      knL, knR,
      shL: [-s * 20, 0, 7], shR: [s * 20, 0, 7],
      elL: 18 + Math.max(0, s) * 14, elR: 18 + Math.max(0, -s) * 14,
      wrL: [-4 - c * 6, 70, 0], wrR: [-4 + c * 6, -70, 0],
      handL: 'relax', handR: 'relax',
      spine: [2.5, s * 4.5, -c * 1.6],
    });
  }

  /** Swap body to X-Ray material AND reveal internal neck/pelvis/arm/hand/leg/foot bones! Head stays opaque unless setXraySkull(true). */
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
