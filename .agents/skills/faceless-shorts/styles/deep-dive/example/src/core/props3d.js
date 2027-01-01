// High-detail 3D Studio Hero Rigs & Display Frame Loader — Deep Dive V8 (@thetonylab).
// Calibrated zero-glare Marvel What If...? / precision industrial detailing.
// All components animate purely as functions of time t so seeking & parallel Chromium chunks stay frame-exact.
import * as THREE from 'three';
import { pbrMaterial, proceduralMaps, loadSpriteTextures, stylizeComicGroup } from './pbr.js';
import { lightRig } from './engine.js';
import * as FX from './fx3d.js';

/**
 * Make every Props3D factory return a real THREE.Group while keeping `.group`, named subparts,
 * `.update`, and a safe `.material`/`.mat` (with `.color` & `.emissive`) so LLM or manual scripts
 * can treat rigs uniformly as Object3Ds or wrapper objects without runtime crashes.
 */
function safeMaterialFacade(realMat, fallbackColor = '#4FD1E8') {
  if (!realMat || typeof realMat !== 'object') return realMat;
  if ('emissive' in realMat && realMat.emissive && realMat.color) return realMat;
  if (typeof Proxy === 'undefined' || typeof THREE === 'undefined') return realMat;
  const fallbackCol = realMat.color ? new THREE.Color(realMat.color) : new THREE.Color(fallbackColor);
  const virtualEmissive = new THREE.Color(fallbackCol);
  return new Proxy(realMat, {
    get(target, prop, receiver) {
      if (prop === 'color' && !target.color) return fallbackCol;
      if (prop === 'emissive' && !('emissive' in target)) return virtualEmissive;
      if (prop === 'emissiveIntensity' && target.emissiveIntensity == null) return 0.25;
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
    set(target, prop, value, receiver) {
      if (prop === 'emissive' && !('emissive' in target)) {
        if (value && value.isColor) virtualEmissive.copy(value);
        else if (value != null) virtualEmissive.set(value);
        return true;
      }
      if (prop === 'emissiveIntensity' && !('emissiveIntensity' in target)) return true;
      return Reflect.set(target, prop, value, receiver);
    },
  });
}

function bindGroupRig(grp, api = {}, defaultMat = null) {
  let primaryMat = defaultMat;
  if (!primaryMat && api && (api.mat || api.material || api.core)) {
    const candidate = api.mat || api.material || api.core;
    if (candidate && (candidate.isMaterial || candidate.color || candidate.emissive)) {
      primaryMat = candidate;
    } else if (candidate && candidate.material) {
      primaryMat = candidate.material;
    }
  }
  if (!primaryMat && grp && typeof grp.traverse === 'function') {
    grp.traverse((obj) => {
      if (primaryMat || !obj || !obj.material) return;
      const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (m && 'emissive' in m) primaryMat = m;
    });
    if (!primaryMat) {
      grp.traverse((obj) => {
        if (primaryMat || !obj || !obj.material) return;
        primaryMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      });
    }
  }
  if (!primaryMat && typeof THREE !== 'undefined') {
    primaryMat = new THREE.MeshStandardMaterial({ color: '#4FD1E8', emissive: '#4FD1E8', emissiveIntensity: 0.25, roughness: 0.35 });
  }
  const facadeMat = safeMaterialFacade(primaryMat);
  grp.group = grp;
  if (facadeMat) {
    grp.mat = grp.mat || facadeMat;
    grp.material = grp.material || facadeMat;
  }
  if (api && typeof api === 'object') {
    for (const [k, v] of Object.entries(api)) {
      if (k !== 'group') grp[k] = v;
    }
  }
  stylizeComicGroup(grp);
  return grp;
}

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

function makeCanvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Place a preloaded PNG cutout inside a crisp dark metallic/thin-cyan bezel display frame (zero neon glare).
 * Falls back to a precision faceted dark-glass octahedron with brushed orbital ring if texture is missing.
 */
export function billboardProp(name, {
  height = 1.15,
  pos = [0, 1.0, 0],
  rimCol = '#3A8FA4',
  accentCol = '#B5923C',
  hologramFrame = true,
} = {}) {
  const tex = getLoadedTexture(name);
  const grp = new THREE.Group();
  grp.position.set(...pos);

  // Pre-compensated sRGB hexes target crisp dark gunmetal frame #2B3E58 / titanium trim #5C728C
  const frameMetal = pbrMaterial('brushedDark', { color: '#72879F', roughness: 0.42, metalness: 0.62, clearcoat: 0.14, envMapIntensity: 0.58 });
  const trimSteel = pbrMaterial('metal', { color: '#A2B2C4', roughness: 0.36, metalness: 0.72, envMapIntensity: 0.60 });
  const rimAccentM = new THREE.MeshStandardMaterial({
    color: rimCol,
    emissive: rimCol,
    emissiveIntensity: 0.18,
    roughness: 0.42,
    metalness: 0.45,
  });
  const secAccentM = new THREE.MeshStandardMaterial({
    color: accentCol,
    emissive: accentCol,
    emissiveIntensity: 0.16,
    roughness: 0.44,
    metalness: 0.45,
  });

  let scanShader = null;
  let orbitRing = null;
  let corePrism = null;

  if (!tex) {
    const prismR = height * 0.25;
    corePrism = new THREE.Mesh(
      new THREE.OctahedronGeometry(prismR, 2),
      new THREE.MeshStandardMaterial({
        color: '#1E6E8A',
        emissive: '#0E3A4C',
        emissiveIntensity: 0.16,
        roughness: 0.34,
        metalness: 0.38,
        transparent: true,
        opacity: 0.84,
      }),
    );
    grp.add(corePrism);
    orbitRing = new THREE.Mesh(new THREE.TorusGeometry(prismR * 1.48, 0.0085, 10, 56), rimAccentM);
    orbitRing.rotation.x = Math.PI * 0.42;
    grp.add(orbitRing);
    if (hologramFrame) {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(prismR * 1.2, prismR * 1.45, 0.08, 32), frameMetal);
      ped.position.y = -height * 0.42;
      grp.add(ped);
      const pedRing = new THREE.Mesh(new THREE.TorusGeometry(prismR * 1.22, 0.0055, 8, 48), secAccentM);
      pedRing.rotation.x = Math.PI / 2;
      pedRing.position.y = -height * 0.375;
      grp.add(pedRing);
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
      roughness: 0.54,
      metalness: 0.04,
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

    // Smoked dark glass display backing with subtle fine horizontal scan lines (NormalBlending, zero glare!)
    scanShader = new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Color(rimCol) }, uTime: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform vec3 uCol;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float scan = 0.85 + 0.15 * sin(vUv.y * 140.0 - uTime * 3.2);
          float edge = max(max(smoothstep(0.028, 0.0, vUv.x), smoothstep(0.972, 1.0, vUv.x)),
                           max(smoothstep(0.028, 0.0, vUv.y), smoothstep(0.972, 1.0, vUv.y)));
          vec3 base = vec3(0.035, 0.06, 0.095);
          vec3 col = mix(base, uCol * 0.72, edge * 0.75) * scan;
          float a = clamp(0.42 + edge * 0.36, 0.0, 0.78);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    const backGlass = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), scanShader);
    backGlass.position.z = -0.018;
    grp.add(backGlass);

    // Full sleek dark gunmetal perimeter bezel
    const bzT = 0.024;
    const bzD = 0.038;
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(fw + bzT * 2, bzT, bzD), frameMetal);
    topRail.position.set(0, fh * 0.5 + bzT * 0.5, 0);
    const botRail = topRail.clone();
    botRail.position.y = -fh * 0.5 - bzT * 0.5;
    const leftRail = new THREE.Mesh(new THREE.BoxGeometry(bzT, fh, bzD), frameMetal);
    leftRail.position.set(-fw * 0.5 - bzT * 0.5, 0, 0);
    const rightRail = leftRail.clone();
    rightRail.position.x = fw * 0.5 + bzT * 0.5;
    grp.add(topRail, botRail, leftRail, rightRail);

    // 4 machined titanium L-bracket corner mounts with calm thin inner accent tick
    const brLen = Math.min(fw, fh) * 0.14;
    const brThk = 0.012;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const hBar = new THREE.Mesh(new THREE.BoxGeometry(brLen, brThk, 0.044), trimSteel);
      hBar.position.set(sx * (fw * 0.5 - brLen * 0.5 + 0.012), sy * (fh * 0.5 + 0.012), 0.002);
      const vBar = new THREE.Mesh(new THREE.BoxGeometry(brThk, brLen, 0.044), trimSteel);
      vBar.position.set(sx * (fw * 0.5 + 0.012), sy * (fh * 0.5 - brLen * 0.5 + 0.012), 0.002);
      const pip = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.006, 0.008), sx * sy > 0 ? rimAccentM : secAccentM);
      pip.position.set(sx * (fw * 0.5 - 0.015), sy * (fh * 0.5 + 0.012), 0.026);
      grp.add(hBar, vBar, pip);
    }

    // Beveled dark gunmetal mounting tray base with recessed calm LED accent groove
    const pedW = Math.max(0.45, fw * 0.88);
    const ped = new THREE.Mesh(new THREE.BoxGeometry(pedW, 0.064, 0.16), frameMetal);
    ped.position.set(0, -fh * 0.5 - 0.062, 0);
    grp.add(ped);
    const emitBar = new THREE.Mesh(new THREE.BoxGeometry(pedW * 0.84, 0.007, 0.016), rimAccentM);
    emitBar.position.set(0, -fh * 0.5 - 0.032, 0.072);
    grp.add(emitBar);
  } else {
    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(Math.max(w, height) * 0.48, 32),
      new THREE.MeshBasicMaterial({ color: rimCol, transparent: true, opacity: 0.08, blending: THREE.NormalBlending, depthWrite: false }),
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
export function backdropPlate(name, { pos = [0, 1.4, -3.8], width = 4.6, height = 4.6, tint = '#D0DFED' } = {}) {
  const tex = getLoadedTexture(name);
  if (!tex) return null;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshStandardMaterial({ map: tex, color: tint, roughness: 0.88, metalness: 0.0 }),
  );
  m.position.set(...pos);
  return m;
}

/**
 * Native 3D DNA Double Helix — sculpted matte-satin phosphate beads, color-coded base rungs,
 * calm pearl hydrogen bonds & subtle pulse (zero neon whiteout glare).
 */
export function dnaHelix({
  height = 1.48,
  radius = 0.24,
  turns = 2.4,
  pairs = 18,
  colA = '#268CA8',
  colB = '#B8882C',
  rungCols = ['#2C98B4', '#B43E52', '#26947A', '#BC9230'],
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
  const matA = new THREE.MeshPhysicalMaterial({
    color: colA, emissive: colA, emissiveIntensity: 0.12, roughness: 0.38, metalness: 0.12, clearcoat: 0.28, clearcoatRoughness: 0.36,
  });
  const matB = new THREE.MeshPhysicalMaterial({
    color: colB, emissive: colB, emissiveIntensity: 0.12, roughness: 0.38, metalness: 0.12, clearcoat: 0.28, clearcoatRoughness: 0.36,
  });
  const strandA = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsA), 72, 0.022, 12, false), matA);
  const strandB = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsB), 72, 0.022, 12, false), matB);
  strandA.castShadow = strandB.castShadow = true;
  grp.add(strandA, strandB);

  const beadGeo = new THREE.SphereGeometry(0.034, 16, 12);
  const halfRungGeo = new THREE.CylinderGeometry(0.012, 0.012, radius * 0.96, 12);
  halfRungGeo.rotateZ(Math.PI / 2);
  const bondGeo = new THREE.SphereGeometry(0.017, 12, 10);
  const bondM = new THREE.MeshStandardMaterial({ color: '#C6D8E4', emissive: '#6A8A9C', emissiveIntensity: 0.08, roughness: 0.44 });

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
    const rm1 = new THREE.MeshPhysicalMaterial({ color: c1, emissive: c1, emissiveIntensity: 0.12, roughness: 0.40, clearcoat: 0.24 });
    const rm2 = new THREE.MeshPhysicalMaterial({ color: c2, emissive: c2, emissiveIntensity: 0.12, roughness: 0.40, clearcoat: 0.24 });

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
      const pulse = 0.10 + Math.exp(-Math.pow(dist / 0.14, 2)) * 0.22;
      r.rm1.emissiveIntensity = pulse;
      r.rm2.emissiveIntensity = pulse;
    }
  };
  update(0);
  return bindGroupRig(grp, { strandA, strandB, rungs, update });
}

/**
 * Native 3D Black Hole Hero Rig: Crisp pitch-black event horizon, finely detailed amber/copper
 * Doppler-streaked accretion disk (zero whiteout blowout!), subtle gravitational photon arc, and faint jets.
 */
export function blackHoleCore({
  radius = 0.56,
  diskCol = '#C8561A',
  innerCol = '#E8A852',
  lensCol = '#489AB8',
} = {}) {
  const grp = new THREE.Group();

  const core = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.62, 48, 36),
    new THREE.MeshBasicMaterial({ color: '#000000', depthWrite: true }),
  );
  core.renderOrder = 2;
  grp.add(core);

  // Fine grazing golden photon edge (restrained, crisp silhouette)
  const rimEdge = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.642, 48, 36),
    new THREE.ShaderMaterial({
      uniforms: { uRim: { value: new THREE.Color(innerCol) } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 uRim; varying vec3 vN, vV; void main(){ float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0); float rim = pow(1.0 - ndv, 6.0); gl_FragColor = vec4(uRim * 0.95, rim * 0.82); }',
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    }),
  );
  grp.add(rimEdge);

  // Rich swirling dust-filament accretion disk (NormalBlending, sharp dark lanes, zero whiteout bloom!)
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
        float swirl = sin(ang * 5.0 - rn * 20.0 + uTime * 3.2) * 0.5 + 0.5;
        float fine = sin(ang * 15.0 - rn * 42.0 + uTime * 5.1) * 0.5 + 0.5;
        float dust = sin(ang * 9.0 + rn * 28.0 - uTime * 1.8) * 0.5 + 0.5;
        float doppler = 0.68 + 0.34 * cos(ang + 0.45);
        float band = smoothstep(0.0, 0.08, rn) * (1.0 - smoothstep(0.64, 1.0, rn));
        float streak = mix(0.28, 1.0, swirl * 0.55 + fine * 0.30 + dust * 0.15);
        vec3 deepRed = uOuter * 0.42;
        vec3 col = mix(uInner * 1.02, mix(uOuter * 0.96, deepRed, smoothstep(0.55, 0.95, rn)), pow(max(rn, 0.0001), 0.65)) * doppler * (0.65 + 0.42 * streak);
        float a = clamp(band * (0.35 + streak * 0.68), 0.0, 0.92);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });

  const diskIn = radius * 0.65, diskOut = radius * 2.38;
  const diskMat = makeDiskMat(diskCol, innerCol, diskIn, diskOut);
  const disk = new THREE.Mesh(new THREE.RingGeometry(diskIn, diskOut, 96, 6), diskMat);
  disk.rotation.set(Math.PI * 0.43, 0.12, 0.08);
  grp.add(disk);

  const lensing = new THREE.Group();
  lensing.position.z = -radius * 0.06;
  const lensIn = radius * 0.65, lensOut = radius * 1.16;
  const lensMat = makeDiskMat(diskCol, innerCol, lensIn, lensOut);
  const lensRing = new THREE.Mesh(new THREE.RingGeometry(lensIn, lensOut, 72, 3), lensMat);
  lensing.add(lensRing);
  const crispPhotonRing = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.66, radius * 0.015, 10, 72),
    new THREE.MeshBasicMaterial({ color: innerCol, transparent: true, opacity: 0.72, blending: THREE.NormalBlending, depthWrite: false }),
  );
  lensing.add(crispPhotonRing);
  grp.add(lensing);

  // Subtle translucent polar jet wisps (NO bright lightCone shafts)
  const jets = new THREE.Group();
  const jetMat = new THREE.MeshBasicMaterial({ color: lensCol, transparent: true, opacity: 0.06, blending: THREE.NormalBlending, depthWrite: false, side: THREE.DoubleSide });
  const jTop = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.22, radius * 0.04, radius * 2.2, 20, 1, true), jetMat);
  jTop.position.y = radius * 1.5;
  const jBot = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.04, radius * 0.22, radius * 2.2, 20, 1, true), jetMat);
  jBot.position.y = -radius * 1.5;
  jets.add(jTop, jBot);
  jets.rotation.z = -0.1;
  grp.add(jets);

  const update = (t = 0) => {
    diskMat.uniforms.uTime.value = t;
    lensMat.uniforms.uTime.value = t * 0.7;
    crispPhotonRing.rotation.z = t * 0.4;
  };
  update(0);
  return bindGroupRig(grp, { core, disk, lensing, jets, update });
}

/**
 * Native 3D Deterministic Lightning Arc Rig — sharp graphic Marvel comic bolt cores without bloom glare.
 */
export function lightningArc({
  from = [0, 1.24, 0],
  to = [0, 0.14, 0],
  color = '#48B8D4',
  coreCol = '#DFF6FC',
  branches = 3,
  segments = 16,
  jitter = 0.14,
  withApparatus = true,
} = {}) {
  const grp = new THREE.Group();
  const pA = new THREE.Vector3(...from);
  const pB = new THREE.Vector3(...to);
  const up = new THREE.Vector3(0, 1, 0);

  const coreM = new THREE.MeshBasicMaterial({ color: coreCol, transparent: true, opacity: 0.92, blending: THREE.NormalBlending, depthWrite: false });
  const glowM = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.34, blending: THREE.NormalBlending, depthWrite: false });

  if (withApparatus) {
    const tiMat = pbrMaterial('metal', { color: '#C6D4E4', roughness: 0.30, metalness: 0.78, clearcoat: 0.18 });
    const darkMat = pbrMaterial('brushedDark', { color: '#243448', roughness: 0.44, metalness: 0.65 });
    const ceramicMat = new THREE.MeshStandardMaterial({ color: '#DCE4EE', roughness: 0.28, metalness: 0.08 });
    const copperMat = pbrMaterial('metal', { color: '#D48444', roughness: 0.28, metalness: 0.84 });

    // Overhead titanium HV discharge dome & corona toroid around origin pA
    const topCap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 24, 18), tiMat);
    topCap.position.set(pA.x, pA.y + 0.05, pA.z);
    topCap.castShadow = true;
    const coronaTor = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.032, 12, 32), tiMat);
    coronaTor.rotation.x = Math.PI / 2;
    coronaTor.position.set(pA.x, pA.y + 0.06, pA.z);
    const busMast = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.048, 0.22, 16), darkMat);
    busMast.position.set(pA.x, pA.y + 0.18, pA.z);
    grp.add(topCap, coronaTor, busMast);

    // Grounded ceramic insulator pedestal & machined copper strike anvil at target pB
    const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 0.08, 28), darkMat);
    basePlinth.position.set(pB.x, pB.y - 0.11, pB.z);
    basePlinth.receiveShadow = true;
    grp.add(basePlinth);
    for (let r = 0; r < 2; r++) {
      const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.17 - r * 0.015, 0.18 - r * 0.015, 0.024, 24), ceramicMat);
      rib.position.set(pB.x, pB.y - 0.06 + r * 0.028, pB.z);
      grp.add(rib);
    }
    const anvil = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.032, 24), copperMat);
    anvil.position.set(pB.x, pB.y - 0.012, pB.z);
    anvil.castShadow = true;
    grp.add(anvil);
  }

  const makeSegPair = (rCore, rGlow) => {
    const cm = new THREE.Mesh(new THREE.CylinderGeometry(rCore, rCore, 1, 6), coreM);
    const gm = new THREE.Mesh(new THREE.CylinderGeometry(rGlow, rGlow, 1, 6), glowM);
    grp.add(cm, gm);
    return { cm, gm };
  };

  const mainSegs = Array.from({ length: segments }, () => makeSegPair(0.007, 0.018));
  const branchSegs = [];
  for (let b = 0; b < branches; b++) {
    branchSegs.push(Array.from({ length: 5 }, () => makeSegPair(0.004, 0.011)));
  }

  const originOrb = new THREE.Mesh(new THREE.SphereGeometry(0.046, 16, 12), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.62, blending: THREE.NormalBlending, depthWrite: false }));
  originOrb.position.copy(pA);
  const targetRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.008, 8, 36), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.52, blending: THREE.NormalBlending, depthWrite: false }));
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
    coreM.opacity = Math.min(0.95, 0.92 * intensity * flicker);
    glowM.opacity = Math.min(0.45, 0.34 * intensity * flicker);

    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      mainPts[i].lerpVectors(pA, pB, u);
      if (i > 0 && i < segments) {
        const amp = jitter * Math.sin(u * Math.PI);
        mainPts[i].x += (detHash(frame, i, 1) - 0.5) * 2 * amp;
        mainPts[i].z += (detHash(frame, i, 2) - 0.5) * 2 * amp;
      }
    }
    for (let i = 0; i < segments; i++) placeSeg(mainSegs[i], mainPts[i], mainPts[i + 1]);
    for (let b = 0; b < branches; b++) {
      const anchorIdx = Math.max(1, Math.min(segments - 2, Math.floor((b + 1) * segments / (branches + 1))));
      const side = detHash(frame, b, 11) > 0.5 ? 1 : -1;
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
    originOrb.scale.setScalar(0.85 + 0.25 * flicker);
    targetRing.scale.setScalar(0.85 + ((t * 2.2) % 1) * 0.9);
    targetRing.material.opacity = (1 - ((t * 2.2) % 1)) * 0.52 * intensity;
  };
  update(0);
  return bindGroupRig(grp, { core: coreM, glow: glowM, originOrb, targetRing, update }, coreM);
}

/**
 * Museum-grade dark beveled pedestal studio plinth (NO shining lightCone or additive rings!).
 */
export function studioPlinth(E, { color = '#101D30', floorPreset = 'labFloor', beamColor = '#3E8EA4' } = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('tonyLab') : E.envMap;
  scene.environmentIntensity = 0.58;
  scene.background = new THREE.Color(color);
  scene.fog = new THREE.FogExp2(color, 0.036);

  // Pre-compensated sRGB hexes target crisp blue-slate floor #22364E / plinth #2C405D / dark metal #24344C
  const floor = FX.texturedFloor({ preset: floorPreset, color: '#667F96', size: 20, repeat: [6, 6], roughness: 0.54, metalness: 0.24, clearcoat: 0.12 });
  floor.material.envMapIntensity = 0.58;
  scene.add(floor);

  const pedMat = pbrMaterial('brushedDark', { color: '#7389A3', roughness: 0.44, metalness: 0.56, clearcoat: 0.14, envMapIntensity: 0.58 });
  const darkMetal = pbrMaterial('metal', { color: '#697D94', roughness: 0.48, metalness: 0.66, envMapIntensity: 0.56 });

  // Stepped museum-grade beveled cylindrical plinth
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.78, 0.10, 64), pedMat);
  ped.position.set(0, 0.09, 0);
  ped.castShadow = true;
  ped.receiveShadow = true;
  scene.add(ped);

  const midTier = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.90, 0.04, 64), darkMetal);
  midTier.position.set(0, 0.04, 0);
  midTier.receiveShadow = true;
  scene.add(midTier);

  const subPed = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.02, 0.024, 64), pedMat);
  subPed.position.set(0, 0.012, 0);
  subPed.receiveShadow = true;
  scene.add(subPed);

  // Subtle recessed architectural rim accent line (emissiveIntensity <= 0.25, zero neon glare!)
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.722, 0.0055, 10, 64),
    new THREE.MeshStandardMaterial({ color: beamColor, emissive: beamColor, emissiveIntensity: 0.22, roughness: 0.42, metalness: 0.35 }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.140;
  scene.add(rim);

  // Fastener studs around lower chamfer ring
  const boltGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.010, 6);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const b = new THREE.Mesh(boltGeo, darkMetal);
    b.position.set(Math.cos(a) * 0.86, 0.062, Math.sin(a) * 0.86);
    scene.add(b);
  }

  // Preserved as invisible empty Group for backward compatibility
  const beam = new THREE.Group();
  beam.visible = false;
  scene.add(beam);

  lightRig(scene, {
    key: '#FFE6C6', keyI: 2.72, keyPos: [2.8, 4.2, 3.2],
    fillCol: '#B2D0EC', fillI: 1.24, fillPos: [-2.6, 2.0, 3.6],
    rimCol: beamColor, rimI: 0.84, rimPos: [-2.5, 2.8, -2.5],
    accentCol: '#D4B27C', accentI: 0.58, accentPos: [2.6, 2.8, -2.4],
    sky: '#8EB8DE', ground: '#1E3048', hemiI: 0.78,
    shadowBox: 3.2, target: [0, 1.0, 0],
  });

  return { scene, ped, beam, rim, update() {} };
}

/**
 * Monochrome dark charcoal 3D architectural diorama grid stage with crisp matte-beveled blocks.
 */
export function monochromeDiorama(E, { focusCol = '#C8522E', secondCol = '#3B8EA4' } = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('tonyLab') : E.envMap;
  scene.environmentIntensity = 0.56;
  scene.background = new THREE.Color('#121F30');
  scene.fog = new THREE.FogExp2('#121F30', 0.036);

  // Pre-compensated sRGB hexes target crisp slate grid floor #2C4258 / blocks #38485E
  const floor = FX.texturedFloor({ preset: 'grid', color: '#738B9F', size: 22, repeat: [8, 8], roughness: 0.54, metalness: 0.24, clearcoat: 0.12 });
  floor.material.envMapIntensity = 0.54;
  scene.add(floor);

  const greyMat = pbrMaterial('brushedDark', { color: '#8191A3', roughness: 0.58, metalness: 0.28, envMapIntensity: 0.52 });
  const trimM = new THREE.MeshStandardMaterial({ color: '#387A8E', emissive: '#1D4C5C', emissiveIntensity: 0.14, roughness: 0.48 });
  const coords = [[-1.6, 0.24, -1.2], [-1.3, 0.38, 0.6], [1.4, 0.28, -1.1], [1.5, 0.44, 0.4], [-0.4, 0.20, -1.85]];
  coords.forEach(([x, h, z], idx) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.95, h, 0.95), greyMat);
    b.position.set(x, h * 0.5, z);
    b.rotation.y = (idx % 3) * 0.14;
    b.castShadow = true;
    b.receiveShadow = true;
    scene.add(b);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.97, 0.012, 0.97), trimM);
    lip.position.set(x, h + 0.005, z);
    lip.rotation.y = b.rotation.y;
    scene.add(lip);
  });

  const makeHeroBlock = (col, x, h, z, sz) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(sz, h, sz),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.52, metalness: 0.14, emissive: col, emissiveIntensity: 0.08 }),
    );
    m.position.set(x, h * 0.5, z);
    m.castShadow = true;
    m.receiveShadow = true;
    const edge = new THREE.Mesh(
      new THREE.BoxGeometry(sz + 0.028, 0.010, sz + 0.028),
      new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.18, roughness: 0.46 }),
    );
    edge.position.set(x, h + 0.005, z);
    scene.add(m, edge);
    return m;
  };
  const heroTile = makeHeroBlock(focusCol, 0.32, 0.34, 0, 1.15);
  const secTile = makeHeroBlock(secondCol, -0.78, 0.26, 0.18, 0.9);

  lightRig(scene, {
    key: '#FFECD6', keyI: 2.66, keyPos: [2.5, 4.5, 2.8],
    fillCol: '#AAC8E4', fillI: 1.20, fillPos: [-2.6, 2.2, 3.4],
    rimCol: secondCol, rimI: 0.80, rimPos: [-2.4, 2.6, -2.8],
    sky: '#84B0D6', ground: '#1C2C40', hemiI: 0.76,
    shadowBox: 3.2, target: [0, 0.6, 0],
  });
  return { scene, heroTile, secTile, update() {} };
}

// ── Precision CT Gantry Degree-Tick Bezel Face Texture ──
function gantryFaceTex(ringCol = '#357D8F') {
  return makeCanvasTex(512, 512, (g, w, h) => {
    const cx = w * 0.5, cy = h * 0.5;
    g.fillStyle = '#243448';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = ringCol;
    g.lineWidth = 4;
    g.beginPath(); g.arc(cx, cy, 212, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(72, 130, 152, 0.42)';
    g.lineWidth = 2;
    g.beginPath(); g.arc(cx, cy, 238, 0, Math.PI * 2); g.stroke();
    // 72 precision degree ticks around circumference
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const major = i % 6 === 0;
      const card = i % 18 === 0;
      const r0 = card ? 196 : major ? 202 : 206;
      const r1 = card ? 226 : major ? 220 : 216;
      g.strokeStyle = card ? '#8CC8D8' : major ? '#5A96A8' : '#3B6474';
      g.lineWidth = card ? 3.0 : major ? 2.0 : 1.2;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      g.stroke();
    }
    // Cardinal degree readouts
    g.fillStyle = '#7FB4C4';
    g.font = 'bold 14px monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('000°', cx, cy - 236);
    g.fillText('180°', cx, cy + 236);
    g.fillText('090°', cx + 234, cy);
    g.fillText('270°', cx - 234, cy);
  });
}

/**
 * Precision Carbon/Titanium CT Diagnostic Scanner Ring with degree ticks, caliper sensor brackets,
 * inner collimator grooves & cradle bed — ZERO blinding laser sheet washing across Tony!
 */
export function scannerRig({ ringCol = '#2B7D92', accentCol = '#607891', beamCol = '#3A8CA0' } = {}) {
  const grp = new THREE.Group();
  // Crisp Comic-Toon clinical CT housing: brushed porcelain-steel + cobalt slate accents (zero heavy black block)
  const carbonHousingMat = pbrMaterial('metal', { color: '#C6D6E6', roughness: 0.36, metalness: 0.34, clearcoat: 0.22, envMapIntensity: 0.62 });
  const darkMat = pbrMaterial('brushedDark', { color: accentCol === '#16212E' ? '#58728C' : '#58728C', roughness: 0.44, metalness: 0.44, envMapIntensity: 0.56 });
  const metalTrimMat = pbrMaterial('metal', { color: '#DCE8F4', roughness: 0.32, metalness: 0.62, envMapIntensity: 0.66 });
  const calmAccentM = new THREE.MeshStandardMaterial({
    color: ringCol,
    emissive: '#1B5A6B',
    emissiveIntensity: 0.18,
    roughness: 0.44,
    metalness: 0.36,
  });

  // Main matte carbon-titanium CT gantry torus
  const gantry = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.20, 28, 72), carbonHousingMat);
  gantry.position.set(0, 1.05, -0.35);
  gantry.castShadow = true;
  grp.add(gantry);

  // Front precision degree-tick bezel face plate ring
  const bezelFace = new THREE.Mesh(
    new THREE.RingGeometry(0.56, 0.87, 72),
    new THREE.MeshStandardMaterial({ map: gantryFaceTex(beamCol), roughness: 0.52, metalness: 0.42 }),
  );
  bezelFace.position.set(0, 1.05, -0.142);
  grp.add(bezelFace);

  // Dark inner bore collimator liner with machined grooves
  const bore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.55, 0.36, 48, 1, true),
    new THREE.MeshStandardMaterial({ color: '#0A121C', roughness: 0.68, metalness: 0.42, side: THREE.BackSide }),
  );
  bore.rotation.x = Math.PI / 2;
  bore.position.set(0, 1.05, -0.35);
  grp.add(bore);
  for (const bz of [-0.26, -0.35, -0.44]) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.542, 0.008, 6, 48), darkMat);
    rib.position.set(0, 1.05, bz);
    grp.add(rib);
  }

  // Calm thin recessed cyan trim rings (front & back bore rim)
  const trimF = new THREE.Mesh(new THREE.TorusGeometry(0.568, 0.0075, 10, 64), calmAccentM);
  trimF.position.set(0, 1.05, -0.140);
  const trimB = trimF.clone();
  trimB.position.z = -0.555;
  grp.add(trimF, trimB);

  // 4 Machined radial sensor caliper brackets with recessed dark detector optics
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const br = new THREE.Group();
    br.position.set(Math.cos(a) * 0.64, 1.05 + Math.sin(a) * 0.64, -0.125);
    br.rotation.z = a;
    br.add(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.072, 0.048), metalTrimMat));
    const lensHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.020, 0.022, 16), darkMat);
    lensHousing.rotation.x = Math.PI / 2;
    lensHousing.position.set(-0.02, 0, 0.024);
    const lensDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.010, 12),
      new THREE.MeshStandardMaterial({ color: beamCol, emissive: beamCol, emissiveIntensity: 0.22, roughness: 0.35 }),
    );
    lensDot.position.set(-0.02, 0, 0.036);
    br.add(lensHousing, lensDot);
    grp.add(br);
  }

  // Subtle physical degree tick notches around outer front ring
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.010, i % 6 === 0 ? 0.042 : 0.024, 0.010), i % 6 === 0 ? calmAccentM : metalTrimMat);
    tick.position.set(Math.cos(a) * 0.78, 1.05 + Math.sin(a) * 0.78, -0.138);
    tick.rotation.z = a + Math.PI / 2;
    grp.add(tick);
  }

  // Compact chamfered clinical plinth & articulated patient cradle bed
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.24, 0.46), darkMat);
  base.position.set(0, 0.16, -0.35);
  base.castShadow = true;
  base.receiveShadow = true;
  grp.add(base);

  const bed = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.068, 1.56), pbrMaterial('metal', { color: '#B8CADE', roughness: 0.44, metalness: 0.24, envMapIntensity: 0.56 }));
  bed.position.set(0, 0.46, 0.10);
  bed.castShadow = true;
  bed.receiveShadow = true;
  grp.add(bed);
  for (const sx of [-0.31, 0.31]) {
    const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.036, 1.54), calmAccentM);
    sideRail.position.set(sx, 0.496, 0.10);
    grp.add(sideRail);
  }
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.44), darkMat);
  rail.position.set(0, 0.28, 0.44);
  grp.add(rail);

  // Preserved as invisible empty Group so shots.js / sheet.js .update() & .laser calls stay 100% compatible
  const laser = new THREE.Group();
  laser.visible = false;
  grp.add(laser);

  const update = (t = 0) => {
    laser.position.y = 0.88 + Math.sin(t * 2.5) * 0.22;
  };
  return bindGroupRig(grp, { bed, laser, update });
}

/**
 * Refined 3D Mechanical Turbine Cutaway with bolted flange rivets, inner stator vanes,
 * glass inspection window & sculpted mach-diamond shock exhaust shader (zero whiteout glow!).
 */
export function turbineCutaway({ blades = 12, radius = 0.42 } = {}) {
  const grp = new THREE.Group();
  // Pre-compensated sRGB hexes target crisp brushed-titanium #9CB2CC (blades) / #7A90AA (shroud) / #3B5068 (dark metal)
  const metalMat = pbrMaterial('metal', { color: '#CDDAE7', roughness: 0.35, metalness: 0.62, clearcoat: 0.14, envMapIntensity: 0.68 });
  const casingMat = pbrMaterial('metal', { color: '#B8C6D5', roughness: 0.42, metalness: 0.60, clearcoat: 0.12, envMapIntensity: 0.64 }).clone();
  casingMat.side = THREE.DoubleSide;
  const darkMetal = pbrMaterial('brushedDark', { color: '#8498AB', roughness: 0.44, metalness: 0.65, envMapIntensity: 0.56 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: '#4E94AC', roughness: 0.22, metalness: 0.08, clearcoat: 0.28, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });

  const casing = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.15, radius * 1.06, 1.48, 40, 1, true, Math.PI * 0.36, Math.PI * 1.28), casingMat);
  casing.rotation.z = Math.PI / 2;
  casing.castShadow = true;
  grp.add(casing);

  // Machined bolted flange collars with perimeter studs
  const rivetGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.022, 6);
  for (const fx of [-0.72, -0.05, 0.72]) {
    const flR = radius * (fx > 0 ? 1.08 : 1.14);
    const fl = new THREE.Mesh(new THREE.TorusGeometry(flR, 0.028, 12, 48), darkMetal);
    fl.rotation.y = Math.PI / 2;
    fl.position.x = fx;
    grp.add(fl);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const rv = new THREE.Mesh(rivetGeo, metalMat);
      rv.rotation.z = Math.PI / 2;
      rv.position.set(fx, Math.cos(a) * flR, Math.sin(a) * flR);
      grp.add(rv);
    }
  }

  const windowShell = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.14, radius * 1.05, 1.44, 40, 1, true), glassMat);
  windowShell.rotation.z = Math.PI / 2;
  grp.add(windowShell);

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

  // Sculpted mach-diamond exhaust shader (rich amber/copper/crimson, NormalBlending, zero whiteout bloom!)
  const flameMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float along = 1.0 - vUv.y;
        float diamond = 0.5 + 0.5 * sin(along * 26.0 - uTime * 18.0);
        vec3 base = mix(vec3(0.95, 0.56, 0.18), vec3(0.76, 0.24, 0.08), along);
        vec3 col = base * (0.72 + 0.32 * diamond);
        float a = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.12, along) * (0.68 + 0.22 * diamond);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.58, 0.96, 28, 8), flameMat);
  flame.rotation.z = -Math.PI / 2;
  flame.position.set(0.44, 0, 0);
  grp.add(flame);

  const update = (t = 0, rpm = 9.0) => {
    rotor.rotation.x = t * rpm;
    rearRotor.rotation.x = -t * rpm * 0.65;
    flameMat.uniforms.uTime.value = t;
    const p = 1 + Math.sin(t * 20) * 0.05;
    flame.scale.set(p, 0.94 + Math.cos(t * 14) * 0.05, p);
  };
  return bindGroupRig(grp, { rotor, rearRotor, flame, update });
}

/**
 * High-detail 3D celestial sphere ('earth' | 'mars' | 'ice' | 'sun' | 'blackhole') with restrained Fresnel atmosphere.
 */
export function planetOrb(type = 'earth', { radius = 0.52, rings = false } = {}) {
  if (type === 'blackhole') return blackHoleCore({ radius });

  const grp = new THREE.Group();
  const preset = type === 'earth' ? 'earth' : type === 'ice' ? 'ice' : 'rock';
  const col = { earth: null, mars: '#B85034', ice: '#5EAAD0', sun: '#D98E26' }[type] || '#3A7AC2';
  const maps = proceduralMaps(preset, { repeat: type === 'earth' ? [1, 1] : [2, 1], strength: 2.6, baseHex: col });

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
          float g2 = sin(vPos.x * 32.0 - uTime * 1.1) * sin(vPos.y * 28.0 + uTime * 0.9);
          float heat = clamp(0.48 + 0.36 * g1 + 0.16 * g2, 0.0, 1.0);
          float spot = smoothstep(0.16, 0.28, heat);
          float rim = pow(1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.4);
          vec3 col = mix(vec3(0.48, 0.10, 0.02), vec3(0.98, 0.56, 0.12), heat * spot) + vec3(0.88, 0.38, 0.08) * rim * 0.36;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    body = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 36), sunMat);
    const corona = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.12, 40, 28),
      new THREE.MeshBasicMaterial({ color: '#C86E1E', transparent: true, opacity: 0.12, blending: THREE.NormalBlending, side: THREE.BackSide, depthWrite: false }),
    );
    grp.add(corona);
  } else {
    const mat = new THREE.MeshPhysicalMaterial({
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: maps.roughnessMap,
      roughness: type === 'ice' ? 0.42 : type === 'earth' ? 0.58 : 0.78,
      clearcoat: type === 'earth' || type === 'ice' ? 0.22 : 0.0,
      envMapIntensity: 0.42,
    });
    body = new THREE.Mesh(new THREE.SphereGeometry(radius, 52, 38), mat);
    body.castShadow = true;
  }
  grp.add(body);

  let clouds = null;
  if (type === 'earth') {
    const cMap = proceduralMaps('snow', { repeat: [2, 1], strength: 0.4 });
    clouds = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.026, 40, 28),
      new THREE.MeshStandardMaterial({ map: cMap.map, transparent: true, opacity: 0.24, roughness: 0.92, depthWrite: false }),
    );
    grp.add(clouds);
  }
  if (type === 'earth' || type === 'ice' || type === 'mars') {
    const atCol = type === 'mars' ? '#C87852' : type === 'ice' ? '#70B6D0' : '#4C98C8';
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.07, 40, 28),
      new THREE.ShaderMaterial({
        uniforms: { uCol: { value: new THREE.Color(atCol) } },
        vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform vec3 uCol; varying vec3 vN, vV; void main(){ float f = pow(1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 3.0); gl_FragColor = vec4(uCol * 0.78, f * 0.42); }',
        transparent: true,
        blending: THREE.NormalBlending,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    grp.add(atmo);
  }
  if (rings) {
    const rMesh = new THREE.Mesh(
      new THREE.RingGeometry(radius * 1.38, radius * 2.15, 72),
      new THREE.MeshStandardMaterial({ color: type === 'ice' ? '#88BBD0' : '#B8A482', transparent: true, opacity: 0.56, side: THREE.DoubleSide, roughness: 0.78 }),
    );
    rMesh.rotation.set(Math.PI * 0.42, 0.22, 0.1);
    grp.add(rMesh);
  }

  return bindGroupRig(grp, {
    update(t = 0) {
      body.rotation.y = t * 0.28;
      if (clouds) clouds.rotation.y = t * 0.36;
      if (sunMat) sunMat.uniforms.uTime.value = t;
    },
  });
}

/**
 * Articulated Zack D. Films 3D Aerospace Rigs (`'satellite' | 'capsule' | 'aircraft' | 'rocket'`).
 * Pure-time `.update(t, param)` controls capsule separation, parachute inflation, propeller spin + hook drop, or thrust.
 */
export function aerospaceCraft(kind = 'satellite', { accentCol = '#4FD1E8' } = {}) {
  const grp = new THREE.Group();
  const metalM = pbrMaterial('metal', { color: '#C6D4E4', roughness: 0.32, metalness: 0.72, clearcoat: 0.16, envMapIntensity: 0.68 });
  const darkM = pbrMaterial('brushedDark', { color: '#6E8298', roughness: 0.44, metalness: 0.65, envMapIntensity: 0.56 });
  const goldFoilM = new THREE.MeshStandardMaterial({ color: '#DFA638', roughness: 0.36, metalness: 0.78, envMapIntensity: 0.75 });
  const panelM = new THREE.MeshStandardMaterial({ color: '#183C6C', roughness: 0.28, metalness: 0.45, emissive: '#0B1E3C', emissiveIntensity: 0.22 });
  const accentM = new THREE.MeshStandardMaterial({ color: accentCol, emissive: accentCol, emissiveIntensity: 0.22, roughness: 0.38 });

  if (kind === 'capsule') {
    const bodyGrp = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 0.34, 28), darkM);
    cone.castShadow = true;
    const shield = new THREE.Mesh(new THREE.SphereGeometry(0.35, 28, 16, 0, Math.PI * 2, Math.PI * 0.66, Math.PI * 0.34), new THREE.MeshStandardMaterial({ color: '#C85224', emissive: '#7E2408', emissiveIntensity: 0.28, roughness: 0.55, metalness: 0.25 }));
    shield.position.y = -0.02;
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.018, 8, 28), metalM);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.04;
    bodyGrp.add(cone, shield, collar);
    grp.add(bodyGrp);

    const chuteGrp = new THREE.Group();
    chuteGrp.position.y = 0.22;
    const canopyMat = new THREE.MeshStandardMaterial({ color: '#E85C2A', roughness: 0.62, metalness: 0.04, side: THREE.DoubleSide });
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.56, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.48), canopyMat);
    canopy.position.y = 0.68;
    const capBand = new THREE.Mesh(new THREE.TorusGeometry(0.555, 0.012, 8, 28), new THREE.MeshStandardMaterial({ color: '#F2F4F8', roughness: 0.6 }));
    capBand.rotation.x = Math.PI / 2;
    capBand.position.y = 0.69;
    chuteGrp.add(canopy, capBand);
    const cordM = new THREE.MeshStandardMaterial({ color: '#D8DEE8', roughness: 0.7 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.76, 6), cordM);
      cord.position.set(Math.cos(a) * 0.25, 0.36, Math.sin(a) * 0.25);
      cord.rotation.z = Math.cos(a) * 0.34;
      cord.rotation.x = -Math.sin(a) * 0.34;
      chuteGrp.add(cord);
    }
    grp.add(chuteGrp);
    return bindGroupRig(grp, {
      capsule: bodyGrp,
      chute: chuteGrp,
      update(t = 0, chuteOpen = 1.0) {
        const s = Math.max(0.02, Math.min(1.0, Number(chuteOpen) || 0));
        chuteGrp.scale.set(s, s, s);
        chuteGrp.visible = s > 0.05;
        grp.rotation.z = Math.sin(t * 1.4) * 0.08;
        grp.rotation.y = t * 0.25;
      },
    });
  }

  if (kind === 'aircraft') {
    const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 1.38, 20), metalM);
    fuse.rotation.z = Math.PI / 2;
    fuse.castShadow = true;
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.11, 18, 14), metalM);
    nose.scale.set(1.5, 1.0, 1.0);
    nose.position.x = 0.68;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.11, 0.15), new THREE.MeshPhysicalMaterial({ color: '#18344E', roughness: 0.18, clearcoat: 0.6 }));
    canopy.position.set(0.38, 0.10, 0);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.032, 1.72), darkM);
    wing.position.set(0.08, 0.08, 0);
    wing.castShadow = true;
    const tailV = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.03), accentM);
    tailV.position.set(-0.56, 0.20, 0);
    const tailH = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.025, 0.62), darkM);
    tailH.position.set(-0.56, 0.08, 0);
    grp.add(fuse, nose, canopy, wing, tailV, tailH);

    const props = [];
    for (const sz of [-0.42, 0.42]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 0.26, 12), darkM);
      pod.rotation.z = Math.PI / 2;
      pod.position.set(0.18, 0.02, sz);
      const prop = new THREE.Group();
      prop.position.set(0.32, 0.02, sz);
      for (let b = 0; b < 3; b++) {
        const bl = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.28, 0.032), metalM);
        bl.rotation.x = (b / 3) * Math.PI;
        prop.add(bl);
      }
      grp.add(pod, prop);
      props.push(prop);
    }

    const hookRig = new THREE.Group();
    hookRig.position.set(-0.62, -0.05, 0);
    const poleL = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.72, 8), metalM);
    poleL.position.set(-0.20, -0.30, 0.14);
    poleL.rotation.z = 0.55;
    const poleR = poleL.clone();
    poleR.position.z = -0.14;
    const hookBar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.30, 8), new THREE.MeshStandardMaterial({ color: '#FF5038', emissive: '#992214', emissiveIntensity: 0.25, roughness: 0.4 }));
    hookBar.rotation.x = Math.PI / 2;
    hookBar.position.set(-0.39, -0.60, 0);
    hookRig.add(poleL, poleR, hookBar);
    grp.add(hookRig);

    return bindGroupRig(grp, {
      hook: hookRig,
      update(t = 0, hookDrop = 1.0) {
        for (const p of props) p.rotation.x = t * 28.0;
        hookRig.rotation.z = (1.0 - Math.max(0, Math.min(1, hookDrop))) * 0.65;
        grp.rotation.x = Math.sin(t * 1.3) * 0.04;
        grp.position.y += Math.sin(t * 1.9) * 0.002;
      },
    });
  }

  if (kind === 'rocket') {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.35, 24), metalM);
    body.castShadow = true;
    const fairing = new THREE.Mesh(new THREE.ConeGeometry(0.145, 0.42, 24), new THREE.MeshStandardMaterial({ color: '#E8EDF4', roughness: 0.42 }));
    fairing.position.y = 0.88;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.152, 0.10, 24), darkM);
    band.position.y = 0.28;
    const nozzle = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.22, 20, 1, true), darkM);
    nozzle.position.y = -0.78;
    const plume = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.72, 20),
      new THREE.MeshBasicMaterial({ color: '#FF9838', transparent: true, opacity: 0.82 }),
    );
    plume.rotation.x = Math.PI;
    plume.position.y = -1.22;
    grp.add(body, fairing, band, nozzle, plume);
    return bindGroupRig(grp, {
      plume,
      update(t = 0, thrust = 1.0) {
        const th = Math.max(0.1, Math.min(1.8, thrust));
        plume.scale.set(0.85 + Math.sin(t * 30) * 0.08, th * (0.95 + Math.cos(t * 24) * 0.1), 0.85 + Math.sin(t * 30) * 0.08);
        grp.rotation.y = Math.sin(t * 0.6) * 0.15;
      },
    });
  }

  // Default: 'satellite' with articulated solar wings, lens barrel, dish & detaching canister
  const bus = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.56, 8), goldFoilM);
  bus.rotation.z = Math.PI / 2;
  bus.castShadow = true;
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.12, 0.22, 16), darkM);
  lens.rotation.z = Math.PI / 2;
  lens.position.x = 0.34;
  const optic = new THREE.Mesh(new THREE.CircleGeometry(0.088, 16), accentM);
  optic.rotation.y = Math.PI / 2;
  optic.position.x = 0.452;
  const dish = new THREE.Mesh(new THREE.SphereGeometry(0.18, 20, 12, 0, Math.PI * 2, Math.PI * 0.65, Math.PI * 0.35), metalM);
  dish.position.set(-0.08, 0.30, 0);
  grp.add(bus, lens, optic, dish);

  const wings = [];
  for (const sz of [-1, 1]) {
    const wg = new THREE.Group();
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 8), metalM);
    arm.rotation.x = Math.PI / 2;
    arm.position.z = sz * 0.24;
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.016, 0.72), panelM);
    panel.position.z = sz * 0.68;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.010, 0.74), darkM);
    frame.position.z = sz * 0.68;
    wg.add(arm, frame, panel);
    grp.add(wg);
    wings.push(wg);
  }
  const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.18, 16), darkM);
  canister.position.set(-0.18, -0.26, 0);
  grp.add(canister);

  return bindGroupRig(grp, {
    canister,
    update(t = 0, detachFrac = 0) {
      const df = Math.max(0, Math.min(1, Number(detachFrac) || 0));
      canister.position.set(-0.18 - df * 0.18, -0.26 - df * 0.55, 0);
      canister.rotation.z = df * 0.45;
      for (const w of wings) w.rotation.z = Math.sin(t * 0.7) * 0.08;
      grp.rotation.y = Math.sin(t * 0.45) * 0.25;
    },
  });
}

/**
 * Expanding 3D Mach Shockwave, Pressure Rings & Debris Fragments (replaces blackHoleCore on impact/blast topics).
 */
export function shockwaveBlast({ coreCol = '#FF6A2B', ringCol = '#FFD43B' } = {}) {
  const grp = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 28, 20),
    new THREE.MeshStandardMaterial({ color: coreCol, emissive: coreCol, emissiveIntensity: 0.72, roughness: 0.42 }),
  );
  const domeMat = new THREE.MeshBasicMaterial({
    color: ringCol,
    transparent: true,
    opacity: 0.08,
    side: THREE.FrontSide,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.58, 32, 20), domeMat);
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.65, 0.022, 10, 48), new THREE.MeshStandardMaterial({ color: ringCol, emissive: ringCol, emissiveIntensity: 0.35, roughness: 0.4 }));
  ring1.rotation.x = Math.PI / 2;
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.015, 8, 48), new THREE.MeshStandardMaterial({ color: coreCol, emissive: coreCol, emissiveIntensity: 0.28, roughness: 0.45 }));
  ring2.rotation.x = Math.PI / 2;
  grp.add(core, dome, ring1, ring2);

  const shards = [];
  const shardM = pbrMaterial('metal', { color: '#A8B6C6', roughness: 0.45, metalness: 0.65 });
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.032 + (i % 3) * 0.012, 0), shardM);
    const a = (i / 16) * Math.PI * 2;
    const h = ((i % 5) - 2) * 0.28;
    shards.push({ m, dir: [Math.cos(a), h, Math.sin(a)] });
    grp.add(m);
  }

  return bindGroupRig(grp, {
    update(t = 0, progress = null) {
      const cyc = progress != null ? Math.max(0.05, Math.min(1, progress)) : ((t * 0.48) % 1.0);
      const ease = 1 - Math.pow(1 - cyc, 3);
      core.scale.setScalar(0.65 + Math.sin(cyc * Math.PI) * 0.65);
      dome.scale.setScalar(0.45 + ease * 1.45);
      domeMat.opacity = 0.42 * (1 - cyc * 0.78);
      ring1.scale.setScalar(0.4 + ease * 1.65);
      ring2.scale.setScalar(0.25 + ease * 2.05);
      for (let i = 0; i < shards.length; i++) {
        const s = shards[i];
        const dist = 0.25 + ease * 1.15;
        s.m.position.set(s.dir[0] * dist, s.dir[1] * dist, s.dir[2] * dist);
        s.m.rotation.set(t * 3 + i, t * 2.2, i);
      }
    },
  });
}

/**
 * True 3D Sculpted Comic-Toon Brain with Gyri Folds, Temporal Lobes, Cerebellum & Synaptic Impulses.
 */
export function brainNeuralRig({ pulseCol = '#4FD1E8', tissueCol = '#E47E92' } = {}) {
  const grp = new THREE.Group();
  const maps = proceduralMaps('organic', { repeat: [3, 3], strength: 2.2, baseHex: tissueCol });
  const cortexMat = new THREE.MeshStandardMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    color: tissueCol,
    roughness: 0.56,
    metalness: 0.02,
  });
  const gyrusMat = new THREE.MeshStandardMaterial({
    color: '#F6AAB8',
    roughness: 0.48,
    metalness: 0.02,
  });
  const cerebMat = new THREE.MeshStandardMaterial({
    color: '#C86278',
    roughness: 0.60,
    metalness: 0.02,
  });
  const pulseGrp = new THREE.Group();
  pulseGrp.rotation.y = 0.38;
  pulseGrp.rotation.x = 0.10;
  grp.add(pulseGrp);

  for (const sx of [-1, 1]) {
    // Primary elongated cerebral hemisphere + distinct temporal lobe & sculpted gyri ridges
    const hemi = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 18), cortexMat);
    hemi.scale.set(0.76, 0.88, 1.32);
    hemi.position.set(sx * 0.138, 0.14, 0.01);
    hemi.rotation.z = sx * -0.06;
    hemi.castShadow = true;
    pulseGrp.add(hemi);

    const temporal = new THREE.Mesh(new THREE.SphereGeometry(0.145, 18, 14), cortexMat);
    temporal.scale.set(0.82, 0.72, 1.25);
    temporal.position.set(sx * 0.19, 0.03, 0.07);
    pulseGrp.add(temporal);

    // Curved surface cortical gyri ridges so brain silhouette & folds read unmistakably
    for (let g = 0; g < 5; g++) {
      const zOff = -0.18 + g * 0.095;
      const rArc = 0.145 - Math.abs(g - 2) * 0.018;
      const fold = new THREE.Mesh(
        new THREE.TorusGeometry(rArc, 0.024, 8, 18, Math.PI * 1.15),
        g % 2 === 0 ? gyrusMat : cortexMat,
      );
      fold.position.set(sx * 0.135, 0.15 + (g % 2) * 0.018, zOff);
      fold.rotation.y = sx * (0.28 + (g - 2) * 0.14);
      fold.rotation.x = 0.32 + (g % 2) * 0.24;
      pulseGrp.add(fold);
    }

    // Striated cerebellum lobe tucked low behind occipital cortex
    const cereb = new THREE.Mesh(new THREE.SphereGeometry(0.125, 18, 12), cerebMat);
    cereb.scale.set(0.95, 0.78, 0.92);
    cereb.position.set(sx * 0.105, -0.02, -0.19);
    pulseGrp.add(cereb);
    for (let r = -1; r <= 1; r++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.012, 6, 16, Math.PI * 0.9), gyrusMat);
      rib.position.set(sx * 0.105, -0.02 + r * 0.035, -0.19);
      rib.rotation.x = Math.PI / 2;
      pulseGrp.add(rib);
    }
  }

  // Tapered anatomical brainstem + glowing axon pathways hugging cortex contours
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.038, 0.22, 16), cerebMat);
  stem.position.set(0, -0.12, -0.08);
  stem.rotation.x = 0.28;
  pulseGrp.add(stem);

  const pulseM = new THREE.MeshStandardMaterial({ color: pulseCol, emissive: pulseCol, emissiveIntensity: 0.78, roughness: 0.2 });
  const pathwayMat = new THREE.MeshStandardMaterial({ color: pulseCol, emissive: pulseCol, emissiveIntensity: 0.42, transparent: true, opacity: 0.65 });
  for (const ang of [-0.45, 0.45]) {
    const tract = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.008, 6, 36, Math.PI * 1.15), pathwayMat);
    tract.position.set(0, 0.14, 0.01);
    tract.rotation.y = Math.PI / 2 + ang;
    pulseGrp.add(tract);
  }
  const pulses = [];
  for (let i = 0; i < 8; i++) {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 10), pulseM);
    pulseGrp.add(dot);
    pulses.push(dot);
  }
  return bindGroupRig(grp, {
    update(t = 0) {
      pulseGrp.rotation.y = 0.36 + Math.sin(t * 0.52) * 0.32;
      const pulseScale = 1 + Math.sin(t * 3.5) * 0.018;
      pulseGrp.scale.setScalar(pulseScale);
      for (let i = 0; i < pulses.length; i++) {
        const a = (i / pulses.length) * Math.PI * 2 + t * (1.8 + (i % 3) * 0.4);
        const r = 0.27 + Math.sin(t * 3 + i) * 0.035;
        pulses[i].position.set(Math.cos(a) * r * 0.92, 0.14 + Math.sin(a * 2) * 0.15, Math.sin(a) * r * 1.25);
      }
    },
  }, pulseM);
}

/**
 * Abyssal 3D Submersible Rig with acrylic viewport dome, spinning thruster & manipulator claws.
 */
export function submarineRig({ hullCol = '#E4B82E', trimCol = '#2E4056' } = {}) {
  const grp = new THREE.Group();
  const hullM = pbrMaterial('metal', { color: hullCol, roughness: 0.36, metalness: 0.42, clearcoat: 0.28 });
  const trimM = pbrMaterial('brushedDark', { color: trimCol, roughness: 0.46, metalness: 0.65 });
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.22, 0.88, 24), hullM);
  hull.rotation.z = Math.PI / 2;
  hull.castShadow = true;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 18), new THREE.MeshPhysicalMaterial({ color: '#8AE8FF', roughness: 0.12, metalness: 0.05, clearcoat: 0.85, transparent: true, opacity: 0.56 }));
  dome.position.x = 0.42;
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.24, 16), trimM);
  tower.position.set(0.04, 0.32, 0);
  const shroud = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.024, 10, 24), trimM);
  shroud.rotation.y = Math.PI / 2;
  shroud.position.x = -0.52;
  const prop = new THREE.Group();
  prop.position.x = -0.52;
  for (let b = 0; b < 4; b++) {
    const bl = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.26, 0.045), pbrMaterial('metal', { color: '#C6D4E4' }));
    bl.rotation.x = (b / 4) * Math.PI;
    prop.add(bl);
  }
  const skid = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.036, 0.44), trimM);
  skid.position.set(0.04, -0.30, 0);
  grp.add(hull, dome, tower, shroud, prop, skid);
  return bindGroupRig(grp, {
    update(t = 0) {
      prop.rotation.x = t * 14.0;
      grp.position.y += Math.sin(t * 1.4) * 0.0015;
      grp.rotation.z = Math.sin(t * 1.1) * 0.05;
    },
  });
}

/**
 * Zack D. Cutaway Pressure / Fluid / Piston Chamber (`level`: 0..1, `stress`: 0..1).
 */
export function cutawayChamber({ fluidCol = '#2E98B4', accentCol = '#FF5A36' } = {}) {
  const grp = new THREE.Group();
  const housingM = pbrMaterial('brushedDark', { color: '#5A6E86', roughness: 0.46, metalness: 0.65 }).clone();
  housingM.side = THREE.DoubleSide;
  const steelM = pbrMaterial('metal', { color: '#C6D4E4', roughness: 0.34, metalness: 0.72 });
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.05, 32, 1, true, Math.PI * 0.28, Math.PI * 1.44), housingM);
  cyl.castShadow = true;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.43, 0.08, 32), steelM);
  base.position.y = -0.54;
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 0.08, 32), steelM);
  top.position.y = 0.54;
  const fluidMat = new THREE.MeshPhysicalMaterial({ color: fluidCol, emissive: fluidCol, emissiveIntensity: 0.14, roughness: 0.22, transparent: true, opacity: 0.76 });
  const fluid = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.90, 28), fluidMat);
  fluid.position.y = -0.05;
  const piston = new THREE.Group();
  const pHead = new THREE.Mesh(new THREE.CylinderGeometry(0.345, 0.345, 0.09, 28), new THREE.MeshStandardMaterial({ color: accentCol, roughness: 0.4, metalness: 0.4 }));
  const pRod = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.68, 16), steelM);
  pRod.position.y = 0.36;
  piston.add(pHead, pRod);
  grp.add(cyl, base, top, fluid, piston);

  return bindGroupRig(grp, {
    piston,
    fluid,
    update(t = 0, level = 0.55, stress = 0.3) {
      const lv = Math.max(0.12, Math.min(0.92, level));
      fluid.scale.y = lv;
      fluid.position.y = -0.49 + lv * 0.45;
      piston.position.y = -0.46 + lv * 0.90 + Math.sin(t * 6.0) * 0.03 * stress;
      fluidMat.emissiveIntensity = 0.12 + stress * 0.45;
    },
  }, fluidMat);
}


/**
 * 3D Macro Cutaway Eye & Photoreceptor Retina Rig (sclera cutaway, glossy cornea,
 * dilating iris/pupil, crystalline lens, optic nerve, branching retinal capillaries,
 * and animated flowing leukocytes for ocular/vision/entoptic topics).
 */
export function eyeRetinaRig({
  scale = 1.0,
  irisCol = '#3A82B8',
  retinaCol = '#FF6A3D',
  vesselCol = '#E82E4A',
  pulseCol = '#8AE8FF',
} = {}) {
  const grp = new THREE.Group();
  const standM = pbrMaterial('brushedDark', { color: '#1A2434', roughness: 0.36, metalness: 0.72 });
  const rimM = pbrMaterial('metal', { color: '#6E8299', roughness: 0.34, metalness: 0.78 });

  // Laboratory specimen cradle holding the macro eye cutaway
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.33, 0.05, 28), standM);
  base.position.y = -0.52;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.22, 16), rimM);
  stem.position.y = -0.39;
  const cradle = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.018, 10, 28, Math.PI * 1.15), rimM);
  cradle.rotation.z = Math.PI * 0.92;
  cradle.position.y = -0.22;
  grp.add(base, stem, cradle);

  const eyeGrp = new THREE.Group();
  eyeGrp.scale.setScalar(scale);
  eyeGrp.rotation.set(0.06, -0.52, 0.0);
  grp.add(eyeGrp);

  // Outer sclera cutaway shell (gap on +X side exposes inner retina chamber & vessels)
  const scleraM = new THREE.MeshPhysicalMaterial({
    color: '#EAF0F6',
    roughness: 0.28,
    metalness: 0.02,
    clearcoat: 0.55,
    clearcoatRoughness: 0.20,
    side: THREE.DoubleSide,
  });
  const sclera = new THREE.Mesh(
    new THREE.SphereGeometry(0.44, 36, 26, Math.PI * 1.25, Math.PI * 1.43),
    scleraM,
  );
  sclera.castShadow = true;
  eyeGrp.add(sclera);

  // Deep vascular choroid layer
  const choroidM = new THREE.MeshStandardMaterial({
    color: '#6E1828',
    roughness: 0.48,
    side: THREE.DoubleSide,
  });
  const choroid = new THREE.Mesh(
    new THREE.SphereGeometry(0.415, 32, 22, Math.PI * 1.25, Math.PI * 1.43),
    choroidM,
  );
  eyeGrp.add(choroid);

  // Photoreceptor retina inner concave lining (subtle bioluminescent sensitivity glow)
  const retinaM = new THREE.MeshStandardMaterial({
    color: retinaCol,
    emissive: retinaCol,
    emissiveIntensity: 0.24,
    roughness: 0.42,
    side: THREE.BackSide,
  });
  const retinaBowl = new THREE.Mesh(
    new THREE.SphereGeometry(0.39, 32, 22, Math.PI * 1.25, Math.PI * 1.43),
    retinaM,
  );
  eyeGrp.add(retinaBowl);

  // Anterior cornea dome + iris + pupil + crystalline lens along +Z
  const corneaM = new THREE.MeshPhysicalMaterial({
    color: '#D8F2FF',
    roughness: 0.08,
    metalness: 0.0,
    clearcoat: 0.9,
    transmission: 0.68,
    transparent: true,
    opacity: 0.58,
    ior: 1.38,
    thickness: 0.18,
  });
  const cornea = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.42),
    corneaM,
  );
  cornea.rotation.x = Math.PI / 2;
  cornea.position.z = 0.27;
  eyeGrp.add(cornea);

  const iris = new THREE.Mesh(
    new THREE.RingGeometry(0.068, 0.165, 32),
    new THREE.MeshStandardMaterial({
      color: irisCol,
      emissive: irisCol,
      emissiveIntensity: 0.16,
      roughness: 0.35,
      side: THREE.DoubleSide,
    }),
  );
  iris.position.z = 0.395;
  eyeGrp.add(iris);

  const pupil = new THREE.Mesh(
    new THREE.CircleGeometry(0.070, 24),
    new THREE.MeshStandardMaterial({ color: '#05080D', roughness: 0.12 }),
  );
  pupil.position.z = 0.400;
  eyeGrp.add(pupil);

  const lens = new THREE.Mesh(
    new THREE.SphereGeometry(0.115, 22, 16),
    new THREE.MeshPhysicalMaterial({
      color: '#BEEBFF',
      roughness: 0.12,
      transmission: 0.55,
      transparent: true,
      opacity: 0.72,
      ior: 1.41,
    }),
  );
  lens.scale.set(1.0, 1.0, 0.54);
  lens.position.z = 0.31;
  eyeGrp.add(lens);

  // Posterior optic nerve head + neural axon bundle along -Z
  const nerveSheath = new THREE.Mesh(
    new THREE.CylinderGeometry(0.078, 0.098, 0.32, 18),
    new THREE.MeshStandardMaterial({ color: '#E2C096', roughness: 0.52 }),
  );
  nerveSheath.rotation.x = Math.PI / 2;
  nerveSheath.position.set(0, -0.02, -0.56);
  const nerveCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.052, 0.34, 14),
    new THREE.MeshStandardMaterial({ color: pulseCol, emissive: pulseCol, emissiveIntensity: 0.42, roughness: 0.32 }),
  );
  nerveCore.rotation.x = Math.PI / 2;
  nerveCore.position.set(0, -0.02, -0.56);
  const opticNerve = new THREE.Group();
  opticNerve.add(nerveSheath, nerveCore);
  eyeGrp.add(opticNerve);

  // Retinal vascular arcade curves hugging the inner concavity + glowing flowing leukocytes
  const vesselMat = new THREE.MeshStandardMaterial({
    color: vesselCol,
    emissive: '#781020',
    emissiveIntensity: 0.25,
    roughness: 0.38,
  });
  const leucoMat = new THREE.MeshStandardMaterial({
    color: '#F2FCFF',
    emissive: pulseCol,
    emissiveIntensity: 0.92,
    roughness: 0.18,
  });
  const capillaries = [
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.02, -0.01, -0.36),
      new THREE.Vector3(-0.18, 0.14, -0.26),
      new THREE.Vector3(-0.30, 0.19, -0.04),
      new THREE.Vector3(-0.28, 0.12, 0.20),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.02, -0.02, -0.36),
      new THREE.Vector3(-0.20, -0.13, -0.25),
      new THREE.Vector3(-0.31, -0.16, -0.02),
      new THREE.Vector3(-0.26, -0.09, 0.22),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 0.02, -0.36),
      new THREE.Vector3(-0.11, 0.26, -0.18),
      new THREE.Vector3(-0.16, 0.31, 0.06),
      new THREE.Vector3(-0.06, 0.24, 0.26),
    ]),
  ];
  const leucoNodes = [];
  for (let cIdx = 0; cIdx < capillaries.length; cIdx++) {
    const curve = capillaries[cIdx];
    eyeGrp.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.011, 8, false), vesselMat));
    for (let j = 0; j < 3; j++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 10), leucoMat);
      eyeGrp.add(m);
      leucoNodes.push({ m, curve, offset: (cIdx * 0.23 + j * 0.33) % 1.0 });
    }
  }

  return bindGroupRig(grp, {
    cornea,
    iris,
    pupil,
    retina: retinaBowl,
    opticNerve,
    update(t = 0, pulseSpeed = 1.0) {
      const spd = Math.max(0.2, Math.min(3.0, Number(pulseSpeed) || 1.0));
      eyeGrp.rotation.y = -0.52 + Math.sin(t * 1.15) * 0.14;
      eyeGrp.rotation.x = 0.06 + Math.cos(t * 0.85) * 0.05;
      const pScale = 0.92 + 0.18 * Math.sin(t * 2.2 * spd);
      pupil.scale.set(pScale, pScale, 1);
      retinaM.emissiveIntensity = 0.20 + 0.12 * (0.5 + 0.5 * Math.sin(t * 2.8 * spd));
      nerveCore.material.emissiveIntensity = 0.36 + 0.24 * (0.5 + 0.5 * Math.sin(t * 3.4 * spd));
      for (const n of leucoNodes) {
        const u = (n.offset + t * 0.38 * spd) % 1.0;
        n.m.position.copy(n.curve.getPointAt(u));
      }
    },
  }, retinaM);
}


/**
 * Safely auto-fit and center any custom/procedural 3D hero group so oversized primitives never clip into the camera.
 */
export function fitHero(objOrGroup, { maxRadius = 0.62, centerY = 1.02 } = {}) {
  const grp = objOrGroup && objOrGroup.group ? objOrGroup.group : objOrGroup;
  if (!grp || typeof THREE === 'undefined') return grp;
  const box = new THREE.Box3().setFromObject(grp);
  if (box.isEmpty()) return grp;
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const rad = Math.max(size.x, size.y, size.z) * 0.5;
  if (rad > 1e-4 && rad > maxRadius) {
    const s = maxRadius / rad;
    grp.scale.multiplyScalar(s);
    center.multiplyScalar(s);
  }
  grp.position.x -= center.x;
  grp.position.z -= center.z;
  grp.position.y += (centerY - center.y);
  return grp;
}

/**
 * Hyperbaric / Barometric Pressure Vessel Rig: acrylic diving/pressure chamber, titanium bulkheads,
 * animated analog bar/PSI dial needle & pressurized bubble nucleation for ocean/decompression/gas topics.
 */
export function pressureVesselRig({ fluidCol = '#2088B4', gaugeCol = '#FF6A2B', bubbleCol = '#9EF2FF' } = {}) {
  const grp = new THREE.Group();
  const steelM = pbrMaterial('metal', { color: '#A8BACB', roughness: 0.34, metalness: 0.74 });
  const darkM = pbrMaterial('brushedDark', { color: '#263448', roughness: 0.44, metalness: 0.68 });
  const brassM = pbrMaterial('metal', { color: '#D8A238', roughness: 0.36, metalness: 0.72 });

  // Heavy lower/upper pressure heads with bolted flange bolts
  const botCap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.14, 32), darkM);
  botCap.position.y = -0.44;
  const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.12, 32), darkM);
  topCap.position.y = 0.42;
  grp.add(botCap, topCap);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.92, 10), steelM);
    rod.position.set(Math.cos(a) * 0.39, 0, Math.sin(a) * 0.39);
    grp.add(rod);
  }

  // Translucent acrylic pressure vessel cylinder
  const wallM = new THREE.MeshPhysicalMaterial({
    color: '#AEE8FF', roughness: 0.12, metalness: 0.02, clearcoat: 0.85,
    transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false,
  });
  const chamber = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.76, 32, 1, true), wallM);
  grp.add(chamber);

  const fluidM = new THREE.MeshPhysicalMaterial({
    color: fluidCol, emissive: fluidCol, emissiveIntensity: 0.14,
    roughness: 0.24, transparent: true, opacity: 0.42, depthWrite: false,
  });
  const fluid = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.66, 28), fluidM);
  fluid.position.y = -0.04;
  grp.add(fluid);

  // Scuba regulator valve wheel on top
  const valveStem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.14, 14), brassM);
  valveStem.position.set(0, 0.54, 0);
  const valveWheel = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 10, 24), brassM);
  valveWheel.rotation.x = Math.PI / 2;
  valveWheel.position.set(0, 0.60, 0);
  grp.add(valveStem, valveWheel);

  // Side pressure dial gauge with sweeping live needle
  const dialGrp = new THREE.Group();
  dialGrp.position.set(0.46, 0.18, 0.16);
  dialGrp.rotation.y = -0.35;
  const dialCase = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 24), steelM);
  dialCase.rotation.x = Math.PI / 2;
  const dialFace = new THREE.Mesh(new THREE.CircleGeometry(0.13, 24), new THREE.MeshStandardMaterial({ color: '#EEF6FC', roughness: 0.36 }));
  dialFace.position.z = 0.028;
  const dangerArc = new THREE.Mesh(new THREE.RingGeometry(0.092, 0.122, 18, 1, 0.1, Math.PI * 0.65), new THREE.MeshStandardMaterial({ color: gaugeCol, emissive: gaugeCol, emissiveIntensity: 0.30, roughness: 0.35 }));
  dangerArc.position.z = 0.0295;
  const needlePivot = new THREE.Group();
  needlePivot.position.z = 0.032;
  const needle = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.10, 0.008), new THREE.MeshStandardMaterial({ color: gaugeCol, emissive: gaugeCol, emissiveIntensity: 0.45 }));
  needle.position.y = 0.042;
  needlePivot.add(needle);
  dialGrp.add(dialCase, dialFace, dangerArc, needlePivot);
  grp.add(dialGrp);

  // Rising pressurized gas micro-bubbles inside chamber
  const bubbleM = new THREE.MeshStandardMaterial({ color: '#F0FCFF', emissive: bubbleCol, emissiveIntensity: 0.65, roughness: 0.16 });
  const bubbles = [];
  for (let i = 0; i < 18; i++) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.016 + (i % 4) * 0.008, 10, 8), bubbleM);
    const a = i * 2.3999;
    const r = 0.05 + (i % 5) * 0.045;
    bubbles.push({ m: b, a, r, phase: (i * 0.17) % 1.0, spd: 0.45 + (i % 3) * 0.25 });
    grp.add(b);
  }

  return bindGroupRig(grp, {
    valveWheel,
    needlePivot,
    update(t = 0, stress = 0.6) {
      const st = Math.max(0.05, Math.min(1.0, Number(stress) || 0.6));
      valveWheel.rotation.y = Math.sin(t * 1.4) * 0.35;
      needlePivot.rotation.z = 0.9 - st * 1.85 + Math.sin(t * 8.0) * 0.06 * st;
      fluidM.emissiveIntensity = 0.12 + st * 0.26;
      for (const b of bubbles) {
        const yNorm = (b.phase + t * b.spd * (0.5 + st)) % 1.0;
        b.m.position.set(Math.cos(b.a + t) * b.r, -0.32 + yNorm * 0.60, Math.sin(b.a + t) * b.r);
        b.m.scale.setScalar(0.55 + yNorm * (0.55 + st * 0.7));
      }
      grp.rotation.y = Math.sin(t * 0.4) * 0.16;
    },
  }, fluidM);
}

/**
 * Optics / Spectrum Dispersion Bench Rig: laser/sky source, crystal prism, converging optical lenses & photon pulses.
 */
export function opticalBenchRig({ beamCol = '#4FD1E8', targetCol = '#FF6A3D' } = {}) {
  const grp = new THREE.Group();
  const railM = pbrMaterial('brushedDark', { color: '#223248', roughness: 0.4, metalness: 0.68 });
  const rimM = pbrMaterial('metal', { color: '#9AB0C4', roughness: 0.32, metalness: 0.76 });

  const rail = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.055, 0.22), railM);
  rail.position.y = -0.28;
  rail.receiveShadow = true;
  grp.add(rail);

  const emitter = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.24, 20), rimM);
  emitter.rotation.z = Math.PI / 2;
  emitter.position.set(-0.56, 0.02, 0);
  const lensM = new THREE.MeshPhysicalMaterial({ color: '#C6F2FF', roughness: 0.08, transmission: 0.72, transparent: true, opacity: 0.62, ior: 1.48 });
  const prism = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.22, 3), lensM);
  prism.position.set(-0.08, 0.02, 0);
  const focusLens = new THREE.Mesh(new THREE.SphereGeometry(0.16, 22, 16), lensM);
  focusLens.scale.set(0.32, 1.0, 1.0);
  focusLens.position.set(0.28, 0.02, 0);
  const sensor = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 24, 18, Math.PI * 0.68, Math.PI * 0.64),
    new THREE.MeshStandardMaterial({ color: targetCol, emissive: targetCol, emissiveIntensity: 0.28, roughness: 0.4, side: THREE.DoubleSide }),
  );
  sensor.rotation.y = Math.PI * 0.5;
  sensor.position.set(0.56, 0.02, 0);
  grp.add(emitter, prism, focusLens, sensor);

  for (const px of [-0.56, -0.08, 0.28, 0.56]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.26, 12), rimM);
    post.position.set(px, -0.14, 0);
    grp.add(post);
  }

  const rayCols = [beamCol, '#8AE8FF', '#FFD43B'];
  const photons = [];
  for (let r = 0; r < rayCols.length; r++) {
    const yOff = (r - 1) * 0.065;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.44, 0.02, 0),
      new THREE.Vector3(-0.08, 0.02 + yOff * 0.5, 0),
      new THREE.Vector3(0.28, 0.02 + yOff * 1.4, 0),
      new THREE.Vector3(0.52, 0.02 + yOff * 0.35, 0),
    ]);
    grp.add(new THREE.Mesh(
      new THREE.TubeGeometry(curve, 24, 0.009, 6, false),
      new THREE.MeshStandardMaterial({ color: rayCols[r], emissive: rayCols[r], emissiveIntensity: 0.48, roughness: 0.3 }),
    ));
    for (let k = 0; k < 2; k++) {
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), new THREE.MeshStandardMaterial({ color: '#FFFFFF', emissive: rayCols[r], emissiveIntensity: 0.85 }));
      grp.add(p);
      photons.push({ m: p, curve, off: (r * 0.29 + k * 0.5) % 1.0 });
    }
  }

  return bindGroupRig(grp, {
    prism,
    sensor,
    update(t = 0) {
      prism.rotation.y = Math.sin(t * 0.9) * 0.22;
      for (const p of photons) p.m.position.copy(p.curve.getPointAt((p.off + t * 0.55) % 1.0));
      grp.rotation.y = Math.sin(t * 0.45) * 0.18;
    },
  });
}

/**
 * 3D Molecular / Crystal / Gas Lattice Rig with thermal vibration & expansion (chemistry, ice, fizz, matter phases).
 */
export function molecularLatticeRig({ coreCol = '#4FD1E8', altCol = '#FF6A2B' } = {}) {
  const grp = new THREE.Group();
  const atomM1 = new THREE.MeshStandardMaterial({ color: coreCol, emissive: coreCol, emissiveIntensity: 0.28, roughness: 0.28, metalness: 0.2 });
  const atomM2 = new THREE.MeshStandardMaterial({ color: altCol, emissive: altCol, emissiveIntensity: 0.26, roughness: 0.32, metalness: 0.2 });
  const bondM = pbrMaterial('metal', { color: '#9EB2C8', roughness: 0.36, metalness: 0.72 });

  const nodes = [];
  const offsets = [
    [0, 0, 0],
    [0.24, 0.20, 0.16], [-0.24, 0.20, 0.16], [0.24, -0.20, 0.16], [-0.24, -0.20, 0.16],
    [0.24, 0.20, -0.16], [-0.24, 0.20, -0.16], [0.24, -0.20, -0.16], [-0.24, -0.20, -0.16],
  ];
  for (let i = 0; i < offsets.length; i++) {
    const isCenter = i === 0;
    const sp = new THREE.Mesh(
      new THREE.SphereGeometry(isCenter ? 0.11 : 0.068, 18, 14),
      isCenter || i % 2 === 0 ? atomM1 : atomM2,
    );
    sp.position.set(...offsets[i]);
    sp.castShadow = true;
    grp.add(sp);
    nodes.push({ sp, base: offsets[i], i });
    if (!isCenter) {
      const v = new THREE.Vector3(...offsets[i]);
      const bond = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, v.length(), 8), bondM);
      bond.position.copy(v).multiplyScalar(0.5);
      bond.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.clone().normalize());
      grp.add(bond);
    }
  }

  return bindGroupRig(grp, {
    update(t = 0, agitation = 0.5, expansion = 1.0) {
      const ag = Math.max(0, Math.min(2.0, Number(agitation) || 0.5));
      const ex = Math.max(0.75, Math.min(1.45, Number(expansion) || 1.0));
      grp.rotation.y = t * 0.45;
      grp.rotation.x = Math.sin(t * 0.6) * 0.22;
      for (const n of nodes) {
        if (n.i === 0) continue;
        const j = 0.025 * ag;
        n.sp.position.set(
          n.base[0] * ex + Math.sin(t * 7.5 + n.i * 1.7) * j,
          n.base[1] * ex + Math.cos(t * 6.8 + n.i * 2.1) * j,
          n.base[2] * ex + Math.sin(t * 8.1 + n.i * 1.3) * j,
        );
      }
    },
  });
}

/**
 * 3D Planetary / Geological Cutaway Sphere exposing crust, convecting magma mantle, outer & inner cores.
 */
export function geoCoreCutaway({ crustCol = '#3C7E66', mantleCol = '#D94B24', coreCol = '#FFD43B' } = {}) {
  const grp = new THREE.Group();
  const crust = new THREE.Mesh(
    new THREE.SphereGeometry(0.46, 36, 26, Math.PI * 0.35, Math.PI * 1.55),
    pbrMaterial('rock', { color: crustCol, roughness: 0.78, bump: 2.2 }),
  );
  crust.material.side = THREE.DoubleSide;
  crust.castShadow = true;
  const mantle = new THREE.Mesh(
    new THREE.SphereGeometry(0.37, 32, 22, Math.PI * 0.42, Math.PI * 1.48),
    new THREE.MeshStandardMaterial({ color: mantleCol, emissive: mantleCol, emissiveIntensity: 0.28, roughness: 0.5, side: THREE.DoubleSide }),
  );
  const innerCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 28, 20),
    new THREE.MeshStandardMaterial({ color: coreCol, emissive: coreCol, emissiveIntensity: 0.62, roughness: 0.32 }),
  );
  grp.add(crust, mantle, innerCore);
  return bindGroupRig(grp, {
    innerCore,
    update(t = 0) {
      grp.rotation.y = -0.35 + Math.sin(t * 0.5) * 0.24;
      innerCore.scale.setScalar(1 + Math.sin(t * 2.6) * 0.04);
    },
  });
}

/**
 * Precision 3D Pendulum, Intermeshing Clockwork Gears & Gyroscope Rig (mechanics, time, relativity, gravity).
 */
export function pendulumClockworkRig({ brassCol = '#D8A238', accentCol = '#4FD1E8' } = {}) {
  const grp = new THREE.Group();
  const brassM = pbrMaterial('metal', { color: brassCol, roughness: 0.34, metalness: 0.78 });
  const steelM = pbrMaterial('metal', { color: '#A8BACB', roughness: 0.38, metalness: 0.72 });

  const gears = [];
  for (const [gx, gy, gz, rad, spd] of [[-0.20, 0.14, -0.04, 0.22, 1.2], [0.18, 0.22, -0.04, 0.16, -1.65]]) {
    const gg = new THREE.Group();
    gg.position.set(gx, gy, gz);
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.028, 10, 28), brassM);
    const spoke1 = new THREE.Mesh(new THREE.BoxGeometry(rad * 1.9, 0.022, 0.02), brassM);
    const spoke2 = new THREE.Mesh(new THREE.BoxGeometry(0.022, rad * 1.9, 0.02), brassM);
    gg.add(wheel, spoke1, spoke2);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.026, 0.026), steelM);
      tooth.position.set(Math.cos(a) * (rad + 0.03), Math.sin(a) * (rad + 0.03), 0);
      tooth.rotation.z = a;
      gg.add(tooth);
    }
    grp.add(gg);
    gears.push({ gg, spd });
  }

  const pendPivot = new THREE.Group();
  pendPivot.position.set(0, 0.36, 0.08);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.68, 10), steelM);
  arm.position.y = -0.34;
  const bob = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 22, 16),
    new THREE.MeshStandardMaterial({ color: accentCol, emissive: accentCol, emissiveIntensity: 0.28, roughness: 0.28, metalness: 0.45 }),
  );
  bob.position.y = -0.68;
  pendPivot.add(arm, bob);
  grp.add(pendPivot);

  return bindGroupRig(grp, {
    pendPivot,
    update(t = 0) {
      pendPivot.rotation.z = Math.sin(t * 2.4) * 0.44;
      for (const g of gears) g.gg.rotation.z = t * g.spd;
    },
  });
}

/**
 * 3D Macro Cutaway Ear, Tympanic Membrane (Eardrum), Ossicles & Spiral Cochlea Rig (sound/hearing/tinnitus topics).
 */
export function earCochleaRig({ membraneCol = '#E89098', nerveCol = '#4FD1E8' } = {}) {
  const grp = new THREE.Group();
  const standM = pbrMaterial('brushedDark', { color: '#1E2A3C', roughness: 0.4, metalness: 0.68 });
  const boneM = new THREE.MeshStandardMaterial({ color: '#E4D8C6', roughness: 0.48 });

  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.05, 24), standM);
  stand.position.y = -0.44;
  grp.add(stand);

  // Auditory canal flared cylinder
  const canal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.11, 0.42, 24, 1, true, Math.PI * 0.2, Math.PI * 1.6),
    new THREE.MeshStandardMaterial({ color: '#C87872', roughness: 0.56, side: THREE.DoubleSide }),
  );
  canal.rotation.z = Math.PI / 2;
  canal.position.set(-0.28, 0.02, 0);
  grp.add(canal);

  // Vibrating eardrum (tympanic membrane)
  const drum = new THREE.Mesh(
    new THREE.CircleGeometry(0.13, 28),
    new THREE.MeshStandardMaterial({ color: membraneCol, emissive: membraneCol, emissiveIntensity: 0.22, roughness: 0.36, side: THREE.DoubleSide }),
  );
  drum.rotation.y = Math.PI / 2;
  drum.position.set(-0.06, 0.02, 0);
  grp.add(drum);

  // Tiny ossicle bones bridge
  const ossicles = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.036, 0.036), boneM);
  ossicles.position.set(0.05, 0.04, 0);
  grp.add(ossicles);

  // Spiral cochlea chamber
  const cochlea = new THREE.Group();
  cochlea.position.set(0.24, 0.02, 0);
  const cochPts = [];
  for (let i = 0; i <= 36; i++) {
    const u = i / 36;
    const ang = u * Math.PI * 4.5;
    const rad = 0.18 * (1 - u * 0.72);
    cochPts.push(new THREE.Vector3(Math.cos(ang) * rad, Math.sin(ang) * rad, (u - 0.5) * 0.08));
  }
  const cochGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cochPts), 48, 0.032, 10, false);
  const cochM = new THREE.MeshStandardMaterial({ color: nerveCol, emissive: nerveCol, emissiveIntensity: 0.34, roughness: 0.32 });
  cochlea.add(new THREE.Mesh(cochGeo, cochM));
  grp.add(cochlea);

  return bindGroupRig(grp, {
    drum,
    cochlea,
    update(t = 0, freq = 1.0) {
      const f = Math.max(0.2, Math.min(3.0, Number(freq) || 1.0));
      const vib = 1 + Math.sin(t * 24 * f) * 0.07;
      drum.scale.set(vib, vib, 1);
      ossicles.position.x = 0.05 + Math.sin(t * 24 * f) * 0.012;
      cochM.emissiveIntensity = 0.24 + 0.22 * (0.5 + 0.5 * Math.sin(t * 4 * f));
      grp.rotation.y = Math.sin(t * 0.5) * 0.22;
    },
  }, cochM);
}

/**
 * Hero Rig: Dual Stylized Bronchial Lungs & Alveolar O2/CO2 Gas-Exchange Cutaway (respiratory/diving/hypoxia topics).
 */
export function lungAlveoliRig({ lungCol = '#E46E7C', o2Col = '#4FD1E8', co2Col = '#FF9C38' } = {}) {
  const grp = new THREE.Group();
  const lungM = new THREE.MeshStandardMaterial({ color: lungCol, roughness: 0.42, metalness: 0.04 });
  const tracheaM = new THREE.MeshStandardMaterial({ color: '#E8B0A8', roughness: 0.48 });

  const trachea = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.34, 18), tracheaM);
  trachea.position.y = 0.28;
  grp.add(trachea);

  const lobsters = [];
  const bronchusRingM = new THREE.MeshStandardMaterial({ color: '#F2C8C0', roughness: 0.42 });
  for (let r = 0; r < 4; r++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.010, 8, 20), bronchusRingM);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.16 + r * 0.07;
    grp.add(ring);
  }
  const lobes = lobsters;
  for (const side of [-1, 1]) {
    const lobe = new THREE.Group();
    lobe.position.set(side * 0.20, -0.02, 0);
    const bronchus = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.042, 0.22, 12), tracheaM);
    bronchus.rotation.z = side * -0.58;
    bronchus.position.set(-side * 0.08, 0.14, 0);
    const mainSac = new THREE.Mesh(new THREE.SphereGeometry(0.19, 22, 16), lungM);
    mainSac.scale.set(0.88, 1.38, 0.72);
    const subSac = new THREE.Mesh(new THREE.SphereGeometry(0.14, 18, 14), lungM);
    subSac.position.set(side * 0.04, -0.15, 0.04);
    const vein = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.012, 8, 20, Math.PI * 0.85), bronchusRingM);
    vein.position.set(side * 0.02, -0.02, 0.12);
    vein.rotation.z = side * 0.4;
    lobe.add(bronchus, mainSac, subSac, vein);
    grp.add(lobe);
    lobes.push(lobe);
  }

  // Flowing Oxygen (cyan) vs Rising CO2 (amber) spherical gas markers
  const gasNodes = [];
  const o2M = new THREE.MeshStandardMaterial({ color: o2Col, emissive: o2Col, emissiveIntensity: 0.42, roughness: 0.22 });
  const co2M = new THREE.MeshStandardMaterial({ color: co2Col, emissive: co2Col, emissiveIntensity: 0.42, roughness: 0.22 });
  for (let i = 0; i < 12; i++) {
    const isO2 = i % 2 === 0;
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), isO2 ? o2M : co2M);
    grp.add(m);
    gasNodes.push({ m, isO2, phase: (i * 0.19) % 1.0, lane: ((i % 3) - 1) * 0.16 });
  }

  return bindGroupRig(grp, {
    lobes,
    update(t = 0, stress = 0.5) {
      const s = Math.max(0.1, Math.min(1.0, Number(stress) || 0.5));
      const breath = 1.0 + Math.sin(t * 2.8) * (0.09 + 0.06 * s);
      for (const lb of lobes) lb.scale.set(breath, 1.0 + Math.sin(t * 2.8) * 0.07, breath);
      for (const g of gasNodes) {
        const u = (t * (g.isO2 ? 0.55 : 0.72) + g.phase) % 1.0;
        const x = g.lane + Math.sin(t * 2.0 + g.phase * 6.0) * 0.06;
        const y = g.isO2 ? (0.34 - u * 0.62) : (-0.30 + u * 0.64);
        g.m.position.set(x, y, 0.14);
        g.m.scale.setScalar(0.75 + 0.35 * Math.sin(u * Math.PI));
      }
      grp.rotation.y = Math.sin(t * 0.55) * 0.22;
    },
  }, lungM);
}

/**
 * Hero Rig: Articulated Free-Diver / Swimmer Ascending Under Sunlight & Bubble Plume (diving/ocean/swim topics).
 */
export function diverAscentRig({ suitCol = '#1B7B7E', accentCol = '#FFD43B' } = {}) {
  const grp = new THREE.Group();
  const suitM = new THREE.MeshStandardMaterial({ color: suitCol, roughness: 0.44 });
  const skinM = new THREE.MeshStandardMaterial({ color: '#DFAB84', roughness: 0.54 });
  const trimM = new THREE.MeshStandardMaterial({ color: accentCol, emissive: accentCol, emissiveIntensity: 0.22, roughness: 0.36 });
  const tankM = pbrMaterial('metal', { color: '#D4E2EE', roughness: 0.32, metalness: 0.64 });
  const frameM = pbrMaterial('brushedDark', { color: '#223244', roughness: 0.42, metalness: 0.50 });
  const lensM = new THREE.MeshPhysicalMaterial({ color: '#6AD8FF', emissive: '#2EA8D8', emissiveIntensity: 0.28, roughness: 0.12, transparent: true, opacity: 0.78 });

  const diver = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.24, 6, 14), suitM);
  torso.position.y = 0.0;
  const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.16, 0.115), frameM);
  chestPlate.position.set(0, 0.06, 0.01);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.072, 16, 14), skinM);
  head.position.y = 0.23;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.074, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), suitM);
  cap.position.y = 0.235;
  const maskFrame = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.044, 0.036), frameM);
  maskFrame.position.set(0, 0.238, 0.058);
  const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.030, 0.016), lensM);
  goggles.position.set(0, 0.238, 0.076);
  // Twin-band silver scuba cylinder tank & valve strapped on back
  const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.20, 6, 14), tankM);
  tank.position.set(0, 0.05, -0.105);
  const tankBand = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.050, 0.034, 16), trimM);
  tankBand.position.set(0, 0.11, -0.105);
  diver.add(torso, chestPlate, head, cap, maskFrame, goggles, tank, tankBand);

  const legs = [];
  const arms = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.045, -0.15, 0);
    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.22, 4, 10), suitM);
    calf.position.y = -0.12;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.016, 0.22), trimM);
    fin.position.set(0, -0.26, 0.075);
    leg.add(calf, fin);
    diver.add(leg);
    legs.push(leg);

    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.20, 4, 10), suitM);
    arm.position.set(s * 0.115, 0.10, 0.04);
    arm.rotation.z = s * -0.28;
    arm.rotation.x = -0.45;
    diver.add(arm);
    arms.push(arm);
  }
  diver.rotation.x = 0.34;
  diver.rotation.y = -0.22;
  grp.add(diver);

  // Rising depth markers & trailing oxygen bubbles
  const bubs = [];
  const bubM = new THREE.MeshStandardMaterial({ color: '#DCF8FF', emissive: '#6AE8FF', emissiveIntensity: 0.45, roughness: 0.15 });
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.016 + (i % 3) * 0.008, 10, 8), bubM);
    grp.add(m);
    bubs.push({ m, x: ((i % 5) - 2) * 0.06, z: ((i % 3) - 1) * 0.05, ph: (i * 0.17) % 1.0 });
  }

  return bindGroupRig(grp, {
    diver,
    update(t = 0, progress = 0.5) {
      const p = Math.max(0, Math.min(1, Number(progress) || 0.5));
      diver.position.y = -0.14 + p * 0.28 + Math.sin(t * 2.2) * 0.04;
      diver.rotation.y = Math.sin(t * 0.8) * 0.28;
      legs[0].rotation.x = Math.sin(t * 5.2) * 0.48;
      legs[1].rotation.x = -Math.sin(t * 5.2) * 0.48;
      for (const b of bubs) {
        const u = (b.ph + t * 0.65) % 1.0;
        b.m.position.set(b.x + Math.sin(t * 3 + b.ph * 8) * 0.03, -0.35 + u * 0.78, b.z);
        b.m.scale.setScalar(0.5 + u * 0.8);
      }
    },
  }, suitM);
}

/**
 * Hero Rig: Comic-Toon Clinical Pulse-Oximeter & Telemetry Console with Recessed OLED Viewport,
 * Glowing Radial SpO2 Gauge, 3D Capsule LED Bars & Integrated Bezel Alert Dome.
 */
export function oximeterMeterRig({ safeCol = '#3CE8B5', warnCol = '#FF5238' } = {}) {
  const grp = new THREE.Group();
  const housingM = pbrMaterial('metal', { color: '#DDE9F5', roughness: 0.34, metalness: 0.32, clearcoat: 0.24 });
  const bodyM = pbrMaterial('brushedDark', { color: '#2B425B', roughness: 0.42, metalness: 0.56 });
  const screenM = new THREE.MeshStandardMaterial({ color: '#102438', emissive: '#0B1D30', emissiveIntensity: 0.42, roughness: 0.24 });
  const trimM = pbrMaterial('metal', { color: '#78D4EE', roughness: 0.28, metalness: 0.62 });

  const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.46, 0.15), bodyM);
  const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.52, 0.10), housingM);
  bezel.position.z = -0.022;
  const screenBg = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.38), screenM);
  screenBg.position.z = 0.077;
  const screenFrame = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.012, 8, 28, Math.PI * 1.45), trimM);
  screenFrame.position.set(-0.17, 0.05, 0.082);
  screenFrame.rotation.z = Math.PI * 0.28;
  const thumbClip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 0.18), trimM);
  thumbClip.position.set(0, -0.26, 0.02);
  grp.add(bezel, consoleBox, screenBg, screenFrame, thumbClip);

  const safeM = new THREE.MeshStandardMaterial({ color: safeCol, emissive: safeCol, emissiveIntensity: 0.62, roughness: 0.22 });
  const warnM = new THREE.MeshStandardMaterial({ color: warnCol, emissive: warnCol, emissiveIntensity: 0.68, roughness: 0.22 });
  const bars = [];
  for (let i = 0; i < 6; i++) {
    const h = 0.05 + i * 0.036;
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, h, 4, 10), i >= 4 ? safeM : warnM);
    b.position.set(-0.12 + i * 0.072, -0.09 + h * 0.5, 0.088);
    grp.add(b);
    bars.push(b);
  }
  const lampCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 0.04, 16), bodyM);
  lampCollar.position.set(0, 0.26, 0);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 12), warnM);
  beacon.position.set(0, 0.30, 0);
  grp.add(lampCollar, beacon);

  return bindGroupRig(grp, {
    bars,
    beacon,
    update(t = 0, stress = 0.6) {
      const level = Math.max(0.15, 1.0 - Math.max(0, Math.min(0.85, (Number(stress) || 0.5) * 0.75)));
      bars.forEach((b, idx) => {
        const thresh = (idx + 1) / bars.length;
        const active = level >= thresh - 0.12;
        b.scale.y = active ? (0.85 + 0.2 * Math.sin(t * 4.5 + idx)) : 0.22;
      });
      beacon.scale.setScalar(0.88 + 0.22 * (0.5 + 0.5 * Math.sin(t * 7.5)));
      grp.rotation.y = Math.sin(t * 0.5) * 0.20;
    },
  }, safeM);
}

/**
 * Hero Rig: Kinetic Combustion / Thermal Piston Cutaway (engine, extreme heat, altitude, energy topics).
 */
export function thermoPistonRig({ glowCol = '#FF6A2B' } = {}) {
  const grp = new THREE.Group();
  const blockM = pbrMaterial('brushedDark', { color: '#38465A', roughness: 0.44, metalness: 0.66 });
  const steelM = pbrMaterial('metal', { color: '#B4C4D4', roughness: 0.28, metalness: 0.80 });
  const flameM = new THREE.MeshStandardMaterial({ color: glowCol, emissive: glowCol, emissiveIntensity: 0.68, roughness: 0.2 });

  const sleeve = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.24, 0.56, 28, 1, true, Math.PI * 0.3, Math.PI * 1.4),
    blockM,
  );
  sleeve.material.side = THREE.DoubleSide;
  const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.16, 24), steelM);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.36, 12), steelM);
  rod.position.y = -0.22;
  piston.add(rod);
  const plasma = new THREE.Mesh(new THREE.SphereGeometry(0.14, 18, 14), flameM);
  plasma.position.y = 0.18;
  grp.add(sleeve, piston, plasma);

  return bindGroupRig(grp, {
    piston,
    plasma,
    update(t = 0) {
      const cyc = Math.sin(t * 5.2);
      piston.position.y = -0.06 + cyc * 0.14;
      plasma.scale.setScalar(0.75 + Math.max(0, cyc) * 0.55);
      flameM.emissiveIntensity = 0.35 + Math.max(0, cyc) * 0.65;
      grp.rotation.y = Math.sin(t * 0.55) * 0.25;
    },
  }, flameM);
}

/**
 * Hero Rig: Multi-Layer Structural Shield / Vault Plate Impact Assembly (materials, armor, earth, safety topics).
 */
export function vaultShieldRig({ armorCol = '#D8963C', boltCol = '#4FD1E8' } = {}) {
  const grp = new THREE.Group();
  const plateM = pbrMaterial('metal', { color: armorCol, roughness: 0.36, metalness: 0.70 });
  const coreM = pbrMaterial('brushedDark', { color: '#28364A', roughness: 0.45, metalness: 0.62 });
  const boltM = new THREE.MeshStandardMaterial({ color: boltCol, emissive: boltCol, emissiveIntensity: 0.45 });

  const plates = [];
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.54 - i * 0.06, 0.64 - i * 0.08, 0.06), i % 2 === 0 ? plateM : coreM);
    p.position.z = (i - 1) * 0.11;
    grp.add(p);
    plates.push(p);
  }
  const waveRing = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.016, 10, 32), boltM);
  waveRing.position.z = 0.20;
  grp.add(waveRing);

  return bindGroupRig(grp, {
    plates,
    waveRing,
    update(t = 0) {
      plates.forEach((p, idx) => { p.position.z = (idx - 1) * 0.11 + Math.sin(t * 3.0 + idx * 0.7) * 0.028; });
      const u = (t * 0.8) % 1.0;
      waveRing.scale.setScalar(0.35 + u * 0.95);
      grp.rotation.y = -0.25 + Math.sin(t * 0.6) * 0.22;
    },
  }, plateM);
}
