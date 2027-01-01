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
 * Presets: 'wood' | 'tarmac' | 'snow' | 'rock' | 'metal' | 'skin' | 'skinMicro' | 'organic' | 'grid' | 'ice'
 *          | 'resin' | 'labFloor' | 'brushedDark' | 'hazard' | 'volcanic' | 'caustic' | 'earth' | 'glass'
 *          | 'fabric' | 'twill' | 'carbon'
 */
export function proceduralMaps(preset = 'rock', { size = 256, repeat = [2, 2], strength = 2.6, baseHex = null } = {}) {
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
    wood:        { lo: [120, 74, 42],   hi: [186, 134, 86],  rLo: 0.48, rHi: 0.78 },
    tarmac:      { lo: [28, 32, 39],    hi: [62, 68, 78],    rLo: 0.42, rHi: 0.90 },
    snow:        { lo: [204, 218, 234], hi: [236, 240, 244], rLo: 0.46, rHi: 0.78 },
    rock:        { lo: [66, 72, 82],    hi: [130, 136, 148], rLo: 0.62, rHi: 0.95 },
    volcanic:    { lo: [18, 28, 38],    hi: [52, 68, 84],    rLo: 0.54, rHi: 0.94 },
    metal:       { lo: [110, 122, 138], hi: [178, 192, 208], rLo: 0.28, rHi: 0.54 },
    brushedDark: { lo: [16, 24, 36],    hi: [42, 58, 80],    rLo: 0.30, rHi: 0.56 },
    labFloor:    { lo: [12, 20, 32],    hi: [32, 48, 70],    rLo: 0.36, rHi: 0.62 },
    hazard:      { lo: [26, 30, 36],    hi: [228, 174, 34],  rLo: 0.48, rHi: 0.78 },
    skin:        { lo: [206, 148, 114], hi: [228, 172, 138], rLo: 0.60, rHi: 0.78 },
    skinMicro:   { lo: [204, 146, 112], hi: [228, 170, 136], rLo: 0.62, rHi: 0.80 },
    fabric:      { lo: [34, 45, 60],    hi: [58, 74, 96],    rLo: 0.78, rHi: 0.94 },
    twill:       { lo: [24, 32, 44],    hi: [46, 58, 78],    rLo: 0.74, rHi: 0.92 },
    carbon:      { lo: [14, 18, 24],    hi: [42, 52, 66],    rLo: 0.34, rHi: 0.58 },
    organic:     { lo: [122, 22, 36],   hi: [198, 52, 70],   rLo: 0.28, rHi: 0.56 },
    grid:        { lo: [10, 22, 38],    hi: [36, 74, 108],   rLo: 0.32, rHi: 0.68 },
    ice:         { lo: [126, 186, 222], hi: [212, 236, 248], rLo: 0.18, rHi: 0.44 },
    resin:       { lo: [168, 166, 146], hi: [218, 214, 194], rLo: 0.34, rHi: 0.62 },
    caustic:     { lo: [10, 52, 78],    hi: [124, 212, 228], rLo: 0.34, rHi: 0.76 },
    earth:       { lo: [12, 48, 128],   hi: [42, 138, 86],   rLo: 0.34, rHi: 0.76 },
    glass:       { lo: [168, 208, 228], hi: [204, 230, 242], rLo: 0.12, rHi: 0.28 },
  }[preset] || { lo: [90, 96, 108], hi: [165, 172, 184], rLo: 0.52, rHi: 0.86 };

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
        const brushed = fbm2(u * 4, v * 48, 3, 16);
        const fine = fbm2(u * 2, v * 64, 2, 32);
        const micro = (hash2(x * 0.5, y) - 0.5) * 0.10;
        const seam = (Math.min((u * 2) % 1, 1 - ((u * 2) % 1)) < 0.012 || Math.min((v * 2) % 1, 1 - ((v * 2) % 1)) < 0.012) ? -0.22 : 0;
        hVal = clamp01(brushed * 0.56 + fine * 0.24 + hVal * 0.20 + micro + seam);
      } else if (preset === 'labFloor') {
        const tx = Math.min((u * 4) % 1, 1 - ((u * 4) % 1));
        const ty = Math.min((v * 4) % 1, 1 - ((v * 4) % 1));
        const seam = (tx < 0.022 || ty < 0.022) ? 1 : 0;
        const bevel = (!seam && (tx < 0.048 || ty < 0.048)) ? -0.14 : 0;
        const tileId = hash2(Math.floor(u * 4), Math.floor(v * 4));
        const brushed = fbm2(u * 6 + tileId * 0.7, v * 48, 3, 16);
        const micro = (hash2(x, y) - 0.5) * 0.08;
        hVal = seam ? 0.02 : clamp01(0.32 + brushed * 0.54 + (tileId - 0.5) * 0.16 + bevel + micro);
      } else if (preset === 'fabric') {
        // High-frequency seamless jersey knit interlock weave for Marvel-detailed shirts & fabric surfaces
        const warp = Math.sin(u * Math.PI * 128) * 0.5 + 0.5;
        const rowShift = ((Math.floor(u * 64) & 1) * 0.5) / 64;
        const weft = Math.sin((v + rowShift) * Math.PI * 128) * 0.5 + 0.5;
        const weave = warp * 0.45 + weft * 0.45 + warp * weft * 0.10;
        const slub = fbm2(u * 8, v * 32, 3, 16);
        const micro = (hash2(x, y) - 0.5) * 0.12;
        hVal = clamp01(weave * 0.58 + slub * 0.26 + hVal * 0.16 + micro);
      } else if (preset === 'twill') {
        // Crisp 2x2 diagonal twill weave for tailored trousers and tactical gear
        const diag = Math.sin(((u * 64 + v * 64) % 1) * Math.PI * 2) * 0.5 + 0.5;
        const cross = Math.sin(((u * 64 - v * 64) % 1 + 1) * Math.PI * 2) * 0.25 + 0.25;
        const fold = fbm2(u * 10, v * 16, 3, 12);
        const micro = (hash2(x, y) - 0.5) * 0.08;
        hVal = clamp01(diag * 0.46 + cross * 0.24 + fold * 0.30 + micro);
      } else if (preset === 'carbon') {
        // Crisp woven carbon-fiber pattern for precision lab instruments and CT gantry housing
        const cx = Math.floor(u * 16);
        const cy = Math.floor(v * 16);
        const parity = (cx + cy) & 1;
        const strand = parity
          ? Math.sin(((u * 16) % 1) * Math.PI)
          : Math.sin(((v * 16) % 1) * Math.PI);
        const weaveShade = parity ? 0.85 : 0.55;
        const micro = (hash2(x, y) - 0.5) * 0.06;
        hVal = clamp01(strand * weaveShade * 0.82 + 0.12 + micro);
      } else if (preset === 'skinMicro' || preset === 'skin') {
        // Subtle dermatological pore/grain micro-relief for close-up character sculpting
        const pore = fbm2(u * 32, v * 32, 3, 32);
        const fine = (hash2(x, y) - 0.5) * 0.14;
        const soft = fbm2(u * 8, v * 8, 3, 8);
        hVal = clamp01(soft * 0.46 + pore * 0.40 + 0.08 + fine);
      } else if (preset === 'organic') {
        // Crisp capillary/myofibril veining + cellular micro-texture for anatomical organs
        const ridge1 = 1 - Math.abs(fbm2(u * 10, v * 10, 4, 10) * 2 - 1);
        const ridge2 = 1 - Math.abs(fbm2(u * 16 + 1.25, v * 16 + 0.75, 3, 16) * 2 - 1);
        const vein = Math.pow(ridge1, 3.0) * 0.55 + Math.pow(ridge2, 2.4) * 0.25;
        const cell = fbm2(u * 16, v * 16, 3, 16);
        const fine = (hash2(x, y) - 0.5) * 0.08;
        hVal = clamp01(cell * 0.44 + (1.0 - vein) * 0.42 + 0.10 + fine);
      } else if (preset === 'resin') {
        const grain = fbm2(u * 16, v * 16, 3, 16);
        const micro = (hash2(x, y) - 0.5) * 0.08;
        hVal = clamp01(hVal * 0.52 + grain * 0.40 + 0.08 + micro);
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

      const aoByte = Math.round(clamp01(0.32 + 0.68 * hVal) * 255);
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
      sky: '#0E2036', hor: '#1C3E62', gnd: '#0C1726',
      keyCol: '#FFE0BC', keyI: 2.95,
      rimCol: '#69C6DD', rimI: 1.30,
      fillCol: '#8FB9E2', fillI: 1.50,
      kickerCol: '#E5C25A', kickerI: 0.92,
    },
    physics: {
      sky: '#142438', hor: '#263C54', gnd: '#141D28',
      keyCol: '#FFEAD0', keyI: 2.90,
      rimCol: '#69C6DD', rimI: 1.20,
      fillCol: '#9CBCE2', fillI: 1.45,
      kickerCol: '#E6AE5E', kickerI: 1.00,
    },
    studio: {
      sky: '#B8CDE4', hor: '#E8D5BC', gnd: '#3E3836',
      keyCol: '#F8ECDA', keyI: 3.10,
      rimCol: '#8BC2E6', rimI: 1.25,
      fillCol: '#CADAEA', fillI: 1.65,
      kickerCol: '#EDD3AE', kickerI: 0.90,
    },
    golden: {
      sky: '#4B78B4', hor: '#E8A96A', gnd: '#332C34',
      keyCol: '#F2C78B', keyI: 3.20,
      rimCol: '#9ABEE6', rimI: 1.20,
      fillCol: '#EED9C2', fillI: 1.50,
      kickerCol: '#E5A45C', kickerI: 0.95,
    },
    night: {
      sky: '#0B1830', hor: '#1E3A64', gnd: '#0D1422',
      keyCol: '#7ACDE0', keyI: 2.80,
      rimCol: '#DE6E82', rimI: 1.15,
      fillCol: '#8EB2DC', fillI: 1.35,
      kickerCol: '#E6C26A', kickerI: 0.85,
    },
    lab: {
      sky: '#0F2A45', hor: '#245276', gnd: '#0C1728',
      keyCol: '#CBE5F0', keyI: 3.00,
      rimCol: '#6AC4D8', rimI: 1.35,
      fillCol: '#A8CDE6', fillI: 1.55,
      kickerCol: '#78D6C8', kickerI: 0.90,
    },
    space: {
      sky: '#060C1E', hor: '#162C54', gnd: '#091020',
      keyCol: '#F2EBD8', keyI: 3.15,
      rimCol: '#7ECBE0', rimI: 1.25,
      fillCol: '#87AEDB', fillI: 1.38,
      kickerCol: '#E09A56', kickerI: 0.95,
    },
    ocean: {
      sky: '#0D3E5E', hor: '#1F7A9E', gnd: '#081D2E',
      keyCol: '#9CD8E4', keyI: 2.85,
      rimCol: '#62CCC2', rimI: 1.22,
      fillCol: '#74B8D4', fillI: 1.48,
      kickerCol: '#DE885F', kickerI: 0.85,
    },
  }[mood] || {
    sky: '#0E2038', hor: '#1D3E5E', gnd: '#101B2C',
    keyCol: '#F2DAB8', keyI: 2.95,
    rimCol: '#69C6DD', rimI: 1.25,
    fillCol: '#A6C6E6', fillI: 1.50,
    kickerCol: '#E5C25A', kickerI: 0.90,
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

  // Soft broad studio diffuser panels so skin, fabric & metal keep rich sculpting with ZERO blinding hotspots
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
  panel(specs.keyCol, specs.keyI, [6, 5, 5], [9.5, 7.5]);           // Broad warm key softbox
  panel(specs.rimCol, specs.rimI, [-6, 3.2, -5], [10.0, 5.5]);        // Controlled cyan rim diffuser
  panel(specs.fillCol, specs.fillI, [-6.5, 2.2, 6], [10.0, 7.5]);     // Broad cool front fill (anti-crush)
  panel(specs.kickerCol, specs.kickerI, [5.5, 2.8, -5.5], [7.0, 4.2]); // Soft warm edge kicker
  panel('#C8D6E6', 1.35, [0, 8.5, 0], [13.0, 10.0]);                  // Large diffused overhead softbox
  panel('#2C405A', 0.85, [0, -6.5, 2.5], [13.0, 13.0]);               // Broad lower chin bounce

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envMap = pmrem.fromScene(envScene, 0.06).texture;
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
  roughness = 0.72,
  metalness = 0.0,
  repeat = [2, 2],
  clearcoat = 0.0,
  bump = 1.9,
  normalScale = 0.95,
  emissive = null,
  emissiveIntensity = 0.0,
  envMapIntensity = 0.65,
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
    aoMapIntensity: 0.50,
    clearcoat,
    clearcoatRoughness: 0.34,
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
 * Subsurface-scattering / translucent glossy resin, glass, or tissue material (glare-controlled for rich detail).
 */
export function sssMaterial(color = '#E8E4CE', {
  sheenColor = '#9FF2FF',
  emissive = null,
  emissiveIntensity = 0.14,
  roughness = 0.36,
  clearcoat = 0.35,
  opacity = 0.92,
  transmission = 0.48,
  thickness = 0.65,
  ior = 1.42,
  preset = 'resin',
  envMapIntensity = 0.42,
} = {}) {
  const maps = proceduralMaps(preset, { repeat: [2, 2], strength: 1.4 });
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness,
    clearcoat,
    clearcoatRoughness: 0.32,
    sheen: 0.48,
    sheenRoughness: 0.52,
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

/**
 * Apply Spider-Verse / Marvel Rivals painterly stepped cel-shading + crisp dark comic-ink silhouette rims
 * onto standard/physical materials across 3D hero props and architectural set pieces without extra draw calls.
 */
export function stylizeComicGroup(grp, opts = {}) {
  if (!grp || typeof grp.traverse !== 'function') return grp;
  const o = opts || {};
  const shadowTint = o.shadowTint || '#6A7A9A';
  const warmRim = o.warmRim || '#FFE0B0';
  const coolRim = o.coolRim || '#6EB8EA';
  const inkCol = o.inkCol || '#181014';
  const rimStr = o.rimStr ?? 0.24;
  const inkStr = o.inkStr ?? 0.62;
  const blend = o.blend ?? 0.72;

  grp.traverse((obj) => {
    if (!obj || !obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m || m.userData?._comicStylized || m.transparent || m.isShaderMaterial || m.isPointsMaterial) continue;
      if ((m.emissiveIntensity ?? 0) > 0.42) continue;
      if (typeof m.onBeforeCompile === 'function' && m.customProgramCacheKey) continue;
      m.userData = { ...(m.userData || {}), _comicStylized: true };
      m.customProgramCacheKey = () => `comic-prop-v1:${shadowTint}:${inkCol}:${rimStr}:${inkStr}`;
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uCShadowTint = { value: new THREE.Color(shadowTint) };
        shader.uniforms.uCWarmRim = { value: new THREE.Color(warmRim) };
        shader.uniforms.uCCoolRim = { value: new THREE.Color(coolRim) };
        shader.uniforms.uCInkCol = { value: new THREE.Color(inkCol) };
        shader.uniforms.uCRimStr = { value: rimStr };
        shader.uniforms.uCInkStr = { value: inkStr };
        shader.uniforms.uCBlend = { value: blend };
        shader.fragmentShader =
          `uniform vec3 uCShadowTint, uCWarmRim, uCCoolRim, uCInkCol;\nuniform float uCRimStr, uCInkStr, uCBlend;\n` +
          shader.fragmentShader.replace(
            '#include <lights_fragment_end>',
            `#include <lights_fragment_end>
            {
              vec3 _ca = max(diffuseColor.rgb, vec3(0.004));
              float _caL = max(dot(_ca, vec3(0.299, 0.587, 0.114)), 0.012);
              float _cdL = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
              float _ciL = dot(reflectedLight.indirectDiffuse, vec3(0.299, 0.587, 0.114));
              float _cRatio = _cdL / _caL;
              float _b1 = smoothstep(0.18, 0.34, _cRatio);
              float _b2 = smoothstep(0.50, 0.72, _cRatio);
              vec3 _cPlane = mix(mix(_ca * uCShadowTint, _ca * 0.98, _b1), _ca * 1.14, _b2 * 0.82);
              float _cEnergy = clamp((_cdL + _ciL) / _caL * 0.92, 0.30, 1.06);
              reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, _cPlane * _cEnergy, uCBlend);
              reflectedLight.directSpecular *= 0.24;
              vec3 _cn = normalize(geometryNormal);
              vec3 _cv = normalize(geometryViewDir);
              float _cgraz = clamp(1.0 - max(dot(_cn, _cv), 0.0), 0.0, 1.0);
              float _cink = smoothstep(0.68, 0.88, _cgraz) * uCInkStr;
              float _crimF = smoothstep(0.28, 0.45, pow(_cgraz, 2.5));
              vec3 _crim = (smoothstep(0.08, 0.55, -_cn.x) * uCCoolRim + smoothstep(0.08, 0.55, _cn.x) * uCWarmRim) * _crimF * uCRimStr * (1.0 - _cink * 0.85);
              reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, uCInkCol * 0.42, _cink) + _crim * 0.75;
              reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, uCInkCol * 0.30, _cink);
            }`
          );
      };
      m.needsUpdate = true;
    }
  });
  return grp;
}
