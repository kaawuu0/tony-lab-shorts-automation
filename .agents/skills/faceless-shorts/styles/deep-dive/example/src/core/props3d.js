// High-detail 3D Studio Hero Rigs & Holographic Prop Plate Loader for Deep Dive V7 (@thetonylab).
// All components animate purely as functions of film/shot time t so seeking & parallel Chromium chunks stay frame-exact.
import * as THREE from 'three';
import { pbrMaterial, sssMaterial, proceduralMaps, loadSpriteTextures } from './pbr.js';
import { lightRig } from './engine.js';
import * as FX from './fx3d.js';

const SPRITE_TEXTURES = {};

export async function preloadBackdropAndPropTextures(manifestUrls = ['assets/props/manifest.json', 'data/props/manifest.json', 'data/media/manifest.json']) {
  const urlMap = {};
  for (const manifestUrl of manifestUrls) {
    try {
      const r = await fetch(manifestUrl, { cache: 'no-store' });
      if (!r.ok) continue;
      const man = await r.json();
      const baseDir = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);
      const entries = Object.entries(man.props || man.media || man || {});
      for (const [k, file] of entries) {
        const srcPath = typeof file === 'string' ? file : (file && file.file);
        if (!srcPath) continue;
        const resolved = srcPath.startsWith('http') || srcPath.startsWith('/') ? srcPath : `${baseDir}${srcPath}`;
        urlMap[String(k).toLowerCase()] = resolved;
        if (man.aliases) {
          for (const [alias, target] of Object.entries(man.aliases)) {
            if (String(target).toLowerCase() === String(k).toLowerCase()) {
              urlMap[String(alias).toLowerCase()] = resolved;
            }
          }
        }
      }
    } catch {}
  }
  if (Object.keys(urlMap).length) {
    Object.assign(SPRITE_TEXTURES, await loadSpriteTextures(urlMap));
  }
  return Object.keys(SPRITE_TEXTURES);
}

export function getLoadedTexture(name) {
  const raw = String(name || '').toLowerCase();
  const norm = raw.replace(/[^a-z0-9]/g, '');
  return SPRITE_TEXTURES[raw] || SPRITE_TEXTURES[norm] || SPRITE_TEXTURES[raw.replace(/[^a-z0-9_-]/g, '')] || null;
}

function detHash(a, b = 0, c = 0) {
  const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453123;
  return v - Math.floor(v);
}

/**
 * Place a preloaded PNG cutout inside a glowing 3D holographic pedestal display frame by default.
 * Falls back to a smooth faceted holographic crystal prism with pedestal orbit ring if texture is missing.
 */
export function billboardProp(name, {
  height = 1.15,
  pos = [0, 1.0, 0],
  rimCol = '#4FD1E8',
  accentCol = '#FFD43B',
  hologramFrame = true,
} = {}) {
  const tex = getLoadedTexture(name);
  const grp = new THREE.Group();
  grp.position.set(...pos);

  const glowM = new THREE.MeshBasicMaterial({ color: new THREE.Color(rimCol).multiplyScalar(1.85) });
  const accentM = new THREE.MeshBasicMaterial({ color: new THREE.Color(accentCol).multiplyScalar(1.55) });
  const frameMetal = pbrMaterial('brushedDark', { color: '#1F2F45', roughness: 0.28, metalness: 0.78, clearcoat: 0.5 });

  let scanShader = null;
  let orbitRing = null;
  let corePrism = null;

  if (!tex) {
    // Smooth faceted holographic crystal prism fallback with pedestal ring
    const prismR = height * 0.25;
    corePrism = new THREE.Mesh(
      new THREE.OctahedronGeometry(prismR, 2),
      sssMaterial('#199EC8', { sheenColor: '#A8F6FF', emissive: '#0B6E8E', emissiveIntensity: 0.28, roughness: 0.14, transmission: 0.62, thickness: 0.45, opacity: 0.92 }),
    );
    grp.add(corePrism);
    orbitRing = new THREE.Mesh(
      new THREE.TorusGeometry(prismR * 1.48, 0.011, 10, 56),
      glowM,
    );
    orbitRing.rotation.x = Math.PI * 0.42;
    grp.add(orbitRing);
    if (hologramFrame) {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(prismR * 1.2, prismR * 1.45, 0.08, 32), frameMetal);
      ped.position.y = -height * 0.42;
      grp.add(ped);
      const pedRing = new THREE.Mesh(new THREE.TorusGeometry(prismR * 1.22, 0.009, 8, 48), accentM);
      pedRing.rotation.x = Math.PI / 2;
      pedRing.position.y = -height * 0.375;
      grp.add(pedRing);
      const cone = FX.lightCone({ color: rimCol, radiusTop: prismR * 1.15, radiusBottom: prismR * 0.65, height: height * 0.42, opacity: 0.18, pos: [0, 0.02, 0] });
      grp.add(cone);
    }
    grp.update = (t = 0) => {
      corePrism.rotation.y = t * 0.9;
      corePrism.position.y = Math.sin(t * 2.2) * 0.03;
      orbitRing.rotation.z = t * 1.4;
    };
    return grp;
  }

  const iw = tex.image?.naturalWidth || tex.image?.width || 1024;
  const ih = tex.image?.naturalHeight || tex.image?.height || 1024;
  const w = height * (iw / Math.max(1, ih));

  const card = new THREE.Mesh(
    new THREE.PlaneGeometry(w, height),
    new THREE.MeshStandardMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.14,
      roughness: 0.38,
      metalness: 0.06,
      side: THREE.DoubleSide,
    }),
  );
  card.position.z = 0.025;
  card.castShadow = true;
  card.receiveShadow = true;
  grp.add(card);

  if (hologramFrame) {
    const fw = w + 0.14;
    const fh = height + 0.14;
    // Translucent cyan holographic glass backing with faint scanlines
    scanShader = new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Color(rimCol) }, uTime: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform vec3 uCol;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float scan = 0.72 + 0.28 * sin(vUv.y * 120.0 - uTime * 5.0);
          float edge = max(max(smoothstep(0.06, 0.0, vUv.x), smoothstep(0.94, 1.0, vUv.x)),
                           max(smoothstep(0.06, 0.0, vUv.y), smoothstep(0.94, 1.0, vUv.y)));
          float a = (0.09 + edge * 0.36) * scan;
          gl_FragColor = vec4(uCol * (1.25 * a + edge * 0.4), clamp(a, 0.0, 0.65));
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const backGlass = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), scanShader);
    backGlass.position.z = -0.02;
    grp.add(backGlass);

    // 4 illuminated L-bracket corner mounts
    const brLen = Math.min(fw, fh) * 0.18;
    const brThk = 0.018;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const hBar = new THREE.Mesh(new THREE.BoxGeometry(brLen, brThk, 0.032), sx * sy > 0 ? glowM : accentM);
      hBar.position.set(sx * (fw * 0.5 - brLen * 0.5), sy * fh * 0.5, 0.0);
      const vBar = new THREE.Mesh(new THREE.BoxGeometry(brThk, brLen, 0.032), glowM);
      vBar.position.set(sx * fw * 0.5, sy * (fh * 0.5 - brLen * 0.5), 0.0);
      grp.add(hBar, vBar);
    }

    // Bottom holographic emitter pedestal strip + upward projection light veil
    const pedW = Math.max(0.45, fw * 0.86);
    const ped = new THREE.Mesh(new THREE.BoxGeometry(pedW, 0.065, 0.18), frameMetal);
    ped.position.set(0, -fh * 0.5 - 0.065, 0);
    grp.add(ped);
    const emitBar = new THREE.Mesh(new THREE.BoxGeometry(pedW * 0.9, 0.012, 0.04), glowM);
    emitBar.position.set(0, -fh * 0.5 - 0.03, 0.06);
    grp.add(emitBar);
    const veil = new THREE.Mesh(
      new THREE.PlaneGeometry(fw * 0.92, 0.14),
      new THREE.MeshBasicMaterial({ color: rimCol, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    veil.position.set(0, -fh * 0.5 + 0.04, 0.0);
    grp.add(veil);
  } else {
    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(Math.max(w, height) * 0.48, 32),
      new THREE.MeshBasicMaterial({ color: rimCol, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    halo.position.z = -0.06;
    grp.add(halo);
  }

  grp.update = (t = 0) => {
    if (scanShader) scanShader.uniforms.uTime.value = t;
  };
  return grp;
}

/**
 * Place a generated 3D diorama / media plate in the scene background (replaces flat black voids).
 */
export function backdropPlate(name, { pos = [0, 1.4, -3.8], width = 4.6, height = 4.6, tint = '#D9E8F5' } = {}) {
  const tex = getLoadedTexture(name);
  if (!tex) return null;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshStandardMaterial({ map: tex, color: tint, roughness: 0.85, metalness: 0.0 }),
  );
  m.position.set(...pos);
  return m;
}

/**
 * Native 3D DNA Double Helix with smooth twisted tube backbones, SSS phosphate beads, color-coded base-pair rungs,
 * central hydrogen bond nodes, and pure time-driven pulse highlight.
 */
export function dnaHelix({
  height = 1.48,
  radius = 0.24,
  turns = 2.4,
  pairs = 18,
  colA = '#18B6DC',
  colB = '#F0A418',
  rungCols = ['#20C4E8', '#E84862', '#1ED6A8', '#F2B422'],
} = {}) {
  const grp = new THREE.Group();
  const sampleN = 64;
  const ptsA = [], ptsB = [];
  for (let i = 0; i <= sampleN; i++) {
    const u = i / sampleN;
    const y = (u - 0.5) * height;
    const ang = u * Math.PI * 2 * turns;
    ptsA.push(new THREE.Vector3(Math.cos(ang) * radius, y, Math.sin(ang) * radius));
    ptsB.push(new THREE.Vector3(Math.cos(ang + Math.PI) * radius, y, Math.sin(ang + Math.PI) * radius));
  }
  const matA = sssMaterial(colA, { sheenColor: '#B8F6FF', emissive: colA, emissiveIntensity: 0.24, roughness: 0.2, transmission: 0.28, thickness: 0.14 });
  const matB = sssMaterial(colB, { sheenColor: '#FFF0B8', emissive: colB, emissiveIntensity: 0.24, roughness: 0.2, transmission: 0.28, thickness: 0.14 });
  const strandA = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsA), 72, 0.022, 12, false), matA);
  const strandB = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsB), 72, 0.022, 12, false), matB);
  strandA.castShadow = strandB.castShadow = true;
  grp.add(strandA, strandB);

  const beadGeo = new THREE.SphereGeometry(0.033, 14, 12);
  const halfRungGeo = new THREE.CylinderGeometry(0.012, 0.012, radius * 0.96, 10);
  halfRungGeo.rotateZ(Math.PI / 2);
  const bondGeo = new THREE.SphereGeometry(0.018, 12, 10);
  const bondM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFFFFF').multiplyScalar(1.6) });

  const rungs = [];
  for (let i = 0; i < pairs; i++) {
    const u = (i + 0.5) / pairs;
    const y = (u - 0.5) * height;
    const ang = u * Math.PI * 2 * turns;
    const rg = new THREE.Group();
    rg.position.y = y;
    rg.rotation.y = -ang;

    const c1 = rungCols[i % rungCols.length];
    const c2 = rungCols[(i + 2) % rungCols.length];
    const rm1 = new THREE.MeshPhysicalMaterial({ color: c1, emissive: c1, emissiveIntensity: 0.35, roughness: 0.24, clearcoat: 0.8 });
    const rm2 = new THREE.MeshPhysicalMaterial({ color: c2, emissive: c2, emissiveIntensity: 0.35, roughness: 0.24, clearcoat: 0.8 });

    const rL = new THREE.Mesh(halfRungGeo, rm1); rL.position.x = -radius * 0.48;
    const rR = new THREE.Mesh(halfRungGeo, rm2); rR.position.x = radius * 0.48;
    const bA = new THREE.Mesh(beadGeo, matA); bA.position.x = radius;
    const bB = new THREE.Mesh(beadGeo, matB); bB.position.x = -radius;
    const bond = new THREE.Mesh(bondGeo, bondM);
    rg.add(rL, rR, bA, bB, bond);
    grp.add(rg);
    rungs.push({ rg, rm1, rm2, u });
  }

  const update = (t = 0, speed = 0.65) => {
    grp.rotation.y = t * speed;
    const wavePos = ((t * 0.48) % 1 + 1) % 1;
    for (const r of rungs) {
      const dist = Math.min(Math.abs(r.u - wavePos), 1 - Math.abs(r.u - wavePos));
      const pulse = 0.28 + Math.exp(-Math.pow(dist / 0.14, 2)) * 1.15;
      r.rm1.emissiveIntensity = pulse;
      r.rm2.emissiveIntensity = pulse;
    }
  };
  update(0);
  return { group: grp, strandA, strandB, rungs, update };
}

/**
 * Native 3D Black Hole Hero Rig: Event Horizon Core + Volumetric GLSL Accretion Disk +
 * Bent Gravitational Lensing Photon Halo + Faint Relativistic Polar Jets.
 */
export function blackHoleCore({
  radius = 0.56,
  diskCol = '#FF7B24',
  innerCol = '#FFE7A8',
  lensCol = '#6FE2FF',
} = {}) {
  const grp = new THREE.Group();

  // Pitch-black event horizon core (depth-masks behind-horizon disk cleanly for unmistakable black hole!)
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.62, 48, 36),
    new THREE.MeshBasicMaterial({ color: '#000000', depthWrite: true }),
  );
  core.renderOrder = 2;
  grp.add(core);
  // Crisp thin golden grazing photon edge right outside horizon
  const rimEdge = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.645, 48, 36),
    new THREE.ShaderMaterial({
      uniforms: { uRim: { value: new THREE.Color(innerCol) } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 uRim; varying vec3 vN, vV; void main(){ float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0); float rim = pow(1.0 - ndv, 5.2); gl_FragColor = vec4(uRim * rim * 2.0, rim); }',
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  grp.add(rimEdge);

  // Volumetric Doppler-streaked swirling accretion disk (parameterized by radius for any scale)
  const makeDiskMat = (outerC, innerC, innerR, outerR) => new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOuter: { value: new THREE.Color(outerC) },
      uInner: { value: new THREE.Color(innerC) },
      uInnerR: { value: innerR },
      uOuterR: { value: outerR },
    },
    vertexShader: 'varying vec2 vUv; varying vec3 vPos; void main(){ vUv = uv; vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime, uInnerR, uOuterR;
      uniform vec3 uOuter, uInner;
      varying vec3 vPos;
      void main() {
        float r = length(vPos.xy);
        float rn = clamp((r - uInnerR) / max(0.001, uOuterR - uInnerR), 0.0, 1.0);
        float ang = atan(vPos.y, vPos.x);
        float swirl = sin(ang * 5.0 - rn * 18.0 + uTime * 3.8) * 0.5 + 0.5;
        float fine = sin(ang * 13.0 - rn * 34.0 + uTime * 6.2) * 0.5 + 0.5;
        float doppler = 0.72 + 0.42 * cos(ang + 0.45);
        float band = smoothstep(0.0, 0.10, rn) * (1.0 - smoothstep(0.62, 1.0, rn));
        float streak = mix(0.45, 1.0, swirl * 0.65 + fine * 0.35);
        vec3 col = mix(uInner * 2.2, uOuter * 1.45, pow(max(rn, 0.0001), 0.72)) * doppler * streak;
        float a = clamp(band * streak * 1.05, 0.0, 0.95);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const diskIn = radius * 0.65, diskOut = radius * 2.38;
  const diskMat = makeDiskMat(diskCol, innerCol, diskIn, diskOut);
  const disk = new THREE.Mesh(new THREE.RingGeometry(diskIn, diskOut, 96, 4), diskMat);
  disk.rotation.set(Math.PI * 0.43, 0.12, 0.08);
  grp.add(disk);

  // Gravitational-lensing vertical bent photon halo (reads unmistakably from front + 3/4 views)
  const lensing = new THREE.Group();
  lensing.position.z = -radius * 0.06;
  const lensIn = radius * 0.65, lensOut = radius * 1.18;
  const lensMat = makeDiskMat(diskCol, innerCol, lensIn, lensOut);
  const lensRing = new THREE.Mesh(new THREE.RingGeometry(lensIn, lensOut, 72, 2), lensMat);
  lensing.add(lensRing);
  const crispPhotonRing = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.66, radius * 0.02, 12, 72),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(innerCol).multiplyScalar(1.9), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  lensing.add(crispPhotonRing);
  grp.add(lensing);

  // Faint relativistic cyan polar jet cones
  const jets = new THREE.Group();
  const jTop = FX.lightCone({ color: lensCol, radiusTop: radius * 0.28, radiusBottom: radius * 0.05, height: radius * 2.6, opacity: 0.22, pos: [0, radius * 2.6, 0] });
  const jBot = FX.lightCone({ color: lensCol, radiusTop: radius * 0.05, radiusBottom: radius * 0.28, height: radius * 2.6, opacity: 0.22, pos: [0, -radius * 0.2, 0] });
  jets.add(jTop, jBot);
  jets.rotation.z = -0.1;
  grp.add(jets);

  const update = (t = 0) => {
    diskMat.uniforms.uTime.value = t;
    lensMat.uniforms.uTime.value = t * 0.7;
    crispPhotonRing.rotation.z = t * 0.4;
  };
  update(0);
  return { group: grp, core, disk, lensing, jets, update };
}

/**
 * Native 3D Deterministic Lightning Arc Rig using pooled glowing cylinder segments (zero GC jitter, frame-exact).
 */
export function lightningArc({
  from = [0, 1.85, 0],
  to = [0, 0.15, 0],
  color = '#6EEBFF',
  coreCol = '#FFFFFF',
  branches = 3,
  segments = 16,
  jitter = 0.14,
} = {}) {
  const grp = new THREE.Group();
  const pA = new THREE.Vector3(...from);
  const pB = new THREE.Vector3(...to);
  const up = new THREE.Vector3(0, 1, 0);

  const coreM = new THREE.MeshBasicMaterial({ color: new THREE.Color(coreCol).multiplyScalar(2.6), transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false });
  const glowM = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.9), transparent: true, opacity: 0.52, blending: THREE.AdditiveBlending, depthWrite: false });

  const makeSegPair = (rCore, rGlow) => {
    const cg = new THREE.CylinderGeometry(rCore, rCore, 1, 6);
    const gg = new THREE.CylinderGeometry(rGlow, rGlow, 1, 6);
    const cm = new THREE.Mesh(cg, coreM);
    const gm = new THREE.Mesh(gg, glowM);
    grp.add(cm, gm);
    return { cm, gm };
  };

  const mainSegs = Array.from({ length: segments }, () => makeSegPair(0.008, 0.024));
  const branchSegs = [];
  for (let b = 0; b < branches; b++) {
    branchSegs.push(Array.from({ length: 5 }, () => makeSegPair(0.0045, 0.015)));
  }

  const originOrb = new THREE.Mesh(new THREE.SphereGeometry(0.065, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.4), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  originOrb.position.copy(pA);
  const targetRing = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.012, 8, 36), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.2), transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false }));
  targetRing.rotation.x = Math.PI / 2;
  targetRing.position.copy(pB);
  grp.add(originOrb, targetRing);

  const tmpMid = new THREE.Vector3(), tmpDir = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
  const placeSeg = (pair, a, b) => {
    tmpDir.subVectors(b, a);
    const len = tmpDir.length() || 0.001;
    tmpMid.addVectors(a, b).multiplyScalar(0.5);
    tmpQ.setFromUnitVectors(up, tmpDir.normalize());
    for (const m of [pair.cm, pair.gm]) {
      m.position.copy(tmpMid);
      m.quaternion.copy(tmpQ);
      m.scale.set(1, len, 1);
    }
  };

  const mainPts = Array.from({ length: segments + 1 }, () => new THREE.Vector3());
  const tmpBrA = new THREE.Vector3(), tmpBrB = new THREE.Vector3();

  const update = (t = 0, intensity = 1) => {
    const frame = Math.floor(t * 24);
    const flicker = 0.65 + 0.35 * detHash(frame, 19);
    coreM.opacity = Math.min(1, 0.96 * intensity * flicker);
    glowM.opacity = Math.min(0.85, 0.52 * intensity * flicker);

    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      mainPts[i].lerpVectors(pA, pB, u);
      if (i > 0 && i < segments) {
        const amp = jitter * Math.sin(u * Math.PI);
        mainPts[i].x += (detHash(frame, i, 1) - 0.5) * 2 * amp;
        mainPts[i].z += (detHash(frame, i, 2) - 0.5) * 2 * amp;
      }
    }
    for (let i = 0; i < segments; i++) {
      placeSeg(mainSegs[i], mainPts[i], mainPts[i + 1]);
    }
    for (let b = 0; b < branches; b++) {
      const anchorIdx = Math.max(1, Math.min(segments - 2, Math.floor((b + 1) * segments / (branches + 1))));
      const side = (detHash(frame, b, 11) > 0.5 ? 1 : -1);
      tmpBrA.copy(mainPts[anchorIdx]);
      for (let s = 0; s < branchSegs[b].length; s++) {
        tmpBrB.set(
          tmpBrA.x + side * (0.08 + detHash(frame, b, s * 3) * 0.08),
          tmpBrA.y - 0.09 - detHash(frame, b, s * 3 + 1) * 0.08,
          tmpBrA.z + (detHash(frame, b, s * 3 + 2) - 0.5) * 0.14,
        );
        placeSeg(branchSegs[b][s], tmpBrA, tmpBrB);
        tmpBrA.copy(tmpBrB);
      }
    }
    const pulse = 0.8 + 0.45 * flicker;
    originOrb.scale.setScalar(pulse);
    targetRing.scale.setScalar(0.85 + ((t * 2.2) % 1) * 0.9);
    targetRing.material.opacity = (1 - ((t * 2.2) % 1)) * 0.85 * intensity;
  };
  update(0);
  return { group: grp, core: coreM, glow: glowM, originOrb, targetRing, update };
}

/**
 * Dark reflective pedestal studio plinth + multi-tier brushed aluminum pad + volumetric light beam + balanced fill.
 */
export function studioPlinth(E, { color = '#08111F', floorPreset = 'labFloor', beamColor = '#4FD1E8' } = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('tonyLab') : E.envMap;
  scene.environmentIntensity = 0.82;
  scene.background = new THREE.Color(color);
  scene.fog = new THREE.FogExp2(color, 0.068);

  const floor = FX.texturedFloor({ preset: floorPreset, color: '#1B2D44', size: 20, repeat: [6, 6], roughness: 0.28, metalness: 0.36, clearcoat: 0.68 });
  scene.add(floor);

  const pedMat = pbrMaterial('brushedDark', { color: '#223146', roughness: 0.26, metalness: 0.72, clearcoat: 0.58 });
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.82, 0.14, 56), pedMat);
  ped.position.set(0, 0.07, 0);
  ped.castShadow = true;
  ped.receiveShadow = true;
  scene.add(ped);

  const subPed = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.98, 0.04, 56), pbrMaterial('metal', { color: '#182436', roughness: 0.38, metalness: 0.78 }));
  subPed.position.set(0, 0.02, 0);
  subPed.receiveShadow = true;
  scene.add(subPed);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.725, 0.012, 12, 64),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(beamColor).multiplyScalar(1.9) }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.142;
  scene.add(rim);

  const outerRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.92, 0.006, 8, 64),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(beamColor).multiplyScalar(1.3), transparent: true, opacity: 0.55 }),
  );
  outerRim.rotation.x = Math.PI / 2;
  outerRim.position.y = 0.044;
  scene.add(outerRim);

  const beam = FX.lightCone({ color: beamColor, radiusTop: 0.15, radiusBottom: 1.12, height: 3.4, opacity: 0.22, pos: [0, 3.4, 0] });
  scene.add(beam);

  lightRig(scene, {
    key: '#FFE4C4', keyI: 3.1, keyPos: [2.8, 4.2, 3.2],
    fillCol: '#B8D8FF', fillI: 0.85, fillPos: [-2.6, 2.0, 3.6],
    rimCol: beamColor, rimI: 2.5, rimPos: [-2.5, 2.8, -2.5],
    accentCol: '#FFD480', accentI: 1.3, accentPos: [2.6, 2.8, -2.4],
    sky: '#88C4FF', ground: '#142030', hemiI: 0.56,
    shadowBox: 3.2, target: [0, 1.0, 0],
  });

  return { scene, ped, beam, rim };
}

/**
 * Monochrome dark charcoal 3D architectural diorama grid stage with luminous accent blocks & balanced fill.
 */
export function monochromeDiorama(E, { focusCol = '#FF5722', secondCol = '#4FD1E8' } = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('tonyLab') : E.envMap;
  scene.environmentIntensity = 0.72;
  scene.background = new THREE.Color('#0B121D');
  scene.fog = new THREE.FogExp2('#0B121D', 0.062);

  const floor = FX.texturedFloor({ preset: 'grid', color: '#395674', size: 22, repeat: [8, 8], roughness: 0.28, metalness: 0.34, clearcoat: 0.56 });
  scene.add(floor);

  const greyMat = pbrMaterial('brushedDark', { color: '#364152', roughness: 0.55, metalness: 0.28 });
  const trimM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.2), transparent: true, opacity: 0.35 });
  const coords = [[-1.6, 0.24, -1.2], [-1.3, 0.38, 0.6], [1.4, 0.28, -1.1], [1.5, 0.44, 0.4], [-0.4, 0.20, -1.85]];
  coords.forEach(([x, h, z], idx) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.95, h, 0.95), greyMat);
    b.position.set(x, h * 0.5, z);
    b.rotation.y = (idx % 3) * 0.14;
    b.castShadow = true;
    b.receiveShadow = true;
    scene.add(b);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.97, 0.014, 0.97), trimM);
    lip.position.set(x, h + 0.005, z);
    lip.rotation.y = b.rotation.y;
    scene.add(lip);
  });

  const makeHeroBlock = (col, x, h, z, sz) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(sz, h, sz),
      new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.28, clearcoat: 0.82, emissive: col, emissiveIntensity: 0.12 }),
    );
    m.position.set(x, h * 0.5, z);
    m.castShadow = true;
    m.receiveShadow = true;
    const edge = new THREE.Mesh(
      new THREE.BoxGeometry(sz + 0.03, 0.014, sz + 0.03),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(1.35) }),
    );
    edge.position.set(x, h + 0.005, z);
    scene.add(m, edge);
    return m;
  };
  const heroTile = makeHeroBlock(focusCol, 0.32, 0.34, 0, 1.15);
  const secTile = makeHeroBlock(secondCol, -0.78, 0.26, 0.18, 0.9);

  lightRig(scene, {
    key: '#FFF0DC', keyI: 3.0, keyPos: [2.5, 4.5, 2.8],
    fillCol: '#A8CCFF', fillI: 0.78, fillPos: [-2.6, 2.2, 3.4],
    rimCol: secondCol, rimI: 2.0, rimPos: [-2.4, 2.6, -2.8],
    sky: '#7AB6EE', ground: '#101A28', hemiI: 0.52,
    shadowBox: 3.2, target: [0, 0.6, 0],
  });
  return { scene, heroTile, secTile };
}

/**
 * Refined CT / MRI Diagnostic Scanner Ring + dual trim rings + inner bore liner + LED ticks + sliding cradle table.
 */
export function scannerRig({ ringCol = '#3AC7D2', accentCol = '#192634', beamCol = '#58EAFF' } = {}) {
  const grp = new THREE.Group();
  const housingMat = new THREE.MeshPhysicalMaterial({ color: ringCol, roughness: 0.24, metalness: 0.22, clearcoat: 0.92, clearcoatRoughness: 0.12 });
  const darkMat = pbrMaterial('brushedDark', { color: accentCol, roughness: 0.40, metalness: 0.56 });
  const ledM = new THREE.MeshBasicMaterial({ color: new THREE.Color(beamCol).multiplyScalar(1.35) });

  const gantry = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.21, 28, 64), housingMat);
  gantry.position.set(0, 1.05, -0.35);
  gantry.castShadow = true;
  grp.add(gantry);

  // Dark inner bore liner + dual glowing concentric face trims
  const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.34, 48, 1, true), new THREE.MeshStandardMaterial({ color: '#0D1724', roughness: 0.48, metalness: 0.5, side: THREE.BackSide }));
  bore.rotation.x = Math.PI / 2;
  bore.position.set(0, 1.05, -0.35);
  grp.add(bore);

  const trimF = new THREE.Mesh(new THREE.TorusGeometry(0.59, 0.012, 10, 64), ledM);
  trimF.position.set(0, 1.05, -0.155);
  const trimB = trimF.clone(); trimB.position.z = -0.545;
  grp.add(trimF, trimB);

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.045, 0.012), ledM);
    tick.position.set(Math.cos(a) * 0.72, 1.05 + Math.sin(a) * 0.72, -0.14);
    tick.rotation.z = a + Math.PI / 2;
    grp.add(tick);
  }

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.36, 0.52), darkMat);
  base.position.set(0, 0.18, -0.35);
  base.castShadow = true;
  grp.add(base);

  const bed = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.075, 1.88), pbrMaterial('brushedDark', { color: '#2A394D', roughness: 0.45, metalness: 0.35 }));
  bed.position.set(0, 0.52, 0.15);
  bed.castShadow = true;
  bed.receiveShadow = true;
  grp.add(bed);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.55), darkMat);
  rail.position.set(0, 0.31, 0.58);
  grp.add(rail);

  const laser = FX.scanSheet({ color: beamCol, width: 1.08, depth: 0.82, thickness: 0.022 });
  laser.position.set(0, 1.05, -0.2);
  grp.add(laser);

  const update = (t = 0) => {
    laser.position.y = 0.88 + Math.sin(t * 2.5) * 0.22;
    laser.position.z = -0.24 + Math.cos(t * 1.4) * 0.16;
  };
  return { group: grp, bed, laser, update };
}

/**
 * Refined 3D Mechanical Turbine Cutaway with dual fan/turbine rotors, bolted flange rings, glass shell & shader flame.
 */
export function turbineCutaway({ blades = 12, radius = 0.42 } = {}) {
  const grp = new THREE.Group();
  const metalMat = pbrMaterial('metal', { color: '#94A6B8', roughness: 0.28, metalness: 0.82, clearcoat: 0.4 });
  const casingMat = metalMat.clone();
  casingMat.side = THREE.DoubleSide;
  const darkMetal = pbrMaterial('brushedDark', { color: '#243244', roughness: 0.34, metalness: 0.78 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: '#78DCFA', roughness: 0.08, metalness: 0.05, clearcoat: 1.0, clearcoatRoughness: 0.06, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });

  // Cutaway opens squarely toward front camera (+Z, theta in [-0.36π, +0.36π]) so dual rotors, shaft & flame shine clearly!
  const casing = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.15, radius * 1.06, 1.48, 40, 1, true, Math.PI * 0.36, Math.PI * 1.28), casingMat);
  casing.rotation.z = Math.PI / 2;
  casing.castShadow = true;
  grp.add(casing);

  // Machined flange collars
  for (const fx of [-0.72, -0.05, 0.72]) {
    const fl = new THREE.Mesh(new THREE.TorusGeometry(radius * (fx > 0 ? 1.08 : 1.14), 0.028, 12, 48), darkMetal);
    fl.rotation.y = Math.PI / 2;
    fl.position.x = fx;
    grp.add(fl);
  }

  const windowShell = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.14, radius * 1.05, 1.44, 40, 1, true), glassMat);
  windowShell.rotation.z = Math.PI / 2;
  grp.add(windowShell);

  // Central drive shaft
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.10, radius * 0.10, 1.35, 20), darkMetal);
  shaft.rotation.z = Math.PI / 2;
  grp.add(shaft);

  const rotor = new THREE.Group();
  rotor.position.set(-0.46, 0, 0);
  const hub = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.28, 0.34, 24), darkMetal);
  hub.rotation.z = Math.PI / 2;
  rotor.add(hub);
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const bl = new THREE.Mesh(new THREE.BoxGeometry(0.028, radius * 0.88, 0.115), metalMat);
    bl.position.set(0, Math.cos(a) * radius * 0.5, Math.sin(a) * radius * 0.5);
    bl.rotation.x = a;
    bl.rotation.y = 0.42;
    rotor.add(bl);
  }
  const rearRotor = new THREE.Group();
  rearRotor.position.set(0.08, 0, 0);
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + 0.2;
    const bl = new THREE.Mesh(new THREE.BoxGeometry(0.022, radius * 0.78, 0.08), darkMetal);
    bl.position.set(0, Math.cos(a) * radius * 0.44, Math.sin(a) * radius * 0.44);
    bl.rotation.x = a;
    bl.rotation.y = -0.35;
    rearRotor.add(bl);
  }
  grp.add(rotor, rearRotor);

  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(radius * 0.66, 0.98, 28),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#FF6A1A').multiplyScalar(2.4), transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  flame.rotation.z = -Math.PI / 2;
  flame.position.set(0.42, 0, 0);
  const coreFlame = new THREE.Mesh(
    new THREE.ConeGeometry(radius * 0.34, 0.72, 24),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFF0A0').multiplyScalar(2.5), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  coreFlame.rotation.z = -Math.PI / 2;
  coreFlame.position.set(0.32, 0, 0);
  grp.add(flame, coreFlame);

  const update = (t = 0, rpm = 9.0) => {
    rotor.rotation.x = t * rpm;
    rearRotor.rotation.x = -t * rpm * 0.65;
    const p = 1 + Math.sin(t * 22) * 0.08;
    flame.scale.set(p, 0.9 + Math.cos(t * 16) * 0.08, p);
    coreFlame.scale.set(1 + Math.cos(t * 26) * 0.06, 0.94 + Math.sin(t * 19) * 0.07, 1 + Math.cos(t * 26) * 0.06);
  };
  return { group: grp, rotor, rearRotor, flame, update };
}

/**
 * High-detail 3D celestial sphere ('earth' | 'mars' | 'ice' | 'sun' | 'blackhole') with Fresnel atmosphere,
 * optional cloud deck / planetary rings, and solar granulation GLSL shader.
 */
export function planetOrb(type = 'earth', { radius = 0.52, rings = false } = {}) {
  if (type === 'blackhole') return blackHoleCore({ radius });

  const grp = new THREE.Group();
  const preset = type === 'earth' ? 'earth' : type === 'ice' ? 'ice' : 'rock';
  const col = { earth: null, mars: '#C95638', ice: '#6CC4F0', sun: '#FFAA2B' }[type] || '#3E84D8';
  const maps = proceduralMaps(preset, { repeat: type === 'earth' ? [1, 1] : [2, 1], strength: 2.2, baseHex: col });

  let sunMat = null;
  let body;
  if (type === 'sun') {
    sunMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: 'varying vec3 vPos; varying vec3 vN; varying vec3 vV; void main(){ vPos = normalize(position); vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: `
        uniform float uTime;
        varying vec3 vPos, vN, vV;
        void main() {
          float g1 = sin(vPos.x * 16.0 + uTime * 0.8) * cos(vPos.y * 14.0 - uTime * 0.6) * sin(vPos.z * 15.0 + uTime * 0.7);
          float g2 = sin(vPos.x * 31.0 - uTime * 1.1) * sin(vPos.y * 28.0 + uTime * 0.9);
          float heat = clamp(0.5 + 0.36 * g1 + 0.14 * g2, 0.0, 1.0);
          float rim = pow(1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.2);
          vec3 col = mix(vec3(0.75, 0.14, 0.01), vec3(1.55, 0.82, 0.12), heat) + vec3(1.4, 0.55, 0.08) * rim * 0.75;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    body = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 36), sunMat);
    const corona = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.18, 40, 28),
      new THREE.MeshBasicMaterial({ color: '#FF9828', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false }),
    );
    grp.add(corona);
  } else {
    const mat = new THREE.MeshPhysicalMaterial({
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: maps.roughnessMap,
      roughness: type === 'ice' ? 0.18 : type === 'earth' ? 0.46 : 0.68,
      clearcoat: type === 'earth' || type === 'ice' ? 0.78 : 0.0,
    });
    body = new THREE.Mesh(new THREE.SphereGeometry(radius, 52, 38), mat);
    body.castShadow = true;
  }
  grp.add(body);

  let clouds = null;
  if (type === 'earth') {
    const cMap = proceduralMaps('snow', { repeat: [2, 1], strength: 0.4 });
    clouds = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.028, 40, 28),
      new THREE.MeshStandardMaterial({ map: cMap.map, transparent: true, opacity: 0.28, roughness: 0.9, depthWrite: false }),
    );
    grp.add(clouds);
  }
  if (type === 'earth' || type === 'ice' || type === 'mars') {
    const atCol = type === 'mars' ? '#FF9A66' : type === 'ice' ? '#9EEBFF' : '#64C8FF';
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.08, 40, 28),
      new THREE.ShaderMaterial({
        uniforms: { uCol: { value: new THREE.Color(atCol) } },
        vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform vec3 uCol; varying vec3 vN, vV; void main(){ float f = pow(1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.6); gl_FragColor = vec4(uCol * f * 1.55, f * 0.72); }',
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    grp.add(atmo);
  }
  if (rings) {
    const rMesh = new THREE.Mesh(
      new THREE.RingGeometry(radius * 1.38, radius * 2.15, 72),
      new THREE.MeshStandardMaterial({ color: type === 'ice' ? '#A4E2FF' : '#D9C29C', transparent: true, opacity: 0.62, side: THREE.DoubleSide, roughness: 0.7 }),
    );
    rMesh.rotation.set(Math.PI * 0.42, 0.22, 0.1);
    grp.add(rMesh);
  }

  return {
    group: grp,
    update(t = 0) {
      body.rotation.y = t * 0.28;
      if (clouds) clouds.rotation.y = t * 0.36;
      if (sunMat) sunMat.uniforms.uTime.value = t;
    },
  };
}
