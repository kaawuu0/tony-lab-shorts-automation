// Procedural PBR Materials & Studio HDRI Factory (zero external downloads — works 100% offline).
// Implements studio-grade realism stack: procedural FBM noise, tangent normal maps, roughness contrast, crevice AO,
// subsurface scattering (SSS) materials, per-renderer HDR studio environment reflections, and sprite/plate Texture loader.
import * as THREE from 'three';

const _TEX_CACHE = new Map();
const _ENV_CACHE = new WeakMap();
const _MAT_CACHE = new Map();

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const hash2 = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
};

function vnoise2(x, y, period = 16) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const wx0 = ((xi % period) + period) % period;
  const wx1 = (wx0 + 1) % period;
  const wy0 = ((yi % period) + period) % period;
  const wy1 = (wy0 + 1) % period;
  const a = hash2(wx0, wy0), b = hash2(wx1, wy0), c = hash2(wx0, wy1), d = hash2(wx1, wy1);
  return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
}

function fbm2(x, y, octaves = 4, basePeriod = 8) {
  let sum = 0, amp = 0.5, norm = 0, p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise2(x * (p / basePeriod), y * (p / basePeriod), p);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / (norm || 1);
}

/**
 * Generate seamless tileable PBR maps (albedo map, normalMap, roughnessMap, aoMap) for a named surface preset.
 * Presets: 'wood' | 'tarmac' | 'snow' | 'rock' | 'metal' | 'skin' | 'organic' | 'grid' | 'ice' | 'resin'
 *          | 'labFloor' | 'brushedDark' | 'hazard' | 'volcanic' | 'caustic' | 'glass'
 */
export function proceduralMaps(preset = 'rock', { size = 256, repeat = [2, 2], strength = 2.4, baseHex = null } = {}) {
  const key = `${preset}:${size}:${repeat.join('x')}:${strength}:${baseHex || ''}`;
  if (_TEX_CACHE.has(key)) return _TEX_CACHE.get(key);

  const height = new Float32Array(size * size);
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = diffCanvas.height = size;
  const dCtx = diffCanvas.getContext('2d');
  const dImg = dCtx.createImageData(size, size);

  const roughData = new Uint8Array(size * size * 4);
  const aoData = new Uint8Array(size * size * 4);

  const pal = {
    wood:        { lo: [120, 74, 42],   hi: [186, 134, 86],  rLo: 0.38, rHi: 0.72 },
    tarmac:      { lo: [28, 32, 39],    hi: [62, 68, 78],    rLo: 0.25, rHi: 0.88 },
    snow:        { lo: [218, 232, 248], hi: [252, 254, 255], rLo: 0.28, rHi: 0.65 },
    rock:        { lo: [70, 76, 86],    hi: [134, 140, 152], rLo: 0.55, rHi: 0.94 },
    volcanic:    { lo: [18, 28, 38],    hi: [52, 68, 84],    rLo: 0.42, rHi: 0.92 },
    metal:       { lo: [120, 132, 148], hi: [195, 210, 226], rLo: 0.16, rHi: 0.44 },
    brushedDark: { lo: [16, 26, 40],    hi: [42, 60, 84],    rLo: 0.18, rHi: 0.46 },
    labFloor:    { lo: [11, 20, 34],    hi: [30, 48, 72],    rLo: 0.14, rHi: 0.38 },
    hazard:      { lo: [26, 30, 36],    hi: [244, 188, 36],  rLo: 0.34, rHi: 0.68 },
    skin:        { lo: [214, 154, 122], hi: [236, 182, 150], rLo: 0.44, rHi: 0.64 },
    organic:     { lo: [130, 22, 38],   hi: [204, 52, 72],   rLo: 0.14, rHi: 0.38 },
    grid:        { lo: [10, 22, 38],    hi: [36, 78, 114],   rLo: 0.16, rHi: 0.56 },
    ice:         { lo: [132, 198, 236], hi: [228, 248, 255], rLo: 0.08, rHi: 0.36 },
    resin:       { lo: [176, 174, 154], hi: [228, 224, 204], rLo: 0.22, rHi: 0.52 },
    caustic:     { lo: [10, 56, 86],    hi: [148, 244, 255], rLo: 0.20, rHi: 0.70 },
    earth:       { lo: [12, 48, 128],   hi: [42, 138, 86],   rLo: 0.24, rHi: 0.72 },
    glass:       { lo: [180, 224, 245], hi: [220, 246, 255], rLo: 0.04, rHi: 0.16 },
  }[preset] || { lo: [90, 96, 108], hi: [165, 172, 184], rLo: 0.4, rHi: 0.8 };

  let overrideRgb = null;
  if (baseHex && preset !== 'hazard') {
    const c = new THREE.Color(baseHex);
    overrideRgb = [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let hVal = fbm2(u * 8, v * 8, 4, 8);
      let customRgb = null;

      if (preset === 'wood') {
        const plank = Math.floor(v * 6);
        const plankEdge = Math.min((v * 6) % 1, 1 - ((v * 6) % 1));
        const streak = fbm2(u * 4 + plank * 0.37, v * 28, 3, 16);
        hVal = clamp01(streak * 0.82 + (plankEdge < 0.04 ? -0.38 : 0.12));
      } else if (preset === 'metal' || preset === 'brushedDark') {
        const brushed = fbm2(u * 3, v * 44, 3, 16);
        const micro = hash2(x * 0.5, y) * 0.06;
        hVal = clamp01(brushed * 0.72 + hVal * 0.22 + micro);
      } else if (preset === 'labFloor') {
        const tx = Math.min((u * 4) % 1, 1 - ((u * 4) % 1));
        const ty = Math.min((v * 4) % 1, 1 - ((v * 4) % 1));
        const seam = (tx < 0.018 || ty < 0.018) ? 1 : 0;
        const tileId = hash2(Math.floor(u * 4), Math.floor(v * 4));
        const brushed = fbm2(u * 4 + tileId * 0.7, v * 36, 3, 16);
        hVal = seam ? 0.06 : clamp01(0.28 + brushed * 0.58 + (tileId - 0.5) * 0.12);
      } else if (preset === 'hazard') {
        const stripe = ((u + v) * 8) % 1;
        const wear = fbm2(u * 12, v * 12, 3, 12);
        const isYellow = stripe < 0.48;
        const scuff = clamp01(wear * 0.35 + (hash2(x, y) - 0.5) * 0.12);
        hVal = isYellow ? clamp01(0.72 - scuff * 0.22) : clamp01(0.22 + scuff * 0.16);
        customRgb = isYellow
          ? [235 - scuff * 55, 178 - scuff * 48, 28 + scuff * 14]
          : [28 + scuff * 18, 33 + scuff * 20, 42 + scuff * 22];
      } else if (preset === 'tarmac') {
        const grit = hash2(x, y);
        const puddle = Math.max(0, fbm2(u * 4, v * 4, 3, 4) - 0.58) * 2.2;
        hVal = clamp01(hVal * 0.65 + grit * 0.22 - puddle * 0.4);
      } else if (preset === 'volcanic') {
        const ridge = Math.abs(fbm2(u * 10, v * 10, 4, 10) * 2 - 1);
        const crag = 1 - ridge;
        const fine = hash2(x, y) * 0.1;
        hVal = clamp01(crag * 0.72 + hVal * 0.24 + fine);
      } else if (preset === 'grid') {
        const gxMaj = Math.min((u * 4) % 1, 1 - ((u * 4) % 1));
        const gyMaj = Math.min((v * 4) % 1, 1 - ((v * 4) % 1));
        const gxMin = Math.min((u * 16) % 1, 1 - ((u * 16) % 1));
        const gyMin = Math.min((v * 16) % 1, 1 - ((v * 16) % 1));
        const maj = (gxMaj < 0.024 || gyMaj < 0.024) ? 1 : 0;
        const min = (gxMin < 0.018 || gyMin < 0.018) ? 1 : 0;
        hVal = maj ? 0.96 : min ? 0.58 : clamp01(0.14 + hVal * 0.2);
      } else if (preset === 'caustic') {
        const w1 = Math.sin((u * 6 + fbm2(u * 4, v * 4, 3, 8) * 2.2) * Math.PI * 2);
        const w2 = Math.cos((v * 6 + fbm2(u * 5 + 1.7, v * 5, 3, 8) * 2.2) * Math.PI * 2);
        hVal = clamp01(Math.pow(Math.max(0, 0.5 + 0.5 * (w1 * w2)), 2.2));
      } else if (preset === 'earth') {
        const cont = fbm2(u * 4.5 + 1.2, v * 4.5 + 0.4, 4, 8);
        const detail = fbm2(u * 12, v * 12, 3, 12);
        const polar = Math.abs(v - 0.5) * 2.0;
        const land = cont > 0.52;
        if (polar > 0.84 - detail * 0.1) {
          hVal = 0.82;
          customRgb = [225, 240, 255];
        } else if (land) {
          const elev = clamp01((cont - 0.52) * 3.8);
          hVal = clamp01(0.55 + elev * 0.42);
          customRgb = elev > 0.62
            ? [138 + elev * 40, 122 + elev * 30, 92 + elev * 20]
            : [36 + detail * 42, 118 + detail * 58, 56 + detail * 28];
        } else {
          const shallow = clamp01((cont - 0.36) * 4.0);
          hVal = clamp01(0.18 + shallow * 0.2);
          customRgb = [10 + shallow * 16, 42 + shallow * 72, 118 + shallow * 78];
        }
      } else if (preset === 'glass') {
        hVal = clamp01(0.5 + (fbm2(u * 6, v * 6, 3, 6) - 0.5) * 0.3);
      } else if (preset === 'snow') {
        const trackL = Math.exp(-Math.pow((u - 0.3) / 0.05, 2));
        const trackR = Math.exp(-Math.pow((u - 0.7) / 0.05, 2));
        const tread = 0.5 + 0.5 * Math.sin(v * Math.PI * 24);
        hVal = clamp01(hVal * 0.85 - (trackL + trackR) * (0.25 + 0.15 * tread));
      }

      const idx = y * size + x;
      height[idx] = hVal;

      const dOff = idx * 4;
      const baseC = customRgb || (overrideRgb
        ? [overrideRgb[0] * (0.68 + hVal * 0.44), overrideRgb[1] * (0.68 + hVal * 0.44), overrideRgb[2] * (0.68 + hVal * 0.44)]
        : [
            pal.lo[0] + (pal.hi[0] - pal.lo[0]) * hVal,
            pal.lo[1] + (pal.hi[1] - pal.lo[1]) * hVal,
            pal.lo[2] + (pal.hi[2] - pal.lo[2]) * hVal,
          ]);
      dImg.data[dOff] = clamp01(baseC[0] / 255) * 255;
      dImg.data[dOff + 1] = clamp01(baseC[1] / 255) * 255;
      dImg.data[dOff + 2] = clamp01(baseC[2] / 255) * 255;
      dImg.data[dOff + 3] = 255;

      const rByte = Math.round(clamp01(pal.rHi - (pal.rHi - pal.rLo) * hVal) * 255);
      roughData[dOff] = roughData[dOff + 1] = roughData[dOff + 2] = rByte;
      roughData[dOff + 3] = 255;

      const aoByte = Math.round(clamp01(0.48 + 0.52 * hVal) * 255);
      aoData[dOff] = aoData[dOff + 1] = aoData[dOff + 2] = aoByte;
      aoData[dOff + 3] = 255;
    }
  }
  dCtx.putImageData(dImg, 0, 0);

  // Tangent-space Normal Map from finite differences
  const normData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size, yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size, xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      let nx = -dx, ny = -dy, nz = 1.0;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const o = (y * size + x) * 4;
      normData[o] = Math.round((nx * 0.5 + 0.5) * 255);
      normData[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normData[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normData[o + 3] = 255;
    }
  }

  const wrap = (tex, srgb = false) => {
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };

  const map = wrap(new THREE.CanvasTexture(diffCanvas), true);
  const normalMap = wrap(new THREE.DataTexture(normData, size, size, THREE.RGBAFormat));
  const roughnessMap = wrap(new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat));
  const aoMap = wrap(new THREE.DataTexture(aoData, size, size, THREE.RGBAFormat));

  const out = { map, normalMap, roughnessMap, aoMap };
  _TEX_CACHE.set(key, out);
  return out;
}

/**
 * Create a rich procedural studio/sky PMREM Environment Map so reflective, dark metal & SSS surfaces
 * catch dramatic key/rim softbox highlights with balanced front fill (cached per renderer).
 */
export function createHDRIEnv(renderer, mood = 'tonyLab') {
  let byMood = _ENV_CACHE.get(renderer);
  if (!byMood) {
    byMood = new Map();
    _ENV_CACHE.set(renderer, byMood);
  }
  if (byMood.has(mood)) return byMood.get(mood);

  const envScene = new THREE.Scene();

  const specs = {
    tonyLab: {
      sky: '#091524', hor: '#132B45', gnd: '#08101C',
      keyCol: '#FFE0B4', keyI: 6.2,
      rimCol: '#4FD1E8', rimI: 5.8,
      fillCol: '#8EC4F5', fillI: 2.0,
      kickerCol: '#FFD43B', kickerI: 2.6,
    },
    physics: {
      sky: '#0E1928', hor: '#1F3044', gnd: '#10161E',
      keyCol: '#FFEDD0', keyI: 6.0,
      rimCol: '#4FD1E8', rimI: 4.8,
      fillCol: '#9EC2EC', fillI: 1.8,
      kickerCol: '#FFB84D', kickerI: 3.4,
    },
    studio: {
      sky: '#CFE2F8', hor: '#FFE7C8', gnd: '#3E3836',
      keyCol: '#FFF3DC', keyI: 7.5,
      rimCol: '#6FC8FF', rimI: 5.0,
      fillCol: '#DDEEFF', fillI: 3.4,
      kickerCol: '#FFE0B0', kickerI: 2.2,
    },
    golden: {
      sky: '#4B78B4', hor: '#FFB86B', gnd: '#332C34',
      keyCol: '#FFCF88', keyI: 8.8,
      rimCol: '#9CC8FF', rimI: 4.5,
      fillCol: '#FFE8CE', fillI: 3.0,
      kickerCol: '#FFAE52', kickerI: 2.6,
    },
    night: {
      sky: '#0B1830', hor: '#1E3A64', gnd: '#0D1422',
      keyCol: '#70E4FF', keyI: 6.5,
      rimCol: '#FF5E78', rimI: 4.4,
      fillCol: '#8FB8E8', fillI: 2.8,
      kickerCol: '#FFD466', kickerI: 2.0,
    },
    lab: {
      sky: '#0F2A45', hor: '#245276', gnd: '#0C1728',
      keyCol: '#DCF6FF', keyI: 8.4,
      rimCol: '#4FD1E8', rimI: 6.2,
      fillCol: '#BBE4FF', fillI: 3.4,
      kickerCol: '#68F5E0', kickerI: 2.6,
    },
    space: {
      sky: '#060C1E', hor: '#162C54', gnd: '#091020',
      keyCol: '#FFF8E8', keyI: 9.2,
      rimCol: '#6FE2FF', rimI: 5.4,
      fillCol: '#8BB8F0', fillI: 2.8,
      kickerCol: '#FF9E42', kickerI: 3.0,
    },
    ocean: {
      sky: '#0D3E5E', hor: '#1F7A9E', gnd: '#081D2E',
      keyCol: '#A6F4FF', keyI: 7.4,
      rimCol: '#45F0DF', rimI: 5.0,
      fillCol: '#70C8E8', fillI: 3.2,
      kickerCol: '#FF8A54', kickerI: 1.6,
    },
  }[mood] || {
    sky: '#0E2038', hor: '#1D3E5E', gnd: '#101B2C',
    keyCol: '#FFE4BE', keyI: 8.2,
    rimCol: '#4FD1E8', rimI: 6.4,
    fillCol: '#B8DCFF', fillI: 3.4,
    kickerCol: '#FFD43B', kickerI: 3.2,
  };

  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 512; skyCanvas.height = 256;
  const g = skyCanvas.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, specs.sky);
  grad.addColorStop(0.50, specs.hor);
  grad.addColorStop(0.56, specs.gnd);
  grad.addColorStop(1, specs.gnd);
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 256);

  const domeTex = new THREE.CanvasTexture(skyCanvas);
  domeTex.colorSpace = THREE.SRGBColorSpace;
  envScene.add(new THREE.Mesh(
    new THREE.SphereGeometry(20, 32, 16),
    new THREE.MeshBasicMaterial({ map: domeTex, side: THREE.BackSide }),
  ));

  // Multi-panel studio softboxes & fill bounce panels so shadows keep rich specular separation
  const panel = (col, inten, pos, size) => {
    const c = new THREE.Color(col).multiplyScalar(inten);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(size[0], size[1]),
      new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }),
    );
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    envScene.add(m);
  };
  panel(specs.keyCol, specs.keyI, [6, 5, 5], [5.5, 4.5]);        // Warm key softbox
  panel(specs.rimCol, specs.rimI, [-6, 3.2, -5], [6.5, 3.2]);     // Cyan rim strip
  panel(specs.fillCol, specs.fillI, [-6.5, 2.2, 6], [6.5, 4.5]);  // Cool front fill (anti-crush)
  panel(specs.kickerCol, specs.kickerI, [5.5, 2.8, -5.5], [4, 2]); // Warm edge kicker strip
  panel('#FFFFFF', 2.8, [0, 8.5, 0], [9, 6]);                     // Overhead softbox diffuser
  panel('#2B3F5A', 1.2, [0, -6.5, 2.5], [10, 10]);                // Subtle lower chin bounce

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envMap = pmrem.fromScene(envScene, 0.035).texture;
  pmrem.dispose();
  domeTex.dispose();
  byMood.set(mood, envMap);
  return envMap;
}

/**
 * Physical PBR surface material with procedural albedo/normal/roughness/AO maps.
 */
export function pbrMaterial(preset = 'rock', {
  color = '#FFFFFF',
  roughness = 0.65,
  metalness = 0.0,
  repeat = [2, 2],
  clearcoat = 0.0,
  bump = 1.6,
  normalScale = 0.85,
  emissive = null,
  emissiveIntensity = 0.0,
  envMapIntensity = 1.0,
} = {}) {
  const key = `pbr:${preset}:${color}:${roughness}:${metalness}:${repeat.join('x')}:${clearcoat}:${bump}:${normalScale}:${emissive || ''}:${emissiveIntensity}:${envMapIntensity}`;
  if (_MAT_CACHE.has(key)) return _MAT_CACHE.get(key);
  const maps = proceduralMaps(preset, { repeat, strength: bump, baseHex: color });
  const mat = new THREE.MeshPhysicalMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: maps.roughnessMap,
    roughness,
    metalness,
    aoMap: maps.aoMap,
    aoMapIntensity: 0.55,
    clearcoat,
    clearcoatRoughness: 0.22,
    envMapIntensity,
  });
  if (emissive && emissiveIntensity > 0) {
    mat.emissive = new THREE.Color(emissive);
    mat.emissiveIntensity = emissiveIntensity;
  }
  _MAT_CACHE.set(key, mat);
  return mat;
}

/**
 * Subsurface-scattering / translucent glossy resin, glass, or tissue material.
 */
export function sssMaterial(color = '#E8E4CE', {
  sheenColor = '#9FF2FF',
  emissive = null,
  emissiveIntensity = 0.22,
  roughness = 0.24,
  clearcoat = 0.88,
  opacity = 0.92,
  transmission = 0.48,
  thickness = 0.65,
  ior = 1.42,
  preset = 'resin',
  envMapIntensity = 1.15,
} = {}) {
  const maps = proceduralMaps(preset, { repeat: [2, 2], strength: 1.1 });
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness,
    clearcoat,
    clearcoatRoughness: 0.16,
    sheen: 0.72,
    sheenRoughness: 0.42,
    sheenColor: new THREE.Color(sheenColor),
    emissive: new THREE.Color(emissive || color),
    emissiveIntensity,
    transmission,
    thickness,
    ior,
    envMapIntensity,
    transparent: opacity < 1.0 || transmission > 0.0,
    opacity,
  });
  if (transmission > 0.0) {
    mat.attenuationColor = new THREE.Color(color);
    mat.attenuationDistance = Math.max(0.2, thickness * 1.4);
  }
  return mat;
}

const _IMG_TEX_CACHE = new Map();
/**
 * Load a local PNG/JPG prop or Kaggle PBR plate asynchronously into a Three.js sRGB Texture.
 */
export async function loadSpriteTextures(urls = {}) {
  const entries = Object.entries(urls || {});
  const loader = new THREE.TextureLoader();
  const out = {};
  await Promise.all(entries.map(([key, url]) => new Promise((res) => {
    if (_IMG_TEX_CACHE.has(key)) { out[key] = _IMG_TEX_CACHE.get(key); return res(); }
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        _IMG_TEX_CACHE.set(key, tex);
        out[key] = tex;
        res();
      },
      undefined,
      () => res(),
    );
  })));
  return out;
}
