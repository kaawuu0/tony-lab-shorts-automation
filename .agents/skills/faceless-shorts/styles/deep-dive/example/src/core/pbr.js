// Procedural PBR Materials & Studio HDRI Factory (zero external downloads — works 100% offline).
// Implements Ref 2 realism stack: procedural FBM noise, tangent normal maps, roughness contrast, crevice AO,
// subsurface scattering (SSS) materials, HDR studio environment reflections, and sprite/plate Texture loader.
import * as THREE from 'three';

const _TEX_CACHE = new Map();
const _ENV_CACHE = new Map();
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
    wood:    { lo: [120, 74, 42],  hi: [186, 134, 86], rLo: 0.38, rHi: 0.72 },
    tarmac:  { lo: [28, 32, 39],   hi: [62, 68, 78],   rLo: 0.25, rHi: 0.88 },
    snow:    { lo: [218, 232, 248], hi: [252, 254, 255], rLo: 0.28, rHi: 0.65 },
    rock:    { lo: [70, 76, 86],   hi: [134, 140, 152], rLo: 0.55, rHi: 0.94 },
    metal:   { lo: [120, 132, 148], hi: [195, 210, 226], rLo: 0.16, rHi: 0.44 },
    skin:    { lo: [214, 154, 122], hi: [236, 182, 150], rLo: 0.44, rHi: 0.64 },
    organic: { lo: [130, 22, 38],  hi: [204, 52, 72],  rLo: 0.14, rHi: 0.38 },
    grid:    { lo: [14, 24, 38],   hi: [28, 52, 78],   rLo: 0.18, rHi: 0.62 },
    ice:     { lo: [132, 198, 236], hi: [228, 248, 255], rLo: 0.08, rHi: 0.36 },
    resin:   { lo: [176, 174, 154], hi: [228, 224, 204], rLo: 0.22, rHi: 0.52 },
  }[preset] || { lo: [90, 96, 108], hi: [165, 172, 184], rLo: 0.4, rHi: 0.8 };

  let overrideRgb = null;
  if (baseHex) {
    const c = new THREE.Color(baseHex);
    overrideRgb = [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let hVal = fbm2(u * 8, v * 8, 4, 8);
      if (preset === 'wood') {
        const plank = Math.floor(v * 6);
        const plankEdge = Math.min((v * 6) % 1, 1 - ((v * 6) % 1));
        const streak = fbm2(u * 4 + plank * 0.37, v * 28, 3, 16);
        hVal = clamp01(streak * 0.82 + (plankEdge < 0.04 ? -0.38 : 0.12));
      } else if (preset === 'metal') {
        const brushed = fbm2(u * 3, v * 36, 3, 16);
        hVal = clamp01(brushed * 0.75 + hVal * 0.25);
      } else if (preset === 'tarmac') {
        const grit = hash2(x, y);
        const puddle = Math.max(0, fbm2(u * 4, v * 4, 3, 4) - 0.58) * 2.2;
        hVal = clamp01(hVal * 0.65 + grit * 0.22 - puddle * 0.4);
      } else if (preset === 'grid') {
        const gx = Math.min(u * 8 % 1, 1 - (u * 8 % 1));
        const gy = Math.min(v * 8 % 1, 1 - (v * 8 % 1));
        const line = (gx < 0.025 || gy < 0.025) ? 1 : 0;
        hVal = line ? 0.92 : hVal * 0.28;
      } else if (preset === 'snow') {
        const trackL = Math.exp(-Math.pow((u - 0.3) / 0.05, 2));
        const trackR = Math.exp(-Math.pow((u - 0.7) / 0.05, 2));
        const tread = 0.5 + 0.5 * Math.sin(v * Math.PI * 24);
        hVal = clamp01(hVal * 0.85 - (trackL + trackR) * (0.25 + 0.15 * tread));
      }

      const idx = y * size + x;
      height[idx] = hVal;

      const dOff = idx * 4;
      const baseC = overrideRgb
        ? [overrideRgb[0] * (0.72 + hVal * 0.38), overrideRgb[1] * (0.72 + hVal * 0.38), overrideRgb[2] * (0.72 + hVal * 0.38)]
        : [
            pal.lo[0] + (pal.hi[0] - pal.lo[0]) * hVal,
            pal.lo[1] + (pal.hi[1] - pal.lo[1]) * hVal,
            pal.lo[2] + (pal.hi[2] - pal.lo[2]) * hVal,
          ];
      dImg.data[dOff] = clamp01(baseC[0] / 255) * 255;
      dImg.data[dOff + 1] = clamp01(baseC[1] / 255) * 255;
      dImg.data[dOff + 2] = clamp01(baseC[2] / 255) * 255;
      dImg.data[dOff + 3] = 255;

      const rByte = Math.round(clamp01(pal.rHi - (pal.rHi - pal.rLo) * hVal) * 255);
      roughData[dOff] = roughData[dOff + 1] = roughData[dOff + 2] = rByte;
      roughData[dOff + 3] = 255;

      const aoByte = Math.round(clamp01(0.45 + 0.55 * hVal) * 255);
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
 * Create a rich procedural studio/sky PMREM Environment Map so reflective & SSS surfaces
 * catch dramatic key highlights instead of flat uniform RoomEnvironment grey.
 */
export function createHDRIEnv(renderer, mood = 'studio') {
  if (_ENV_CACHE.has(mood)) return _ENV_CACHE.get(mood);
  const envScene = new THREE.Scene();

  const specs = {
    studio:  { sky: '#CFE2F8', hor: '#FFE7C8', gnd: '#382B24', keyCol: '#FFF3DC', keyI: 7.5, rimCol: '#6FC8FF', rimI: 5.0 },
    golden:  { sky: '#4B78B4', hor: '#FFB86B', gnd: '#2C262E', keyCol: '#FFCF88', keyI: 9.0, rimCol: '#9CC8FF', rimI: 4.5 },
    night:   { sky: '#081426', hor: '#1A345A', gnd: '#05080F', keyCol: '#70E4FF', keyI: 6.0, rimCol: '#FF5E78', rimI: 4.0 },
    lab:     { sky: '#0E243B', hor: '#214A6E', gnd: '#08101C', keyCol: '#D6F4FF', keyI: 8.0, rimCol: '#4FD1E8', rimI: 5.5 },
    space:   { sky: '#04060E', hor: '#16284A', gnd: '#020307', keyCol: '#FFF8E8', keyI: 9.5, rimCol: '#6FE2FF', rimI: 4.5 },
    ocean:   { sky: '#092D46', hor: '#1D6B8E', gnd: '#04121F', keyCol: '#9EF2FF', keyI: 7.0, rimCol: '#5AE8D8', rimI: 4.2 },
  }[mood] || { sky: '#CFE2F8', hor: '#FFE7C8', gnd: '#382B24', keyCol: '#FFF3DC', keyI: 7.5, rimCol: '#6FC8FF', rimI: 5.0 };

  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 512; skyCanvas.height = 256;
  const g = skyCanvas.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, specs.sky);
  grad.addColorStop(0.52, specs.hor);
  grad.addColorStop(0.55, specs.gnd);
  grad.addColorStop(1, specs.gnd);
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 256);

  const domeTex = new THREE.CanvasTexture(skyCanvas);
  domeTex.colorSpace = THREE.SRGBColorSpace;
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(20, 32, 16),
    new THREE.MeshBasicMaterial({ map: domeTex, side: THREE.BackSide })
  );
  envScene.add(dome);

  // Studio softboxes & bright specular bounce panels
  const panel = (col, inten, pos, size, rot = [0, 0, 0]) => {
    const c = new THREE.Color(col).multiplyScalar(inten);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.lookAt(0, 0, 0);
    envScene.add(m);
  };
  panel(specs.keyCol, specs.keyI, [6, 5, 5], [5, 5]);
  panel(specs.rimCol, specs.rimI, [-6, 3, -5], [6, 4]);
  panel('#FFFFFF', 2.6, [0, 8, 0], [8, 8]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envMap = pmrem.fromScene(envScene, 0.03).texture;
  pmrem.dispose();
  _ENV_CACHE.set(mood, envMap);
  return envMap;
}

/**
 * Physical PBR surface material with optional noise/normal/roughness maps.
 */
export function pbrMaterial(preset = 'rock', { color = '#FFFFFF', roughness = 0.65, metalness = 0.0, repeat = [2, 2], clearcoat = 0.0, bump = 1.6 } = {}) {
  const key = `pbr:${preset}:${color}:${roughness}:${metalness}:${repeat.join('x')}:${clearcoat}:${bump}`;
  if (_MAT_CACHE.has(key)) return _MAT_CACHE.get(key);
  const maps = proceduralMaps(preset, { repeat, strength: bump, baseHex: color });
  const mat = new THREE.MeshPhysicalMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: maps.roughnessMap,
    roughness,
    metalness,
    aoMap: maps.aoMap,
    aoMapIntensity: 0.55,
    clearcoat,
    clearcoatRoughness: 0.22,
  });
  _MAT_CACHE.set(key, mat);
  return mat;
}

/**
 * Subsurface-scattering / translucent glossy resin/tissue/snow material (Ref 1 & Ref 2).
 */
export function sssMaterial(color = '#E8E4CE', { sheenColor = '#9FF2FF', emissive = null, emissiveIntensity = 0.22, roughness = 0.26, clearcoat = 0.85, opacity = 0.92, transmission = 0.45, thickness = 0.6, preset = 'resin' } = {}) {
  const maps = proceduralMaps(preset, { repeat: [2, 2], strength: 1.1 });
  return new THREE.MeshPhysicalMaterial({
    color,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness,
    clearcoat,
    clearcoatRoughness: 0.18,
    sheen: 0.7,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(sheenColor),
    emissive: new THREE.Color(emissive || color),
    emissiveIntensity,
    transmission,
    thickness,
    ior: 1.42,
    transparent: opacity < 1.0,
    opacity,
  });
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
