// Deep Dive V8 Studio Sets — Marvel What If...? / Clinical Studio Realism (@thetonylab).
// Calibrated low-glare studio lighting (zero shining spotlight cones or additive washout),
// tactile dark architectural detailing, precision lab glassware & instruments, razor-sharp
// medical X-ray contrast, and procedural anatomical CanvasTextures for every bone & organ.
import * as THREE from 'three';
import { rbox, ellipsoid, capsule, smin, smax, ssub, sphere, mesh, noise3 } from './sdf.js';
import { lightRig } from './engine.js';
import { proceduralMaps, pbrMaterial, stylizeComicGroup } from './pbr.js';
import * as FX from './fx3d.js';

const std = (color, rough = 0.72, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });

function canvasTex(w, h, draw, rep = [1, 1], wrap = true, linear = false) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (wrap) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...rep);
  }
  t.anisotropy = 8;
  return t;
}

const _texTripletCache = new Map();
function makeTexTriplet(key, w, h, drawColor, drawBump, drawRough, rep = [1, 1], wrap = true) {
  const fullKey = `${key}:${w}x${h}:${rep.join('x')}`;
  if (_texTripletCache.has(fullKey)) return _texTripletCache.get(fullKey);
  const map = canvasTex(w, h, drawColor, rep, wrap, false);
  const bumpMap = drawBump ? canvasTex(w, h, drawBump, rep, wrap, true) : null;
  const roughnessMap = drawRough ? canvasTex(w, h, drawRough, rep, wrap, true) : null;
  const res = { map, bumpMap, roughnessMap };
  _texTripletCache.set(fullKey, res);
  return res;
}

function detRand(seed) {
  const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return v - Math.floor(v);
}

const shadowed = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
function sdfMesh(f, b, step, mat) { return shadowed(new THREE.Mesh(mesh(f, b, step), mat)); }

// Generate clean bounding-box cylindrical/frontal UVs for SDF-sculpted geometries (zero stretched seams).
function assignBoxCylUV(geo, mode = 'front') {
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const size = new THREE.Vector3();
  bb.getSize(size);
  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  const cx = (bb.min.x + bb.max.x) * 0.5;
  const cz = (bb.min.z + bb.max.z) * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (mode === 'cyl') {
      const ang = Math.atan2(x - cx, z - cz);
      uvs[i * 2] = (ang / (Math.PI * 2)) + 0.5;
      uvs[i * 2 + 1] = (y - bb.min.y) / Math.max(1e-4, size.y);
    } else {
      uvs[i * 2] = (x - bb.min.x) / Math.max(1e-4, size.x);
      uvs[i * 2 + 1] = (y - bb.min.y) / Math.max(1e-4, size.y);
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

// ── Matte Architectural Drafting Grid (NormalBlending, zero additive glare) ──
function draftingGridOverlay({
  color = '#2C7288',
  accent = '#8E7330',
  size = 18,
  major = 1.0,
  minor = 0.25,
  radiusFade = 7.5,
  opacity = 0.28,
} = {}) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uAccent: { value: new THREE.Color(accent) },
      uMajor: { value: major },
      uMinor: { value: minor },
      uFade: { value: radiusFade },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor, uAccent;
      uniform float uMajor, uMinor, uFade, uOpacity, uTime;
      varying vec3 vWorld;
      float gridLine(vec2 p, float stepSz, float widthPx) {
        vec2 dist = abs(fract(p / stepSz - 0.5) - 0.5) * stepSz;
        float d = min(dist.x, dist.y);
        return 1.0 - smoothstep(0.0, widthPx, d);
      }
      void main() {
        float dist = length(vWorld.xz);
        float fade = 1.0 - smoothstep(uFade * 0.28, uFade, dist);
        float aa = 0.008 + dist * 0.0032;
        float gMin = gridLine(vWorld.xz, uMinor, aa * 0.65) * 0.24;
        float gMaj = gridLine(vWorld.xz, uMajor, aa * 1.05) * 0.72;
        float dr1 = (dist - 1.12) / 0.016;
        float dr2 = (dist - 2.38) / 0.018;
        float dr3 = (dist - 1.24) / 0.012;
        float ring = exp(-dr1 * dr1) * 0.56;
        float ring2 = exp(-dr2 * dr2) * 0.30;
        vec3 col = mix(uColor, uAccent, clamp(exp(-dr3 * dr3) * 0.62, 0.0, 1.0));
        float a = clamp((gMin + gMaj + ring + ring2) * fade * uOpacity, 0.0, 0.42);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.003;
  return { mesh: m, mat };
}

// ── Hexagonal Acoustic Dark Wall Panel Texture (albedo + bump + roughness) ──
function hexWallTextures(rep = [6, 3]) {
  return makeTexTriplet(
    'lab-hex-wall',
    512, 512,
    (g, w, h) => {
      g.fillStyle = '#18283C';
      g.fillRect(0, 0, w, h);
      const r = 38;
      const dx = r * 1.5;
      const dy = r * Math.sqrt(3);
      for (let row = -1; row <= Math.ceil(h / dy) + 1; row++) {
        for (let col = -1; col <= Math.ceil(w / dx) + 1; col++) {
          const cx = col * dx;
          const cy = row * dy + (col % 2 ? dy * 0.5 : 0);
          const shade = 28 + Math.floor(detRand(row * 31 + col * 17) * 14);
          g.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (Math.PI / 3) * k;
            const px = cx + (r - 3) * Math.cos(a);
            const py = cy + (r - 3) * Math.sin(a);
            if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
          }
          g.closePath();
          g.fillStyle = `rgb(${shade}, ${shade + 14}, ${shade + 32})`;
          g.fill();
          g.strokeStyle = '#0E1826';
          g.lineWidth = 3.2;
          g.stroke();
          // Fine recessed inner bevel line
          g.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (Math.PI / 3) * k;
            const px = cx + (r - 8) * Math.cos(a);
            const py = cy + (r - 8) * Math.sin(a);
            if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
          }
          g.closePath();
          g.strokeStyle = `rgba(88, 134, 174, 0.36)`;
          g.lineWidth = 1.0;
          g.stroke();
          // Subtle acoustic micro-perforation dot on center tiles
          if ((row + col) % 3 === 0) {
            g.fillStyle = 'rgba(10, 20, 34, 0.52)';
            for (let sy = -10; sy <= 10; sy += 10) {
              for (let sx = -10; sx <= 10; sx += 10) {
                g.fillRect(cx + sx - 1, cy + sy - 1, 2, 2);
              }
            }
          }
        }
      }
    },
    (g, w, h) => {
      g.fillStyle = '#303030';
      g.fillRect(0, 0, w, h);
      const r = 38;
      const dx = r * 1.5;
      const dy = r * Math.sqrt(3);
      for (let row = -1; row <= Math.ceil(h / dy) + 1; row++) {
        for (let col = -1; col <= Math.ceil(w / dx) + 1; col++) {
          const cx = col * dx;
          const cy = row * dy + (col % 2 ? dy * 0.5 : 0);
          const v = 165 + Math.floor(detRand(row * 31 + col * 17) * 55);
          g.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (Math.PI / 3) * k;
            const px = cx + (r - 4) * Math.cos(a);
            const py = cy + (r - 4) * Math.sin(a);
            if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
          }
          g.closePath();
          g.fillStyle = `rgb(${v},${v},${v})`;
          g.fill();
          g.strokeStyle = '#141414';
          g.lineWidth = 4;
          g.stroke();
        }
      }
    },
    (g, w, h) => {
      g.fillStyle = '#C8C8C8';
      g.fillRect(0, 0, w, h);
      const r = 38;
      const dx = r * 1.5;
      const dy = r * Math.sqrt(3);
      for (let row = -1; row <= Math.ceil(h / dy) + 1; row++) {
        for (let col = -1; col <= Math.ceil(w / dx) + 1; col++) {
          const cx = col * dx;
          const cy = row * dy + (col % 2 ? dy * 0.5 : 0);
          const v = 148 + Math.floor(detRand(row * 31 + col * 17) * 34);
          g.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (Math.PI / 3) * k;
            const px = cx + (r - 4) * Math.cos(a);
            const py = cy + (r - 4) * Math.sin(a);
            if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
          }
          g.closePath();
          g.fillStyle = `rgb(${v},${v},${v})`;
          g.fill();
          g.strokeStyle = '#EBEBEB';
          g.lineWidth = 4;
          g.stroke();
        }
      }
    },
    rep,
    true,
  );
}

// ── Precision Lab Graduation Markings Texture for Dark-Teal Borosilicate Glassware ──
function glasswareTickTex(maxMl = 500) {
  return canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    // Crisp matte white graduated scale along front quadrant
    const cx = w * 0.5;
    g.strokeStyle = 'rgba(210, 232, 240, 0.85)';
    g.fillStyle = 'rgba(210, 232, 240, 0.85)';
    g.font = 'bold 13px monospace';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    // Vertical reference bar
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(cx - 24, 34);
    g.lineTo(cx - 24, h - 30);
    g.stroke();
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const y = h - 30 - (i / steps) * (h - 68);
      const major = i % 2 === 0;
      g.lineWidth = major ? 2.0 : 1.2;
      g.beginPath();
      g.moveTo(cx - 24, y);
      g.lineTo(cx - (major ? 4 : 13), y);
      g.stroke();
      if (major && i > 0) {
        g.fillText(`${Math.round((i / steps) * maxMl)}`, cx + 2, y);
      }
    }
    g.font = 'bold 11px sans-serif';
    g.fillStyle = 'rgba(170, 212, 224, 0.78)';
    g.fillText('mL', cx - 20, 22);
    // Small rectangular white frosted label spot
    g.strokeStyle = 'rgba(195, 224, 235, 0.42)';
    g.lineWidth = 1.2;
    g.strokeRect(cx + 38, h * 0.42, 32, 42);
  }, [1, 1], false);
}

// ── Detailed Precision Dark-Lab Glassware (ZERO glowing whiteout or additive rings!) ──
function labBeaker({ liquidColor = '#287D96', radius = 0.068, height = 0.22, fill = 0.65, conical = false } = {}) {
  const g = new THREE.Group();
  const glassM = new THREE.MeshPhysicalMaterial({
    color: '#1A3E50',
    roughness: 0.24,
    metalness: 0.08,
    clearcoat: 0.36,
    clearcoatRoughness: 0.28,
    transparent: true,
    opacity: 0.40,
    envMapIntensity: 0.50,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const tickM = new THREE.MeshBasicMaterial({
    map: glasswareTickTex(conical ? 250 : 500),
    transparent: true,
    depthWrite: false,
    opacity: 0.88,
  });
  const darkCol = new THREE.Color(liquidColor).multiplyScalar(0.86);
  const liqM = new THREE.MeshStandardMaterial({
    color: darkCol,
    emissive: liquidColor,
    emissiveIntensity: 0.08,
    roughness: 0.34,
    metalness: 0.06,
    transparent: true,
    opacity: 0.88,
  });
  const coasterM = new THREE.MeshStandardMaterial({ color: '#1E2A3C', roughness: 0.78, metalness: 0.25 });

  if (conical) {
    const pts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(radius * 1.24, 0.0),
      new THREE.Vector2(radius * 1.27, 0.016),
      new THREE.Vector2(radius * 0.42, height * 0.68),
      new THREE.Vector2(radius * 0.42, height),
      new THREE.Vector2(radius * 0.50, height + 0.010),
    ];
    g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 32), glassM));
    const lpts = [
      new THREE.Vector2(0.0, 0.009),
      new THREE.Vector2(radius * 1.15, 0.009),
      new THREE.Vector2(radius * 1.17, 0.018),
      new THREE.Vector2(radius * (1.15 - 0.70 * fill), height * 0.68 * fill),
      new THREE.Vector2(0.0, height * 0.68 * fill),
    ];
    g.add(new THREE.Mesh(new THREE.LatheGeometry(lpts, 28), liqM));
    // Crisp rubber stopper at neck
    const stopper = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.42, radius * 0.34, 0.032, 20),
      new THREE.MeshStandardMaterial({ color: '#222832', roughness: 0.85, metalness: 0.05 }),
    );
    stopper.position.y = height + 0.014;
    g.add(stopper);
    // Volumetric ticks sleeve mapped onto cone mid-body
    const tickCone = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.56, radius * 1.20, height * 0.56, 32, 1, true),
      tickM,
    );
    tickCone.position.y = height * 0.31;
    tickCone.rotation.y = Math.PI;
    g.add(tickCone);
    // Dark matte silicone coaster pad
    const coaster = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.32, radius * 1.36, 0.012, 28), coasterM);
    coaster.position.y = 0.004;
    coaster.receiveShadow = true;
    g.add(coaster);
  } else {
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.98, height, 32, 1, true), glassM));
    const tickCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(radius + 0.0012, radius * 0.98 + 0.0012, height * 0.86, 32, 1, true),
      tickM,
    );
    tickCyl.rotation.y = Math.PI;
    g.add(tickCyl);
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(radius, 0.0048, 10, 32),
      new THREE.MeshStandardMaterial({ color: '#4E7D90', roughness: 0.32, metalness: 0.14 }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = height * 0.5;
    g.add(rim);
    const lH = height * fill;
    const liq = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.88, radius * 0.86, lH, 28), liqM);
    liq.position.y = -height * 0.5 + lH * 0.5 + 0.008;
    g.add(liq);
    const men = new THREE.Mesh(
      new THREE.CircleGeometry(radius * 0.88, 28),
      new THREE.MeshStandardMaterial({ color: liquidColor, emissive: liquidColor, emissiveIntensity: 0.07, roughness: 0.28 }),
    );
    men.rotation.x = -Math.PI / 2;
    men.position.y = -height * 0.5 + lH + 0.009;
    g.add(men);
    const coaster = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.16, radius * 1.22, 0.014, 28), coasterM);
    coaster.position.y = -height * 0.5 + 0.006;
    coaster.receiveShadow = true;
    g.add(coaster);
  }
  return g;
}

// ── Brushed Gunmetal Lab Microscope Instrument ──
function labMicroscope() {
  const g = new THREE.Group();
  // Pre-compensated sRGB hexes target crisp blue-slate gunmetal #2C405D / brushed steel #6E8298
  const bodyM = pbrMaterial('brushedDark', { color: '#7389A3', roughness: 0.42, metalness: 0.62, clearcoat: 0.14, envMapIntensity: 0.56 });
  const steelM = pbrMaterial('metal', { color: '#AFBDCB', roughness: 0.36, metalness: 0.76, envMapIntensity: 0.60 });
  const rubberM = new THREE.MeshStandardMaterial({ color: '#1E2632', roughness: 0.84, metalness: 0.05 });

  // Heavy beveled horseshoe base
  const base = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.032, 0.19), bodyM));
  base.position.set(0, 0.016, 0.01);
  g.add(base);
  // Subtle recessed LED illuminator disc (calm low intensity)
  const illum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.024, 0.006, 18),
    new THREE.MeshStandardMaterial({ color: '#2C7288', emissive: '#1D5E72', emissiveIntensity: 0.18, roughness: 0.35 }),
  );
  illum.position.set(0, 0.033, 0.04);
  g.add(illum);
  // Curved upright spine arm
  const arm = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.21, 0.044), bodyM));
  arm.position.set(0, 0.125, -0.055);
  arm.rotation.x = 0.18;
  g.add(arm);
  // Mechanical stage & slide clips
  const stage = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.012, 0.105), rubberM));
  stage.position.set(0, 0.095, 0.028);
  g.add(stage);
  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.003, 0.026), new THREE.MeshStandardMaterial({ color: '#396E82', roughness: 0.28, transparent: true, opacity: 0.72 }));
  slide.position.set(0, 0.103, 0.03);
  g.add(slide);
  // Coarse & fine focus micrometer knobs
  for (const sx of [-1, 1]) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.014, 18), steelM);
    knob.rotation.z = Math.PI / 2;
    knob.position.set(sx * 0.028, 0.088, -0.048);
    g.add(knob);
    const fine = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.018, 16), rubberM);
    fine.rotation.z = Math.PI / 2;
    fine.position.set(sx * 0.034, 0.088, -0.048);
    g.add(fine);
  }
  // Head turret + 3 objective barrels
  const head = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.045, 20), bodyM));
  head.position.set(0, 0.215, 0.015);
  g.add(head);
  const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.026, 0.014, 20), steelM);
  turret.position.set(0, 0.184, 0.025);
  g.add(turret);
  [[-0.012, 0.036, 0.036], [0.012, 0.036, 0.026], [0, 0.014, 0.044]].forEach(([ox, oz, len]) => {
    const obj = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.0045, len, 12), steelM);
    obj.position.set(ox, 0.184 - len * 0.5, oz);
    g.add(obj);
  });
  // Angled binocular eyepieces
  for (const sx of [-0.016, 0.016]) {
    const ep = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.082, 14), rubberM);
    ep.position.set(sx, 0.254, 0.042);
    ep.rotation.x = 0.62;
    g.add(ep);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.008, 14), steelM);
    ring.position.set(sx, 0.278, 0.060);
    ring.rotation.x = 0.62;
    g.add(ring);
  }
  return g;
}

// ── Benchtop Gunmetal Centrifuge & Sample Vial Rack ──
function labCentrifuge() {
  const g = new THREE.Group();
  // Pre-compensated sRGB hexes target crisp slate #263850 / trim #5E748C
  const bodyM = pbrMaterial('brushedDark', { color: '#6C8198', roughness: 0.44, metalness: 0.60, clearcoat: 0.12, envMapIntensity: 0.55 });
  const trimM = pbrMaterial('metal', { color: '#A3B4C4', roughness: 0.38, metalness: 0.74, envMapIntensity: 0.58 });
  const chassis = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.11, 0.20), bodyM));
  chassis.position.y = 0.055;
  g.add(chassis);
  const lid = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.088, 0.022, 24), trimM));
  lid.position.set(0, 0.118, -0.012);
  g.add(lid);
  const dialFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.11, 0.036),
    new THREE.MeshBasicMaterial({
      map: canvasTex(128, 48, (c, w, h) => {
        c.fillStyle = '#0A1520';
        c.fillRect(0, 0, w, h);
        c.strokeStyle = '#2B7286';
        c.lineWidth = 2;
        c.strokeRect(2, 2, w - 4, h - 4);
        c.fillStyle = '#73BDCF';
        c.font = 'bold 18px monospace';
        c.fillText('14,200', 10, 26);
        c.fillStyle = '#B89B48';
        c.font = 'bold 10px sans-serif';
        c.fillText('RPM', 88, 25);
        c.fillStyle = '#2F6E5E';
        c.fillRect(10, 34, 82, 5);
      }, [1, 1], false),
    }),
  );
  dialFace.position.set(0, 0.068, 0.102);
  g.add(dialFace);
  // Front tactile rotary dial knobs
  for (const kx of [-0.055, 0.055]) {
    const k = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.012, 16), trimM);
    k.rotation.x = Math.PI / 2;
    k.position.set(kx, 0.028, 0.104);
    g.add(k);
  }
  return g;
}

function testTubeRack() {
  const g = new THREE.Group();
  // Pre-compensated sRGB hex targets crisp slate metal #54687E
  const frameM = pbrMaterial('metal', { color: '#9BABBB', roughness: 0.44, metalness: 0.68, envMapIntensity: 0.52 });
  const bot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.010, 0.052), frameM);
  bot.position.y = 0.005;
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.008, 0.052), frameM);
  top.position.y = 0.072;
  g.add(bot, top);
  for (const sx of [-0.082, 0.082]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.072, 0.044), frameM);
    post.position.set(sx, 0.036, 0);
    g.add(post);
  }
  const cols = ['#2B7E96', '#9E7F2C', '#297C68', '#3B6496', '#8E3E4C'];
  cols.forEach((c, i) => {
    const tx = -0.058 + i * 0.029;
    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0095, 0.0095, 0.118, 16),
      new THREE.MeshPhysicalMaterial({ color: '#1F4454', roughness: 0.28, transparent: true, opacity: 0.48, depthWrite: false }),
    );
    tube.position.set(tx, 0.068, 0);
    const liq = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0076, 0.0076, 0.046 + (i % 3) * 0.014, 14),
      new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.06, roughness: 0.38 }),
    );
    liq.position.set(tx, 0.034 + (i % 3) * 0.007, 0);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0105, 0.0095, 0.016, 14),
      new THREE.MeshStandardMaterial({ color: '#1B222C', roughness: 0.85 }),
    );
    cap.position.set(tx, 0.128, 0);
    g.add(tube, liq, cap);
  });
  return g;
}

// ── Pedestal Inlay Radial Dial Texture ──
function pedestalTopTex() {
  return canvasTex(512, 512, (g, w, h) => {
    const cx = w * 0.5, cy = h * 0.5;
    const gr = g.createRadialGradient(cx, cy, 20, cx, cy, 256);
    gr.addColorStop(0.0, '#2A3E56');
    gr.addColorStop(0.72, '#203044');
    gr.addColorStop(1.0, '#172334');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(98, 168, 194, 0.36)';
    g.lineWidth = 2;
    [130, 195, 232].forEach((r) => {
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.stroke();
    });
    // Fine degree calibration ticks
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const maj = i % 6 === 0;
      const r0 = maj ? 210 : 220;
      const r1 = 230;
      g.strokeStyle = maj ? 'rgba(128, 178, 194, 0.42)' : 'rgba(72, 128, 148, 0.22)';
      g.lineWidth = maj ? 2.2 : 1.1;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      g.stroke();
    }
    // 6 recessed hex fastener circles
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.26;
      const bx = cx + Math.cos(a) * 165;
      const by = cy + Math.sin(a) * 165;
      g.fillStyle = '#0A1018';
      g.beginPath();
      g.arc(bx, by, 7, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#384A5E';
      g.lineWidth = 1.6;
      g.stroke();
    }
  }, [1, 1], false);
}

// ═════════════════════════ TONY LAB (Marvel What If...? Dark Precision Science Studio) ═════════════════════════
export function tonyLab(E, opts = {}) {
  const o = opts || {};
  const bgTop = o.bgTop || '#0B1626';
  const bgMid = o.bgMid || '#13263E';
  const bgBot = o.bgBot || '#1B3554';
  const accentCol = o.accentCol || '#2B7D92';
  const secondCol = o.secondCol || '#A8883C';
  const floorPreset = o.floorPreset || 'labFloor';
  const floorCol = o.floorCol || '#697F96';
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood(o.envMood || 'tonyLab') : E.envMap;
  scene.environmentIntensity = 0.56;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, bgTop);
    gr.addColorStop(0.45, bgMid);
    gr.addColorStop(0.76, bgBot);
    gr.addColorStop(1.0, bgTop);
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2(bgMid, 0.026);

  // Matte brushed architectural floor + crisp drafted grid lines (zero neon glare)
  const floor = FX.texturedFloor({
    preset: floorPreset,
    color: floorCol,
    size: 22,
    repeat: [6, 6],
    roughness: 0.54,
    metalness: 0.28,
    clearcoat: 0.14,
  });
  floor.material.envMapIntensity = 0.58;
  scene.add(floor);
  const grid = draftingGridOverlay({ color: accentCol, accent: secondCol, size: 18, major: 1.0, minor: 0.25, radiusFade: 8.2, opacity: 0.30 });
  scene.add(grid.mesh);

  // Precision machined gunmetal hero pedestal deck (top surface flush around y = 0.004)
  // Pre-compensated sRGB hex targets crisp blue-slate pedestal #283C56
  const pedestal = new THREE.Group();
  const padMat = pbrMaterial('brushedDark', { color: '#6E859D', roughness: 0.46, metalness: 0.56, clearcoat: 0.14, envMapIntensity: 0.56 });
  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(0.92, 1.02, 0.036, 64),
    [padMat, new THREE.MeshStandardMaterial({ map: pedestalTopTex(), roughness: 0.52, metalness: 0.36 }), padMat],
  );
  pad.position.y = -0.015;
  pad.receiveShadow = true;
  pedestal.add(pad);
  const padAccentMat = new THREE.MeshStandardMaterial({
    color: '#2B7D92',
    emissive: '#1D5E70',
    emissiveIntensity: 0.18,
    roughness: 0.42,
    metalness: 0.48,
  });
  const padRim = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.0085, 10, 72), padAccentMat);
  padRim.rotation.x = Math.PI / 2;
  padRim.position.y = 0.005;
  pedestal.add(padRim);
  const padSubRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.70, 0.0045, 8, 64),
    new THREE.MeshStandardMaterial({ color: '#8A7032', emissive: '#6B5522', emissiveIntensity: 0.12, roughness: 0.46, metalness: 0.52 }),
  );
  padSubRing.rotation.x = Math.PI / 2;
  padSubRing.position.y = 0.005;
  pedestal.add(padSubRing);
  scene.add(pedestal);

  // Curved well-lit hex-acoustic architectural backdrop wall + recessed chamfered structural ribs
  // Pre-compensated sRGB hex targets crisp slate structural ribs #3B526E
  const hexTex = hexWallTextures([7, 3]);
  const trimMat = pbrMaterial('metal', { color: '#849AAF', roughness: 0.44, metalness: 0.68, clearcoat: 0.12, envMapIntensity: 0.60 });
  const backArc = new THREE.Mesh(
    new THREE.CylinderGeometry(4.2, 4.2, 4.8, 56, 1, true, Math.PI * 0.62, Math.PI * 0.76),
    new THREE.MeshStandardMaterial({
      map: hexTex.map,
      bumpMap: hexTex.bumpMap,
      bumpScale: 0.018,
      roughnessMap: hexTex.roughnessMap,
      roughness: 0.78,
      metalness: 0.24,
      side: THREE.BackSide,
    }),
  );
  backArc.position.set(0, 2.35, 0.8);
  backArc.receiveShadow = true;
  scene.add(backArc);

  const cyanStripM = new THREE.MeshStandardMaterial({ color: '#2E8CA4', emissive: '#1E6478', emissiveIntensity: 0.22, roughness: 0.42, metalness: 0.35 });
  const amberStripM = new THREE.MeshStandardMaterial({ color: '#9E7D30', emissive: '#755B1E', emissiveIntensity: 0.20, roughness: 0.44, metalness: 0.35 });
  const smokedGlassM = new THREE.MeshPhysicalMaterial({
    color: '#102634',
    roughness: 0.36,
    metalness: 0.18,
    clearcoat: 0.22,
    transparent: true,
    opacity: 0.62,
    envMapIntensity: 0.26,
  });

  // Recessed chamfered structural ribs with bolt seams & thin muted indicator ticks
  for (const ang of [-0.62, -0.34, 0.34, 0.62]) {
    const r = 3.92;
    const x = Math.sin(ang) * r;
    const z = 0.8 - Math.cos(ang) * r;
    const rib = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.5, 0.24), trimMat));
    rib.position.set(x, 2.25, z);
    rib.rotation.y = -ang;
    scene.add(rib);
    // Flanking seam channels
    for (const sx of [-0.068, 0.068]) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.012, 4.4, 0.016), std('#0A1018', 0.88));
      seam.position.set(x + sx * Math.cos(ang), 2.25, z + 0.122 * Math.cos(ang) - sx * Math.sin(ang));
      seam.rotation.y = -ang;
      scene.add(seam);
    }
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.014, 2.8, 0.014), Math.abs(ang) > 0.5 ? amberStripM : cyanStripM);
    strip.position.set(x * 0.974, 1.95, z + 0.115 * Math.cos(ang));
    strip.rotation.y = -ang;
    scene.add(strip);
    // Horizontal cross-plate brackets on ribs
    for (const by of [0.85, 1.95, 3.05]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.055, 0.26), padMat);
      plate.position.set(x, by, z);
      plate.rotation.y = -ang;
      scene.add(plate);
    }
  }
  // Smoked glass side acoustic bay panels with crisp horizontal mullions
  for (const sx of [-1.45, 1.45]) {
    const bayGrp = new THREE.Group();
    bayGrp.position.set(sx, 1.65, -2.65);
    bayGrp.rotation.y = sx > 0 ? -0.26 : 0.26;
    bayGrp.add(new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.9, 0.03), smokedGlassM));
    for (const my of [-1.44, -0.72, 0, 0.72, 1.44]) {
      const mull = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.028, 0.048), trimMat);
      mull.position.y = my;
      bayGrp.add(mull);
    }
    scene.add(bayGrp);
  }

  // Curved Crisp Oscilloscope & Telemetry Display (matte display luminance, sharp ECG, zero bloom halo!)
  const oscMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCyan: { value: new THREE.Color('#4EC4DC') },
      uGold: { value: new THREE.Color('#E2B846') },
      uDeep: { value: new THREE.Color('#102846') },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uCyan, uGold, uDeep;
      varying vec2 vUv;
      float ecg(float x) {
        float p = fract(x * 0.85 - uTime * 0.38);
        float d1 = (p - 0.50) / 0.013;
        float d2 = (p - 0.53) / 0.012;
        float d3 = (p - 0.35) / 0.032;
        float d4 = (p - 0.68) / 0.042;
        return exp(-d1 * d1) * 0.30 - exp(-d2 * d2) * 0.14 + exp(-d3 * d3) * 0.055 + exp(-d4 * d4) * 0.07;
      }
      void main() {
        vec2 uv = vUv;
        float gx = smoothstep(0.972, 1.0, abs(cos(uv.x * 3.14159 * 24.0)));
        float gy = smoothstep(0.968, 1.0, abs(cos(uv.y * 3.14159 * 10.0)));
        float grid = max(gx, gy) * 0.16;

        float w1 = 0.58 + 0.11 * sin(uv.x * 16.0 - uTime * 2.3) * sin(uv.x * 3.8 + uTime * 0.6);
        float l1 = exp(-abs(uv.y - w1) * 145.0) * 0.78;
        float glow1 = exp(-abs(uv.y - w1) * 26.0) * 0.055;

        float w2 = 0.38 + ecg(uv.x * 2.2);
        float l2 = exp(-abs(uv.y - w2) * 155.0) * 0.86;
        float glow2 = exp(-abs(uv.y - w2) * 28.0) * 0.05;

        float w3 = 0.78 + 0.048 * sin(uv.x * 24.0 + uTime * 3.1);
        float l3 = exp(-abs(uv.y - w3) * 165.0) * 0.45;

        vec2 rc = (uv - vec2(0.5, 0.5)) * vec2(2.6, 1.0);
        float rd = length(rc);
        float ring = smoothstep(0.008, 0.0, abs(rd - 0.32)) * 0.20 + smoothstep(0.007, 0.0, abs(rd - 0.44)) * 0.11;

        float border = max(
          max(smoothstep(0.018, 0.0, uv.x), smoothstep(0.982, 1.0, uv.x)),
          max(smoothstep(0.028, 0.0, uv.y), smoothstep(0.972, 1.0, uv.y))
        ) * 0.38;

        float bars = 0.0;
        if (uv.y < 0.15 && uv.y > 0.04) {
          float bi = floor(uv.x * 36.0);
          float bh = 0.04 + 0.095 * (0.5 + 0.5 * sin(bi * 1.7 + uTime * 3.4));
          if (uv.y < bh && fract(uv.x * 36.0) > 0.28 && fract(uv.x * 36.0) < 0.76) bars = 0.36;
        }

        float centerCalm = 1.0 - 0.52 * exp(-pow((uv.x - 0.5) / 0.14, 2.0));
        vec3 col = uDeep * 0.90
          + uCyan * (grid * 0.72 + (l1 + glow1 + l3) * 0.72 * centerCalm + ring * 0.65 + border + bars * 0.65)
          + uGold * ((l2 + glow2) * 0.74 * centerCalm);
        gl_FragColor = vec4(col, 0.78);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });

  const oscWall = new THREE.Group();
  const oscCurve = new THREE.CylinderGeometry(3.25, 3.25, 1.55, 56, 1, true, Math.PI * 0.74, Math.PI * 0.52);
  oscCurve.scale(-1, 1, 1);
  const oscMesh = new THREE.Mesh(oscCurve, oscMat);
  oscMesh.position.set(0, 1.78, 0.85);
  oscWall.add(oscMesh);
  for (const dy of [-0.79, 0.79]) {
    const bz = new THREE.Mesh(new THREE.TorusGeometry(3.24, 0.026, 10, 64, Math.PI * 0.54), trimMat);
    bz.rotation.x = Math.PI / 2;
    bz.rotation.z = Math.PI * 1.23;
    bz.position.set(0, 1.78 + dy, 0.85);
    oscWall.add(bz);
    const fine = new THREE.Mesh(new THREE.TorusGeometry(3.222, 0.004, 6, 64, Math.PI * 0.52), cyanStripM);
    fine.rotation.x = Math.PI / 2;
    fine.rotation.z = Math.PI * 1.24;
    fine.position.set(0, 1.78 + dy * 0.96, 0.85);
    oscWall.add(fine);
  }
  scene.add(oscWall);

  // Side Precision Console Desks with Dark Volumetric Glassware, Microscope, Centrifuge & Vial Rack
  const beakers = new THREE.Group();
  const makeSideDesk = (x, z, rotY) => {
    const dg = new THREE.Group();
    dg.position.set(x, 0, z);
    dg.rotation.y = rotY;
    const foot = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.40, 0.04, 16), padMat));
    foot.position.y = 0.02;
    dg.add(foot);
    const base = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.31, 0.76, 12), trimMat));
    base.position.y = 0.40;
    dg.add(base);
    // Horizontal recessed cooling louvers on desk column
    for (const ly of [0.26, 0.36, 0.46, 0.56]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.268 - ly * 0.05, 0.270 - ly * 0.05, 0.012, 12), std('#0C131C', 0.82));
      band.position.y = ly;
      dg.add(band);
    }
    const top = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.39, 0.052, 28), padMat));
    top.position.y = 0.80;
    dg.add(top);
    const edgeBevel = new THREE.Mesh(new THREE.TorusGeometry(0.405, 0.008, 8, 36), trimMat);
    edgeBevel.rotation.x = Math.PI / 2;
    edgeBevel.position.y = 0.818;
    dg.add(edgeBevel);
    const microTrim = new THREE.Mesh(new THREE.TorusGeometry(0.395, 0.003, 6, 36), padAccentMat);
    microTrim.rotation.x = Math.PI / 2;
    microTrim.position.y = 0.826;
    dg.add(microTrim);
    return dg;
  };

  const deskL = makeSideDesk(-0.76, -1.24, 0.36);
  const bk1 = labBeaker({ liquidColor: '#2B7E96', radius: 0.056, height: 0.19, fill: 0.68, conical: false });
  bk1.position.set(-0.15, 0.92, 0.09);
  const bk2 = labBeaker({ liquidColor: '#A88228', radius: 0.058, height: 0.22, fill: 0.58, conical: true });
  bk2.position.set(0.14, 0.828, 0.08);
  const scope = labMicroscope();
  scope.position.set(-0.02, 0.828, -0.10);
  scope.rotation.y = 0.52;
  deskL.add(bk1, bk2, scope);
  beakers.add(deskL);

  const deskR = makeSideDesk(0.78, -1.30, -0.36);
  const bk3 = labBeaker({ liquidColor: '#288872', radius: 0.056, height: 0.21, fill: 0.72, conical: true });
  bk3.position.set(-0.16, 0.828, 0.08);
  const rack = testTubeRack();
  rack.position.set(0.10, 0.828, 0.09);
  rack.rotation.y = -0.32;
  const centrifuge = labCentrifuge();
  centrifuge.position.set(0.02, 0.828, -0.11);
  centrifuge.rotation.y = -0.22;
  deskR.add(bk3, rack, centrifuge);
  beakers.add(deskR);
  scene.add(beakers);

  // Open-lattice overhead architectural steel truss (ZERO hanging light cones!)
  const truss = new THREE.Group();
  truss.position.set(0, 3.65, -0.85);
  const topChord = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.05, 0.18), trimMat);
  topChord.position.y = 0.09;
  const botChord = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.05, 0.18), trimMat);
  botChord.position.y = -0.09;
  truss.add(topChord, botChord);
  for (let i = -8; i <= 8; i++) {
    const diag = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.24, 0.025), trimMat);
    diag.position.set(i * 0.34, 0, 0.07);
    diag.rotation.z = i % 2 === 0 ? 0.72 : -0.72;
    const diagB = diag.clone();
    diagB.position.z = -0.07;
    truss.add(diag, diagB);
  }
  scene.add(truss);

  // Whisper-subtle non-glowing dust specks for depth parallax
  const particles = FX.particleSystem({ count: 65, mode: 'sparks', color: '#4B8296', size: 0.010, spread: [3.6, 2.4, 2.8], center: [0, 1.35, -0.6], speed: 0.26 });
  if (particles.mat) {
    particles.mat.blending = THREE.NormalBlending;
    particles.mat.opacity = 0.24;
    particles.mat.color.set('#55899E');
  }
  scene.add(particles.points);

  // Studio creator 4-point lighting (35-degree flattering key catches eye catchlights + clean cool/warm rim separation)
  const lights = lightRig(scene, {
    key: '#FFE7CC', keyI: 2.75, keyPos: [2.3, 2.8, 3.8],
    fillCol: '#B8D4F4', fillI: 1.38, fillPos: [-2.6, 1.9, 3.8],
    rimCol: '#52C4E0', rimI: 1.05, rimPos: [-2.5, 2.6, -2.5],
    accentCol: '#E6B668', accentI: 0.72, accentPos: [2.5, 2.9, -2.2],
    sky: '#92BCE0', ground: '#20324A', hemiI: 0.80,
    shadowBox: 3.2, target: [0, 1.15, 0],
  });

  return {
    scene,
    lights,
    pedestal,
    oscWall,
    beakers,
    particles,
    update(t = 0) {
      oscMat.uniforms.uTime.value = t;
      grid.mat.uniforms.uTime.value = t;
      particles.update(t);
    },
  };
}

// ═════════════════════════ SPACE STAGE (Crisp Cosmic Void, Precision Telemetry Rings) ═════════════════════════
export function spaceStage(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('space') : E.envMap;
  scene.environmentIntensity = 0.54;
  scene.background = new THREE.Color('#071020');

  const nebMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime;
      varying vec3 vDir;
      float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float n3(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(h3(i + vec3(0,0,0)), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }
      float fbm(vec3 p) {
        float s = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) { s += a * n3(p); p *= 2.04; a *= 0.5; }
        return s;
      }
      void main() {
        vec3 d = normalize(vDir);
        float drift = uTime * 0.01;
        float by = d.y * 2.2 + 0.18 * sin(d.x * 2.5);
        float band = exp(-by * by);
        float n1 = fbm(d * 3.2 + vec3(drift, 0.0, -drift * 0.5));
        float n2 = fbm(d * 6.0 - vec3(0.0, drift * 0.7, drift));
        vec3 base = mix(vec3(0.010, 0.018, 0.042), vec3(0.022, 0.045, 0.092), band * 0.8 + n1 * 0.24);
        vec3 cyanWisp = vec3(0.020, 0.098, 0.165) * smoothstep(0.48, 0.86, n1) * (0.3 + 0.65 * band);
        vec3 warmWisp = vec3(0.068, 0.030, 0.072) * smoothstep(0.58, 0.90, n2) * band * 0.60;
        gl_FragColor = vec4(base + cyanWisp + warmWisp, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const nebula = new THREE.Mesh(new THREE.SphereGeometry(68, 40, 28), nebMat);
  scene.add(nebula);

  // Crisp pin-point stars (NormalBlending so zero additive bloom smears!)
  const stars = new THREE.Group();
  const makeStars = (count, radius, col, size, speed) => {
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const s = (k) => { const v = Math.sin((i + 1) * 78.23 + k * 41.7) * 43758.5453; return v - Math.floor(v); };
      const theta = s(1) * Math.PI * 2;
      const phi = Math.acos(2 * s(2) - 1);
      const r = radius * (0.72 + 0.28 * s(3));
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: col, size, sizeAttenuation: true, transparent: true, opacity: 0.78, blending: THREE.NormalBlending, depthWrite: false });
    const pts = new THREE.Points(g, m);
    stars.add(pts);
    return { pts, speed };
  };
  const sWhite = makeStars(560, 46, '#C8DCEF', 0.16, 0.015);
  const sGold = makeStars(140, 40, '#D4B882', 0.22, -0.01);
  scene.add(stars);

  const dust = FX.particleSystem({ count: 60, mode: 'sparks', color: '#589EB4', size: 0.011, spread: [5.5, 3.6, 4.5], center: [0, 1.35, -1.2], speed: 0.18 });
  if (dust.mat) {
    dust.mat.blending = THREE.NormalBlending;
    dust.mat.opacity = 0.22;
    dust.mat.color.set('#589EB4');
  }
  scene.add(dust.points);

  const grid = draftingGridOverlay({ color: '#286478', accent: '#7E682C', size: 12, major: 1.0, minor: 0.5, radiusFade: 5.5, opacity: 0.20 });
  grid.mesh.position.y = -0.01;
  scene.add(grid.mesh);

  // Clean Matte Orbital Telemetry Rings (zero additive glow)
  const orbitRings = new THREE.Group();
  orbitRings.position.set(0, 1.35, -1.15);
  const ringSpecs = [
    { r: 1.55, tube: 0.0055, col: '#3489A2', op: 0.44, tilt: [0.95, 0.28, 0.14], spd: 0.55 },
    { r: 2.15, tube: 0.006, col: '#A88936', op: 0.36, tilt: [1.22, -0.45, 0.22], spd: -0.38 },
    { r: 2.85, tube: 0.0065, col: '#4888A4', op: 0.26, tilt: [0.76, 0.15, -0.35], spd: 0.25 },
  ];
  const nodes = [];
  ringSpecs.forEach((sp) => {
    const rg = new THREE.Group();
    rg.rotation.set(...sp.tilt);
    const torus = new THREE.Mesh(
      new THREE.TorusGeometry(sp.r, sp.tube, 8, 96),
      new THREE.MeshBasicMaterial({ color: sp.col, transparent: true, opacity: sp.op, blending: THREE.NormalBlending, depthWrite: false }),
    );
    rg.add(torus);
    const node = new THREE.Mesh(
      new THREE.SphereGeometry(0.028, 16, 12),
      new THREE.MeshStandardMaterial({ color: sp.col, emissive: sp.col, emissiveIntensity: 0.22, roughness: 0.38, metalness: 0.5 }),
    );
    rg.add(node);
    nodes.push({ node, r: sp.r, spd: sp.spd });
    orbitRings.add(rg);
  });
  scene.add(orbitRings);

  const lights = lightRig(scene, {
    key: '#FFF0D8', keyI: 2.72, keyPos: [3.2, 3.8, 3.2],
    fillCol: '#98BCE6', fillI: 1.22, fillPos: [-3.0, 1.8, 3.4],
    rimCol: '#4FB4D2', rimI: 0.86, rimPos: [-2.4, 2.5, -3.5],
    accentCol: '#D4A262', accentI: 0.60, accentPos: [2.8, 2.6, -2.8],
    sky: '#6E9AC4', ground: '#1A2B42', hemiI: 0.74,
    shadowBox: 3.5, target: [0, 1.15, 0],
  });

  return {
    scene,
    lights,
    nebula,
    orbitRings,
    stars,
    update(t = 0) {
      nebMat.uniforms.uTime.value = t;
      grid.mat.uniforms.uTime.value = t;
      sWhite.pts.rotation.y = t * sWhite.speed;
      sGold.pts.rotation.y = t * sGold.speed;
      nodes.forEach(({ node, r, spd }, i) => {
        const a = t * spd + i * 2.1;
        node.position.set(Math.cos(a) * r, Math.sin(a) * r, 0);
      });
      dust.update(t);
    },
  };
}

// ═════════════════════════ PHYSICS LAB (Industrial Steel Rig, Armored Window, Zero Spotlight Haze) ═════════════════════════
function steelDeckMarkingsTex() {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#2C3E56';
    g.fillRect(0, 0, w, h);
    // Subtle diamond-plate crosshatch lines
    g.strokeStyle = 'rgba(18, 24, 32, 0.55)';
    g.lineWidth = 1.4;
    for (let y = 0; y < h; y += 32) {
      for (let x = 0; x < w; x += 32) {
        g.beginPath();
        g.moveTo(x + 8, y + 8); g.lineTo(x + 16, y + 16);
        g.moveTo(x + 24, y + 8); g.lineTo(x + 16, y + 24);
        g.stroke();
      }
    }
    // Crisp stenciled test grid crosshairs
    g.strokeStyle = 'rgba(130, 152, 174, 0.25)';
    g.lineWidth = 2;
    g.strokeRect(24, 24, w - 48, h - 48);
    g.beginPath();
    g.moveTo(w * 0.5, 24); g.lineTo(w * 0.5, h - 24);
    g.moveTo(24, h * 0.5); g.lineTo(w - 24, h * 0.5);
    g.stroke();
    g.strokeStyle = 'rgba(180, 146, 56, 0.42)';
    g.lineWidth = 3;
    g.strokeRect(42, 42, w - 84, h - 84);
    // Panel seam & rivet corners
    g.fillStyle = '#0F151D';
    for (const px of [36, w - 36]) for (const py of [36, h - 36]) {
      g.beginPath(); g.arc(px, py, 5, 0, Math.PI * 2); g.fill();
    }
  }, [1, 1], false);
}

export function physicsLab(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('physics') : E.envMap;
  scene.environmentIntensity = 0.62;
  scene.background = new THREE.Color('#142030');
  scene.fog = new THREE.FogExp2('#142030', 0.026);

  // Pre-compensated sRGB hexes target crisp blue-slate steel #223246 / #2C4058 / #40546C / #283A52
  const subFloor = FX.texturedFloor({ preset: 'brushedDark', color: '#667A8F', size: 22, repeat: [8, 8], roughness: 0.58, metalness: 0.28, clearcoat: 0.12 });
  subFloor.material.envMapIntensity = 0.56;
  subFloor.position.y = -0.06;
  scene.add(subFloor);

  // Steel Rig Test Platform (flush top at y = 0)
  const platform = new THREE.Group();
  const steelSideM = pbrMaterial('brushedDark', { color: '#73899F', roughness: 0.46, metalness: 0.58, clearcoat: 0.12, repeat: [3, 3], envMapIntensity: 0.56 });
  const deckTopM = new THREE.MeshStandardMaterial({ map: steelDeckMarkingsTex(), roughness: 0.52, metalness: 0.48 });
  const hazardM = pbrMaterial('hazard', { roughness: 0.58, metalness: 0.12, repeat: [5, 1], bump: 1.2, clearcoat: 0.0, envMapIntensity: 0.44 });
  const girderM = pbrMaterial('metal', { color: '#899BAE', roughness: 0.46, metalness: 0.66, envMapIntensity: 0.60 });

  const deck = shadowed(new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 0.06, 2.4),
    [steelSideM, steelSideM, deckTopM, steelSideM, steelSideM, steelSideM],
  ));
  deck.position.y = -0.03;
  platform.add(deck);

  for (const [w, d, x, z] of [
    [2.78, 0.16, 0, 1.24], [2.78, 0.16, 0, -1.24],
    [0.16, 2.32, -1.31, 0], [0.16, 2.32, 1.31, 0],
  ]) {
    const strip = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, 0.056, d), hazardM));
    strip.position.set(x, -0.028, z);
    platform.add(strip);
  }
  const boltGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.02, 6);
  for (const bx of [-1.18, 1.18]) for (const bz of [-1.08, 1.08]) {
    const bolt = new THREE.Mesh(boltGeo, girderM);
    bolt.position.set(bx, 0.008, bz);
    platform.add(bolt);
  }
  scene.add(platform);

  // Reinforced concrete/steel chamber wall with ribbed blast baffles
  const chamberWallM = pbrMaterial('rock', { color: '#6E839A', roughness: 0.78, metalness: 0.18, repeat: [5, 2], bump: 2.2, envMapIntensity: 0.48 });
  const backWall = shadowed(new THREE.Mesh(new THREE.BoxGeometry(10, 4.8, 0.25), chamberWallM));
  backWall.position.set(0, 2.3, -3.1);
  scene.add(backWall);

  // Matte armored observation window with crisp calibration blinds (zero whiteout glow!)
  const obsTex = canvasTex(512, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#1C3A52');
    gr.addColorStop(1.0, '#122638');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(62, 118, 142, 0.25)';
    g.lineWidth = 1;
    for (let y = 16; y < h; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let x = 32; x < w; x += 32) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    g.strokeStyle = 'rgba(98, 152, 174, 0.35)';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, h * 0.65); g.lineTo(w, h * 0.65); g.stroke();
  }, [1, 1], false);
  const obsWin = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 0.72),
    new THREE.MeshStandardMaterial({ map: obsTex, roughness: 0.34, metalness: 0.22, emissive: '#122A38', emissiveIntensity: 0.14 }),
  );
  obsWin.position.set(0, 2.05, -2.95);
  scene.add(obsWin);
  for (const mx of [-1.08, -0.36, 0.36, 1.08]) {
    const mullion = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.78, 0.10), girderM));
    mullion.position.set(mx, 2.05, -2.93);
    scene.add(mullion);
  }
  const amberBarM = new THREE.MeshStandardMaterial({ color: '#B8882C', emissive: '#8A631A', emissiveIntensity: 0.22, roughness: 0.44 });
  const cyanBarM = new THREE.MeshStandardMaterial({ color: '#388FA4', emissive: '#226578', emissiveIntensity: 0.22, roughness: 0.44 });
  for (const sx of [-1.35, 1.35]) {
    const col = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.24, 4.6, 0.28), girderM));
    col.position.set(sx, 2.25, -2.4);
    scene.add(col);
    // Bolted gusset flange plates
    for (const fy of [0.55, 1.95, 3.25]) {
      const gusset = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.08, 0.32), steelSideM);
      gusset.position.set(sx, fy, -2.4);
      scene.add(gusset);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.032, 1.25, 0.032), sx < 0 ? amberBarM : cyanBarM);
    bar.position.set(sx * 0.91, 1.35, -2.25);
    scene.add(bar);
    const brace = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.6, 0.12), girderM));
    brace.position.set(sx * 1.15, 3.1, -1.65);
    brace.rotation.x = 0.65;
    scene.add(brace);
  }

  // Detailed overhead gantry fixture bar (NO shining volumetric light cones!)
  const gantry = new THREE.Group();
  const rail = shadowed(new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.16, 0.22), girderM));
  rail.position.set(0, 3.55, -0.5);
  gantry.add(rail);
  for (const lx of [-1.05, 0, 1.05]) {
    const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 0.06), girderM);
    yoke.position.set(lx, 3.45, -0.5);
    gantry.add(yoke);
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.13, 0.16, 18), girderM);
    lamp.position.set(lx, 3.36, -0.5);
    gantry.add(lamp);
    const lensCol = lx === 0 ? '#A0B4C8' : lx < 0 ? '#B88F42' : '#3E94AA';
    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.105, 18),
      new THREE.MeshStandardMaterial({ color: lensCol, emissive: lensCol, emissiveIntensity: 0.24, roughness: 0.36 }),
    );
    lens.rotation.x = Math.PI / 2;
    lens.position.set(lx, 3.278, -0.5);
    gantry.add(lens);
  }
  scene.add(gantry);

  // Kept empty for backward API compatibility (spotlight glare cones removed)
  const beams = new THREE.Group();
  scene.add(beams);

  const particles = FX.particleSystem({ count: 55, mode: 'embers', color: '#B49258', size: 0.011, spread: [3.2, 2.5, 2.6], center: [0, 1.35, -0.4], speed: 0.28 });
  if (particles.mat) {
    particles.mat.blending = THREE.NormalBlending;
    particles.mat.opacity = 0.22;
    particles.mat.color.set('#B49258');
  }
  scene.add(particles.points);

  const lights = lightRig(scene, {
    key: '#FFE9CC', keyI: 2.82, keyPos: [2.6, 3.9, 3.3],
    fillCol: '#B6D2F0', fillI: 1.32, fillPos: [-2.6, 2.0, 3.6],
    rimCol: '#D2A254', rimI: 0.84, rimPos: [-3.0, 2.6, -2.5],
    accentCol: '#48AEC4', accentI: 0.64, accentPos: [2.8, 2.8, -2.4],
    sky: '#92B2D4', ground: '#223044', hemiI: 0.84,
    shadowBox: 3.4, target: [0, 1.1, 0],
  });

  return {
    scene,
    lights,
    platform,
    beams,
    gantry,
    particles,
    update(t = 0) {
      particles.update(t);
    },
  };
}

// ═════════════════════════ OCEAN ABYSS (Crisp Basalt Seafloor, Subtle Caustic Web, Zero Haze Wash) ═════════════════════════
export function oceanAbyss(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('ocean') : E.envMap;
  scene.environmentIntensity = 0.58;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#0F5074');
    gr.addColorStop(0.32, '#0A2E4C');
    gr.addColorStop(0.75, '#0A2642');
    gr.addColorStop(1.0, '#051628');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#0A2642', 0.048);

  // Rugged displaced volcanic basalt seafloor (flat center stage y = 0)
  const fGeo = new THREE.PlaneGeometry(18, 18, 72, 72);
  fGeo.rotateX(-Math.PI / 2);
  const fPos = fGeo.attributes.position;
  for (let i = 0; i < fPos.count; i++) {
    const x = fPos.getX(i), z = fPos.getZ(i);
    const r = Math.hypot(x, z);
    const mask = Math.min(1, Math.max(0, (r - 1.15) / 2.2));
    const rocky = 0.38 * Math.abs(noise3(x * 0.55, 0.4, z * 0.55)) + 0.16 * noise3(x * 1.4, 1.1, z * 1.4);
    fPos.setY(i, mask * mask * (0.28 + rocky * 1.45) - 0.01);
  }
  fGeo.computeVertexNormals();
  fGeo.setAttribute('uv2', fGeo.attributes.uv);
  // Pre-compensated sRGB hexes account for pbr.js writing linear Color bytes to an SRGB canvas texture
  const floorMat = pbrMaterial('volcanic', { color: '#648096', roughness: 0.80, metalness: 0.08, repeat: [6, 6], bump: 3.4, normalScale: 1.25, envMapIntensity: 0.48 });
  const floor = new THREE.Mesh(fGeo, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  const rockM = pbrMaterial('volcanic', { color: '#5B768B', roughness: 0.86, metalness: 0.06, repeat: [2, 2], bump: 3.0, envMapIntensity: 0.46 });
  [
    [-1.85, 0.25, -2.4, 0.65], [1.95, 0.35, -2.6, 0.72],
    [-0.95, 0.12, -3.5, 0.85], [1.1, 0.18, -3.8, 0.60],
    [-1.4, 0.08, -1.6, 0.26], [1.45, 0.09, -1.45, 0.22],
  ].forEach(([x, y, z, s], i) => {
    const b = shadowed(new THREE.Mesh(new THREE.DodecahedronGeometry(s, 1), rockM));
    b.scale.set(1.2, 0.82 + (i % 2) * 0.38, 1.0);
    b.position.set(x, y, z);
    b.rotation.set(i * 0.7, i * 1.1, 0);
    scene.add(b);
  });

  // Subtle hydrothermal ridge chimneys framing far depth
  [[-1.6, -3.2, 1.35, 0.22], [1.75, -3.6, 1.65, 0.26]].forEach(([x, z, h, r]) => {
    const vent = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 1.15, h, 9, 3), rockM));
    vent.position.set(x, h * 0.45, z);
    scene.add(vent);
  });

  // Calm NormalBlending caustic floor web (crisp detail, zero glowing washout)
  const causticMaps = proceduralMaps('caustic', { size: 256, repeat: [2, 2], strength: 0.4 });
  const causticMat = new THREE.ShaderMaterial({
    uniforms: {
      uTex: { value: causticMaps.map },
      uTime: { value: 0 },
      uCol: { value: new THREE.Color('#3FAAC0') },
    },
    vertexShader: 'varying vec2 vUv; varying vec3 vWorld; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: `
      uniform sampler2D uTex;
      uniform float uTime;
      uniform vec3 uCol;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        float d = length(vWorld.xz);
        float fade = 1.0 - smoothstep(1.2, 4.8, d);
        float c1 = texture2D(uTex, vWorld.xz * 0.36 + vec2(uTime * 0.042, uTime * 0.022)).r;
        float c2 = texture2D(uTex, vWorld.xz * 0.28 - vec2(uTime * 0.030, -uTime * 0.036)).r;
        float caustic = pow(clamp((c1 + c2) * 0.65, 0.0, 1.0), 2.4);
        gl_FragColor = vec4(uCol, caustic * fade * 0.22);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const causticFloor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), causticMat);
  causticFloor.rotation.x = -Math.PI / 2;
  causticFloor.position.y = 0.015;
  scene.add(causticFloor);

  // Ultra-subtle background depth shafts behind subject (NO blinding light wash over Tony!)
  const shafts = new THREE.Group();
  const shaftMat = (col, op, phase) => new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(col) }, uOp: { value: op }, uTime: { value: 0 }, uPhase: { value: phase } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec2 vUv; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: `
      uniform vec3 uCol;
      uniform float uOp, uTime, uPhase;
      varying vec3 vN, vV;
      varying vec2 vUv;
      void main() {
        float rim = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.8);
        float yFade = smoothstep(0.0, 0.56, vUv.y) * smoothstep(1.0, 0.84, vUv.y);
        float streak = 0.72 + 0.28 * sin(vUv.x * 37.7 + uTime * 0.9 + uPhase);
        gl_FragColor = vec4(uCol, rim * yFade * streak * uOp);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
  const shaftMats = [];
  [
    { col: '#2C8EA6', op: 0.032, rt: 0.26, rb: 1.4, h: 5.0, pos: [-1.15, 4.5, -2.0], rot: [0.08, 0, -0.14], ph: 1.2 },
    { col: '#267E96', op: 0.028, rt: 0.22, rb: 1.2, h: 4.8, pos: [1.20, 4.4, -2.2], rot: [0.06, 0, 0.18], ph: 3.1 },
  ].forEach((s) => {
    const geo = new THREE.CylinderGeometry(s.rt, s.rb, s.h, 28, 1, true);
    geo.translate(0, -s.h * 0.5, 0);
    const m = shaftMat(s.col, s.op, s.ph);
    shaftMats.push(m);
    const sh = new THREE.Mesh(geo, m);
    sh.position.set(...s.pos);
    sh.rotation.set(...s.rot);
    shafts.add(sh);
  });
  scene.add(shafts);

  const bubbles = FX.particleSystem({ count: 120, mode: 'bubbles', color: '#6CB8CC', size: 0.020, spread: [3.6, 3.4, 3.2], center: [0, 1.45, -0.4], speed: 0.78 });
  if (bubbles.mat) { bubbles.mat.blending = THREE.NormalBlending; bubbles.mat.opacity = 0.42; bubbles.mat.color.set('#78BDD0'); }
  const snow = FX.particleSystem({ count: 95, mode: 'snow', color: '#3E9EA0', size: 0.012, spread: [4.2, 3.0, 3.4], center: [0, 1.4, -0.6], speed: 0.24 });
  if (snow.mat) { snow.mat.opacity = 0.32; }
  scene.add(bubbles.points, snow.points);

  const lights = lightRig(scene, {
    key: '#9AD8EC', keyI: 2.66, keyPos: [1.8, 5.2, 2.8],
    fillCol: '#60B0CC', fillI: 1.24, fillPos: [-2.8, 2.0, 3.4],
    rimCol: '#44C8BE', rimI: 0.86, rimPos: [-2.4, 2.4, -2.8],
    accentCol: '#D27448', accentI: 0.56, accentPos: [2.4, 0.8, -3.2],
    sky: '#5EB0D4', ground: '#14344E', hemiI: 0.80,
    shadowBox: 3.4, target: [0, 1.1, 0],
  });

  return {
    scene,
    lights,
    floor,
    shafts,
    bubbles,
    snow,
    update(t = 0) {
      causticMat.uniforms.uTime.value = t;
      shaftMats.forEach((m) => { m.uniforms.uTime.value = t; });
      bubbles.update(t);
      snow.update(t);
    },
  };
}

// ═════════════════════════ KITCHEN (Controlled Daylight, Backward Compatible) ═════════════════════════
export function kitchen(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('golden') : E.envMap;
  scene.environmentIntensity = 0.56;
  scene.background = new THREE.Color('#D8CBB8');
  scene.fog = new THREE.Fog('#D8CBB8', 8, 20);
  const floor = FX.texturedFloor({ preset: 'wood', color: '#CFA984', size: 14, repeat: [4, 4], roughness: 0.62, metalness: 0.04, clearcoat: 0.12 });
  scene.add(floor);
  const wallMaps = proceduralMaps('rock', { repeat: [3, 2], strength: 0.6, baseHex: '#E0D2BE' });
  const wallM = std('#E0D2BE', 0.90, { normalMap: wallMaps.normalMap, normalScale: new THREE.Vector2(0.25, 0.25), roughnessMap: wallMaps.roughnessMap });
  const back = shadowed(new THREE.Mesh(new THREE.BoxGeometry(14, 4, 0.2), wallM)); back.position.set(0, 2, -2.2); scene.add(back);
  const side = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.2, 4, 8), wallM)); side.position.set(-3, 2, 1.5); scene.add(side);
  const skyTex = canvasTex(64, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#A8C4DC');
    gr.addColorStop(0.65, '#DEC8A6');
    gr.addColorStop(1.0, '#CCA97C');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.3), new THREE.MeshStandardMaterial({ map: skyTex, roughness: 0.9, emissive: '#9B8568', emissiveIntensity: 0.10 }));
  sky.position.set(1.3, 2.05, -2.09);
  scene.add(sky);
  const frM = std('#E2DDD4', 0.56);
  for (const [w, h, x, y] of [[1.75, 0.08, 1.3, 2.74], [1.75, 0.08, 1.3, 1.36], [0.08, 1.4, 0.42, 2.05], [0.08, 1.4, 2.18, 2.05], [0.05, 1.3, 1.3, 2.05]]) {
    const b = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.12), frM)); b.position.set(x, y, -2.05); scene.add(b);
  }
  const cab = pbrMaterial('wood', { color: '#4E7A6A', roughness: 0.62, clearcoat: 0.06, bump: 0.9, envMapIntensity: 0.25 });
  const topMaps = proceduralMaps('resin', { repeat: [3, 1], strength: 0.8, baseHex: '#DDD8CE' });
  const top = new THREE.MeshStandardMaterial({ color: '#DDD8CE', map: topMaps.map, normalMap: topMaps.normalMap, normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.48 });
  const run = sdfMesh((p) => rbox(p, [0, 0.45, 0], [1.6, 0.45, 0.32], 0.03), [[-1.7, -0.02, -0.4], [1.7, 0.94, 0.4]], 0.02, cab); run.position.set(0.2, 0, -1.75); scene.add(run);
  for (let i = 0; i < 5; i++) {
    const d = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.7, 0.02), std('#5D8A78', 0.56))); d.position.set(-1.05 + i * 0.63, 0.47, -1.42); scene.add(d);
    const k = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 8), std('#BA9B58', 0.38, { metalness: 0.72 })); k.position.set(-0.83 + i * 0.63, 0.72, -1.4); scene.add(k);
  }
  const wt = shadowed(new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.05, 0.72), top)); wt.position.set(0.2, 0.93, -1.75); scene.add(wt);
  const kettle = sdfMesh((p) => smin(ellipsoid(p, [0, 0.12, 0], [0.11, 0.12, 0.11]), capsule(p, [0.09, 0.12, 0], [0.17, 0.2, 0], 0.018), 0.03), [[-0.15, -0.02, -0.15], [0.22, 0.28, 0.15]], 0.008, new THREE.MeshStandardMaterial({ color: '#B8423E', roughness: 0.42, metalness: 0.12 })); kettle.position.set(-0.9, 0.95, -1.7); scene.add(kettle);
  const pot = sdfMesh((p) => capsule(p, [0, 0, 0], [0, 0.16, 0], 0.09, 0.11), [[-0.13, -0.1, -0.13], [0.13, 0.28, 0.13]], 0.01, pbrMaterial('rock', { color: '#AE603C', roughness: 0.76 })); pot.position.set(1.5, 1.04, -1.7); scene.add(pot);
  for (let i = 0; i < 9; i++) {
    const l = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), std('#4E8442', 0.58)));
    l.scale.set(0.6, 1.6, 0.4); l.position.set(1.5 + Math.sin(i * 2.4) * 0.08, 1.33 + (i % 3) * 0.04, -1.7 + Math.cos(i * 2.4) * 0.08); l.rotation.z = Math.sin(i * 2.4) * 0.7; scene.add(l);
  }
  const L = lightRig(scene, { key: '#FFE2BA', keyI: 2.68, keyPos: [2.6, 3.2, -4], fillCol: '#EAE0D2', fillI: 1.26, fillPos: [-1, 2.5, 4], target: [0.3, 0.8, 0], rimCol: '#BDD0EA', rimI: 0.78, hemiI: 0.78, shadowBox: 3.2 });
  const dust = FX.particleSystem({ count: 45, mode: 'embers', color: '#D4C0A0', size: 0.012, spread: [3.2, 2.2, 2.6], center: [0.2, 1.4, -0.4], speed: 0.16 });
  if (dust.mat) { dust.mat.blending = THREE.NormalBlending; dust.mat.opacity = 0.20; }
  scene.add(dust.points);
  return { scene, lights: L, update(t = 0) { dust.update(t); } };
}

// ═════════════════════════ BESPOKE TOPIC STUDIO STAGE GENERATOR ═════════════════════════
const _STUDIO_THEMES = {
  cyberLab:        { bgTop: '#081220', bgBot: '#122844', floorPreset: 'labFloor',    floorCol: '#5B748C', accent: '#3EC4DC', second: '#D8A838', key: '#FFE7CC', rim: '#4FD1E8', wall: 'columns',  particles: 'sparks',  env: 'tonyLab' },
  thermalHeat:     { bgTop: '#1A0A0A', bgBot: '#3A1510', floorPreset: 'volcanic',    floorCol: '#684840', accent: '#FF6A2B', second: '#FFD43B', key: '#FFD2A6', rim: '#FF7038', wall: 'baffles',  particles: 'embers',  env: 'physics' },
  cryoIce:         { bgTop: '#081A28', bgBot: '#143850', floorPreset: 'ice',         floorCol: '#6C98B2', accent: '#8AE8FF', second: '#4DA6D8', key: '#E6F4FF', rim: '#7FE4FF', wall: 'arches',   particles: 'snow',    env: 'space' },
  deepSea:         { bgTop: '#041220', bgBot: '#0B2D48', floorPreset: 'volcanic',    floorCol: '#486C82', accent: '#3EC8C0', second: '#5EA8E0', key: '#A8E2F4', rim: '#44D2C8', wall: 'truss',    particles: 'bubbles', env: 'ocean' },
  cosmicOrbit:     { bgTop: '#050814', bgBot: '#101C36', floorPreset: 'grid',        floorCol: '#4E6278', accent: '#6CA8FF', second: '#E6B24C', key: '#FFF0D8', rim: '#6AB8FF', wall: 'rings',    particles: 'stars',   env: 'space' },
  clinicalXray:    { bgTop: '#061422', bgBot: '#0E2942', floorPreset: 'grid',        floorCol: '#547892', accent: '#4FD1E8', second: '#34B48C', key: '#E8F4FC', rim: '#4FD1E8', wall: 'rings',    particles: 'sparks',  env: 'lab' },
  industrialBlast: { bgTop: '#121822', bgBot: '#243040', floorPreset: 'tarmac',      floorCol: '#5D6C7C', accent: '#E8A82C', second: '#489AB4', key: '#FFEAD0', rim: '#FF9A3C', wall: 'baffles',  particles: 'airflow', env: 'physics' },
  geoVolcanic:     { bgTop: '#160B0E', bgBot: '#2E1818', floorPreset: 'rock',        floorCol: '#6C5A52', accent: '#E85A2C', second: '#D8A848', key: '#FFDCC0', rim: '#FF6E38', wall: 'columns',  particles: 'embers',  env: 'physics' },
  bioMicro:        { bgTop: '#1A0812', bgBot: '#341222', floorPreset: 'brushedDark', floorCol: '#6C5262', accent: '#FF6A7E', second: '#4FD1E8', key: '#FFE0E4', rim: '#FF708A', wall: 'rings',    particles: 'bubbles', env: 'lab' },
  opticsPrism:     { bgTop: '#080C1C', bgBot: '#162244', floorPreset: 'labFloor',    floorCol: '#546888', accent: '#7AE8FF', second: '#F484FF', key: '#F0F6FF', rim: '#6CE0FF', wall: 'arches',   particles: 'sparks',  env: 'tonyLab' },
  highVoltage:     { bgTop: '#080C18', bgBot: '#162040', floorPreset: 'tarmac',      floorCol: '#4E607A', accent: '#62D8FF', second: '#FFD43B', key: '#E4F0FF', rim: '#5AD4FF', wall: 'truss',    particles: 'sparks',  env: 'physics' },
};

/**
 * Parametric topic-specific studio stage builder (`cyberLab | thermalHeat | cryoIce | deepSea | cosmicOrbit | clinicalXray | industrialBlast | geoVolcanic | bioMicro | opticsPrism | highVoltage`).
 * Guarantees unique palette, floor surface, architectural backdrop geometry, lighting rig, and ambient motion per shot.
 */
export function studioStage(E, opts = {}) {
  const o = opts || {};
  const preset = _STUDIO_THEMES[o.theme] || _STUDIO_THEMES.cyberLab;
  const bgTop = o.bgTop || preset.bgTop;
  const bgBot = o.bgBot || preset.bgBot;
  const accent = o.accentCol || preset.accent;
  const second = o.secondCol || preset.second;
  const floorPreset = o.floorPreset || preset.floorPreset;
  const wallStyle = o.wallStyle || preset.wall;
  const pMode = o.particleMode || preset.particles;

  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood(o.envMood || preset.env) : E.envMap;
  scene.environmentIntensity = o.envIntensity ?? 0.56;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, bgTop);
    gr.addColorStop(0.55, bgBot);
    gr.addColorStop(1.0, bgTop);
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2(bgBot, o.fogDensity ?? 0.032);

  const floor = FX.texturedFloor({
    preset: floorPreset,
    color: o.floorCol || preset.floorCol,
    size: 22,
    repeat: [6, 6],
    roughness: 0.56,
    metalness: 0.24,
    clearcoat: 0.14,
  });
  scene.add(floor);

  const grid = draftingGridOverlay({ color: accent, accent: second, size: 16, major: 1.0, minor: 0.25, radiusFade: 7.4, opacity: 0.24 });
  scene.add(grid.mesh);

  // Machined low-profile specimen stage deck (clean framing under any hero prop)
  const plinthM = pbrMaterial('brushedDark', { color: '#6E8298', roughness: 0.44, metalness: 0.58, clearcoat: 0.14, envMapIntensity: 0.56 });
  const trimM = new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 0.22, roughness: 0.4, metalness: 0.35 });
  const secM = new THREE.MeshStandardMaterial({ color: second, emissive: second, emissiveIntensity: 0.18, roughness: 0.44, metalness: 0.35 });
  const stageDeck = new THREE.Group();
  const baseCyl = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.94, 0.05, 48), plinthM));
  baseCyl.position.y = 0.025;
  const ringTop = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.007, 10, 56), trimM);
  ringTop.rotation.x = Math.PI / 2;
  ringTop.position.y = 0.052;
  stageDeck.add(baseCyl, ringTop);
  scene.add(stageDeck);

  // Architectural backdrop geometry matched to `wallStyle` so consecutive stages look genuinely distinct
  const archGroup = new THREE.Group();
  const archMetal = pbrMaterial('metal', { color: '#7D92A8', roughness: 0.44, metalness: 0.64, envMapIntensity: 0.58 });
  const wallRotators = [];
  if (wallStyle === 'arches') {
    for (let i = 0; i < 4; i++) {
      const aRing = new THREE.Mesh(new THREE.TorusGeometry(1.45 + i * 0.48, 0.026, 12, 56, Math.PI * 1.18), i % 2 === 0 ? archMetal : plinthM);
      aRing.position.set(0, 0.35, -1.6 - i * 0.45);
      aRing.rotation.z = -Math.PI * 0.09;
      archGroup.add(aRing);
      const aGlow = new THREE.Mesh(new THREE.TorusGeometry(1.42 + i * 0.48, 0.006, 8, 56, Math.PI * 1.12), i % 2 === 0 ? trimM : secM);
      aGlow.position.set(0, 0.35, -1.58 - i * 0.45);
      aGlow.rotation.z = -Math.PI * 0.06;
      archGroup.add(aGlow);
    }
  } else if (wallStyle === 'baffles') {
    for (let i = -3; i <= 3; i++) {
      const fin = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.2, 0.42), plinthM));
      fin.position.set(i * 0.68, 2.0, -2.55 - Math.abs(i) * 0.14);
      fin.rotation.y = i * -0.14;
      archGroup.add(fin);
      if (i % 2 === 0) {
        const edge = new THREE.Mesh(new THREE.BoxGeometry(0.016, 2.6, 0.016), i === 0 ? secM : trimM);
        edge.position.set(i * 0.68, 1.85, -2.33 - Math.abs(i) * 0.14);
        archGroup.add(edge);
      }
    }
  } else if (wallStyle === 'rings') {
    for (let i = 0; i < 3; i++) {
      const rg = new THREE.Group();
      rg.position.set(0, 1.28, -1.55 - i * 0.38);
      rg.rotation.set(0.25 * (i - 1), 0.18 * i, 0.35 * i);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.25 + i * 0.38, 0.012, 10, 72), i % 2 === 0 ? trimM : secM);
      rg.add(ring);
      archGroup.add(rg);
      wallRotators.push({ obj: rg, spd: (i % 2 === 0 ? 1 : -1) * (0.18 + i * 0.08) });
    }
  } else if (wallStyle === 'truss') {
    for (const sx of [-1.45, 1.45]) {
      const pylon = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.105, 4.2, 12), archMetal));
      pylon.position.set(sx, 2.1, -2.15);
      archGroup.add(pylon);
      for (const yBar of [0.9, 1.7, 2.5, 3.3]) {
        const collar = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.014, 8, 24), sx < 0 ? trimM : secM);
        collar.rotation.x = Math.PI / 2;
        collar.position.set(sx, yBar, -2.15);
        archGroup.add(collar);
      }
    }
    const cross = shadowed(new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 0.14), archMetal));
    cross.position.set(0, 3.1, -2.15);
    archGroup.add(cross);
  } else if (wallStyle === 'windows') {
    // Soft backlit architectural window bays + bokeh depth orbs (cinematic studio warmth)
    const winPaneM = new THREE.MeshStandardMaterial({
      color: 0xdbeeff, emissive: 0x8cc8ff, emissiveIntensity: 0.72,
      roughness: 0.28, metalness: 0.0,
    });
    const hazeOrbM = new THREE.MeshBasicMaterial({
      color: 0xaad8ff, transparent: true, opacity: 0.22, depthWrite: false,
    });
    for (const sx of [-1.45, 0, 1.45]) {
      const bz = -3.15 - (sx === 0 ? 0.28 : 0);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 3.2), winPaneM);
      pane.position.set(sx, 2.05, bz);
      archGroup.add(pane);
      for (const mx of [-0.47, 0.47]) {
        const mullion = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.35, 0.14), plinthM));
        mullion.position.set(sx + mx, 2.05, bz + 0.04);
        archGroup.add(mullion);
      }
      const transom = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.06, 0.10), trimM);
      transom.position.set(sx, 2.25, bz + 0.05);
      archGroup.add(transom);
    }
    for (const [bx, by, bz, br] of [
      [-1.75, 2.55, -3.55, 0.36],
      [-0.75, 1.65, -3.70, 0.28],
      [0.85, 2.75, -3.65, 0.32],
      [1.70, 1.85, -3.50, 0.30],
    ]) {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(br, 16, 12), hazeOrbM);
      orb.position.set(bx, by, bz);
      archGroup.add(orb);
    }
  } else {
    // 'columns' default curved gallery colonnade (kept clear of 9:16 edge framing)
    for (const sx of [-1.88, -1.18, 1.18, 1.88]) {
      const col = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.2, 0.22), plinthM));
      col.position.set(sx, 2.1, -2.50 - (Math.abs(sx) < 1.5 ? 0.35 : 0));
      archGroup.add(col);
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.014, 2.6, 0.014), Math.abs(sx) > 1.5 ? trimM : secM);
      line.position.set(sx, 1.9, -2.38 - (Math.abs(sx) < 1.5 ? 0.35 : 0));
      archGroup.add(line);
    }
  }
  scene.add(archGroup);

  const particles = FX.particleSystem({
    count: 85,
    mode: pMode,
    color: o.particleCol || accent,
    size: 0.014,
    spread: [3.4, 2.4, 2.8],
    center: [0, 1.25, -0.35],
    speed: o.particleSpeed ?? 0.45,
  });
  if (particles.mat) {
    particles.mat.blending = THREE.NormalBlending;
    particles.mat.opacity = 0.28;
  }
  scene.add(particles.points);

  const lights = lightRig(scene, {
    key: o.keyCol || preset.key,
    keyI: 2.95,
    keyPos: [2.4, 3.4, 3.6],
    fillCol: '#B8D4F0',
    fillI: 1.52,
    fillPos: [-2.6, 2.0, 3.6],
    rimCol: o.rimCol || preset.rim,
    rimI: 1.18,
    rimPos: [-2.5, 2.7, -2.5],
    accentCol: second,
    accentI: 0.68,
    accentPos: [2.5, 2.8, -2.3],
    sky: accent,
    ground: bgTop,
    hemiI: 0.94,
    shadowBox: 3.2,
    target: [0, 1.05, 0],
  });

  return {
    scene,
    lights,
    stageDeck,
    archGroup,
    particles,
    update(t = 0) {
      grid.mat.uniforms.uTime.value = t;
      particles.update(t);
      for (const r of wallRotators) {
        r.obj.rotation.z = t * r.spd;
      }
    },
  };
}

// ── Warm Architectural Sky / Sunlight God-Ray Builders for Populated Comic-Toon Worlds ──
function _addBokehOrbs(scene, cols, positions) {
  for (let i = 0; i < positions.length; i++) {
    const [x, y, z, r] = positions[i];
    const mat = new THREE.MeshBasicMaterial({ color: cols[i % cols.length], transparent: true, opacity: 0.24, depthWrite: false });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat);
    orb.position.set(x, y, z);
    scene.add(orb);
  }
}

function _addGodRays(scene, color = '#FFE4B4', count = 4, originX = -0.8) {
  const rays = [];
  for (let i = 0; i < count; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.11 - i * 0.012,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ray = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 5.4), mat);
    ray.position.set(originX + i * 0.92, 2.05, -2.1 - i * 0.28);
    ray.rotation.z = -0.34;
    ray.rotation.y = 0.16;
    scene.add(ray);
    rays.push(ray);
  }
  return rays;
}

/**
 * Populated World #1 — Marvel Rivals Sunlit Arched Hall (`DhTIc1_NUvl` aesthetic):
 * Tall backlit arched windows, diagonal golden god-rays, polished warm wood floor with window light streaks,
 * balustrade railing, stone columns, and warm dust bokeh.
 */
export function sunlitHall(E, opts = {}) {
  const o = opts || {};
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('warm') : E.envMap;
  scene.environmentIntensity = 0.65;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, o.skyTop || '#FFF1D8');
    gr.addColorStop(0.45, o.skyMid || '#DFB892');
    gr.addColorStop(0.82, o.skyBot || '#6E4C3E');
    gr.addColorStop(1.0, '#3C2822');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2(o.fogCol || '#DFB894', 0.022);

  const floor = FX.texturedFloor({ preset: 'wood', color: o.floorCol || '#B87846', size: 22, repeat: [7, 7], roughness: 0.42, metalness: 0.08, clearcoat: 0.34 });
  scene.add(floor);

  const wallM = pbrMaterial('resin', { color: '#C8A688', roughness: 0.72, metalness: 0.02, clearcoat: 0.0 });
  const trimM = pbrMaterial('wood', { color: '#5A3222', roughness: 0.48, metalness: 0.06, clearcoat: 0.20 });
  const glassM = new THREE.MeshStandardMaterial({ color: '#FFF7E8', emissive: '#FFE4BA', emissiveIntensity: 0.88, roughness: 0.20 });

  const archGroup = new THREE.Group();
  for (const sx of [-1.85, 0.0, 1.85]) {
    const bz = -3.35 - (sx === 0 ? 0.25 : 0);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 3.65), glassM);
    pane.position.set(sx, 2.05, bz);
    archGroup.add(pane);
    for (const mx of [-0.62, 0.0, 0.62]) {
      const mul = shadowed(new THREE.Mesh(new THREE.BoxGeometry(mx === 0 ? 0.045 : 0.14, 3.85, 0.18), trimM));
      mul.position.set(sx + mx, 2.05, bz + 0.05);
      archGroup.add(mul);
    }
    for (const my of [1.25, 2.25, 3.25]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.055, 0.12), trimM);
      bar.position.set(sx, my, bz + 0.05);
      archGroup.add(bar);
    }
    const spot = new THREE.Mesh(
      new THREE.PlaneGeometry(1.05, 2.65),
      new THREE.MeshBasicMaterial({ color: '#FFE4B4', transparent: true, opacity: 0.20, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    spot.rotation.x = -Math.PI / 2;
    spot.position.set(sx * 0.85, 0.006, -1.25);
    archGroup.add(spot);
  }
  for (const side of [-1, 1]) {
    const rail = shadowed(new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.16), trimM));
    rail.position.set(side * 2.25, 0.92, -2.05);
    archGroup.add(rail);
    for (let b = 0; b < 5; b++) {
      const bal = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.04, 0.92, 10), wallM));
      bal.position.set(side * (1.55 + b * 0.34), 0.46, -2.05);
      archGroup.add(bal);
    }
  }
  stylizeComicGroup(archGroup, { shadowTint: '#8C624A', warmRim: '#FFE6BE', inkStr: 0.58 });
  scene.add(archGroup);

  _addGodRays(scene, '#FFE8BA', 4, -1.35);
  _addBokehOrbs(scene, ['#FFECC4', '#FFD290', '#FFF8E8'], [[-1.7, 2.3, -2.9, 0.26], [1.4, 2.6, -3.1, 0.30], [-0.5, 1.5, -2.8, 0.18], [1.8, 1.4, -2.7, 0.22]]);
  const dust = FX.particleSystem({ count: 55, mode: 'embers', color: '#FFE2A8', size: 0.015, spread: [3.6, 2.6, 3.0], center: [0, 1.35, -0.6], speed: 0.18 });
  if (dust.mat) { dust.mat.blending = THREE.AdditiveBlending; dust.mat.opacity = 0.42; }
  scene.add(dust.points);

  const lights = lightRig(scene, {
    key: '#FFE8CA', keyI: 3.10, keyPos: [2.4, 3.6, 3.4],
    fillCol: '#C2DCF8', fillI: 1.55, fillPos: [-2.6, 2.2, 3.4],
    rimCol: '#FFD69A', rimI: 1.25, rimPos: [-2.4, 2.9, -2.6],
    accentCol: '#7AC0EE', accentI: 0.72, accentPos: [2.4, 2.6, -2.4],
    sky: '#FFE6C4', ground: '#6A442E', hemiI: 1.05, shadowBox: 3.6, target: [0, 1.05, 0],
  });
  return { scene, lights, update(t = 0) { dust.update(t); } };
}

/**
 * Populated World #2 — Warm Terracotta & Walnut Study Library (populated shelves, lamp glow, warm drafting bay).
 */
export function cozyLibrary(E, opts = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('warm') : E.envMap;
  scene.environmentIntensity = 0.56;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#2C1E1A');
    gr.addColorStop(0.45, '#5C3A2C');
    gr.addColorStop(1.0, '#281814');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#482E24', 0.028);

  const floor = FX.texturedFloor({ preset: 'wood', color: '#7E4E2E', size: 22, repeat: [6, 6], roughness: 0.44, metalness: 0.08, clearcoat: 0.28 });
  scene.add(floor);

  const studyGroup = new THREE.Group();
  const woodM = pbrMaterial('wood', { color: '#4A2B1E', roughness: 0.52, metalness: 0.06 });
  const bookCols = ['#2C7894', '#BA4436', '#D49830', '#487A4C', '#6A488C', '#C86E34'];
  for (const bx of [-1.75, 1.75]) {
    const caseBack = shadowed(new THREE.Mesh(new THREE.BoxGeometry(1.55, 3.6, 0.36), woodM));
    caseBack.position.set(bx, 1.8, -3.15);
    studyGroup.add(caseBack);
    for (let s = 0; s < 4; s++) {
      const sy = 0.65 + s * 0.68;
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.05, 0.42), woodM);
      shelf.position.set(bx, sy, -2.98);
      studyGroup.add(shelf);
      for (let k = 0; k < 7; k++) {
        const bh = 0.32 + ((k * 17 + s * 31) % 14) * 0.014;
        const bk = new THREE.Mesh(new THREE.BoxGeometry(0.11, bh, 0.26), std(bookCols[(k + s) % bookCols.length], 0.72));
        bk.position.set(bx - 0.54 + k * 0.175, sy + bh * 0.5 + 0.025, -2.95);
        studyGroup.add(bk);
      }
    }
  }
  const win = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 3.1), new THREE.MeshStandardMaterial({ color: '#9EC8EE', emissive: '#6AA4D8', emissiveIntensity: 0.65 }));
  win.position.set(0, 2.05, -3.38);
  studyGroup.add(win);
  const pedestal = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, 0.74, 24), woodM));
  pedestal.position.set(0, 0.37, -1.65);
  studyGroup.add(pedestal);
  const lampShade = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.18, 20), new THREE.MeshStandardMaterial({ color: '#FFE0A4', emissive: '#FFAA48', emissiveIntensity: 0.55 }));
  lampShade.position.set(-0.92, 1.48, -2.35);
  studyGroup.add(lampShade);
  stylizeComicGroup(studyGroup, { shadowTint: '#5A3A32', warmRim: '#FFD496', inkStr: 0.62 });
  scene.add(studyGroup);

  _addGodRays(scene, '#B4DCFF', 2, -0.45);
  _addBokehOrbs(scene, ['#FFD288', '#98D0FF'], [[-1.1, 1.6, -2.35, 0.22], [1.1, 2.2, -2.8, 0.26], [0.2, 2.5, -3.1, 0.24]]);
  const dust = FX.particleSystem({ count: 40, mode: 'embers', color: '#FFDCA0', size: 0.013, spread: [3.2, 2.4, 2.6], center: [0, 1.3, -0.6], speed: 0.14 });
  if (dust.mat) { dust.mat.blending = THREE.AdditiveBlending; dust.mat.opacity = 0.36; }
  scene.add(dust.points);

  const lights = lightRig(scene, {
    key: '#FFDCAE', keyI: 2.85, keyPos: [-2.2, 3.2, 3.2],
    fillCol: '#98C4EE', fillI: 1.42, fillPos: [2.4, 2.1, 3.4],
    rimCol: '#FFBA64', rimI: 1.15, rimPos: [-2.2, 2.7, -2.4],
    accentCol: '#6AAEF0', accentI: 0.70, accentPos: [1.8, 2.5, -2.6],
    sky: '#C6A898', ground: '#482B1E', hemiI: 0.92, shadowBox: 3.4, target: [0, 1.05, 0],
  });
  return { scene, lights, update(t = 0) { dust.update(t); } };
}

/**
 * Populated World #3 — Daylight Creator Loft Workshop (clean sunlit windows, workbenches, shelving & glass).
 */
export function modernLoftLab(E, opts = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('tonyLab') : E.envMap;
  scene.environmentIntensity = 0.62;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#D4E8FA');
    gr.addColorStop(0.55, '#96B8D8');
    gr.addColorStop(1.0, '#3C546E');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#8CB0D0', 0.020);

  const floor = FX.texturedFloor({ preset: 'labFloor', color: '#8CA0B6', size: 22, repeat: [6, 6], roughness: 0.48, metalness: 0.16, clearcoat: 0.18 });
  scene.add(floor);

  const workshop = new THREE.Group();
  const slateM = pbrMaterial('brushedDark', { color: '#46586C', roughness: 0.50, metalness: 0.42 });
  const oakM = pbrMaterial('wood', { color: '#B47C4E', roughness: 0.46, metalness: 0.04 });
  const dayPaneM = new THREE.MeshStandardMaterial({ color: '#F0F8FF', emissive: '#B8E0FF', emissiveIntensity: 0.72 });
  for (const wx of [-1.5, 0, 1.5]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 3.2), dayPaneM);
    w.position.set(wx, 2.05, -3.35);
    workshop.add(w);
    const frame = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.11, 3.4, 0.16), slateM));
    frame.position.set(wx + 0.62, 2.05, -3.28);
    workshop.add(frame);
  }
  const bench = shadowed(new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.10, 0.68), oakM));
  bench.position.set(0, 0.78, -2.25);
  workshop.add(bench);
  const leg = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.78, 0.56), slateM));
  for (const lx of [-1.15, 1.15]) { const l = leg.clone(); l.position.set(lx, 0.39, -2.25); workshop.add(l); }
  const flasks = testTubeRack();
  flasks.position.set(0.75, 0.83, -2.18);
  flasks.scale.setScalar(1.35);
  workshop.add(flasks);
  const scr = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.34, 0.04), new THREE.MeshStandardMaterial({ color: '#1A344C', emissive: '#38A8D8', emissiveIntensity: 0.35 }));
  scr.position.set(-0.78, 1.06, -2.22);
  scr.rotation.y = 0.25;
  workshop.add(scr);
  stylizeComicGroup(workshop, { shadowTint: '#5E7492', warmRim: '#FFF0D8', inkStr: 0.60 });
  scene.add(workshop);

  _addGodRays(scene, '#DCF0FF', 3, -0.9);
  const motes = FX.particleSystem({ count: 48, mode: 'sparks', color: '#BCE8FF', size: 0.013, spread: [3.2, 2.4, 2.4], center: [0, 1.35, -0.5], speed: 0.24 });
  if (motes.mat) { motes.mat.blending = THREE.NormalBlending; motes.mat.opacity = 0.34; }
  scene.add(motes.points);

  const lights = lightRig(scene, {
    key: '#FFF2DC', keyI: 3.0, keyPos: [2.2, 3.6, 3.4],
    fillCol: '#C8E2FA', fillI: 1.65, fillPos: [-2.6, 2.2, 3.4],
    rimCol: '#88D4F8', rimI: 1.10, rimPos: [-2.4, 2.8, -2.4],
    accentCol: '#FFD89A', accentI: 0.72, accentPos: [2.4, 2.6, -2.2],
    sky: '#CBE4FA', ground: '#5E7084', hemiI: 1.08, shadowBox: 3.4, target: [0, 1.05, 0],
  });
  return { scene, lights, update(t = 0) { motes.update(t); } };
}

/**
 * Populated World #4 — Sunlit Coastal Pool / Pier Deck (bright daylight sky, turquoise rippling water & tile coping).
 */
export function coastalPoolside(E, opts = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('ocean') : E.envMap;
  scene.environmentIntensity = 0.68;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#64BEF2');
    gr.addColorStop(0.50, '#BCE6FA');
    gr.addColorStop(0.85, '#FCE8CE');
    gr.addColorStop(1.0, '#2A90B8');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#B8E4F8', 0.016);

  const deck = FX.texturedFloor({ preset: 'snow', color: '#E8E2D6', size: 12, repeat: [4, 4], roughness: 0.62, metalness: 0.04, clearcoat: 0.08 });
  deck.position.z = 1.6;
  scene.add(deck);
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 16),
    pbrMaterial('caustic', { color: '#2AC4DC', roughness: 0.16, metalness: 0.10, clearcoat: 0.68, repeat: [6, 5] }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, -0.04, -6.2);
  scene.add(water);
  const coping = shadowed(new THREE.Mesh(new THREE.BoxGeometry(10, 0.12, 0.34), std('#F4EEE2', 0.68)));
  coping.position.set(0, 0.04, -1.35);
  scene.add(coping);

  const pierGroup = new THREE.Group();
  const railM = pbrMaterial('wood', { color: '#C49058', roughness: 0.56 });
  for (const sx of [-2.4, -1.2, 1.2, 2.4]) {
    const post = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 1.35, 12), railM));
    post.position.set(sx, 0.64, -2.55);
    pierGroup.add(post);
  }
  const handrail = shadowed(new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.09, 0.12), railM));
  handrail.position.set(0, 1.15, -2.55);
  pierGroup.add(handrail);
  const buoy = new THREE.Mesh(new THREE.SphereGeometry(0.22, 18, 14), std('#FF5E48', 0.45));
  buoy.position.set(1.5, 0.05, -4.6);
  pierGroup.add(buoy);
  stylizeComicGroup(pierGroup, { shadowTint: '#528AA8', warmRim: '#FFF4CE', inkStr: 0.58 });
  scene.add(pierGroup);

  const spray = FX.particleSystem({ count: 55, mode: 'bubbles', color: '#E8FCFF', size: 0.015, spread: [3.6, 2.0, 2.8], center: [0, 1.0, -0.8], speed: 0.25 });
  if (spray.mat) { spray.mat.blending = THREE.NormalBlending; spray.mat.opacity = 0.42; }
  scene.add(spray.points);

  const lights = lightRig(scene, {
    key: '#FFF0D2', keyI: 3.15, keyPos: [2.6, 4.2, 3.2],
    fillCol: '#7CE4FA', fillI: 1.55, fillPos: [-2.4, 1.6, 3.2],
    rimCol: '#FFE09E', rimI: 1.15, rimPos: [-2.4, 2.8, -2.4],
    accentCol: '#48D0EC', accentI: 0.80, accentPos: [0, 0.4, -3.0],
    sky: '#AEE8FC', ground: '#30A4C4', hemiI: 1.12, shadowBox: 3.6, target: [0, 1.0, 0],
  });
  return { scene, lights, update(t = 0) { spray.update(t); buoy.position.y = 0.04 + Math.sin(t * 2.1) * 0.04; } };
}

/**
 * Populated World #5 — Golden-Hour Rooftop Skyline Terrace (warm sunset mist, skyline silhouette & string lights).
 */
export function rooftopTerrace(E, opts = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('warm') : E.envMap;
  scene.environmentIntensity = 0.62;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#446AA8');
    gr.addColorStop(0.45, '#E49C78');
    gr.addColorStop(0.82, '#FFD294');
    gr.addColorStop(1.0, '#7C6278');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#E8A682', 0.018);

  const floor = FX.texturedFloor({ preset: 'tarmac', color: '#787E8C', size: 16, repeat: [5, 5], roughness: 0.62, metalness: 0.10 });
  scene.add(floor);
  const skyline = new THREE.Group();
  const winTex = canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#6A7C98';
    g.fillRect(0, 0, w, h);
    for (let r = 0; r < 14; r++) {
      for (let c = 0; c < 4; c++) {
        g.fillStyle = ((r * 3 + c) % 5 === 0) ? '#FFE29C' : (((r + c) % 3 === 0) ? '#98D4F4' : '#4E6078');
        g.fillRect(10 + c * 28, 12 + r * 17, 16, 10);
      }
    }
  }, [1, 2], true);
  const bMat = new THREE.MeshStandardMaterial({ map: winTex, roughness: 0.58, metalness: 0.14 });
  for (let i = -5; i <= 5; i++) {
    const h = 2.6 + ((Math.abs(i * 19 + 7) % 5) * 0.95);
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.95, h, 0.95), bMat);
    tower.position.set(i * 1.25, h * 0.5 - 1.2, -6.5 - Math.abs(i) * 0.45);
    skyline.add(tower);
  }
  const railM = pbrMaterial('metal', { color: '#3E4858', roughness: 0.45 });
  const topRail = shadowed(new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.08, 0.10), railM));
  topRail.position.set(0, 1.05, -2.05);
  skyline.add(topRail);
  for (const sx of [-2.0, -1.0, 0, 1.0, 2.0]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.05, 0.06), railM);
    post.position.set(sx, 0.525, -2.05);
    skyline.add(post);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), new THREE.MeshStandardMaterial({ color: '#FFF0C2', emissive: '#FFB84C', emissiveIntensity: 0.85 }));
    bulb.position.set(sx, 2.85 + Math.abs(sx) * 0.12, -2.15);
    skyline.add(bulb);
  }
  stylizeComicGroup(skyline, { shadowTint: '#6A5878', warmRim: '#FFD898', inkStr: 0.58 });
  scene.add(skyline);

  _addBokehOrbs(scene, ['#FFE09C', '#FFB48A', '#FFECA8'], [[-1.6, 2.7, -3.2, 0.24], [1.6, 2.5, -3.4, 0.28], [0.2, 2.9, -3.8, 0.22]]);
  const motes = FX.particleSystem({ count: 44, mode: 'embers', color: '#FFD89A', size: 0.014, spread: [3.6, 2.4, 2.4], center: [0, 1.4, -0.5], speed: 0.16 });
  if (motes.mat) { motes.mat.blending = THREE.AdditiveBlending; motes.mat.opacity = 0.36; }
  scene.add(motes.points);

  const lights = lightRig(scene, {
    key: '#FFD49A', keyI: 3.05, keyPos: [2.8, 3.2, 3.0],
    fillCol: '#88B4E8', fillI: 1.50, fillPos: [-2.6, 2.2, 3.4],
    rimCol: '#FFAA68', rimI: 1.28, rimPos: [-2.2, 2.7, -2.6],
    accentCol: '#FFD69E', accentI: 0.72, accentPos: [2.2, 2.5, -2.4],
    sky: '#E8A888', ground: '#5A4A5C', hemiI: 1.02, shadowBox: 3.4, target: [0, 1.05, 0],
  });
  return { scene, lights, update(t = 0) { motes.update(t); } };
}

/**
 * Populated World #6 — Sun-Pierced Turquoise Underwater Grotto (sunlight shafts through shallow water + sand & coral).
 */
export function underwaterGrotto(E, opts = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('ocean') : E.envMap;
  scene.environmentIntensity = 0.60;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#72E6FA');
    gr.addColorStop(0.45, '#20A0C8');
    gr.addColorStop(1.0, '#0C4868');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#1C88B0', 0.030);

  const seabed = FX.texturedFloor({ preset: 'caustic', color: '#38A2B8', size: 22, repeat: [6, 6], roughness: 0.62, metalness: 0.06, clearcoat: 0.14 });
  scene.add(seabed);

  const reef = new THREE.Group();
  const rockM = pbrMaterial('rock', { color: '#34687E', roughness: 0.85 });
  const coralCols = ['#FF7A68', '#F2B848', '#48D4C2'];
  for (let i = 0; i < 6; i++) {
    const ang = -1.2 + i * 0.48;
    const rx = Math.sin(ang) * 2.4, rz = -2.4 - Math.cos(ang) * 1.4;
    const rock = shadowed(new THREE.Mesh(new THREE.DodecahedronGeometry(0.48 + (i % 3) * 0.18, 1), rockM));
    rock.scale.set(1.2, 0.72, 1.0);
    rock.position.set(rx, 0.22, rz);
    reef.add(rock);
    const coral = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.42, 8), std(coralCols[i % coralCols.length], 0.65));
    coral.position.set(rx + 0.18, 0.45, rz + 0.1);
    coral.rotation.z = (i % 2 ? -0.18 : 0.18);
    reef.add(coral);
  }
  stylizeComicGroup(reef, { shadowTint: '#145072', warmRim: '#98F4FF', inkStr: 0.56 });
  scene.add(reef);

  _addGodRays(scene, '#B8FAFF', 4, -1.3);
  const bubbles = FX.particleSystem({ count: 95, mode: 'bubbles', color: '#CCF8FF', size: 0.020, spread: [3.6, 2.8, 2.8], center: [0, 1.3, -0.4], speed: 0.48 });
  if (bubbles.mat) { bubbles.mat.blending = THREE.AdditiveBlending; bubbles.mat.opacity = 0.52; }
  scene.add(bubbles.points);

  const lights = lightRig(scene, {
    key: '#B8F6FF', keyI: 3.0, keyPos: [1.8, 4.2, 2.8],
    fillCol: '#48C4E4', fillI: 1.45, fillPos: [-2.4, 1.6, 3.2],
    rimCol: '#88F0FF', rimI: 1.25, rimPos: [-2.2, 2.8, -2.2],
    accentCol: '#40E0C8', accentI: 0.70, accentPos: [2.2, 2.0, -2.4],
    sky: '#88EEFF', ground: '#104C6A', hemiI: 1.10, shadowBox: 3.4, target: [0, 1.05, 0],
  });
  return { scene, lights, update(t = 0) { bubbles.update(t); } };
}

/**
 * Populated World #7 — Painted Twilight Observatory Dome (teal-violet twilight cosmos + brass arches & gallery rail).
 */
export function observatoryDeck(E, opts = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('space') : E.envMap;
  scene.environmentIntensity = 0.58;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#1C346A');
    gr.addColorStop(0.45, '#3E68A8');
    gr.addColorStop(0.85, '#7294C8');
    gr.addColorStop(1.0, '#222E4E');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#3C5C96', 0.018);

  const floor = FX.texturedFloor({ preset: 'labFloor', color: '#4B5E7C', size: 22, repeat: [6, 6], roughness: 0.44, metalness: 0.24, clearcoat: 0.22 });
  scene.add(floor);
  const obs = new THREE.Group();
  const brassM = pbrMaterial('metal', { color: '#D8A24A', roughness: 0.36, metalness: 0.64 });
  const domeM = pbrMaterial('brushedDark', { color: '#3B4C6A', roughness: 0.48, metalness: 0.42 });
  for (let i = 0; i < 3; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(2.35 + i * 0.42, 0.05, 10, 48, Math.PI * 1.15), i % 2 === 0 ? domeM : brassM);
    rib.position.set(0, 0.55, -2.0 - i * 0.45);
    rib.rotation.z = -Math.PI * 0.08;
    obs.add(rib);
  }
  const rail = shadowed(new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.08, 0.14), brassM));
  rail.position.set(0, 0.96, -2.18);
  obs.add(rail);
  stylizeComicGroup(obs, { shadowTint: '#2E4670', warmRim: '#FFD894', inkStr: 0.58 });
  scene.add(obs);

  _addBokehOrbs(scene, ['#98E0FF', '#FFD894', '#C4A8FF'], [[-1.6, 2.6, -3.5, 0.24], [1.6, 2.7, -3.4, 0.28], [0.0, 2.9, -4.0, 0.22]]);
  const stars = FX.particleSystem({ count: 70, mode: 'stars', color: '#D8EEFF', size: 0.018, spread: [5.0, 3.2, 4.0], center: [0, 1.8, -1.5], speed: 0.20 });
  if (stars.mat) { stars.mat.blending = THREE.AdditiveBlending; stars.mat.opacity = 0.48; }
  scene.add(stars.points);

  const lights = lightRig(scene, {
    key: '#FFE4C2', keyI: 2.95, keyPos: [2.4, 3.6, 3.2],
    fillCol: '#8EC4FA', fillI: 1.50, fillPos: [-2.4, 2.0, 3.4],
    rimCol: '#FFD68A', rimI: 1.25, rimPos: [-2.2, 2.8, -2.4],
    accentCol: '#7AC8FF', accentI: 0.78, accentPos: [2.2, 2.6, -2.2],
    sky: '#7CA8E4', ground: '#2A3654', hemiI: 1.02, shadowBox: 3.4, target: [0, 1.05, 0],
  });
  return { scene, lights, update(t = 0) { stars.update(t); } };
}

// ═════════════════════════ X-RAY MATERIAL & DIAGNOSTIC BAY (Zero Glare, Razor-Sharp Contrast) ═════════════════════════
export function xrayMaterial(color = '#44B8D4', strength = 1) {
  return new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(color) }, uS: { value: Math.min(0.90, strength) } },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
    vertexShader: `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * wp;
        vW = wp.xyz;
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uCol;
      uniform float uS;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vW;
      void main() {
        float s = clamp(uS, 0.35, 0.90);
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
        // Ultra-thin crisp cyan anatomical glass contour, near-zero cloudy center fill!
        float rim = pow(1.0 - ndv, 2.85);
        float hairline = pow(1.0 - ndv, 5.6);
        float scan = 0.97 + 0.03 * sin(vW.y * 165.0);
        vec3 col = mix(uCol * 0.28, mix(uCol * 0.92, vec3(0.56, 0.88, 0.96), hairline * 0.45), rim) * scan;
        float alpha = clamp((0.024 + rim * 0.44 + hairline * 0.28) * s, 0.0, 0.64);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function diagnosticBulkheadTex() {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#122338';
    g.fillRect(0, 0, w, h);
    // Crisp dark blue-slate structural framing bays
    g.strokeStyle = 'rgba(62, 114, 146, 0.44)';
    g.lineWidth = 2;
    for (let x = 0; x <= w; x += 128) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
    for (let y = 0; y <= h; y += 128) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    }
    // Delicate vertical calibration ticks flanking outer margins only (center behind skeleton stays dark & pure!)
    g.strokeStyle = 'rgba(54, 122, 146, 0.32)';
    for (let y = 24; y < h - 24; y += 12) {
      const maj = y % 60 === 0;
      g.lineWidth = maj ? 1.8 : 1.0;
      g.beginPath();
      g.moveTo(22, y); g.lineTo(maj ? 42 : 32, y);
      g.moveTo(w - 22, y); g.lineTo(w - (maj ? 42 : 32), y);
      g.stroke();
    }
    // Subtle bottom scale line
    g.strokeStyle = 'rgba(54, 122, 146, 0.22)';
    g.beginPath(); g.moveTo(48, h - 36); g.lineTo(w - 48, h - 36); g.stroke();
  }, [1, 1], false);
}

export function xrayStage(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('lab') : E.envMap;
  scene.environmentIntensity = 0.52;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#081426');
    gr.addColorStop(0.50, '#0F2640');
    gr.addColorStop(1.0, '#081424');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#0A1C32', 0.028);

  // Normal clean studio lighting so Tony's opaque head, navy tee & internal organs keep crisp definition
  const lights = lightRig(scene, {
    key: '#E6F2FC', keyI: 2.58, keyPos: [2.2, 3.6, 3.3],
    fillCol: '#A8CCEA', fillI: 1.18, fillPos: [-2.4, 2.1, 3.5],
    rimCol: '#48B0CA', rimI: 0.78, rimPos: [-2.2, 2.6, -2.8],
    accentCol: '#5EACC6', accentI: 0.54, accentPos: [2.4, 2.4, -2.4],
    sky: '#7AB0D0', ground: '#14263A', hemiI: 0.74,
    shadowBox: 3.0, target: [0, 1.15, 0],
  });

  // Pre-compensated sRGB hexes target crisp slate CT bay floor #1E334C / side ribs #263B54
  const floor = FX.texturedFloor({ preset: 'labFloor', color: '#607C94', size: 22, repeat: [8, 8], roughness: 0.58, metalness: 0.28, clearcoat: 0.12 });
  floor.material.envMapIntensity = 0.54;
  scene.add(floor);
  const grid = draftingGridOverlay({ color: '#34849C', accent: '#4498B0', size: 16, major: 0.8, minor: 0.2, radiusFade: 6.5, opacity: 0.28 });
  scene.add(grid.mesh);

  // Matte blue-slate diagnostic bay bulkhead & architectural side ribs (ZERO bright halo rings!)
  const ribMat = pbrMaterial('brushedDark', { color: '#6C849B', roughness: 0.52, metalness: 0.56, clearcoat: 0.10, envMapIntensity: 0.56 });
  const bulkhead = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 4.2),
    new THREE.MeshStandardMaterial({ map: diagnosticBulkheadTex(), roughness: 0.86, metalness: 0.18 }),
  );
  bulkhead.position.set(0, 2.05, -2.95);
  bulkhead.receiveShadow = true;
  scene.add(bulkhead);
  for (const sx of [-1.85, 1.85]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.4, 0.26), ribMat);
    col.position.set(sx, 2.15, -2.75);
    scene.add(col);
  }
  const topLint = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.14, 0.24), ribMat);
  topLint.position.set(0, 3.65, -2.75);
  scene.add(topLint);

  // Preserved as invisible empty Groups so external callers mutating .scanRing / .beam never crash
  const scanRing = new THREE.Group();
  scanRing.visible = false;
  scene.add(scanRing);
  const beam = new THREE.Group();
  beam.visible = false;
  scene.add(beam);

  const motes = FX.particleSystem({ count: 55, mode: 'sparks', color: '#3E869E', size: 0.009, spread: [3.2, 2.3, 2.6], center: [0, 1.25, -0.4], speed: 0.24 });
  if (motes.mat) { motes.mat.blending = THREE.NormalBlending; motes.mat.opacity = 0.18; motes.mat.color.set('#3E869E'); }
  scene.add(motes.points);

  return {
    scene,
    lights,
    beam,
    scanRing,
    update(t = 0) {
      grid.mat.uniforms.uTime.value = t;
      motes.update(t);
    },
  };
}

// ── Medical Anatomy Procedural CanvasTextures (bones, lungs, heart, liver, stomach, colon, small bowel, kidneys, bladder) ──
function makeBoneTextures(key, baseRGB, ridgeRGB, grooveRGB) {
  return makeTexTriplet(
    key,
    256, 256,
    (g, w, h) => {
      g.fillStyle = `rgb(${baseRGB.join(',')})`;
      g.fillRect(0, 0, w, h);
      // Longitudinal cortical striations + subtle osteon pores
      for (let i = 0; i < 90; i++) {
        const y = detRand(i * 1.7 + 3) * h;
        g.strokeStyle = i % 2 === 0
          ? `rgba(${ridgeRGB.join(',')}, ${0.14 + detRand(i * 2.3) * 0.16})`
          : `rgba(${grooveRGB.join(',')}, ${0.16 + detRand(i * 3.1) * 0.18})`;
        g.lineWidth = 0.8 + detRand(i * 5.1) * 1.6;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.33, y + (detRand(i) - 0.5) * 6, w * 0.66, y + (detRand(i + 7) - 0.5) * 6, w, y);
        g.stroke();
      }
      // Subtle trabecular mineral stipple
      for (let i = 0; i < 320; i++) {
        const px = detRand(i * 4.3) * w;
        const py = detRand(i * 9.7) * h;
        g.fillStyle = `rgba(${grooveRGB.join(',')}, 0.12)`;
        g.fillRect(px, py, 2, 1.5);
      }
    },
    (g, w, h) => {
      g.fillStyle = '#808080';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) {
        const y = detRand(i * 1.7 + 3) * h;
        g.strokeStyle = i % 2 === 0 ? 'rgba(220,220,220,0.32)' : 'rgba(55,55,55,0.35)';
        g.lineWidth = 1.2 + detRand(i * 5.1) * 1.4;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
    },
    (g, w, h) => {
      g.fillStyle = '#929292';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 120; i++) {
        const y = detRand(i * 2.9) * h;
        g.fillStyle = i % 2 === 0 ? 'rgba(130,130,130,0.28)' : 'rgba(195,195,195,0.28)';
        g.fillRect(0, y, w, 2);
      }
    },
    [1, 1],
    true,
  );
}

function makeHeartTextures() {
  return makeTexTriplet(
    'anat-heart-tex',
    512, 512,
    (g, w, h) => {
      // Rich dark crimson myocardial gradient
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0.0, '#781726');
      gr.addColorStop(0.45, '#A62135');
      gr.addColorStop(1.0, '#6B1320');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
      // Helical cardiac muscle fiber striations
      for (let i = 0; i < 200; i++) {
        const x0 = detRand(i * 3.1) * w;
        const y0 = detRand(i * 7.3) * h;
        g.strokeStyle = i % 3 === 0 ? 'rgba(218, 92, 108, 0.22)' : 'rgba(62, 10, 18, 0.34)';
        g.lineWidth = 1.4 + detRand(i * 1.9) * 2.2;
        g.beginPath();
        g.moveTo(x0, y0);
        g.quadraticCurveTo(x0 + 48, y0 + 26, x0 + 96, y0 + 62);
        g.stroke();
      }
      // Epicardial fat deposits tucked along interventricular sulcus
      g.strokeStyle = 'rgba(204, 152, 92, 0.34)';
      g.lineWidth = 14;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(w * 0.44, h * 0.14);
      g.bezierCurveTo(w * 0.48, h * 0.42, w * 0.56, h * 0.68, w * 0.60, h * 0.88);
      g.stroke();
      // Branching red coronary arteries & blue cardiac veins
      const drawVessel = (pts, col, lw) => {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.beginPath();
        pts.forEach(([px, py], idx) => (idx === 0 ? g.moveTo(px * w, py * h) : g.lineTo(px * w, py * h)));
        g.stroke();
      };
      drawVessel([[0.45, 0.16], [0.47, 0.36], [0.53, 0.58], [0.59, 0.86]], '#DF3A4C', 4.5);
      drawVessel([[0.47, 0.36], [0.34, 0.48], [0.22, 0.64]], '#D63242', 2.8);
      drawVessel([[0.53, 0.58], [0.70, 0.66], [0.80, 0.78]], '#D63242', 2.6);
      drawVessel([[0.47, 0.18], [0.50, 0.39], [0.56, 0.60], [0.62, 0.84]], '#3A6EC4', 3.4);
      drawVessel([[0.50, 0.39], [0.65, 0.48], [0.76, 0.55]], '#3464B8', 2.2);
      drawVessel([[0.45, 0.24], [0.28, 0.32], [0.16, 0.46]], '#DF3A4C', 2.6);
    },
    (g, w, h) => {
      g.fillStyle = '#7C7C7C';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 180; i++) {
        const x0 = detRand(i * 3.1) * w, y0 = detRand(i * 7.3) * h;
        g.strokeStyle = i % 2 === 0 ? 'rgba(180,180,180,0.28)' : 'rgba(55,55,55,0.32)';
        g.lineWidth = 2.0;
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + 82, y0 + 50); g.stroke();
      }
      g.strokeStyle = '#E8E8E8';
      g.lineWidth = 6;
      g.beginPath(); g.moveTo(w * 0.45, h * 0.16); g.lineTo(w * 0.53, h * 0.58); g.lineTo(w * 0.59, h * 0.86); g.stroke();
      g.lineWidth = 4;
      g.beginPath(); g.moveTo(w * 0.47, h * 0.36); g.lineTo(w * 0.22, h * 0.64); g.stroke();
      g.beginPath(); g.moveTo(w * 0.53, h * 0.58); g.lineTo(w * 0.80, h * 0.78); g.stroke();
    },
    (g, w, h) => {
      g.fillStyle = '#767676';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 140; i++) {
        g.fillStyle = i % 2 === 0 ? 'rgba(98,98,98,0.3)' : 'rgba(148,148,148,0.3)';
        g.fillRect(detRand(i * 2.1) * w, detRand(i * 5.7) * h, 14, 10);
      }
    },
    [1, 1],
    false,
  );
}

function makeLiverTextures() {
  return makeTexTriplet(
    'anat-liver-tex',
    256, 256,
    (g, w, h) => {
      g.fillStyle = '#7D2C26';
      g.fillRect(0, 0, w, h);
      // Hepatic lobule mottling
      for (let i = 0; i < 360; i++) {
        const px = detRand(i * 4.1) * w, py = detRand(i * 7.9) * h;
        const r = 3 + detRand(i * 2.3) * 8;
        g.fillStyle = i % 2 === 0 ? 'rgba(156, 66, 56, 0.22)' : 'rgba(72, 18, 16, 0.28)';
        g.beginPath(); g.arc(px, py, r, 0, Math.PI * 2); g.fill();
      }
      // Subtle falciform ligament fissure crease separating left/right lobes
      g.strokeStyle = 'rgba(202, 160, 144, 0.45)';
      g.lineWidth = 4;
      g.beginPath(); g.moveTo(w * 0.62, 0); g.quadraticCurveTo(w * 0.58, h * 0.5, w * 0.63, h); g.stroke();
      g.strokeStyle = 'rgba(42, 10, 10, 0.55)';
      g.lineWidth = 6;
      g.beginPath(); g.moveTo(w * 0.60, 0); g.quadraticCurveTo(w * 0.56, h * 0.5, w * 0.61, h); g.stroke();
    },
    (g, w, h) => {
      g.fillStyle = '#808080';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 240; i++) {
        g.fillStyle = i % 2 === 0 ? 'rgba(165,165,165,0.28)' : 'rgba(90,90,90,0.28)';
        g.beginPath(); g.arc(detRand(i * 4.1) * w, detRand(i * 7.9) * h, 4 + detRand(i) * 5, 0, Math.PI * 2); g.fill();
      }
      g.strokeStyle = '#202020'; g.lineWidth = 8;
      g.beginPath(); g.moveTo(w * 0.61, 0); g.lineTo(w * 0.61, h); g.stroke();
    },
    (g, w, h) => {
      g.fillStyle = '#828282'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 160; i++) {
        g.fillStyle = 'rgba(128,128,128,0.35)';
        g.beginPath(); g.arc(detRand(i * 5.1) * w, detRand(i * 3.7) * h, 8, 0, Math.PI * 2); g.fill();
      }
    },
    [1, 1],
    false,
  );
}

function makeStomachTextures() {
  return makeTexTriplet(
    'anat-stomach-tex',
    256, 256,
    (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, w, h);
      gr.addColorStop(0.0, '#D48A5A');
      gr.addColorStop(0.55, '#BE6C42');
      gr.addColorStop(1.0, '#9E5434');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
      // Longitudinal gastric rugae folds & shading creases
      for (let i = 0; i < 14; i++) {
        const x = (i + 0.5) * (w / 14);
        g.strokeStyle = 'rgba(104, 42, 22, 0.36)';
        g.lineWidth = 5;
        g.beginPath();
        g.moveTo(x, 0);
        g.bezierCurveTo(x - 16, h * 0.35, x + 22, h * 0.72, x + 4, h);
        g.stroke();
        g.strokeStyle = 'rgba(240, 178, 128, 0.32)';
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(x + 4, 0);
        g.bezierCurveTo(x - 12, h * 0.35, x + 26, h * 0.72, x + 8, h);
        g.stroke();
      }
      // Fine surface subserosal capillaries
      for (let i = 0; i < 22; i++) {
        const px = detRand(i * 3.9) * w, py = detRand(i * 8.1) * h;
        g.strokeStyle = 'rgba(162, 48, 42, 0.25)';
        g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(px, py); g.lineTo(px + 28, py + 12); g.stroke();
      }
    },
    (g, w, h) => {
      g.fillStyle = '#707070';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 14; i++) {
        const x = (i + 0.5) * (w / 14);
        g.strokeStyle = '#383838'; g.lineWidth = 7;
        g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x - 16, h * 0.35, x + 22, h * 0.72, x + 4, h); g.stroke();
        g.strokeStyle = '#CECECE'; g.lineWidth = 4;
        g.beginPath(); g.moveTo(x + 5, 0); g.bezierCurveTo(x - 11, h * 0.35, x + 27, h * 0.72, x + 9, h); g.stroke();
      }
    },
    (g, w, h) => {
      g.fillStyle = '#848484'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 14; i++) {
        const x = (i + 0.5) * (w / 14);
        g.strokeStyle = '#B8B8B8'; g.lineWidth = 4;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 4, h); g.stroke();
      }
    },
    [1, 1],
    false,
  );
}

function makeBowelTextures(key, baseHex, shadeHex, hiHex, segs = 28, band = true) {
  return makeTexTriplet(
    key,
    512, 128,
    (g, w, h) => {
      g.fillStyle = baseHex;
      g.fillRect(0, 0, w, h);
      const sw = w / segs;
      for (let i = 0; i < segs; i++) {
        const x0 = i * sw;
        const gr = g.createLinearGradient(x0, 0, x0 + sw, 0);
        gr.addColorStop(0.0, shadeHex);
        gr.addColorStop(0.22, baseHex);
        gr.addColorStop(0.55, hiHex);
        gr.addColorStop(0.84, baseHex);
        gr.addColorStop(1.0, shadeHex);
        g.fillStyle = gr;
        g.fillRect(x0, 0, sw + 1, h);
      }
      if (band) {
        // Longitudinal taenia coli muscular ribbon running down colon
        g.fillStyle = 'rgba(232, 186, 174, 0.30)';
        g.fillRect(0, h * 0.43, w, h * 0.14);
        g.strokeStyle = 'rgba(110, 42, 38, 0.25)';
        g.lineWidth = 1.5;
        g.strokeRect(0, h * 0.43, w, h * 0.14);
      }
      for (let i = 0; i < 65; i++) {
        const x = detRand(i * 5.3) * w;
        g.strokeStyle = 'rgba(150, 46, 48, 0.20)';
        g.lineWidth = 1.0;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (detRand(i) - 0.5) * 18, h); g.stroke();
      }
    },
    (g, w, h) => {
      g.fillStyle = '#808080';
      g.fillRect(0, 0, w, h);
      const sw = w / segs;
      for (let i = 0; i < segs; i++) {
        const x0 = i * sw;
        const gr = g.createLinearGradient(x0, 0, x0 + sw, 0);
        gr.addColorStop(0.0, '#1C1C1C');
        gr.addColorStop(0.45, '#E4E4E4');
        gr.addColorStop(1.0, '#1C1C1C');
        g.fillStyle = gr;
        g.fillRect(x0, 0, sw + 1, h);
      }
    },
    (g, w, h) => {
      g.fillStyle = '#909090';
      g.fillRect(0, 0, w, h);
      const sw = w / segs;
      for (let i = 0; i < segs; i++) {
        g.fillStyle = '#C4C4C4';
        g.fillRect(i * sw - 2, 0, 4, h);
      }
    },
    [1, 1],
    true,
  );
}

function makeKidneyTextures() {
  return makeTexTriplet(
    'anat-kidney-tex',
    256, 256,
    (g, w, h) => {
      g.fillStyle = '#8B2C38';
      g.fillRect(0, 0, w, h);
      // Renal capsule fine lobulation shading & vascular hilum crease
      for (let i = 0; i < 180; i++) {
        g.fillStyle = i % 2 === 0 ? 'rgba(176, 70, 82, 0.22)' : 'rgba(72, 16, 24, 0.28)';
        g.beginPath();
        g.arc(detRand(i * 3.7) * w, detRand(i * 6.9) * h, 4 + detRand(i) * 10, 0, Math.PI * 2);
        g.fill();
      }
      for (let i = 1; i < 5; i++) {
        g.strokeStyle = 'rgba(58, 12, 18, 0.34)';
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(0, (i / 5) * h);
        g.quadraticCurveTo(w * 0.5, (i / 5) * h + 12, w, (i / 5) * h - 6);
        g.stroke();
      }
    },
    (g, w, h) => {
      g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
      for (let i = 1; i < 5; i++) {
        g.strokeStyle = '#383838'; g.lineWidth = 5;
        g.beginPath(); g.moveTo(0, (i / 5) * h); g.quadraticCurveTo(w * 0.5, (i / 5) * h + 12, w, (i / 5) * h - 6); g.stroke();
      }
    },
    (g, w, h) => { g.fillStyle = '#7E7E7E'; g.fillRect(0, 0, w, h); },
    [1, 1],
    false,
  );
}

function makeBladderTextures() {
  return makeTexTriplet(
    'anat-bladder-tex',
    256, 256,
    (g, w, h) => {
      g.fillStyle = '#CC8440';
      g.fillRect(0, 0, w, h);
      // Crisscrossing detrusor smooth muscle bundles
      for (let i = 0; i < 65; i++) {
        const x = detRand(i * 2.3) * w, y = detRand(i * 5.1) * h;
        g.strokeStyle = i % 2 === 0 ? 'rgba(138, 72, 22, 0.30)' : 'rgba(242, 192, 122, 0.28)';
        g.lineWidth = 2.0;
        g.beginPath(); g.moveTo(x - 24, y - 16); g.lineTo(x + 24, y + 16); g.stroke();
        g.beginPath(); g.moveTo(x - 24, y + 16); g.lineTo(x + 24, y - 16); g.stroke();
      }
    },
    (g, w, h) => {
      g.fillStyle = '#7C7C7C'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 60; i++) {
        const x = detRand(i * 2.3) * w, y = detRand(i * 5.1) * h;
        g.strokeStyle = '#BABABA'; g.lineWidth = 2.2;
        g.beginPath(); g.moveTo(x - 20, y - 12); g.lineTo(x + 20, y + 12); g.stroke();
      }
    },
    (g, w, h) => { g.fillStyle = '#888888'; g.fillRect(0, 0, w, h); },
    [1, 1],
    false,
  );
}

// ── Medical Anatomy Geometry Helpers (strictly contained inside human.spine local space) ──
function anatTubeGeo(points, rFn, tubularSegs = 24, radialSegs = 10, upRefVec = [0, 1, 0]) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const upRef = new THREE.Vector3(...upRefVec).normalize();
  const pos = [], uvs = [], idx = [], centers = [];
  let prevN = null;

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    const c = curve.getPointAt(u);
    const tan = curve.getTangentAt(u).normalize();
    let n;
    if (upRefVec) {
      const proj = upRef.clone().addScaledVector(tan, -upRef.dot(tan));
      if (proj.lengthSq() > 1e-4) {
        n = proj.normalize();
      } else if (prevN) {
        n = prevN.clone().addScaledVector(tan, -prevN.dot(tan)).normalize();
      } else {
        n = new THREE.Vector3(1, 0, 0).addScaledVector(tan, -tan.x).normalize();
      }
    } else {
      n = prevN ? prevN.clone().addScaledVector(tan, -prevN.dot(tan)).normalize()
        : new THREE.Vector3(0, 1, 0).addScaledVector(tan, -tan.y).normalize();
    }
    prevN = n.clone();
    const b = new THREE.Vector3().crossVectors(tan, n).normalize();
    const rRaw = rFn(u);
    const rN = Math.max(0.0006, Array.isArray(rRaw) ? rRaw[0] : rRaw);
    const rB = Math.max(0.0006, Array.isArray(rRaw) ? rRaw[1] : rRaw);
    centers.push(c);
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(
        c.x + n.x * ca * rN + b.x * sa * rB,
        c.y + n.y * ca * rN + b.y * sa * rB,
        c.z + n.z * ca * rN + b.z * sa * rB,
      );
      uvs.push(u, j / radialSegs);
    }
  }

  const stride = radialSegs + 1;
  const midI = Math.floor(tubularSegs * 0.5);
  const ia = midI * stride, ib = (midI + 1) * stride, ic = midI * stride + 1;
  const pA = new THREE.Vector3(pos[ia * 3], pos[ia * 3 + 1], pos[ia * 3 + 2]);
  const pB = new THREE.Vector3(pos[ib * 3], pos[ib * 3 + 1], pos[ib * 3 + 2]);
  const pC = new THREE.Vector3(pos[ic * 3], pos[ic * 3 + 1], pos[ic * 3 + 2]);
  const triN = pB.clone().sub(pA).cross(pC.clone().sub(pA));
  const outV = pA.clone().add(pB).add(pC).multiplyScalar(1 / 3).sub(centers[midI]);
  const flip = triN.dot(outV) < 0;

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j, b = (i + 1) * stride + j, c = (i + 1) * stride + (j + 1), d = i * stride + (j + 1);
      if (flip) idx.push(a, d, b, b, d, c);
      else idx.push(a, b, d, b, c, d);
    }
  }
  const sC = pos.length / 3;
  pos.push(centers[0].x, centers[0].y, centers[0].z); uvs.push(0, 0.5);
  const eC = pos.length / 3;
  pos.push(centers[tubularSegs].x, centers[tubularSegs].y, centers[tubularSegs].z); uvs.push(1, 0.5);
  for (let j = 0; j < radialSegs; j++) {
    if (flip) idx.push(sC, j, j + 1);
    else idx.push(sC, j + 1, j);
    const base = tubularSegs * stride;
    if (flip) idx.push(eC, base + j + 1, base + j);
    else idx.push(eC, base + j, base + j + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

const _insidesCache = new Map();
function cachedMesh(key, f, bounds, step, uvMode = 'front') {
  if (!_insidesCache.has(key)) {
    const geo = mesh(f, bounds, step);
    assignBoxCylUV(geo, uvMode);
    _insidesCache.set(key, geo);
  }
  return _insidesCache.get(key);
}

/**
 * Medical-grade 3D X-Ray torso skeleton & internal organs with procedural anatomical CanvasTextures.
 * Strictly contained inside Tony's torso/shoulder/pelvis shell; bone/organ emissive <= 0.16, zero glare!
 */
export function insides() {
  const g = new THREE.Group();
  const skeleton = new THREE.Group();
  const spine = new THREE.Group();
  const ribs = new THREE.Group();
  const pelvis = new THREE.Group();
  const trachea = new THREE.Group();
  const heart = new THREE.Group();
  const intestines = new THREE.Group();
  const kidneys = new THREE.Group();
  const vessels = new THREE.Group();

  // Procedural Anatomical Textures
  const corticalTex = makeBoneTextures('anat-bone', [208, 224, 234], [238, 246, 252], [116, 152, 174]);
  const cartTex = makeBoneTextures('anat-cart', [92, 168, 192], [148, 206, 224], [48, 108, 128]);
  const heartTex = makeHeartTextures();
  const liverTex = makeLiverTextures();
  const stomachTex = makeStomachTextures();
  const colonTex = makeBowelTextures('anat-colon', '#B86258', '#78342E', '#D47F74', 24, true);
  const smallTex = makeBowelTextures('anat-small', '#CD8476', '#8E4E44', '#E09E90', 36, false);
  const kidneyTex = makeKidneyTextures();
  const bladderTex = makeBladderTextures();

  // ── Controlled Matte Clinical Materials (emissiveIntensity <= 0.16, ZERO bloom washout!) ──
  const boneMat = new THREE.MeshStandardMaterial({
    map: corticalTex.map,
    bumpMap: corticalTex.bumpMap,
    bumpScale: 0.0022,
    roughnessMap: corticalTex.roughnessMap,
    color: '#D2E2EC',
    emissive: '#1C5268',
    emissiveIntensity: 0.14,
    roughness: 0.56,
    metalness: 0.04,
  });
  const ribBoneMat = new THREE.MeshStandardMaterial({
    map: corticalTex.map,
    bumpMap: corticalTex.bumpMap,
    bumpScale: 0.0018,
    roughnessMap: corticalTex.roughnessMap,
    color: '#B8DAE8',
    emissive: '#1A4E66',
    emissiveIntensity: 0.13,
    roughness: 0.54,
    metalness: 0.04,
    transparent: true,
    opacity: 0.74,
    depthWrite: false,
  });
  const cartilageMat = new THREE.MeshStandardMaterial({
    map: cartTex.map,
    bumpMap: cartTex.bumpMap,
    bumpScale: 0.0014,
    color: '#62B2C8',
    emissive: '#1A5268',
    emissiveIntensity: 0.12,
    roughness: 0.48,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  const sternumMat = new THREE.MeshStandardMaterial({
    map: corticalTex.map,
    bumpMap: corticalTex.bumpMap,
    bumpScale: 0.0020,
    color: '#C0DFEC',
    emissive: '#1C546A',
    emissiveIntensity: 0.14,
    roughness: 0.52,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  const discMat = new THREE.MeshStandardMaterial({
    map: cartTex.map,
    color: '#4696AE',
    emissive: '#16465A',
    emissiveIntensity: 0.14,
    roughness: 0.52,
    transparent: true,
    opacity: 0.78,
  });
  const scapulaMat = new THREE.MeshStandardMaterial({
    map: corticalTex.map,
    color: '#A8D0E4',
    emissive: '#184860',
    emissiveIntensity: 0.10,
    roughness: 0.58,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });

  // ── 1. Articulated Spine (C1–C7, T1–T12, L1–L5, Discs, Processes & Sacrum) ──
  const spineCenterZ = (y) => {
    if (y >= 0.44) return -0.020 - 0.018 * (1 - Math.min(1, (y - 0.44) / 0.10));
    if (y >= 0.17) {
      const u = (y - 0.17) / 0.27;
      return -0.046 - 0.014 * Math.sin(u * Math.PI);
    }
    const u = Math.max(0, Math.min(1, (y + 0.01) / 0.18));
    return -0.052 + 0.014 * Math.sin(u * Math.PI);
  };

  const vSpecs = [
    ...Array.from({ length: 7 }, (_, i) => ({ y: 0.545 - i * 0.016, r: 0.0105 + i * 0.0007, h: 0.0105, tp: 0.019 + i * 0.001, spLen: 0.014, spDrop: -0.004 })),
    ...Array.from({ length: 12 }, (_, i) => ({ y: 0.431 - i * 0.023, r: 0.0155 + i * 0.00055, h: 0.0162, tp: 0.025 + Math.sin((i / 11) * Math.PI) * 0.005, spLen: 0.022, spDrop: -0.012 })),
    ...Array.from({ length: 5 }, (_, i) => ({ y: 0.150 - i * 0.031, r: 0.0220 + i * 0.0009, h: 0.0215, tp: 0.032, spLen: 0.020, spDrop: -0.005 })),
  ];

  const vBodyGeo = new THREE.CylinderGeometry(1, 1.04, 1, 14);
  const vDiscGeo = new THREE.CylinderGeometry(0.98, 0.98, 1, 14);
  const vSpinGeo = new THREE.CapsuleGeometry(0.0038, 1, 4, 8);

  vSpecs.forEach((v, i) => {
    const z = spineCenterZ(v.y);
    const body = new THREE.Mesh(vBodyGeo, boneMat);
    body.scale.set(v.r * 1.15, v.h, v.r * 0.88);
    body.position.set(0, v.y, z);
    spine.add(body);

    const sp = new THREE.Mesh(vSpinGeo, boneMat);
    sp.scale.set(1, v.spLen, 1);
    sp.position.set(0, v.y + v.spDrop * 0.45, z - v.r * 0.85 - v.spLen * 0.42);
    sp.rotation.x = Math.PI * 0.5 + (v.spDrop < -0.008 ? 0.58 : 0.25);
    spine.add(sp);

    const tp = new THREE.Mesh(new THREE.CapsuleGeometry(0.0032, v.tp * 2, 4, 8), boneMat);
    tp.rotation.z = Math.PI / 2;
    tp.position.set(0, v.y + 0.001, z - v.r * 0.62);
    spine.add(tp);

    if (i < vSpecs.length - 1) {
      const ny = vSpecs[i + 1].y;
      const nz = spineCenterZ(ny);
      const disc = new THREE.Mesh(vDiscGeo, discMat);
      disc.scale.set(v.r * 1.08, Math.max(0.004, (v.y - ny) - v.h * 0.88), v.r * 0.82);
      disc.position.set(0, (v.y + ny) * 0.5, (z + nz) * 0.5);
      spine.add(disc);
    }
  });

  const sacrumMesh = new THREE.Mesh(
    cachedMesh('anat-sacrum-v2', (p) => {
      const x = p[0], y = p[1], z = p[2];
      const u = Math.max(0, Math.min(1, (0.015 - y) / 0.115));
      const halfW = 0.046 * (1 - u * 0.72) + 0.004;
      const curveZ = -0.056 - Math.sin(u * Math.PI * 0.88) * 0.018 + u * 0.014;
      let d = ellipsoid([x, y, z], [0, -0.025, curveZ], [halfW, 0.058, 0.016]);
      d = smin(d, capsule(p, [0, -0.068, -0.060], [0, -0.096, -0.046], 0.011, 0.005), 0.014);
      for (const s of [-1, 1]) d = smin(d, ellipsoid(p, [s * 0.036, -0.006, -0.058], [0.024, 0.026, 0.016]), 0.016);
      d = smin(d, capsule(p, [0, 0.010, -0.072], [0, -0.068, -0.074], 0.0055, 0.0038), 0.008);
      for (const s of [-1, 1]) for (const fy of [-0.012, -0.034, -0.056]) d = ssub(d, sphere(p, [s * 0.017, fy, -0.050], 0.0052), 0.0028);
      return d;
    }, [[-0.075, -0.11, -0.095], [0.075, 0.028, -0.028]], 0.0045, 'front'),
    boneMat,
  );
  spine.add(sacrumMesh);

  // ── 2. Faceted 3-Part Sternum ──
  const sternumMesh = new THREE.Mesh(
    cachedMesh('anat-sternum-v3', (p) => {
      let d = rbox([p[0], p[1], p[2] - (0.37 - p[1]) * 0.13], [0, 0.418, 0.072], [0.026, 0.025, 0.0055], 0.005);
      d = ssub(d, sphere(p, [0, 0.448, 0.064], 0.013), 0.004);
      d = smin(d, rbox([p[0], p[1], p[2] - (0.37 - p[1]) * 0.06], [0, 0.344, 0.080], [0.0145, 0.056, 0.0050], 0.0045), 0.009);
      return d;
    }, [[-0.038, 0.278, 0.048], [0.038, 0.454, 0.098]], 0.0038, 'front'),
    sternumMat,
  );
  ribs.add(sternumMesh);
  const xiphoid = new THREE.Mesh(new THREE.ConeGeometry(0.0085, 0.026, 8), cartilageMat);
  xiphoid.rotation.x = Math.PI;
  xiphoid.scale.set(1.15, 1.0, 0.42);
  xiphoid.position.set(0, 0.276, 0.083);
  ribs.add(xiphoid);

  // ── 3. Clavicles & Scapulae ──
  for (const s of [-1, 1]) {
    const clavGeo = anatTubeGeo([
      [s * 0.024, 0.436, 0.062],
      [s * 0.064, 0.442, 0.061],
      [s * 0.114, 0.447, 0.036],
      [s * 0.158, 0.448, 0.004],
    ], (u) => {
      const endFlare = 1 + 0.36 * Math.exp(-Math.pow(u / 0.14, 2)) + 0.30 * Math.exp(-Math.pow((1 - u) / 0.14, 2));
      return [0.0056 * endFlare, 0.0070 * endFlare];
    }, 24, 10, [0, 1, 0]);
    skeleton.add(new THREE.Mesh(clavGeo, boneMat));

    const scapGeo = cachedMesh(`anat-scapula-v3-${s}`, (p) => {
      const sx = p[0] * s;
      const u = Math.max(0, Math.min(1, (0.432 - p[1]) / 0.155));
      const innerX = 0.056 + u * 0.034;
      const outerX = 0.144 - u * 0.054;
      const midX = (innerX + outerX) * 0.5;
      const halfW = Math.max(0.008, (outerX - innerX) * 0.5);
      const bladeZ = -0.072 + (sx - 0.095) * 0.14 + u * 0.008;
      let d = ellipsoid([sx, p[1], p[2]], [midX, p[1], bladeZ], [halfW, 0.022, 0.0050]);
      d = smax(d, p[1] - 0.432, 0.012);
      d = smax(d, -(p[1] - 0.278), 0.012);
      d = smin(d, capsule([sx, p[1], p[2]], [0.058, 0.400, -0.076], [0.150, 0.440, -0.028], 0.0055, 0.007), 0.010);
      d = smin(d, capsule([sx, p[1], p[2]], [0.150, 0.440, -0.028], [0.158, 0.446, -0.002], 0.0065, 0.007), 0.008);
      d = smin(d, ellipsoid([sx, p[1], p[2]], [0.148, 0.412, -0.018], [0.011, 0.017, 0.013]), 0.008);
      return d;
    }, s < 0 ? [[-0.172, 0.268, -0.096], [-0.044, 0.456, 0.010]] : [[0.044, 0.268, -0.096], [0.172, 0.456, 0.010]], 0.0065, 'front');
    skeleton.add(new THREE.Mesh(scapGeo, scapulaMat));
  }

  // ── 4. Tapered Anatomical 10-Pair Ribcage + Costal Cartilage Arch ──
  const ribSpecs = [
    [0.446, 0.432, 0.428, 0.082, -0.050, -0.006, 0.056, 0.022, 0.428, false],
    [0.426, 0.404, 0.398, 0.108, -0.064, -0.008, 0.069, 0.020, 0.398, false],
    [0.404, 0.376, 0.368, 0.126, -0.072, -0.006, 0.076, 0.017, 0.368, false],
    [0.381, 0.348, 0.340, 0.138, -0.077, -0.003, 0.080, 0.017, 0.340, false],
    [0.357, 0.320, 0.312, 0.145, -0.080,  0.000, 0.083, 0.017, 0.312, false],
    [0.333, 0.292, 0.286, 0.147, -0.080,  0.002, 0.084, 0.017, 0.286, false],
    [0.309, 0.264, 0.262, 0.145, -0.078,  0.002, 0.082, 0.016, 0.270, false],
    [0.284, 0.236, 0.228, 0.140, -0.074,  0.000, 0.076, 0.044, 0.264, true],
    [0.259, 0.212, 0.200, 0.132, -0.070, -0.004, 0.066, 0.068, 0.246, true],
    [0.234, 0.188, 0.178, 0.122, -0.066, -0.010, 0.052, 0.088, 0.224, true],
  ];

  ribSpecs.forEach(([yB, yL, yA, rx, zP, zL, zA, sX, sY, isFalse], idx) => {
    const thickV = 0.0052 + (idx === 0 ? 0.0006 : 0) - (idx > 7 ? 0.0006 : 0);
    const thickR = 0.0034;
    const zSpin = spineCenterZ(yB);
    for (const s of [-1, 1]) {
      const ccX = s * (isFalse ? rx * 0.78 : Math.max(sX + 0.028, rx * 0.56));
      const ccY = isFalse ? yA + 0.004 : yA + 0.002;
      const ccZ = isFalse ? zA * 0.88 : zA * 0.96;
      const bonePts = [
        [s * 0.018, yB, zSpin - 0.008],
        [s * rx * 0.56, (yB + yL) * 0.54, zP - 0.008],
        [s * rx * 0.94, yB * 0.35 + yL * 0.65, (zP + zL) * 0.45],
        [s * rx, yL, zL + 0.008],
        [s * rx * 0.92, yL * 0.42 + ccY * 0.58, (zL + ccZ) * 0.58],
        [ccX, ccY, ccZ],
      ];
      ribs.add(new THREE.Mesh(anatTubeGeo(bonePts, () => [thickV, thickR], 24, 8, [0, 1, 0]), ribBoneMat));

      const cartPts = isFalse
        ? [
            [ccX, ccY, ccZ],
            [s * (Math.abs(ccX) * 0.62 + sX * 0.38), (ccY + sY) * 0.5 - 0.006, (ccZ + zA) * 0.5 + 0.004],
            [s * sX, sY, zA * 0.96],
          ]
        : [
            [ccX, ccY, ccZ],
            [s * (Math.abs(ccX) * 0.48 + sX * 0.52), (ccY + sY) * 0.5 - 0.001, zA + 0.002],
            [s * sX, sY, idx === 0 ? 0.068 : idx === 1 ? 0.075 : 0.082],
          ];
      ribs.add(new THREE.Mesh(anatTubeGeo(cartPts, () => [thickV * 0.90, thickR * 0.92], 12, 8, [0, 1, 0]), cartilageMat));
    }
  });

  // ── 5. Sculpted Pelvic Girdle ──
  const pelvisGeo = cachedMesh('anat-pelvis-v3', (p) => {
    const x = Math.abs(p[0]), y = p[1], z = p[2];
    let d = 1e9;
    const wingU = Math.max(0, Math.min(1, (y + 0.048) / 0.082));
    const wingCenterZ = -0.054 + (x - 0.036) * 0.68 + wingU * 0.005;
    const tz = (z - wingCenterZ) * 0.96;
    const wx = x - (0.042 + wingU * 0.012);
    const wingPlate = ellipsoid([wx, y, tz], [0.042, -0.006, 0.0], [0.046, 0.043, 0.010]);
    const wingSupport = capsule([x, y, z], [0.038, -0.006, -0.056], [0.118, 0.020, 0.016], 0.013, 0.014);
    const wing = smin(wingPlate, wingSupport, 0.016);
    const crest1 = capsule([x, y, z], [0.038, 0.008, -0.060], [0.092, 0.028, -0.042], 0.0105, 0.012);
    const crest2 = capsule([x, y, z], [0.092, 0.028, -0.042], [0.124, 0.022, -0.004], 0.012, 0.0115);
    const crest3 = capsule([x, y, z], [0.124, 0.022, -0.004], [0.112, -0.014, 0.030], 0.0115, 0.010);
    const pillar = capsule([x, y, z], [0.090, -0.014, -0.018], [0.086, -0.060, -0.002], 0.021, 0.023);
    const siBridge = capsule([x, y, z], [0.036, -0.018, -0.056], [0.072, -0.042, -0.036], 0.019, 0.017);
    d = smin(wing, smin(crest1, smin(crest2, crest3, 0.016), 0.016), 0.018);
    d = smin(d, smin(pillar, siBridge, 0.018), 0.020);
    d = smin(d, sphere([x, y, z], [0.088, -0.062, -0.002], 0.028), 0.014);
    const supRamus = capsule([x, y, z], [0.078, -0.068, 0.008], [0.016, -0.096, 0.048], 0.013, 0.015);
    const ischium = capsule([x, y, z], [0.080, -0.068, -0.010], [0.056, -0.118, -0.012], 0.016, 0.016);
    const infRamus = capsule([x, y, z], [0.056, -0.118, -0.012], [0.016, -0.112, 0.044], 0.012, 0.013);
    const pubis = rbox([p[0], y, z], [0, -0.104, 0.048], [0.020, 0.018, 0.011], 0.007);
    d = smin(d, smin(supRamus, smin(ischium, infRamus, 0.014), 0.014), 0.014);
    d = smin(d, pubis, 0.010);
    d = ssub(d, ellipsoid([x, y, z], [0.078, -0.004, 0.020], [0.032, 0.030, 0.022]), 0.010);
    d = ssub(d, sphere([x, y, z], [0.108, -0.066, 0.004], 0.021), 0.005);
    d = ssub(d, ellipsoid([x, y, z], [0.044, -0.098, 0.020], [0.018, 0.016, 0.046]), 0.004);
    d = ssub(d, sphere([x, y, z], [0.018, -0.012, -0.020], 0.028), 0.010);
    return Math.max(d, Math.abs(p[0]) - 0.142);
  }, [[-0.148, -0.142, -0.088], [0.148, 0.052, 0.074]], 0.005, 'front');
  pelvis.add(new THREE.Mesh(pelvisGeo, boneMat));

  const symphDisc = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.028, 0.018), cartilageMat);
  symphDisc.position.set(0, -0.104, 0.048);
  pelvis.add(symphDisc);
  skeleton.add(spine, ribs, pelvis);

  // ── 6. Trachea, Larynx & Carina Bronchi ──
  const trachWallMat = new THREE.MeshStandardMaterial({
    map: cartTex.map,
    color: '#88C4D8',
    emissive: '#1D5A6E',
    emissiveIntensity: 0.12,
    roughness: 0.48,
    transparent: true,
    opacity: 0.72,
  });
  trachea.add(new THREE.Mesh(
    anatTubeGeo([[0, 0.518, 0.010], [0, 0.455, 0.014], [0, 0.376, 0.008]], () => 0.0088, 16, 10, [0, 0, 1]),
    trachWallMat,
  ));
  const larynx = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.0115, 0.024, 14), cartilageMat);
  larynx.scale.set(1.12, 1.0, 0.88);
  larynx.position.set(0, 0.496, 0.013);
  trachea.add(larynx);
  for (let i = 0; i < 13; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.010, 0.0018, 6, 18, Math.PI * 1.45), boneMat);
    ring.rotation.set(Math.PI / 2, 0, -Math.PI * 0.225);
    ring.position.set(0, 0.480 - i * 0.0084, 0.0135 - (i / 12) * 0.0045);
    trachea.add(ring);
  }
  for (const s of [-1, 1]) {
    const bPts = s < 0
      ? [[0, 0.378, 0.007], [-0.028, 0.358, 0.004], [-0.056, 0.344, 0.002]]
      : [[0, 0.378, 0.007], [0.032, 0.360, 0.003], [0.062, 0.348, 0.000]];
    trachea.add(new THREE.Mesh(anatTubeGeo(bPts, (u) => 0.0078 - u * 0.0018, 12, 8, [0, 1, 0]), trachWallMat));
  }

  // ── 7. Bilateral Sculpted Lungs (Crisp Bronchial/Lobule Veining Shader, Zero Glare!) ──
  const lungShaderMat = new THREE.ShaderMaterial({
    uniforms: {
      uCore: { value: new THREE.Color('#1B5D7C') },
      uRim: { value: new THREE.Color('#64B8CC') },
      uTint: { value: new THREE.Color('#9E586C') },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexShader: `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vL;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        vL = position;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uCore, uRim, uTint;
      varying vec3 vN, vV, vL;
      void main() {
        float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float rim = pow(1.0 - ndv, 2.15);
        // Secondary pulmonary lobule hexagonal-like cellular veining & capillary threads
        float v1 = sin(vL.y * 105.0 + sin(vL.x * 74.0 + vL.z * 52.0) * 2.4);
        float v2 = sin(vL.x * 112.0 - cos(vL.y * 68.0 - vL.z * 58.0) * 2.1);
        float lobule = smoothstep(0.62, 0.96, max(abs(v1), abs(v2))) * 0.24;
        float fineCap = smoothstep(0.84, 0.99, 0.5 + 0.5 * sin(vL.y * 220.0 + vL.x * 180.0)) * 0.14;
        vec3 base = mix(uCore, uTint, 0.24 + 0.22 * clamp(vL.y * 6.0 + 0.5, 0.0, 1.0));
        vec3 col = mix(base, uRim, rim * 0.72) + uRim * (lobule + fineCap);
        float alpha = clamp(0.18 + rim * 0.44 + lobule * 0.36 + fineCap * 0.24, 0.0, 0.64);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const branchMat = new THREE.MeshBasicMaterial({
    color: '#7EC4D8',
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  });

  const buildLungGroup = (side) => {
    const isRight = side < 0;
    const lg = new THREE.Group();
    lg.position.set(isRight ? -0.072 : 0.074, 0.338, 0.002);
    const lGeo = cachedMesh(`anat-lung-v2-${isRight ? 'R' : 'L'}`, (p) => {
      const x = p[0], y = p[1], z = p[2];
      const rx = isRight ? 0.056 : 0.052;
      const ry = isRight ? 0.104 : 0.108;
      let d = ellipsoid(p, [0, 0.0, -0.006], [rx, ry, 0.062]);
      d = smin(d, ellipsoid(p, [side * -0.012, 0.072, -0.008], [0.032, 0.048, 0.040]), 0.026);
      d = smin(d, ellipsoid(p, [side * 0.008, -0.052, -0.006], [rx * 0.96, 0.052, 0.058]), 0.028);
      d = smax(d, side < 0 ? x - 0.038 : -x - 0.034, 0.022);
      const domeShift = isRight ? -0.108 : -0.118;
      d = ssub(d, ellipsoid(p, [side * -0.006, domeShift, 0.002], [0.068, 0.042, 0.074]), 0.018);
      if (!isRight) d = ssub(d, ellipsoid(p, [-0.046, -0.038, 0.024], [0.044, 0.052, 0.056]), 0.018);
      const oblique = Math.abs((y + 0.008) - (-side * 0.25 * x + 0.42 * z));
      if (oblique < 0.008 && z > -0.03) d += 0.0032 * (1 - oblique / 0.008);
      if (isRight) {
        const horiz = Math.abs(y - 0.016);
        if (horiz < 0.007 && z > -0.012 && x < 0.028) d += 0.0030 * (1 - horiz / 0.007);
      }
      return d;
    }, [[-0.082, -0.125, -0.082], [0.082, 0.132, 0.078]], 0.0055, 'front');
    const lMesh = new THREE.Mesh(lGeo, lungShaderMat);
    lg.add(lMesh);
    lg.userData.mesh = lMesh;

    const hilum = [side * -0.018, 0.012, 0.000];
    const tips = isRight
      ? [[0.004, 0.068, 0.002], [0.026, 0.030, 0.014], [0.028, -0.028, 0.006], [0.006, -0.056, -0.018], [-0.012, -0.042, 0.016]]
      : [[0.000, 0.072, 0.000], [0.024, 0.028, 0.012], [0.024, -0.026, 0.004], [0.012, -0.064, -0.016]];
    tips.forEach((tip, ti) => {
      const mid = [hilum[0] * 0.45 + tip[0] * 0.55, hilum[1] * 0.45 + tip[1] * 0.55 + 0.006, hilum[2] * 0.5 + tip[2] * 0.5];
      lg.add(new THREE.Mesh(anatTubeGeo([hilum, mid, tip], (u) => 0.0048 * (1 - u * 0.65), 10, 6, [0, 1, 0]), branchMat));
      if (ti < 3) {
        const subTip = [tip[0] * 0.85 + side * 0.012, tip[1] + 0.016, tip[2] + (ti % 2 ? 0.012 : -0.012)];
        lg.add(new THREE.Mesh(anatTubeGeo([mid, subTip], (u) => 0.0027 * (1 - u * 0.6), 6, 5, [0, 1, 0]), branchMat));
      }
    });
    return lg;
  };
  const lungs = [buildLungGroup(-1), buildLungGroup(1)];

  // ── 8. Sculpted 4-Chamber Heart w/ Myocardium & Coronary Artery CanvasTexture ──
  heart.position.set(0.018, 0.318, 0.024);
  const heartMat = new THREE.MeshPhysicalMaterial({
    map: heartTex.map,
    bumpMap: heartTex.bumpMap,
    bumpScale: 0.0028,
    roughnessMap: heartTex.roughnessMap,
    color: '#D2C8C8',
    emissive: '#721626',
    emissiveIntensity: 0.15,
    roughness: 0.46,
    clearcoat: 0.28,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.26,
  });
  const arteryMat = new THREE.MeshStandardMaterial({
    map: cartTex.map,
    color: '#BE2E3E',
    emissive: '#6E1822',
    emissiveIntensity: 0.14,
    roughness: 0.44,
    metalness: 0.04,
  });
  const veinMat = new THREE.MeshStandardMaterial({
    map: cartTex.map,
    color: '#2F68BA',
    emissive: '#1A3E7A',
    emissiveIntensity: 0.14,
    roughness: 0.46,
    metalness: 0.04,
  });

  const heartCore = new THREE.Mesh(
    cachedMesh('anat-heart-v3', (p) => {
      const x = p[0], y = p[1], z = p[2];
      let d = ellipsoid(p, [0.002, 0.002, 0.002], [0.036, 0.038, 0.032]);
      d = smin(d, capsule(p, [-0.008, 0.008, 0.000], [0.026, -0.038, 0.014], 0.031, 0.018), 0.026);
      d = smin(d, ellipsoid(p, [-0.024, 0.016, -0.002], [0.024, 0.025, 0.025]), 0.018);
      d = smin(d, ellipsoid(p, [0.018, 0.022, -0.008], [0.022, 0.021, 0.021]), 0.016);
      const sulcus = Math.abs((x - 0.002) - (0.018 - y) * 0.42);
      if (z > 0.012 && y < 0.022 && sulcus < 0.006) d += 0.0024 * (1 - sulcus / 0.006);
      return d;
    }, [[-0.062, -0.068, -0.052], [0.060, 0.062, 0.054]], 0.0038, 'front'),
    heartMat,
  );
  heart.add(heartCore);
  heart.add(new THREE.Mesh(anatTubeGeo([[-0.004, 0.020, 0.026], [0.008, 0.000, 0.032], [0.022, -0.024, 0.028], [0.028, -0.036, 0.020]], () => 0.0020, 12, 6, [0, 1, 0]), arteryMat));
  heart.add(new THREE.Mesh(anatTubeGeo([[0.002, 0.018, 0.025], [0.014, -0.002, 0.030], [0.026, -0.022, 0.026]], () => 0.0016, 10, 6, [0, 1, 0]), veinMat));

  heart.add(new THREE.Mesh(anatTubeGeo([[-0.002, 0.026, 0.006], [-0.004, 0.058, 0.008], [0.008, 0.080, -0.002], [0.022, 0.072, -0.022], [0.012, 0.042, -0.038]], (u) => 0.0096 - u * 0.0014, 20, 10, [0, 0, 1]), arteryMat));
  [[[-0.003, 0.072, 0.004], [-0.012, 0.106, 0.004]], [[0.006, 0.079, -0.002], [0.010, 0.114, -0.002]], [[0.017, 0.076, -0.012], [0.026, 0.108, -0.012]]].forEach(([a, b]) => {
    heart.add(new THREE.Mesh(anatTubeGeo([a, b], (u) => 0.0038 - u * 0.0008, 8, 7, [0, 0, 1]), arteryMat));
  });
  heart.add(new THREE.Mesh(anatTubeGeo([[-0.006, 0.024, 0.018], [0.006, 0.050, 0.016], [0.038, 0.052, 0.004]], () => 0.0074, 14, 8, [0, 1, 0]), veinMat));
  heart.add(new THREE.Mesh(anatTubeGeo([[0.004, 0.048, 0.014], [-0.034, 0.048, -0.002]], () => 0.0064, 10, 8, [0, 1, 0]), veinMat));
  heart.add(new THREE.Mesh(anatTubeGeo([[-0.026, 0.098, -0.002], [-0.026, 0.056, 0.000], [-0.024, 0.022, -0.002]], () => 0.0080, 12, 8, [0, 0, 1]), veinMat));

  // ── 9. Major Thoracic & Abdominal Vessels + Renal Branches ──
  vessels.add(new THREE.Mesh(anatTubeGeo([[0.028, 0.342, -0.018], [0.014, 0.250, -0.036], [0.010, 0.140, -0.036], [0.008, 0.022, -0.028]], () => 0.0078, 22, 8, [0, 0, 1]), arteryMat));
  vessels.add(new THREE.Mesh(anatTubeGeo([[-0.014, 0.255, -0.030], [-0.015, 0.140, -0.032], [-0.013, 0.022, -0.026]], () => 0.0082, 18, 8, [0, 0, 1]), veinMat));
  for (const s of [-1, 1]) {
    vessels.add(new THREE.Mesh(anatTubeGeo([[0.008, 0.022, -0.028], [s * 0.034, -0.032, -0.018], [s * 0.068, -0.072, -0.002]], (u) => 0.0056 - u * 0.0012, 12, 7, [0, 0, 1]), arteryMat));
    vessels.add(new THREE.Mesh(anatTubeGeo([[-0.013, 0.022, -0.026], [s * 0.042, -0.034, -0.014], [s * 0.074, -0.074, 0.002]], (u) => 0.0058 - u * 0.0012, 12, 7, [0, 0, 1]), veinMat));
    vessels.add(new THREE.Mesh(anatTubeGeo([[s * 0.012, 0.415, 0.016], [s * 0.062, 0.432, 0.016], [s * 0.128, 0.422, 0.004]], (u) => 0.0038 - u * 0.001, 10, 6, [0, 1, 0]), arteryMat));
    vessels.add(new THREE.Mesh(anatTubeGeo([[s * 0.016, 0.408, 0.018], [s * 0.068, 0.424, 0.020], [s * 0.126, 0.414, 0.008]], (u) => 0.0040 - u * 0.001, 10, 6, [0, 1, 0]), veinMat));
    const ky = s < 0 ? 0.094 : 0.112;
    vessels.add(new THREE.Mesh(anatTubeGeo([[0.010, ky + 0.003, -0.034], [s * 0.042, ky + 0.002, -0.034]], () => 0.0036, 8, 6, [0, 1, 0]), arteryMat));
    vessels.add(new THREE.Mesh(anatTubeGeo([[-0.015, ky - 0.003, -0.030], [s * 0.042, ky - 0.003, -0.032]], () => 0.0038, 8, 6, [0, 1, 0]), veinMat));
  }

  // ── 10. Liver Wedge w/ Lobule Fissure Texture + Gallbladder ──
  const liverMat = new THREE.MeshPhysicalMaterial({
    map: liverTex.map,
    bumpMap: liverTex.bumpMap,
    bumpScale: 0.0024,
    roughnessMap: liverTex.roughnessMap,
    emissive: '#4A1410',
    emissiveIntensity: 0.12,
    roughness: 0.46,
    clearcoat: 0.24,
    clearcoatRoughness: 0.44,
    envMapIntensity: 0.24,
  });
  const liver = new THREE.Mesh(
    cachedMesh('anat-liver-v3', (p) => {
      let d = ellipsoid(p, [-0.030, 0.010, 0.002], [0.062, 0.048, 0.044]);
      d = smin(d, ellipsoid(p, [-0.010, -0.016, 0.006], [0.048, 0.036, 0.038]), 0.024);
      d = smin(d, capsule(p, [-0.008, 0.018, 0.012], [0.088, 0.030, 0.010], 0.034, 0.012), 0.026);
      d = smax(d, -((p[1] + 0.046) - (p[0] + 0.072) * 0.50), 0.016);
      d = ssub(d, capsule(p, [0.022, 0.058, 0.044], [0.026, -0.012, 0.040], 0.006, 0.004), 0.006);
      return d;
    }, [[-0.108, -0.070, -0.055], [0.108, 0.074, 0.060]], 0.005, 'front'),
    liverMat,
  );
  liver.position.set(-0.040, 0.224, 0.016);
  const gb = new THREE.Mesh(
    new THREE.SphereGeometry(0.011, 14, 10),
    new THREE.MeshStandardMaterial({ color: '#567E44', emissive: '#28441E', emissiveIntensity: 0.12, roughness: 0.46 }),
  );
  gb.scale.set(0.82, 1.38, 0.82);
  gb.position.set(-0.012, -0.022, 0.022);
  gb.rotation.z = -0.22;
  liver.add(gb);

  // ── 11. J-Curved Stomach w/ Rugae Folds Texture ──
  const stomach = new THREE.Group();
  stomach.position.set(0.032, 0.140, 0.016);
  const stomachMat = new THREE.MeshPhysicalMaterial({
    map: stomachTex.map,
    bumpMap: stomachTex.bumpMap,
    bumpScale: 0.0028,
    roughnessMap: stomachTex.roughnessMap,
    emissive: '#7E4020',
    emissiveIntensity: 0.14,
    roughness: 0.48,
    clearcoat: 0.22,
    clearcoatRoughness: 0.48,
    envMapIntensity: 0.24,
  });
  const stomachMesh = new THREE.Mesh(
    cachedMesh('anat-stomach-v3', (p) => {
      const q = [p[0], p[1] - 0.016, p[2]];
      let d = ellipsoid(q, [0.022, 0.062, -0.004], [0.031, 0.031, 0.027]);
      d = smin(d, capsule(q, [0.022, 0.056, -0.002], [0.040, 0.000, 0.009], 0.031, 0.035), 0.030);
      d = smin(d, capsule(q, [0.040, 0.000, 0.009], [0.004, -0.030, 0.017], 0.035, 0.028), 0.030);
      d = smin(d, capsule(q, [0.004, -0.030, 0.017], [-0.032, -0.010, 0.008], 0.025, 0.016), 0.024);
      d = smin(d, capsule(q, [-0.032, -0.010, 0.008], [-0.048, 0.020, -0.008], 0.014, 0.012), 0.016);
      d = smin(d, capsule(q, [-0.004, 0.052, -0.010], [-0.022, 0.105, -0.020], 0.013, 0.0085), 0.016);
      return d;
    }, [[-0.072, -0.068, -0.048], [0.092, 0.138, 0.062]], 0.0045, 'front'),
    stomachMat,
  );
  stomach.add(stomachMesh);

  trachea.add(new THREE.Mesh(
    anatTubeGeo([[0, 0.505, -0.004], [0, 0.390, -0.012], [0.008, 0.245, -0.006]], () => 0.0068, 16, 8, [0, 0, 1]),
    new THREE.MeshStandardMaterial({ color: '#AE6258', emissive: '#582824', emissiveIntensity: 0.10, roughness: 0.52, transparent: true, opacity: 0.88 }),
  ));

  // ── 12. Coiled Intestines w/ Haustra & Plicae Circulares CanvasTextures ──
  const colonMat = new THREE.MeshStandardMaterial({
    map: colonTex.map,
    bumpMap: colonTex.bumpMap,
    bumpScale: 0.0030,
    roughnessMap: colonTex.roughnessMap,
    emissive: '#642A24',
    emissiveIntensity: 0.12,
    roughness: 0.52,
    metalness: 0.02,
  });
  const smallMat = new THREE.MeshStandardMaterial({
    map: smallTex.map,
    bumpMap: smallTex.bumpMap,
    bumpScale: 0.0024,
    roughnessMap: smallTex.roughnessMap,
    emissive: '#703A30',
    emissiveIntensity: 0.12,
    roughness: 0.50,
    metalness: 0.02,
  });

  const colonPts = [
    [-0.076, -0.018, 0.002], [-0.086, 0.036, 0.004], [-0.082, 0.092, 0.010],
    [-0.036, 0.106, 0.022], [0.028, 0.088, 0.028], [0.080, 0.106, 0.014],
    [0.086, 0.038, 0.004], [0.076, -0.028, 0.002], [0.038, -0.056, -0.006],
    [0.004, -0.068, -0.018], [0.000, -0.108, -0.030],
  ];
  intestines.add(new THREE.Mesh(
    anatTubeGeo(colonPts, (u) => 0.0155 * (0.86 + 0.16 * Math.sin(u * Math.PI * 30)), 64, 10, [0, 0, 1]),
    colonMat,
  ));

  const smallPts = [
    [-0.042, 0.078, 0.006], [-0.010, 0.062, 0.024], [0.036, 0.074, 0.016],
    [0.054, 0.048, 0.028], [0.016, 0.038, 0.018], [-0.024, 0.054, 0.028],
    [-0.056, 0.032, 0.022], [-0.026, 0.012, 0.032], [0.022, 0.022, 0.024],
    [0.052, 0.006, 0.030], [0.018, -0.014, 0.020], [-0.024, 0.000, 0.028],
    [-0.052, -0.016, 0.022], [-0.014, -0.032, 0.026], [0.026, -0.026, 0.018],
    [0.044, -0.042, 0.012], [-0.002, -0.044, 0.010], [-0.036, -0.022, 0.006],
  ];
  intestines.add(new THREE.Mesh(
    anatTubeGeo(smallPts, (u) => 0.0114 * (0.90 + 0.14 * Math.sin(u * Math.PI * 22)), 96, 9, [0, 0, 1]),
    smallMat,
  ));

  // ── 13. Kidneys, Adrenals, Ureters & Bladder w/ Lobule & Detrusor Textures ──
  const kidneyMat = new THREE.MeshPhysicalMaterial({
    map: kidneyTex.map,
    bumpMap: kidneyTex.bumpMap,
    bumpScale: 0.0020,
    roughnessMap: kidneyTex.roughnessMap,
    emissive: '#581822',
    emissiveIntensity: 0.14,
    roughness: 0.46,
    clearcoat: 0.22,
    clearcoatRoughness: 0.46,
    envMapIntensity: 0.24,
  });
  const ureterMat = new THREE.MeshStandardMaterial({ color: '#C89854', emissive: '#6E4C1C', emissiveIntensity: 0.12, roughness: 0.48 });
  const adrenalMat = new THREE.MeshStandardMaterial({ color: '#C89A56', emissive: '#68481E', emissiveIntensity: 0.10, roughness: 0.56 });
  const bladderMat = new THREE.MeshPhysicalMaterial({
    map: bladderTex.map,
    bumpMap: bladderTex.bumpMap,
    bumpScale: 0.0018,
    roughnessMap: bladderTex.roughnessMap,
    emissive: '#7A4C1E',
    emissiveIntensity: 0.14,
    roughness: 0.48,
    clearcoat: 0.20,
    clearcoatRoughness: 0.48,
    envMapIntensity: 0.24,
  });

  for (const s of [-1, 1]) {
    const ky = s < 0 ? 0.094 : 0.112;
    const kMesh = new THREE.Mesh(
      cachedMesh(`anat-kidney-v2-${s}`, (p) => {
        let d = ellipsoid(p, [0, 0, 0], [0.022, 0.036, 0.018]);
        d = smin(d, ellipsoid(p, [s * 0.008, 0.014, 0], [0.018, 0.020, 0.016]), 0.014);
        d = smin(d, ellipsoid(p, [s * 0.008, -0.014, 0], [0.018, 0.020, 0.016]), 0.014);
        d = ssub(d, sphere(p, [-s * 0.022, 0, 0.002], 0.015), 0.007);
        return d;
      }, [[-0.036, -0.048, -0.028], [0.036, 0.048, 0.028]], 0.004, 'front'),
      kidneyMat,
    );
    kMesh.position.set(s * 0.056, ky, -0.034);
    kMesh.rotation.z = s * -0.14;
    kidneys.add(kMesh);

    const adr = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.016, 10), adrenalMat);
    adr.scale.set(1.15, 0.85, 0.72);
    adr.position.set(s * 0.050, ky + 0.036, -0.034);
    adr.rotation.z = s * 0.28;
    kidneys.add(adr);

    kidneys.add(new THREE.Mesh(
      anatTubeGeo([
        [s * 0.040, ky - 0.004, -0.030],
        [s * 0.034, 0.020, -0.024],
        [s * 0.038, -0.048, -0.002],
        [s * 0.016, -0.080, 0.020],
      ], () => 0.0032, 18, 6, [0, 0, 1]),
      ureterMat,
    ));
  }

  const bladder = new THREE.Mesh(
    cachedMesh('anat-bladder-v2', (p) => {
      const d = ellipsoid(p, [0, 0, 0], [0.024, 0.020, 0.020]);
      return smin(d, capsule(p, [0, -0.014, 0], [0, -0.032, 0.004], 0.0065, 0.004), 0.006);
    }, [[-0.032, -0.038, -0.028], [0.032, 0.028, 0.028]], 0.004, 'front'),
    bladderMat,
  );
  bladder.position.set(0, -0.078, 0.024);
  kidneys.add(bladder);

  g.add(skeleton, trachea, ...lungs, heart, vessels, liver, stomach, intestines, kidneys);
  return Object.assign(g, {
    group: g,
    skeleton,
    spine,
    ribs,
    pelvis,
    trachea,
    lungs,
    heart,
    liver,
    stomach,
    intestines,
    kidneys,
    vessels,
  });
}

// ═════════════════════════ BLOOD VESSEL (Rich Endothelial Crevice Detail, Controlled Red Lighting) ═════════════════════════
export function vessel(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('night') : E.envMap;
  scene.environmentIntensity = 0.38;
  scene.background = new THREE.Color('#320810');
  scene.fog = new THREE.FogExp2('#320810', 0.062);

  const tubeGeo = new THREE.CylinderGeometry(1.62, 1.62, 56, 96, 220, true);
  const pos = tubeGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), a = Math.atan2(z, x);
    const n = 1 + 0.095 * noise3(Math.cos(a) * 3.2, y * 0.55, Math.sin(a) * 3.2) + 0.038 * Math.sin(y * 3.1 + a * 6);
    pos.setXYZ(i, x * n, y, z * n);
  }
  tubeGeo.computeVertexNormals();
  // Use organic preset's sRGB palette directly (baseHex: null) to avoid pbr.js double-gamma crushing wall albedo
  const orgMaps = proceduralMaps('organic', { repeat: [6, 20], strength: 2.6, baseHex: null });
  const wall = new THREE.Mesh(tubeGeo, new THREE.MeshPhysicalMaterial({
    color: '#AC2232',
    map: orgMaps.map,
    normalMap: orgMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: orgMaps.roughnessMap,
    roughness: 0.56,
    clearcoat: 0.10,
    clearcoatRoughness: 0.62,
    side: THREE.BackSide,
    emissive: '#6B1220',
    emissiveIntensity: 0.28,
    envMapIntensity: 0.24,
  }));
  wall.rotation.x = Math.PI / 2;
  wall.position.z = -16;
  scene.add(wall);

  const prof = [];
  for (let i = 0; i <= 24; i++) {
    const r = (i / 24) * 0.32;
    const t = r / 0.32;
    prof.push(new THREE.Vector2(r, 0.05 * (0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - t * t))) * (0.6 + 0.8 * t * t)));
  }
  const cellGeo = new THREE.LatheGeometry(prof, 48);
  const rbc = new THREE.MeshPhysicalMaterial({
    color: '#D83042',
    roughness: 0.54,
    clearcoat: 0.14,
    clearcoatRoughness: 0.52,
    emissive: '#6E1422',
    emissiveIntensity: 0.18,
    side: THREE.DoubleSide,
    sheen: 0.28,
    sheenColor: new THREE.Color('#E8687A'),
    envMapIntensity: 0.26,
  });
  const N = 48, inst = new THREE.InstancedMesh(cellGeo, rbc, N * 2), seeds = [];
  for (let i = 0; i < N; i++) seeds.push([Math.random() * Math.PI * 2, 0.52 + Math.random() * 0.78, Math.random() * 28, Math.random() * 6, Math.random() * 6]);
  scene.add(inst);

  const NB = 64, bub = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.068, 20, 14),
    new THREE.MeshPhysicalMaterial({ color: '#A8D2E2', roughness: 0.24, transparent: true, opacity: 0.65, clearcoat: 0.30, emissive: '#246C84', emissiveIntensity: 0.18 }),
    NB,
  );
  bub.count = 0;
  scene.add(bub);
  const bseeds = [];
  for (let i = 0; i < NB; i++) bseeds.push([Math.random() * Math.PI * 2, 0.28 + Math.random() * 1.02, Math.random() * 26, 0.4 + Math.random() * 1.15]);

  const plasma = FX.particleSystem({ count: 65, mode: 'airflow', color: '#B46A62', size: 0.011, spread: [2.4, 2.4, 18.0], center: [0, 0, -9.0], speed: 0.68 });
  if (plasma.mat) { plasma.mat.blending = THREE.NormalBlending; plasma.mat.opacity = 0.28; }
  scene.add(plasma.points);

  const RED = new THREE.Color('#D83042'), DARK = new THREE.Color('#681220');
  const l1 = new THREE.PointLight('#FF9AA8', 8.8, 16, 1.35);
  const lDepth = new THREE.PointLight('#D85A6A', 7.5, 24, 1.35);
  scene.add(l1, lDepth);
  scene.add(new THREE.HemisphereLight('#D8586C', '#400A14', 0.58));

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(0.5, 0.5, 0.5);
  return {
    scene,
    light: l1,
    update(t, camZ = 0, co2 = 0, dark = 0) {
      rbc.color.copy(RED).lerp(DARK, dark);
      bub.count = Math.floor(NB * co2);
      for (let i = 0; i < bub.count; i++) {
        const [a, r, z0, sz] = bseeds[i];
        v.set(Math.cos(a + t * 0.2) * r, Math.sin(a + t * 0.2) * r + Math.sin(t * 2 + i) * 0.05, camZ - 1.5 - ((z0 + t * 1.8) % 26));
        q.identity(); sc.setScalar(sz); m.compose(v, q, sc); bub.setMatrixAt(i, m);
      }
      bub.instanceMatrix.needsUpdate = true; sc.setScalar(0.5);
      l1.position.set(0.25, 0.32, camZ - 3.2);
      lDepth.position.set(-0.3, -0.25, camZ - 9.5);
      plasma.points.position.z = camZ;
      plasma.update(t);
      seeds.forEach(([a, r, z0, rx, ry], i) => {
        const z = camZ - 2.2 - ((z0 + t * 2.2) % 28);
        e.set(rx + t * 0.6, ry + t * 0.4, 0); q.setFromEuler(e); v.set(Math.cos(a + t * 0.1) * r, Math.sin(a + t * 0.1) * r, z);
        m.compose(v, q, sc); inst.setMatrixAt(i * 2, m);
        e.set(rx + t * 0.6 + Math.PI, ry + t * 0.4, 0); q.setFromEuler(e); m.compose(v, q, sc); inst.setMatrixAt(i * 2 + 1, m);
      });
      inst.instanceMatrix.needsUpdate = true;
    },
  };
}
