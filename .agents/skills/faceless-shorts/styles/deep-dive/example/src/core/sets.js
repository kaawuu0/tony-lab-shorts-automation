// Deep Dive V7 Studio Sets — The Tony Lab (@thetonylab) Sci-Fact Lab & Domain Pillar Stages.
// Every set is calibrated for crisp studio lighting (warm key + cool fill + cyan rim so faces never crush black),
// PBR normal/roughness/AO maps, volumetric cones, HDRI reflections, and time-pure deterministic animations.
import * as THREE from 'three';
import { rbox, ellipsoid, capsule, smin, smax, ssub, sphere, mesh, noise3 } from './sdf.js';
import { lightRig } from './engine.js';
import { proceduralMaps, pbrMaterial, sssMaterial } from './pbr.js';
import * as FX from './fx3d.js';

const std = (color, rough = 0.7, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });
function canvasTex(w, h, draw, rep = [1, 1], wrap = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (wrap) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...rep);
  }
  t.anisotropy = 8;
  return t;
}
const shadowed = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
function sdfMesh(f, b, step, mat) { return shadowed(new THREE.Mesh(mesh(f, b, step), mat)); }

function glowGridOverlay({ color = '#4FD1E8', accent = '#FFD43B', size = 18, major = 1.0, minor = 0.25, radiusFade = 7.5, opacity = 0.55 } = {}) {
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
        float aa = 0.012 + dist * 0.0045;
        float gMin = gridLine(vWorld.xz, uMinor, aa * 0.72) * 0.26;
        float gMaj = gridLine(vWorld.xz, uMajor, aa * 1.15) * 0.92;
        float pulse = 0.88 + 0.12 * sin(dist * 1.4 - uTime * 2.1);
        float dr1 = (dist - 1.08) / 0.036;
        float dr2 = (dist - 2.35) / 0.052;
        float dr3 = (dist - 1.24) / 0.024;
        float ring = exp(-dr1 * dr1) * 0.85;
        float ring2 = exp(-dr2 * dr2) * 0.35;
        vec3 col = uColor * (gMin + gMaj * pulse + ring + ring2);
        col += uAccent * exp(-dr3 * dr3) * 0.48 * (0.7 + 0.3 * sin(uTime * 1.6));
        float a = clamp((gMin + gMaj + ring + ring2) * fade * uOpacity, 0.0, 0.95);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.004;
  return { mesh: m, mat };
}

function labBeaker({ liquidColor = '#4FD1E8', radius = 0.068, height = 0.22, fill = 0.65, conical = false } = {}) {
  const g = new THREE.Group();
  const glassM = new THREE.MeshPhysicalMaterial({
    color: '#D8F4FF',
    roughness: 0.08,
    metalness: 0.0,
    transmission: 0.78,
    thickness: 0.06,
    ior: 1.47,
    transparent: true,
    opacity: 0.42,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const liqM = new THREE.MeshPhysicalMaterial({
    color: liquidColor,
    emissive: liquidColor,
    emissiveIntensity: 0.38,
    roughness: 0.18,
    clearcoat: 0.9,
    transparent: true,
    opacity: 0.86,
  });

  if (conical) {
    const pts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(radius * 1.25, 0.0),
      new THREE.Vector2(radius * 1.28, 0.018),
      new THREE.Vector2(radius * 0.42, height * 0.68),
      new THREE.Vector2(radius * 0.42, height),
      new THREE.Vector2(radius * 0.52, height + 0.012),
    ];
    g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 28), glassM));
    const lpts = [
      new THREE.Vector2(0.0, 0.01),
      new THREE.Vector2(radius * 1.16, 0.01),
      new THREE.Vector2(radius * 1.18, 0.02),
      new THREE.Vector2(radius * (1.16 - 0.7 * fill), height * 0.68 * fill),
      new THREE.Vector2(0.0, height * 0.68 * fill),
    ];
    g.add(new THREE.Mesh(new THREE.LatheGeometry(lpts, 24), liqM));
  } else {
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.98, height, 28, 1, true), glassM));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.005, 8, 28), glassM);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = height * 0.5;
    g.add(rim);
    const lH = height * fill;
    const liq = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.88, radius * 0.86, lH, 24), liqM);
    liq.position.y = -height * 0.5 + lH * 0.5 + 0.008;
    g.add(liq);
    const men = new THREE.Mesh(
      new THREE.CircleGeometry(radius * 0.88, 24),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(liquidColor).multiplyScalar(1.25), transparent: true, opacity: 0.9 }),
    );
    men.rotation.x = -Math.PI / 2;
    men.position.y = -height * 0.5 + lH + 0.009;
    g.add(men);
  }
  const baseGlow = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.65, radius * 1.38, 28),
    new THREE.MeshBasicMaterial({ color: liquidColor, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  baseGlow.rotation.x = -Math.PI / 2;
  baseGlow.position.y = conical ? 0.004 : -height * 0.5 + 0.004;
  g.add(baseGlow);
  return g;
}

// ═════════════════════════ TONY LAB (Flagship @thetonylab Sci-Fact Lab Hub) ═════════════════════════
/**
 * Flagship dark architectural science studio (#0B1422) inspired by The Tony Lab banner & REA Video studio realism.
 * Features brushed dark metallic floor + glowing cyan grid reflections, curved holographic oscilloscope wall,
 * glowing glass beakers/flasks, flush hero pedestal deck, volumetric overhead cones, and crisp 4-point lighting.
 */
export function tonyLab(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('tonyLab') : E.envMap;
  scene.environmentIntensity = 0.56;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#070E1A');
    gr.addColorStop(0.45, '#0B1422');
    gr.addColorStop(0.76, '#132842');
    gr.addColorStop(1.0, '#09121F');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#0A1322', 0.045);

  // Brushed dark reflective architectural lab floor + glowing cyan perspective grid overlay
  const floor = FX.texturedFloor({
    preset: 'labFloor',
    color: '#18273D',
    size: 22,
    repeat: [6, 6],
    roughness: 0.24,
    metalness: 0.48,
    clearcoat: 0.78,
  });
  scene.add(floor);
  const grid = glowGridOverlay({ color: '#4FD1E8', accent: '#FFD43B', size: 18, major: 1.0, minor: 0.25, radiusFade: 8.2, opacity: 0.52 });
  scene.add(grid.mesh);

  // Center flush hero presentation pad (top surface at y = 0.006 so Tony stands flush at y = 0)
  const pedestal = new THREE.Group();
  const padMat = pbrMaterial('brushedDark', { color: '#1B293E', roughness: 0.26, metalness: 0.68, clearcoat: 0.65 });
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.02, 0.036, 64), padMat);
  pad.position.y = -0.015;
  pad.receiveShadow = true;
  pedestal.add(pad);
  const padGlow = new THREE.Mesh(
    new THREE.TorusGeometry(0.92, 0.012, 12, 72),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.9) }),
  );
  padGlow.rotation.x = Math.PI / 2;
  padGlow.position.y = 0.006;
  pedestal.add(padGlow);
  const padInnerRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.68, 0.006, 8, 64),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFD43B').multiplyScalar(1.4), transparent: true, opacity: 0.72 }),
  );
  padInnerRing.rotation.x = Math.PI / 2;
  padInnerRing.position.y = 0.006;
  pedestal.add(padInnerRing);
  scene.add(pedestal);

  // Curved dark anodized architectural backdrop wall + vertical structural ribs + frosted teal glass bays
  const wallMat = pbrMaterial('brushedDark', { color: '#122034', roughness: 0.42, metalness: 0.56, clearcoat: 0.35, repeat: [4, 2] });
  const trimMat = pbrMaterial('metal', { color: '#273850', roughness: 0.28, metalness: 0.82, clearcoat: 0.5 });
  const backArc = new THREE.Mesh(
    new THREE.CylinderGeometry(4.2, 4.2, 4.8, 48, 1, true, Math.PI * 0.62, Math.PI * 0.76),
    new THREE.MeshPhysicalMaterial({ map: wallMat.map, normalMap: wallMat.normalMap, roughness: 0.48, metalness: 0.48, side: THREE.BackSide }),
  );
  backArc.position.set(0, 2.35, 0.8);
  backArc.receiveShadow = true;
  scene.add(backArc);

  const cyanStripM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.95) });
  const amberStripM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFD43B').multiplyScalar(1.55) });
  const glassBayM = new THREE.MeshPhysicalMaterial({
    color: '#19546E',
    emissive: '#0B2D42',
    emissiveIntensity: 0.55,
    roughness: 0.24,
    metalness: 0.12,
    clearcoat: 0.82,
    transparent: true,
    opacity: 0.48,
  });

  // Architectural ribs positioned within both 9:16 and 16:9 sightlines
  for (const ang of [-0.62, -0.34, 0.34, 0.62]) {
    const r = 3.92;
    const x = Math.sin(ang) * r;
    const z = 0.8 - Math.cos(ang) * r;
    const rib = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.14, 4.5, 0.22), trimMat));
    rib.position.set(x, 2.25, z);
    rib.rotation.y = -ang;
    scene.add(rib);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.022, 3.4, 0.02), Math.abs(ang) > 0.5 ? amberStripM : cyanStripM);
    strip.position.set(x * 0.975, 1.95, z + 0.11 * Math.cos(ang));
    strip.rotation.y = -ang;
    scene.add(strip);
  }
  // Translucent frosted teal side bay panels echoing studio lab depth
  for (const sx of [-1.45, 1.45]) {
    const bay = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.9, 0.04), glassBayM);
    bay.position.set(sx, 1.65, -2.65);
    bay.rotation.y = sx > 0 ? -0.26 : 0.26;
    scene.add(bay);
  }

  // Holographic Oscilloscope & Sci-Fact Telemetry Wall (curved GLSL shader, 100% pure function of t)
  const oscMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCyan: { value: new THREE.Color('#4FD1E8') },
      uGold: { value: new THREE.Color('#FFD43B') },
      uDeep: { value: new THREE.Color('#0B1E36') },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uCyan, uGold, uDeep;
      varying vec2 vUv;
      float ecg(float x) {
        float p = fract(x * 0.85 - uTime * 0.38);
        float d1 = (p - 0.50) / 0.016;
        float d2 = (p - 0.53) / 0.014;
        float d3 = (p - 0.35) / 0.036;
        float d4 = (p - 0.68) / 0.048;
        float spike = exp(-d1 * d1) * 0.32
                    - exp(-d2 * d2) * 0.15
                    + exp(-d3 * d3) * 0.06
                    + exp(-d4 * d4) * 0.08;
        return spike;
      }
      void main() {
        vec2 uv = vUv;
        float gx = smoothstep(0.96, 1.0, abs(cos(uv.x * 3.14159 * 18.0)));
        float gy = smoothstep(0.95, 1.0, abs(cos(uv.y * 3.14159 * 8.0)));
        float grid = max(gx, gy) * 0.22;

        float w1 = 0.58 + 0.12 * sin(uv.x * 16.0 - uTime * 2.3) * sin(uv.x * 3.8 + uTime * 0.6);
        float l1 = exp(-abs(uv.y - w1) * 78.0);
        float glow1 = exp(-abs(uv.y - w1) * 16.0) * 0.32;

        float w2 = 0.38 + ecg(uv.x * 2.2);
        float l2 = exp(-abs(uv.y - w2) * 86.0);
        float glow2 = exp(-abs(uv.y - w2) * 18.0) * 0.26;

        float w3 = 0.78 + 0.05 * sin(uv.x * 24.0 + uTime * 3.1);
        float l3 = exp(-abs(uv.y - w3) * 95.0) * 0.65;

        // Subtle radar circle on left & right wings (brand motif)
        vec2 rc = (uv - vec2(0.5, 0.5)) * vec2(2.6, 1.0);
        float rd = length(rc);
        float ring = smoothstep(0.012, 0.0, abs(rd - 0.32)) * 0.35 + smoothstep(0.01, 0.0, abs(rd - 0.44)) * 0.18;

        // Clean border frame
        float border = max(
          max(smoothstep(0.025, 0.0, uv.x), smoothstep(0.975, 1.0, uv.x)),
          max(smoothstep(0.04, 0.0, uv.y), smoothstep(0.96, 1.0, uv.y))
        ) * 0.55;

        // Scanline sweep
        float ds = fract(uv.x - uTime * 0.18) - 0.5;
        float scan = exp(-(ds * ds) / 0.008) * 0.12;
        float bars = 0.0;
        if (uv.y < 0.16 && uv.y > 0.04) {
          float bi = floor(uv.x * 32.0);
          float bh = 0.04 + 0.11 * (0.5 + 0.5 * sin(bi * 1.7 + uTime * 3.4));
          if (uv.y < bh && fract(uv.x * 32.0) > 0.25 && fract(uv.x * 32.0) < 0.78) bars = 0.48;
        }

        vec3 col = uDeep * 0.32 + uCyan * (grid * 0.85 + l1 * 0.95 + glow1 * 0.75 + l3 * 0.6 + ring * 0.7 + border * 0.7 + scan + bars * 0.85) + uGold * (l2 * 1.1 + glow2 * 0.8);
        float alpha = clamp(0.32 + grid * 0.7 + l1 + l2 + l3 * 0.4 + ring * 0.6 + border * 0.6 + bars * 0.6, 0.0, 0.86);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const oscWall = new THREE.Group();
  const oscCurve = new THREE.CylinderGeometry(3.25, 3.25, 1.55, 48, 1, true, Math.PI * 0.74, Math.PI * 0.52);
  oscCurve.scale(-1, 1, 1); // inward facing concave screen
  const oscMesh = new THREE.Mesh(oscCurve, oscMat);
  oscMesh.position.set(0, 1.78, 0.85);
  oscWall.add(oscMesh);
  // Sleek top/bottom curved aluminum bezel arcs
  for (const dy of [-0.79, 0.79]) {
    const bz = new THREE.Mesh(new THREE.TorusGeometry(3.24, 0.022, 10, 64, Math.PI * 0.54), cyanStripM);
    bz.rotation.x = Math.PI / 2;
    bz.rotation.z = Math.PI * 1.23;
    bz.position.set(0, 1.78 + dy, 0.85);
    oscWall.add(bz);
  }
  scene.add(oscWall);

  // Side Lab Consoles & Glowing Glass Beakers / Flasks (snug inside 9:16 edge framing & full 16:9 width!)
  const beakers = new THREE.Group();
  const makeSideDesk = (x, z, rotY) => {
    const dg = new THREE.Group();
    dg.position.set(x, 0, z);
    dg.rotation.y = rotY;
    const base = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.78, 12), trimMat));
    base.position.y = 0.39;
    dg.add(base);
    const top = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.36, 0.055, 24), padMat));
    top.position.y = 0.8;
    dg.add(top);
    const edgeGlow = new THREE.Mesh(new THREE.TorusGeometry(0.375, 0.008, 8, 36), cyanStripM);
    edgeGlow.rotation.x = Math.PI / 2;
    edgeGlow.position.y = 0.815;
    dg.add(edgeGlow);
    return dg;
  };
  const deskL = makeSideDesk(-0.74, -1.25, 0.38);
  const bk1 = labBeaker({ liquidColor: '#4FD1E8', radius: 0.064, height: 0.22, fill: 0.68, conical: false });
  bk1.position.set(-0.08, 0.94, 0.04);
  const bk2 = labBeaker({ liquidColor: '#FFD43B', radius: 0.068, height: 0.25, fill: 0.58, conical: true });
  bk2.position.set(0.11, 0.83, -0.05);
  deskL.add(bk1, bk2);
  beakers.add(deskL);

  const deskR = makeSideDesk(0.76, -1.32, -0.38);
  const bk3 = labBeaker({ liquidColor: '#2EE8C4', radius: 0.062, height: 0.24, fill: 0.74, conical: true });
  bk3.position.set(-0.09, 0.83, 0.02);
  const bk4 = labBeaker({ liquidColor: '#4FA8FF', radius: 0.055, height: 0.19, fill: 0.62, conical: false });
  bk4.position.set(0.1, 0.925, -0.06);
  deskR.add(bk3, bk4);
  beakers.add(deskR);
  scene.add(beakers);

  // Subtle ambient volumetric overhead studio light cones & truss bar
  const truss = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.12, 0.16), trimMat);
  truss.position.set(0, 3.65, -0.85);
  scene.add(truss);
  const beamC = FX.lightCone({ color: '#4FD1E8', radiusTop: 0.22, radiusBottom: 1.45, height: 3.7, opacity: 0.14, pos: [0, 3.65, -0.35] });
  const beamL = FX.lightCone({ color: '#4FD1E8', radiusTop: 0.14, radiusBottom: 0.85, height: 3.6, opacity: 0.12, pos: [-1.1, 3.65, -1.2], rot: [0.06, 0, -0.14] });
  const beamR = FX.lightCone({ color: '#FFD43B', radiusTop: 0.14, radiusBottom: 0.85, height: 3.6, opacity: 0.09, pos: [1.1, 3.65, -1.2], rot: [0.06, 0, 0.14] });
  scene.add(beamC, beamL, beamR);

  // Floating lab data dust motes
  const particles = FX.particleSystem({ count: 95, mode: 'sparks', color: '#6AE8FF', size: 0.015, spread: [3.8, 2.5, 3.0], center: [0, 1.35, -0.6], speed: 0.36 });
  scene.add(particles.points);

  // Crisp 4-point Tony Lab Studio lighting: warm key + balanced cool fill + cyan rim + warm hair kicker
  const lights = lightRig(scene, {
    key: '#FFE0B8', keyI: 3.1, keyPos: [2.4, 3.8, 3.4],
    fillCol: '#B8D8FF', fillI: 0.88, fillPos: [-2.6, 2.0, 3.7],
    rimCol: '#4FD1E8', rimI: 2.75, rimPos: [-2.6, 2.7, -2.6],
    accentCol: '#FFD28A', accentI: 1.55, accentPos: [2.5, 3.0, -2.2],
    sky: '#88C4FF', ground: '#142236', hemiI: 0.62,
    shadowBox: 3.2, target: [0, 1.15, 0],
  });
  const glowPointL = new THREE.PointLight('#00C8F0', 1.8, 2.6, 2.0); glowPointL.position.set(-0.74, 1.05, -1.2);
  const glowPointR = new THREE.PointLight('#1EDEA8', 1.5, 2.6, 2.0); glowPointR.position.set(0.76, 1.05, -1.25);
  scene.add(glowPointL, glowPointR);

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
      padInnerRing.material.opacity = 0.56 + 0.24 * Math.sin(t * 2.2);
      particles.update(t);
    },
  };
}

// ═════════════════════════ SPACE STAGE (Nebula Dome, Starfield, Orbital Rings) ═════════════════════════
/**
 * Deep cosmic studio stage for space / black hole / astrophysics "What If" pillars.
 */
export function spaceStage(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('space') : E.envMap;
  scene.environmentIntensity = 0.72;
  scene.background = new THREE.Color('#040814');

  // Procedural GLSL Nebula Dome (rich sapphire/indigo/teal dust lanes + faint amber wisps, zero flat black void)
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
        float drift = uTime * 0.012;
        float by = d.y * 2.1 + 0.18 * sin(d.x * 2.5);
        float band = exp(-by * by);
        float n1 = fbm(d * 3.1 + vec3(drift, 0.0, -drift * 0.5));
        float n2 = fbm(d * 5.8 - vec3(0.0, drift * 0.7, drift));
        vec3 base = mix(vec3(0.002, 0.004, 0.015), vec3(0.008, 0.024, 0.072), band * 0.85 + n1 * 0.25);
        vec3 cyanWisp = vec3(0.014, 0.14, 0.26) * smoothstep(0.46, 0.84, n1) * (0.35 + 0.65 * band);
        vec3 warmWisp = vec3(0.09, 0.032, 0.085) * smoothstep(0.56, 0.88, n2) * band * 0.72;
        vec3 goldGlow = vec3(0.16, 0.08, 0.03) * pow(max(dot(d, normalize(vec3(-0.35, 0.22, -0.9))), 0.0), 7.0) * 0.45;
        gl_FragColor = vec4(base + cyanWisp + warmWisp + goldGlow, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const nebula = new THREE.Mesh(new THREE.SphereGeometry(68, 40, 28), nebMat);
  scene.add(nebula);

  // Dual starfield layers (crisp blue-white + warm golden giant stars)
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
    const m = new THREE.PointsMaterial({ color: col, size, sizeAttenuation: true, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false });
    const pts = new THREE.Points(g, m);
    stars.add(pts);
    return { pts, speed };
  };
  const sWhite = makeStars(520, 46, '#E8F4FF', 0.22, 0.015);
  const sGold = makeStars(140, 40, '#FFDFA0', 0.30, -0.01);
  scene.add(stars);

  const dust = FX.particleSystem({ count: 90, mode: 'sparks', color: '#78DCFF', size: 0.018, spread: [5.5, 3.6, 4.5], center: [0, 1.35, -1.2], speed: 0.22 });
  scene.add(dust.points);

  // Subtle holographic orbital floor radar disk so standing figures look grounded yet cosmic
  const grid = glowGridOverlay({ color: '#4FD1E8', accent: '#FFD43B', size: 12, major: 1.0, minor: 0.5, radiusFade: 5.5, opacity: 0.28 });
  grid.mesh.position.y = -0.01;
  scene.add(grid.mesh);

  // Orbital Trajectory Rings & Satellites
  const orbitRings = new THREE.Group();
  orbitRings.position.set(0, 1.35, -1.15);
  const ringSpecs = [
    { r: 1.55, tube: 0.008, col: '#4FD1E8', op: 0.68, tilt: [0.95, 0.28, 0.14], spd: 0.55 },
    { r: 2.15, tube: 0.009, col: '#FFD43B', op: 0.55, tilt: [1.22, -0.45, 0.22], spd: -0.38 },
    { r: 2.85, tube: 0.010, col: '#6FE2FF', op: 0.38, tilt: [0.76, 0.15, -0.35], spd: 0.25 },
  ];
  const nodes = [];
  ringSpecs.forEach((sp) => {
    const rg = new THREE.Group();
    rg.rotation.set(...sp.tilt);
    const torus = new THREE.Mesh(
      new THREE.TorusGeometry(sp.r, sp.tube, 10, 96),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(sp.col).multiplyScalar(1.6), transparent: true, opacity: sp.op, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    rg.add(torus);
    const node = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 16, 12),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(sp.col).multiplyScalar(2.4) }),
    );
    rg.add(node);
    nodes.push({ node, r: sp.r, spd: sp.spd });
    orbitRings.add(rg);
  });
  scene.add(orbitRings);

  const lights = lightRig(scene, {
    key: '#FFF4E0', keyI: 3.1, keyPos: [3.2, 3.8, 3.2],
    fillCol: '#88BAFF', fillI: 0.82, fillPos: [-3.0, 1.8, 3.4],
    rimCol: '#54DCFF', rimI: 2.6, rimPos: [-2.4, 2.5, -3.5],
    accentCol: '#FFB866', accentI: 1.25, accentPos: [2.8, 2.6, -2.8],
    sky: '#5C98E0', ground: '#0E1828', hemiI: 0.52,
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

// ═════════════════════════ PHYSICS LAB (Test Chamber, Steel Rig, Hazard Stripes, Volumetric Spots) ═════════════════════════
/**
 * Industrial engineering & physics impact test chamber with steel platform, amber/black hazard markings,
 * overhead gantry truss, and volumetric spotlights.
 */
export function physicsLab(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('physics') : E.envMap;
  scene.environmentIntensity = 0.80;
  scene.background = new THREE.Color('#0C141F');
  scene.fog = new THREE.FogExp2('#0C141F', 0.048);

  const subFloor = FX.texturedFloor({ preset: 'brushedDark', color: '#1B2430', size: 22, repeat: [8, 8], roughness: 0.36, metalness: 0.42, clearcoat: 0.38 });
  subFloor.position.y = -0.06;
  scene.add(subFloor);

  // Steel Rig Test Platform (flush top at y = 0 so Tony & test rigs rest exactly on surface)
  const platform = new THREE.Group();
  const steelDeckM = pbrMaterial('brushedDark', { color: '#273240', roughness: 0.32, metalness: 0.72, clearcoat: 0.45, repeat: [3, 3] });
  const hazardM = pbrMaterial('hazard', { roughness: 0.46, metalness: 0.14, repeat: [5, 1], bump: 0.9 });
  const girderM = pbrMaterial('metal', { color: '#394657', roughness: 0.38, metalness: 0.8 });

  const deck = shadowed(new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 2.4), steelDeckM));
  deck.position.y = -0.03;
  platform.add(deck);

  // Beveled perimeter hazard caution strips
  for (const [w, d, x, z] of [
    [2.78, 0.16, 0, 1.24], [2.78, 0.16, 0, -1.24],
    [0.16, 2.32, -1.31, 0], [0.16, 2.32, 1.31, 0],
  ]) {
    const strip = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, 0.056, d), hazardM));
    strip.position.set(x, -0.028, z);
    platform.add(strip);
  }
  // Corner anchor bolts
  const boltGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.02, 6);
  for (const bx of [-1.18, 1.18]) for (const bz of [-1.08, 1.08]) {
    const bolt = new THREE.Mesh(boltGeo, girderM);
    bolt.position.set(bx, 0.008, bz);
    platform.add(bolt);
  }
  scene.add(platform);

  // Reinforced Test Chamber Walls, Support Columns & Back Observation Window Glow
  const chamberWallM = pbrMaterial('rock', { color: '#1F2835', roughness: 0.68, metalness: 0.25, repeat: [5, 2], bump: 1.8 });
  const backWall = shadowed(new THREE.Mesh(new THREE.BoxGeometry(10, 4.8, 0.25), chamberWallM));
  backWall.position.set(0, 2.3, -3.1);
  scene.add(backWall);

  // Armored recessed blast baffles & observation band behind center
  const obsGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 0.72),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#2F6F8E').multiplyScalar(1.35) }),
  );
  obsGlow.position.set(0, 2.05, -2.95);
  scene.add(obsGlow);
  for (const mx of [-1.08, -0.36, 0.36, 1.08]) {
    const mullion = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.76, 0.08), girderM));
    mullion.position.set(mx, 2.05, -2.93);
    scene.add(mullion);
  }
  const amberBarM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFB838').multiplyScalar(1.8) });
  const cyanBarM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.7) });
  for (const sx of [-1.35, 1.35]) {
    const col = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.24, 4.6, 0.28), girderM));
    col.position.set(sx, 2.25, -2.4);
    scene.add(col);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.4, 0.04), sx < 0 ? amberBarM : cyanBarM);
    bar.position.set(sx * 0.91, 1.35, -2.25);
    scene.add(bar);
    // Diagonal structural brace
    const brace = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.6, 0.12), girderM));
    brace.position.set(sx * 1.15, 3.1, -1.65);
    brace.rotation.x = 0.65;
    scene.add(brace);
  }

  // Overhead Gantry Rig & Volumetric Spotlights
  const gantry = new THREE.Group();
  const rail = shadowed(new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.16, 0.22), girderM));
  rail.position.set(0, 3.55, -0.5);
  gantry.add(rail);
  for (const lx of [-1.05, 0, 1.05]) {
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.16, 16), girderM);
    lamp.position.set(lx, 3.4, -0.5);
    gantry.add(lamp);
    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.12, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(lx === 0 ? '#FFFFFF' : lx < 0 ? '#FFC864' : '#64E4FF').multiplyScalar(2.0) }),
    );
    lens.rotation.x = Math.PI / 2;
    lens.position.set(lx, 3.318, -0.5);
    gantry.add(lens);
  }
  scene.add(gantry);

  const beams = new THREE.Group();
  const spotC = FX.lightCone({ color: '#DCEEFF', radiusTop: 0.16, radiusBottom: 1.35, height: 3.4, opacity: 0.16, pos: [0, 3.32, -0.35] });
  const spotL = FX.lightCone({ color: '#FFB84D', radiusTop: 0.12, radiusBottom: 0.95, height: 3.35, opacity: 0.11, pos: [-1.05, 3.32, -0.6], rot: [0.05, 0, -0.18] });
  const spotR = FX.lightCone({ color: '#4FD1E8', radiusTop: 0.12, radiusBottom: 0.95, height: 3.35, opacity: 0.12, pos: [1.05, 3.32, -0.6], rot: [0.05, 0, 0.18] });
  beams.add(spotC, spotL, spotR);
  scene.add(beams);

  const particles = FX.particleSystem({ count: 80, mode: 'embers', color: '#FFD47C', size: 0.016, spread: [3.2, 2.5, 2.6], center: [0, 1.35, -0.4], speed: 0.34 });
  scene.add(particles.points);

  const lights = lightRig(scene, {
    key: '#FFECD2', keyI: 3.0, keyPos: [2.6, 3.9, 3.3],
    fillCol: '#B8D4F5', fillI: 0.85, fillPos: [-2.6, 2.0, 3.6],
    rimCol: '#FFC052', rimI: 2.15, rimPos: [-3.0, 2.6, -2.5],
    accentCol: '#4FD1E8', accentI: 2.05, accentPos: [2.8, 2.8, -2.4],
    sky: '#9ABBE0', ground: '#1A222E', hemiI: 0.62,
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
      const sway = 0.04 * Math.sin(t * 0.9);
      spotL.rotation.z = -0.18 + sway;
      spotR.rotation.z = 0.18 - sway;
    },
  };
}

// ═════════════════════════ OCEAN ABYSS (Deep Sapphire Caustic Shafts, Volcanic Seafloor, Bioluminescent Bubbles) ═════════════════════════
/**
 * Deep sapphire underwater stage for ocean, pressure, diving & survival scenarios.
 */
export function oceanAbyss(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('ocean') : E.envMap;
  scene.environmentIntensity = 0.72;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#0E5B85');
    gr.addColorStop(0.32, '#062C4C');
    gr.addColorStop(0.75, '#03172B');
    gr.addColorStop(1.0, '#020B16');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#03182B', 0.085);

  // Displaced volcanic rocky seafloor (smooth flat center stage at y = 0, rugged basalt perimeter!)
  const fGeo = new THREE.PlaneGeometry(18, 18, 64, 64);
  fGeo.rotateX(-Math.PI / 2);
  const fPos = fGeo.attributes.position;
  for (let i = 0; i < fPos.count; i++) {
    const x = fPos.getX(i), z = fPos.getZ(i);
    const r = Math.hypot(x, z);
    const mask = Math.min(1, Math.max(0, (r - 1.15) / 2.2));
    const rocky = (0.38 * Math.abs(noise3(x * 0.55, 0.4, z * 0.55)) + 0.16 * noise3(x * 1.4, 1.1, z * 1.4));
    fPos.setY(i, mask * mask * (0.28 + rocky * 1.45) - 0.01);
  }
  fGeo.computeVertexNormals();
  fGeo.setAttribute('uv2', fGeo.attributes.uv);
  const floorMat = pbrMaterial('volcanic', { color: '#223A4E', roughness: 0.72, metalness: 0.08, repeat: [6, 6], bump: 2.8, normalScale: 1.1 });
  const floor = new THREE.Mesh(fGeo, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  // Sculpted perimeter volcanic basalt outcrops framing the abyss depth
  const rockM = pbrMaterial('volcanic', { color: '#1B2D3E', roughness: 0.84, metalness: 0.06, repeat: [2, 2], bump: 2.6 });
  [[-1.85, 0.25, -2.4, 0.65], [1.95, 0.35, -2.6, 0.72], [-0.95, 0.12, -3.5, 0.85], [1.1, 0.18, -3.8, 0.6]].forEach(([x, y, z, s], i) => {
    const b = shadowed(new THREE.Mesh(new THREE.DodecahedronGeometry(s, 1), rockM));
    b.scale.set(1.2, 0.85 + (i % 2) * 0.35, 1.0);
    b.position.set(x, y, z);
    b.rotation.set(i * 0.7, i * 1.1, 0);
    scene.add(b);
  });

  // Animated Caustic Shimmer Floor Projection
  const causticMaps = proceduralMaps('caustic', { size: 256, repeat: [2, 2], strength: 0.4 });
  const causticMat = new THREE.ShaderMaterial({
    uniforms: {
      uTex: { value: causticMaps.map },
      uTime: { value: 0 },
      uCol: { value: new THREE.Color('#66EEFF') },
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
        float c1 = texture2D(uTex, vWorld.xz * 0.32 + vec2(uTime * 0.045, uTime * 0.025)).r;
        float c2 = texture2D(uTex, vWorld.xz * 0.24 - vec2(uTime * 0.032, -uTime * 0.04)).r;
        float caustic = pow(clamp((c1 + c2) * 0.65, 0.0, 1.0), 2.1);
        gl_FragColor = vec4(uCol * caustic * 0.85, caustic * fade * 0.48);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const causticFloor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), causticMat);
  causticFloor.rotation.x = -Math.PI / 2;
  causticFloor.position.y = 0.015;
  scene.add(causticFloor);

  // Volumetric Animated Caustic Light Shafts descending from surface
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
        float rim = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.45);
        float yFade = smoothstep(0.0, 0.52, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
        float streak = 0.72 + 0.28 * sin(vUv.x * 37.7 + uTime * 1.1 + uPhase);
        float a = rim * yFade * streak * uOp;
        gl_FragColor = vec4(uCol * (1.35 * a), a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const shaftMats = [];
  [
    { col: '#5EE8FF', op: 0.26, rt: 0.28, rb: 1.55, h: 5.2, pos: [0.05, 4.6, -0.5], rot: [0.08, 0, 0.14], ph: 0.0 },
    { col: '#2D9BE8', op: 0.19, rt: 0.22, rb: 1.35, h: 5.0, pos: [-1.05, 4.5, -1.4], rot: [0.1, 0, -0.16], ph: 1.7 },
    { col: '#45F0DF', op: 0.16, rt: 0.18, rb: 1.1, h: 4.8, pos: [1.15, 4.4, -1.8], rot: [0.06, 0, 0.22], ph: 3.1 },
  ].forEach((s) => {
    const geo = new THREE.CylinderGeometry(s.rt, s.rb, s.h, 32, 1, true);
    geo.translate(0, -s.h * 0.5, 0);
    const m = shaftMat(s.col, s.op, s.ph);
    shaftMats.push(m);
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(...s.pos);
    mesh.rotation.set(...s.rot);
    shafts.add(mesh);
  });
  scene.add(shafts);

  // Rising bioluminescent bubbles + drifting turquoise marine snow
  const bubbles = FX.particleSystem({ count: 165, mode: 'bubbles', color: '#7CF6FF', size: 0.028, spread: [3.6, 3.4, 3.2], center: [0, 1.45, -0.3], speed: 0.9 });
  const snow = FX.particleSystem({ count: 110, mode: 'snow', color: '#3CDAC4', size: 0.016, spread: [4.2, 3.0, 3.4], center: [0, 1.4, -0.6], speed: 0.28 });
  scene.add(bubbles.points, snow.points);

  const lights = lightRig(scene, {
    key: '#9CEBFF', keyI: 3.0, keyPos: [1.8, 5.2, 2.8],
    fillCol: '#4EB8D4', fillI: 0.82, fillPos: [-2.8, 2.0, 3.4],
    rimCol: '#45F0DF', rimI: 2.4, rimPos: [-2.4, 2.4, -2.8],
    accentCol: '#FF7D48', accentI: 0.85, accentPos: [2.4, 0.8, -3.2],
    sky: '#4FBBE8', ground: '#071B2C', hemiI: 0.68,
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

// ═════════════════════════ KITCHEN (preserved for backward compatibility) ═════════════════════════
export function kitchen(E) {
  const scene = new THREE.Scene(); scene.environment = E.setEnvMood ? E.setEnvMood('golden') : E.envMap; scene.environmentIntensity = 0.56;
  scene.background = new THREE.Color('#E8DCCB'); scene.fog = new THREE.Fog('#E8DCCB', 8, 20);
  const floor = FX.texturedFloor({ preset: 'wood', color: '#E2C09C', size: 14, repeat: [4, 4], roughness: 0.48, metalness: 0.04, clearcoat: 0.25 });
  scene.add(floor);
  const wallMaps = proceduralMaps('rock', { repeat: [3, 2], strength: 0.6, baseHex: '#EFE3D0' });
  const wallM = std('#EFE3D0', 0.88, { normalMap: wallMaps.normalMap, normalScale: new THREE.Vector2(0.25, 0.25), roughnessMap: wallMaps.roughnessMap });
  const back = shadowed(new THREE.Mesh(new THREE.BoxGeometry(14, 4, 0.2), wallM)); back.position.set(0, 2, -2.2); scene.add(back);
  const side = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.2, 4, 8), wallM)); side.position.set(-3, 2, 1.5); scene.add(side);
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.3), new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFE9C8').multiplyScalar(1.65) })); sky.position.set(1.3, 2.05, -2.09); scene.add(sky);
  const sunShaft = FX.lightCone({ color: '#FFE4BA', radiusTop: 0.58, radiusBottom: 1.55, height: 4.0, opacity: 0.14, pos: [1.3, 2.2, -1.8], rot: [-0.72, 0.0, 0.25] });
  scene.add(sunShaft);
  const frM = std('#FFFFFF', 0.35); for (const [w, h, x, y] of [[1.75, 0.08, 1.3, 2.74], [1.75, 0.08, 1.3, 1.36], [0.08, 1.4, 0.42, 2.05], [0.08, 1.4, 2.18, 2.05], [0.05, 1.3, 1.3, 2.05]]) { const b = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.12), frM)); b.position.set(x, y, -2.05); scene.add(b); }
  const cab = pbrMaterial('wood', { color: '#5F8F7E', roughness: 0.5, clearcoat: 0.15, bump: 0.7 });
  const topMaps = proceduralMaps('resin', { repeat: [3, 1], strength: 0.8, baseHex: '#F2EEE6' });
  const top = new THREE.MeshPhysicalMaterial({ color: '#F2EEE6', map: topMaps.map, normalMap: topMaps.normalMap, normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.2, clearcoat: 0.75 });
  const run = sdfMesh((p) => rbox(p, [0, 0.45, 0], [1.6, 0.45, 0.32], 0.03), [[-1.7, -0.02, -0.4], [1.7, 0.94, 0.4]], 0.02, cab); run.position.set(0.2, 0, -1.75); scene.add(run);
  for (let i = 0; i < 5; i++) { const d = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.7, 0.02), std('#6FA08E', 0.45))); d.position.set(-1.05 + i * 0.63, 0.47, -1.42); scene.add(d); const k = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 8), std('#E2C27A', 0.24, { metalness: 0.85 })); k.position.set(-0.83 + i * 0.63, 0.72, -1.4); scene.add(k); }
  const wt = shadowed(new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.05, 0.72), top)); wt.position.set(0.2, 0.93, -1.75); scene.add(wt);
  const kettle = sdfMesh((p) => smin(ellipsoid(p, [0, 0.12, 0], [0.11, 0.12, 0.11]), capsule(p, [0.09, 0.12, 0], [0.17, 0.2, 0], 0.018), 0.03), [[-0.15, -0.02, -0.15], [0.22, 0.28, 0.15]], 0.008, new THREE.MeshPhysicalMaterial({ color: '#D9534F', roughness: 0.22, clearcoat: 1 })); kettle.position.set(-0.9, 0.95, -1.7); scene.add(kettle);
  const pot = sdfMesh((p) => capsule(p, [0, 0, 0], [0, 0.16, 0], 0.09, 0.11), [[-0.13, -0.1, -0.13], [0.13, 0.28, 0.13]], 0.01, pbrMaterial('rock', { color: '#C8734A', roughness: 0.65 })); pot.position.set(1.5, 1.04, -1.7); scene.add(pot);
  for (let i = 0; i < 9; i++) { const l = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), std('#5E9A50', 0.45))); l.scale.set(0.6, 1.6, 0.4); l.position.set(1.5 + Math.sin(i * 2.4) * 0.08, 1.33 + (i % 3) * 0.04, -1.7 + Math.cos(i * 2.4) * 0.08); l.rotation.z = Math.sin(i * 2.4) * 0.7; scene.add(l); }
  const L = lightRig(scene, { key: '#FFD9AE', keyI: 3.9, keyPos: [2.6, 3.2, -4], fillCol: '#FFF1E2', fillI: 1.45, fillPos: [-1, 2.5, 4], target: [0.3, 0.8, 0], rimCol: '#CFE0FF', rimI: 1.5, hemiI: 0.92, shadowBox: 3.2 });
  const dust = FX.particleSystem({ count: 70, mode: 'embers', color: '#FFF0D0', size: 0.018, spread: [3.2, 2.2, 2.6], center: [0.2, 1.4, -0.4], speed: 0.18 });
  scene.add(dust.points);
  return { scene, lights: L, update(t = 0) { dust.update(t); } };
}

// ═════════════════════════ X-RAY STAGE (Upgraded depth, frosted halo bay & sweeping scan ring) ═════════════════════════
export function xrayMaterial(color = '#4FD1E8', strength = 1) {
  return new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(color) }, uS: { value: strength } },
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
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float rim = pow(1.0 - ndv, 2.35);
        float outerEdge = pow(1.0 - ndv, 5.0);
        float topSheen = pow(max(dot(n, normalize(vec3(0.28, 0.78, 0.56))), 0.0), 6.0) * 0.16;
        float scan = 0.94 + 0.06 * sin(vW.y * 135.0);
        vec3 coreTint = uCol * 0.42;
        vec3 rimGlow = mix(uCol * 1.15, vec3(0.76, 0.97, 1.0), outerEdge * 0.42) * uS;
        vec3 col = mix(coreTint, rimGlow, clamp(rim * 0.95 + outerEdge * 0.35, 0.0, 1.0)) * scan + uCol * topSheen * uS;
        float alpha = clamp((0.055 + rim * 0.56 + outerEdge * 0.24 + topSheen * 0.35) * clamp(uS, 0.4, 1.4), 0.0, 0.84);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function xrayStage(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('lab') : E.envMap;
  scene.environmentIntensity = 0.78;
  scene.background = canvasTex(64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#071529');
    gr.addColorStop(0.55, '#0F2A47');
    gr.addColorStop(1.0, '#040A14');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, [1, 1], false);
  scene.fog = new THREE.FogExp2('#061224', 0.055);

  // Studio diagnostic lighting so Tony's opaque head stays crisply lit against cyan X-ray bay
  const lights = lightRig(scene, {
    key: '#E8F7FF', keyI: 2.4, keyPos: [2.2, 3.6, 3.3],
    fillCol: '#A8D4F5', fillI: 0.82, fillPos: [-2.4, 2.1, 3.5],
    rimCol: '#4FD1E8', rimI: 2.5, rimPos: [-2.2, 2.6, -2.8],
    accentCol: '#6BE2FF', accentI: 1.2, accentPos: [2.4, 2.4, -2.4],
    sky: '#7CC6EE', ground: '#091828', hemiI: 0.58,
    shadowBox: 3.0, target: [0, 1.15, 0],
  });

  const floor = FX.texturedFloor({ preset: 'labFloor', color: '#18374E', size: 22, repeat: [8, 8], roughness: 0.22, metalness: 0.44, clearcoat: 0.78 });
  scene.add(floor);
  const grid = glowGridOverlay({ color: '#4FD1E8', accent: '#7FFBFF', size: 16, major: 0.8, minor: 0.2, radiusFade: 7.0, opacity: 0.54 });
  scene.add(grid.mesh);

  // Frosted teal background architectural halo rings (REA Video diagnostic depth motif)
  const backdropRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.48, 0.016, 12, 72),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.6), transparent: true, opacity: 0.48, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  backdropRing.position.set(0, 1.25, -2.25);
  scene.add(backdropRing);
  const backdropRing2 = new THREE.Mesh(
    new THREE.TorusGeometry(1.92, 0.008, 8, 72),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#7FEFFF').multiplyScalar(1.3), transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  backdropRing2.position.set(0, 1.25, -2.45);
  scene.add(backdropRing2);
  const frostedPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 3.0),
    new THREE.MeshPhysicalMaterial({ color: '#195E75', emissive: '#0B3548', emissiveIntensity: 0.38, roughness: 0.3, clearcoat: 0.8, transparent: true, opacity: 0.34 }),
  );
  frostedPanel.position.set(0, 1.5, -2.65);
  scene.add(frostedPanel);

  // Sweeping vertical holographic scan ring + overhead volumetric cone
  const scanRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.56, 0.010, 12, 64),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#4FD1E8').multiplyScalar(1.35), transparent: true, opacity: 0.58, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  scanRing.rotation.x = Math.PI / 2;
  scanRing.position.y = 1.1;
  scene.add(scanRing);

  const beam = FX.lightCone({ color: '#4FD1E8', radiusTop: 0.16, radiusBottom: 1.05, height: 3.3, opacity: 0.13, pos: [0, 3.25, 0] });
  scene.add(beam);
  const motes = FX.particleSystem({ count: 95, mode: 'sparks', color: '#5AE8FF', size: 0.015, spread: [3.0, 2.3, 2.6], center: [0, 1.25, -0.2], speed: 0.42 });
  scene.add(motes.points);

  return {
    scene,
    lights,
    beam,
    scanRing,
    update(t = 0) {
      grid.mat.uniforms.uTime.value = t;
      scanRing.position.y = 1.05 + Math.sin(t * 1.45) * 0.56;
      const sc = 0.94 + 0.08 * Math.sin(t * 2.9);
      scanRing.scale.set(sc, sc, 1);
      motes.update(t);
    },
  };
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
      // Stable upright-oriented frame (keeps flat ribs vertically aligned with zero Frenet twist)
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
    const rN = Math.max(0.0006, Array.isArray(rRaw) ? rRaw[0] : rRaw); // along up/vertical normal
    const rB = Math.max(0.0006, Array.isArray(rRaw) ? rRaw[1] : rRaw); // radial thickness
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
function cachedMesh(key, f, bounds, step) {
  if (!_insidesCache.has(key)) _insidesCache.set(key, mesh(f, bounds, step));
  return _insidesCache.get(key);
}

/**
 * Medical-grade 3D X-Ray torso skeleton & internal organs (in human.spine local coordinates, origin [0, 0.97, 0]).
 * Strictly contained inside Tony's torso/shoulder/pelvis shell (clavicles |x| <= 0.162, ribs |x| <= 0.158, pelvis |x| <= 0.136).
 * Returns { group, skeleton, spine, ribs, pelvis, trachea, lungs, heart, liver, stomach, intestines, kidneys, vessels }.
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

  // ── Diagnostic Medical Materials (rich contrast under ACES bloom & translucent cyan X-Ray shell) ──
  const boneMat = new THREE.MeshPhysicalMaterial({
    color: '#D4F2FF',
    emissive: '#38B2D8',
    emissiveIntensity: 0.36,
    roughness: 0.28,
    metalness: 0.04,
    clearcoat: 0.55,
    clearcoatRoughness: 0.22,
    sheen: 0.35,
    sheenColor: new THREE.Color('#B4F6FF'),
  });
  const ribBoneMat = new THREE.MeshPhysicalMaterial({
    color: '#B6EBFF',
    emissive: '#2DA2CC',
    emissiveIntensity: 0.28,
    roughness: 0.26,
    metalness: 0.04,
    clearcoat: 0.48,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  });
  const cartilageMat = new THREE.MeshPhysicalMaterial({
    color: '#6ED6F0',
    emissive: '#289EC4',
    emissiveIntensity: 0.26,
    roughness: 0.24,
    clearcoat: 0.60,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const sternumMat = new THREE.MeshPhysicalMaterial({
    color: '#BCEEFF',
    emissive: '#32A8CF',
    emissiveIntensity: 0.28,
    roughness: 0.26,
    clearcoat: 0.55,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
  });
  const discMat = new THREE.MeshPhysicalMaterial({
    color: '#4EC2E0',
    emissive: '#2490B8',
    emissiveIntensity: 0.34,
    roughness: 0.32,
    transparent: true,
    opacity: 0.72,
  });
  const scapulaMat = new THREE.MeshPhysicalMaterial({
    color: '#B8E4FF',
    emissive: '#309CC4',
    emissiveIntensity: 0.24,
    roughness: 0.32,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });

  const organMat = (col, emCol = col, emI = 0.34, extra = {}) => sssMaterial(col, {
    sheenColor: '#FFE0E8',
    emissive: emCol,
    emissiveIntensity: emI,
    roughness: 0.22,
    clearcoat: 0.92,
    transmission: 0.0,
    thickness: 0.24,
    opacity: 1.0,
    preset: 'organic',
    ...extra,
  });

  // ── 1. Articulated Spine (C1–C7 Cervical, T1–T12 Thoracic, L1–L5 Lumbar, Discs, Processes & Sacrum) ──
  const spineCenterZ = (y) => {
    // True sagittal S-curve safely inset from posterior torso wall (max back z <= -0.092)
    if (y >= 0.44) return -0.020 - 0.018 * (1 - Math.min(1, (y - 0.44) / 0.10));
    if (y >= 0.17) {
      const u = (y - 0.17) / 0.27;
      return -0.046 - 0.014 * Math.sin(u * Math.PI); // peaks -0.060 mid-thoracic
    }
    const u = Math.max(0, Math.min(1, (y + 0.01) / 0.18));
    return -0.052 + 0.014 * Math.sin(u * Math.PI); // gentle lumbar anterior curve around -0.038
  };

  const vSpecs = [
    // Cervical C1–C7 (y = 0.545 down to 0.449)
    ...Array.from({ length: 7 }, (_, i) => ({ y: 0.545 - i * 0.016, r: 0.0105 + i * 0.0007, h: 0.0105, tp: 0.019 + i * 0.001, spLen: 0.014, spDrop: -0.004 })),
    // Thoracic T1–T12 (y = 0.431 down to 0.178)
    ...Array.from({ length: 12 }, (_, i) => ({ y: 0.431 - i * 0.023, r: 0.0155 + i * 0.00055, h: 0.0162, tp: 0.025 + Math.sin((i / 11) * Math.PI) * 0.005, spLen: 0.022, spDrop: -0.012 })),
    // Lumbar L1–L5 (y = 0.150 down to 0.026)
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

    // Subtle posterior arch + spinous process
    const sp = new THREE.Mesh(vSpinGeo, boneMat);
    sp.scale.set(1, v.spLen, 1);
    sp.position.set(0, v.y + v.spDrop * 0.45, z - v.r * 0.85 - v.spLen * 0.42);
    sp.rotation.x = Math.PI * 0.5 + (v.spDrop < -0.008 ? 0.58 : 0.25);
    spine.add(sp);

    // Bilateral transverse processes
    const tp = new THREE.Mesh(new THREE.CapsuleGeometry(0.0032, v.tp * 2, 4, 8), boneMat);
    tp.rotation.z = Math.PI / 2;
    tp.position.set(0, v.y + 0.001, z - v.r * 0.62);
    spine.add(tp);

    // Translucent cyan intervertebral disc between vertebral bodies
    if (i < vSpecs.length - 1) {
      const ny = vSpecs[i + 1].y;
      const nz = spineCenterZ(ny);
      const disc = new THREE.Mesh(vDiscGeo, discMat);
      disc.scale.set(v.r * 1.08, Math.max(0.004, (v.y - ny) - v.h * 0.88), v.r * 0.82);
      disc.position.set(0, (v.y + ny) * 0.5, (z + nz) * 0.5);
      spine.add(disc);
    }
  });

  // Sculpted Sacrum & Coccyx bridging L5 seamlessly down to y = -0.095
  const sacrumMesh = new THREE.Mesh(
    cachedMesh('anat-sacrum-v2', (p) => {
      const x = p[0], y = p[1], z = p[2];
      const u = Math.max(0, Math.min(1, (0.015 - y) / 0.115));
      const halfW = 0.046 * (1 - u * 0.72) + 0.004;
      const curveZ = -0.056 - Math.sin(u * Math.PI * 0.88) * 0.018 + u * 0.014;
      let d = ellipsoid([x, y, z], [0, -0.025, curveZ], [halfW, 0.058, 0.016]);
      d = smin(d, capsule(p, [0, -0.068, -0.060], [0, -0.096, -0.046], 0.011, 0.005), 0.014);
      // Slight lateral sacral wings (alae) locking into SI joints
      for (const s of [-1, 1]) {
        d = smin(d, ellipsoid(p, [s * 0.036, -0.006, -0.058], [0.024, 0.026, 0.016]), 0.016);
      }
      // Median sacral crest ridge on back
      d = smin(d, capsule(p, [0, 0.010, -0.072], [0, -0.068, -0.074], 0.0055, 0.0038), 0.008);
      // 3 paired subtle sacral foramina dimples
      for (const s of [-1, 1]) {
        for (const fy of [-0.012, -0.034, -0.056]) {
          d = ssub(d, sphere(p, [s * 0.017, fy, -0.050], 0.0052), 0.0028);
        }
      }
      return d;
    }, [[-0.075, -0.11, -0.095], [0.075, 0.028, -0.028]], 0.0045),
    boneMat,
  );
  spine.add(sacrumMesh);

  // ── 2. Faceted 3-Part Sternum (Manubrium + Gladiolus Body + Xiphoid Cartilage) ──
  const sternumMesh = new THREE.Mesh(
    cachedMesh('anat-sternum-v3', (p) => {
      // Manubrium shield (flared upper hexagonal plate tilted backward slightly at top)
      let d = rbox([p[0], p[1], p[2] - (0.37 - p[1]) * 0.13], [0, 0.418, 0.072], [0.026, 0.025, 0.0055], 0.005);
      d = ssub(d, sphere(p, [0, 0.448, 0.064], 0.013), 0.004); // Jugular notch
      // Sternal angle ridge + sleek tapered gladiolus body
      d = smin(d, rbox([p[0], p[1], p[2] - (0.37 - p[1]) * 0.06], [0, 0.344, 0.080], [0.0145, 0.056, 0.0050], 0.0045), 0.009);
      return d;
    }, [[-0.038, 0.278, 0.048], [0.038, 0.454, 0.098]], 0.0038),
    sternumMat,
  );
  ribs.add(sternumMesh);
  const xiphoid = new THREE.Mesh(new THREE.ConeGeometry(0.0085, 0.026, 8), cartilageMat);
  xiphoid.rotation.x = Math.PI;
  xiphoid.scale.set(1.15, 1.0, 0.42);
  xiphoid.position.set(0, 0.276, 0.083);
  ribs.add(xiphoid);

  // ── 3. Strictly Contained S-Curved Clavicles (x = ±0.024..±0.160, y = +0.438..+0.448) + Bilateral Scapulae ──
  for (const s of [-1, 1]) {
    const clavGeo = anatTubeGeo([
      [s * 0.024, 0.436, 0.062],  // sternoclavicular head at manubrium notch
      [s * 0.064, 0.442, 0.061],  // medial anterior convexity
      [s * 0.114, 0.447, 0.036],  // mid-shaft curve sweeping back & gently upward
      [s * 0.158, 0.448, 0.004],  // acromial end strictly inside shoulder! (|x| <= 0.162)
    ], (u) => {
      const endFlare = 1 + 0.36 * Math.exp(-Math.pow(u / 0.14, 2)) + 0.30 * Math.exp(-Math.pow((1 - u) / 0.14, 2));
      return [0.0056 * endFlare, 0.0070 * endFlare];
    }, 24, 10, [0, 1, 0]);
    skeleton.add(new THREE.Mesh(clavGeo, boneMat));

    // Scapula plate tucked cleanly behind upper ribs 2–7 + spine ridge meeting lateral clavicle
    const scapGeo = cachedMesh(`anat-scapula-v3-${s}`, (p) => {
      const sx = p[0] * s;
      const u = Math.max(0, Math.min(1, (0.432 - p[1]) / 0.155)); // 0=top border, 1=inferior angle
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
    }, s < 0 ? [[-0.172, 0.268, -0.096], [-0.044, 0.456, 0.010]] : [[0.044, 0.268, -0.096], [0.172, 0.456, 0.010]], 0.0065);
    skeleton.add(new THREE.Mesh(scapGeo, scapulaMat));
  }

  // ── 4. Tapered Anatomical 10-Pair Ribcage + Costal Cartilage Arch (|x| <= 0.158) ──
  const ribSpecs = [
    // [yBack, yLat, yAnt, rx, zPost, zLat, zAnt, sternX, sternY, falseArch?]
    [0.446, 0.432, 0.428, 0.082, -0.050, -0.006, 0.056, 0.022, 0.428, false], // 1 (tight top!)
    [0.426, 0.404, 0.398, 0.108, -0.064, -0.008, 0.069, 0.020, 0.398, false], // 2
    [0.404, 0.376, 0.368, 0.126, -0.072, -0.006, 0.076, 0.017, 0.368, false], // 3
    [0.381, 0.348, 0.340, 0.138, -0.077, -0.003, 0.080, 0.017, 0.340, false], // 4
    [0.357, 0.320, 0.312, 0.145, -0.080,  0.000, 0.083, 0.017, 0.312, false], // 5
    [0.333, 0.292, 0.286, 0.147, -0.080,  0.002, 0.084, 0.017, 0.286, false], // 6 (widest!)
    [0.309, 0.264, 0.262, 0.145, -0.078,  0.002, 0.082, 0.016, 0.270, false], // 7
    [0.284, 0.236, 0.228, 0.140, -0.074,  0.000, 0.076, 0.044, 0.264, true],  // 8 (false costal arch)
    [0.259, 0.212, 0.200, 0.132, -0.070, -0.004, 0.066, 0.068, 0.246, true],  // 9
    [0.234, 0.188, 0.178, 0.122, -0.066, -0.010, 0.052, 0.088, 0.224, true],  // 10
  ];

  ribSpecs.forEach(([yB, yL, yA, rx, zP, zL, zA, sX, sY, isFalse], idx) => {
    const thickV = 0.0052 + (idx === 0 ? 0.0006 : 0) - (idx > 7 ? 0.0006 : 0);
    const thickR = 0.0034;
    const zSpin = spineCenterZ(yB);
    for (const s of [-1, 1]) {
      // Posterior & lateral bony rib arc stopping cleanly at costochondral junction
      const ccX = s * (isFalse ? rx * 0.78 : Math.max(sX + 0.028, rx * 0.56));
      const ccY = isFalse ? yA + 0.004 : yA + 0.002;
      const ccZ = isFalse ? zA * 0.88 : zA * 0.96;

      const bonePts = [
        [s * 0.018, yB, zSpin - 0.008],
        [s * rx * 0.56, (yB + yL) * 0.54, zP - 0.008],
        [s * rx * 0.94, (yB * 0.35 + yL * 0.65), (zP + zL) * 0.45],
        [s * rx, yL, zL + 0.008],
        [s * rx * 0.92, (yL * 0.42 + ccY * 0.58), (zL + ccZ) * 0.58],
        [ccX, ccY, ccZ],
      ];
      ribs.add(new THREE.Mesh(
        anatTubeGeo(bonePts, () => [thickV, thickR], 24, 8, [0, 1, 0]),
        ribBoneMat,
      ));

      // Translucent anterior costal cartilage arch joining sternum or rib 7 margin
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
      ribs.add(new THREE.Mesh(
        anatTubeGeo(cartPts, () => [thickV * 0.90, thickR * 0.92], 12, 8, [0, 1, 0]),
        cartilageMat,
      ));
    }
  });

  // ── 5. Sculpted Pelvic Girdle (Iliac Wings, Acetabulum Sockets, Obturator Foramina & Pubic Symphysis) ──
  const pelvisGeo = cachedMesh('anat-pelvis-v3', (p) => {
    const x = Math.abs(p[0]), y = p[1], z = p[2];
    let d = 1e9;

    // Flared concave iliac wing (smooth butterfly ala sweeping from SI joint out-forward to ASIS)
    const wingU = Math.max(0, Math.min(1, (y + 0.048) / 0.082));
    const wingCenterZ = -0.054 + (x - 0.036) * 0.68 + wingU * 0.005;
    const tz = (z - wingCenterZ) * 0.96;
    const wx = x - (0.042 + wingU * 0.012);
    const wingPlate = ellipsoid([wx, y, tz], [0.042, -0.006, 0.0], [0.046, 0.043, 0.010]);
    const wingSupport = capsule([x, y, z], [0.038, -0.006, -0.056], [0.118, 0.020, 0.016], 0.013, 0.014);
    const wing = smin(wingPlate, wingSupport, 0.016);
    // Thickened rounded S-curved iliac crest rim peaking at |x| = 0.125, y = +0.026
    const crest1 = capsule([x, y, z], [0.038, 0.008, -0.060], [0.092, 0.028, -0.042], 0.0105, 0.012);
    const crest2 = capsule([x, y, z], [0.092, 0.028, -0.042], [0.124, 0.022, -0.004], 0.012, 0.0115);
    const crest3 = capsule([x, y, z], [0.124, 0.022, -0.004], [0.112, -0.014, 0.030], 0.0115, 0.010);
    // Lower iliac pillar bridging wing smoothly into acetabulum hip socket
    const pillar = capsule([x, y, z], [0.090, -0.014, -0.018], [0.086, -0.060, -0.002], 0.021, 0.023);
    const siBridge = capsule([x, y, z], [0.036, -0.018, -0.056], [0.072, -0.042, -0.036], 0.019, 0.017);
    d = smin(wing, smin(crest1, smin(crest2, crest3, 0.016), 0.016), 0.018);
    d = smin(d, smin(pillar, siBridge, 0.018), 0.020);

    // Acetabulum hip socket bump + carved hemispherical cup (at x = ±0.092, y = -0.062, z = -0.002)
    const hipBoss = sphere([x, y, z], [0.088, -0.062, -0.002], 0.028);
    d = smin(d, hipBoss, 0.014);

    // Superior pubic ramus sweeping forward-inward to pubic symphysis
    const supRamus = capsule([x, y, z], [0.078, -0.068, 0.008], [0.016, -0.096, 0.048], 0.013, 0.015);
    // Ischial spine / tuberosity dropping down-back
    const ischium = capsule([x, y, z], [0.080, -0.068, -0.010], [0.056, -0.118, -0.012], 0.016, 0.016);
    // Inferior ischiopubic ramus sweeping forward-up to pubic body (frames the open obturator foramen!)
    const infRamus = capsule([x, y, z], [0.056, -0.118, -0.012], [0.016, -0.112, 0.044], 0.012, 0.013);
    // Central pubic body
    const pubis = rbox([p[0], y, z], [0, -0.104, 0.048], [0.020, 0.018, 0.011], 0.007);
    d = smin(d, smin(supRamus, smin(ischium, infRamus, 0.014), 0.014), 0.014);
    d = smin(d, pubis, 0.010);

    // Carve concave anterior iliac fossa slightly so wing catches medical rim shading
    d = ssub(d, ellipsoid([x, y, z], [0.078, -0.004, 0.020], [0.032, 0.030, 0.022]), 0.010);
    // Carve open lateral acetabulum hip sockets cleanly
    d = ssub(d, sphere([x, y, z], [0.108, -0.066, 0.004], 0.021), 0.005);
    // Carve true open oval obturator foramina between superior & inferior rami
    d = ssub(d, ellipsoid([x, y, z], [0.044, -0.098, 0.020], [0.018, 0.016, 0.046]), 0.004);
    // Subtle posterior notch framing SI joint without colliding with sacrum
    d = ssub(d, sphere([x, y, z], [0.018, -0.012, -0.020], 0.028), 0.010);
    return Math.max(d, Math.abs(p[0]) - 0.142);
  }, [[-0.148, -0.142, -0.088], [0.148, 0.052, 0.074]], 0.005);
  pelvis.add(new THREE.Mesh(pelvisGeo, boneMat));

  // Pubic symphysis fibrocartilage pad right at center front
  const symphDisc = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.028, 0.018), cartilageMat);
  symphDisc.position.set(0, -0.104, 0.048);
  pelvis.add(symphDisc);

  skeleton.add(spine, ribs, pelvis);

  // ── 6. Trachea, Larynx Shield & Carina Bronchi (splitting into left & right lung hila) ──
  const trachWallMat = new THREE.MeshPhysicalMaterial({
    color: '#A8DCED',
    emissive: '#3CA4C4',
    emissiveIntensity: 0.28,
    roughness: 0.34,
    transparent: true,
    opacity: 0.68,
  });
  const trachTube = new THREE.Mesh(
    anatTubeGeo([[0, 0.518, 0.010], [0, 0.455, 0.014], [0, 0.376, 0.008]], () => 0.0088, 16, 10, [0, 0, 1]),
    trachWallMat,
  );
  trachea.add(trachTube);

  // Thyroid/larynx cartilage collar near top of neck
  const larynx = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.0115, 0.024, 14), cartilageMat);
  larynx.scale.set(1.12, 1.0, 0.88);
  larynx.position.set(0, 0.496, 0.013);
  trachea.add(larynx);

  // 13 crisp C-shaped cartilage rings along trachea
  for (let i = 0; i < 13; i++) {
    const ty = 0.480 - i * 0.0084;
    const tz = 0.0135 - (i / 12) * 0.0045;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.010, 0.0018, 6, 18, Math.PI * 1.45), boneMat);
    ring.rotation.set(Math.PI / 2, 0, -Math.PI * 0.225);
    ring.position.set(0, ty, tz);
    trachea.add(ring);
  }
  // Primary carina bronchi feeding right (-X) and left (+X) lungs
  for (const s of [-1, 1]) {
    const bPts = s < 0
      ? [[0, 0.378, 0.007], [-0.028, 0.358, 0.004], [-0.056, 0.344, 0.002]] // right bronchus (shorter, steeper)
      : [[0, 0.378, 0.007], [0.032, 0.360, 0.003], [0.062, 0.348, 0.000]];  // left bronchus (slightly longer)
    trachea.add(new THREE.Mesh(anatTubeGeo(bPts, (u) => 0.0078 - u * 0.0018, 12, 8, [0, 1, 0]), trachWallMat));
  }

  // ── 7. Bilateral Translucent Sculpted Lungs (3-lobed Right, 2-lobed Left w/ Cardiac Notch + Bronchial Trees) ──
  const lungShaderMat = new THREE.ShaderMaterial({
    uniforms: {
      uCore: { value: new THREE.Color('#2894C8') },
      uRim: { value: new THREE.Color('#8EEEFF') },
      uTint: { value: new THREE.Color('#E88FA8') },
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
        float rim = pow(1.0 - ndv, 1.85);
        float veins = 0.5 + 0.5 * sin(vL.y * 85.0 + sin(vL.x * 58.0 + vL.z * 42.0) * 2.2);
        float micro = smoothstep(0.68, 0.98, veins) * 0.16;
        vec3 base = mix(uCore, uTint, 0.28 + 0.24 * clamp(vL.y * 6.0 + 0.5, 0.0, 1.0));
        vec3 col = mix(base, uRim, rim * 0.88) + uRim * micro;
        float alpha = clamp(0.18 + rim * 0.58 + micro * 0.35, 0.0, 0.78);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const branchMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#9DF0FF'),
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });

  const buildLungGroup = (side) => {
    const isRight = side < 0; // anatomical right lung = viewer left (-X)
    const lg = new THREE.Group();
    const cx = isRight ? -0.072 : 0.074;
    const cy = 0.338;
    lg.position.set(cx, cy, 0.002);

    const lGeo = cachedMesh(`anat-lung-v2-${isRight ? 'R' : 'L'}`, (p) => {
      const x = p[0], y = p[1], z = p[2];
      // Tapered anatomical cone-dome: rounded apex above, broad flat/concave base below
      const rx = isRight ? 0.056 : 0.052;
      const ry = isRight ? 0.104 : 0.108;
      let d = ellipsoid(p, [0, 0.0, -0.006], [rx, ry, 0.062]);
      // Round superior apex rising cleanly beneath clavicle
      d = smin(d, ellipsoid(p, [side * -0.012, 0.072, -0.008], [0.032, 0.048, 0.040]), 0.026);
      // Broaden inferior lateral base curving smoothly inside ribcage
      d = smin(d, ellipsoid(p, [side * 0.008, -0.052, -0.006], [rx * 0.96, 0.052, 0.058]), 0.028);
      // Flatten medial face facing heart/mediastinum
      d = smax(d, (side < 0 ? x - 0.038 : -x - 0.034), 0.022);
      // Concave diaphragmatic dome underside (higher on right above liver!)
      const domeShift = isRight ? -0.108 : -0.118;
      d = ssub(d, ellipsoid(p, [side * -0.006, domeShift, 0.002], [0.068, 0.042, 0.074]), 0.018);

      // Left lung distinct cardiac notch cradling the heart apex
      if (!isRight) {
        d = ssub(d, ellipsoid(p, [-0.046, -0.038, 0.024], [0.044, 0.052, 0.056]), 0.018);
      }
      // Crisp subtle interlobar fissures (oblique on both + horizontal on right 3-lobed lung)
      const oblique = Math.abs((y + 0.008) - (-side * 0.25 * x + 0.42 * z));
      if (oblique < 0.008 && z > -0.03) d += 0.0032 * (1 - oblique / 0.008);
      if (isRight) {
        const horiz = Math.abs(y - 0.016);
        if (horiz < 0.007 && z > -0.012 && x < 0.028) d += 0.0030 * (1 - horiz / 0.007);
      }
      return d;
    }, [[-0.082, -0.125, -0.082], [0.082, 0.132, 0.078]], 0.0055);

    const lMesh = new THREE.Mesh(lGeo, lungShaderMat);
    lg.add(lMesh);
    lg.userData.mesh = lMesh;

    // Delicate glowing internal bronchial tree branching from lung hilum
    const hilum = [side * -0.018, 0.012, 0.000];
    const tips = isRight
      ? [[0.004, 0.068, 0.002], [0.026, 0.030, 0.014], [0.028, -0.028, 0.006], [0.006, -0.056, -0.018], [-0.012, -0.042, 0.016]]
      : [[0.000, 0.072, 0.000], [0.024, 0.028, 0.012], [0.024, -0.026, 0.004], [0.012, -0.064, -0.016]];
    tips.forEach((tip, ti) => {
      const mid = [hilum[0] * 0.45 + tip[0] * 0.55, hilum[1] * 0.45 + tip[1] * 0.55 + 0.006, hilum[2] * 0.5 + tip[2] * 0.5];
      lg.add(new THREE.Mesh(anatTubeGeo([hilum, mid, tip], (u) => 0.0046 * (1 - u * 0.65), 10, 6, [0, 1, 0]), branchMat));
      if (ti < 3) {
        const subTip = [tip[0] * 0.85 + side * 0.012, tip[1] + 0.016, tip[2] + (ti % 2 ? 0.012 : -0.012)];
        lg.add(new THREE.Mesh(anatTubeGeo([mid, subTip], (u) => 0.0026 * (1 - u * 0.6), 6, 5, [0, 1, 0]), branchMat));
      }
    });
    return lg;
  };
  const lungs = [buildLungGroup(-1), buildLungGroup(1)];

  // ── 8. Detailed 3D Heart + Coronary Vessels + Aortic Arch & Great Vessels (left-leaning apex!) ──
  heart.position.set(0.018, 0.318, 0.024);
  const heartMat = organMat('#C81E38', '#E02848', 0.54, { sheenColor: '#FF8498', roughness: 0.18, clearcoat: 0.96 });
  const arteryMat = new THREE.MeshPhysicalMaterial({ color: '#DC2C3E', emissive: '#D62839', emissiveIntensity: 0.38, roughness: 0.22, clearcoat: 0.88 });
  const veinMat = new THREE.MeshPhysicalMaterial({ color: '#2B6FE0', emissive: '#2864D0', emissiveIntensity: 0.38, roughness: 0.24, clearcoat: 0.85 });

  const heartCore = new THREE.Mesh(
    cachedMesh('anat-heart-v3', (p) => {
      const x = p[0], y = p[1], z = p[2];
      // Clenched-fist anatomical cone tilting smoothly toward left apex (+X, -Y, +Z)
      let d = ellipsoid(p, [0.002, 0.002, 0.002], [0.036, 0.038, 0.032]);
      d = smin(d, capsule(p, [-0.008, 0.008, 0.000], [0.026, -0.038, 0.014], 0.031, 0.018), 0.026);
      d = smin(d, ellipsoid(p, [-0.024, 0.016, -0.002], [0.024, 0.025, 0.025]), 0.018);
      d = smin(d, ellipsoid(p, [0.018, 0.022, -0.008], [0.022, 0.021, 0.021]), 0.016);
      const sulcus = Math.abs((x - 0.002) - (0.018 - y) * 0.42);
      if (z > 0.012 && y < 0.022 && sulcus < 0.006) d += 0.0024 * (1 - sulcus / 0.006);
      return d;
    }, [[-0.062, -0.068, -0.052], [0.060, 0.062, 0.054]], 0.0038),
    heartMat,
  );
  heart.add(heartCore);

  // Subtle anterior coronary artery & vein along interventricular sulcus
  heart.add(new THREE.Mesh(
    anatTubeGeo([[-0.004, 0.020, 0.026], [0.008, 0.000, 0.032], [0.022, -0.024, 0.028], [0.028, -0.036, 0.020]], () => 0.0020, 12, 6, [0, 1, 0]),
    arteryMat,
  ));
  heart.add(new THREE.Mesh(
    anatTubeGeo([[0.002, 0.018, 0.025], [0.014, -0.002, 0.030], [0.026, -0.022, 0.026]], () => 0.0016, 10, 6, [0, 1, 0]),
    veinMat,
  ));

  // Ascending aorta + aortic arch curving cleanly over carina + 3 superior branches
  const archGeo = anatTubeGeo([
    [-0.002, 0.026, 0.006],
    [-0.004, 0.058, 0.008],
    [0.008, 0.080, -0.002],
    [0.022, 0.072, -0.022],
    [0.012, 0.042, -0.038],
  ], (u) => 0.0096 - u * 0.0014, 20, 10, [0, 0, 1]);
  heart.add(new THREE.Mesh(archGeo, arteryMat));
  // 3 classic aortic arch branches (brachiocephalic, left carotid, left subclavian)
  [
    [[-0.003, 0.072, 0.004], [-0.012, 0.106, 0.004]],
    [[0.006, 0.079, -0.002], [0.010, 0.114, -0.002]],
    [[0.017, 0.076, -0.012], [0.026, 0.108, -0.012]],
  ].forEach(([a, b]) => {
    heart.add(new THREE.Mesh(anatTubeGeo([a, b], (u) => 0.0038 - u * 0.0008, 8, 7, [0, 0, 1]), arteryMat));
  });

  // Pulmonary trunk crossing anterior to aorta & splitting to both lungs
  heart.add(new THREE.Mesh(
    anatTubeGeo([[-0.006, 0.024, 0.018], [0.006, 0.050, 0.016], [0.038, 0.052, 0.004]], () => 0.0074, 14, 8, [0, 1, 0]),
    veinMat,
  ));
  heart.add(new THREE.Mesh(
    anatTubeGeo([[0.004, 0.048, 0.014], [-0.034, 0.048, -0.002]], () => 0.0064, 10, 8, [0, 1, 0]),
    veinMat,
  ));
  // Superior vena cava descending into right atrium (-X)
  heart.add(new THREE.Mesh(
    anatTubeGeo([[-0.026, 0.098, -0.002], [-0.026, 0.056, 0.000], [-0.024, 0.022, -0.002]], () => 0.0080, 12, 8, [0, 0, 1]),
    veinMat,
  ));

  // ── 9. Major Thoracic & Abdominal Great Vessels (stationary in `vessels` Group) ──
  // Descending aorta (+X) + bifurcation into bilateral common iliac arteries
  vessels.add(new THREE.Mesh(
    anatTubeGeo([
      [0.028, 0.342, -0.018],
      [0.014, 0.250, -0.036],
      [0.010, 0.140, -0.036],
      [0.008, 0.022, -0.028],
    ], () => 0.0078, 22, 8, [0, 0, 1]),
    arteryMat,
  ));
  // Inferior vena cava (-X) + bifurcation into bilateral common iliac veins
  vessels.add(new THREE.Mesh(
    anatTubeGeo([
      [-0.014, 0.255, -0.030],
      [-0.015, 0.140, -0.032],
      [-0.013, 0.022, -0.026],
    ], () => 0.0082, 18, 8, [0, 0, 1]),
    veinMat,
  ));
  for (const s of [-1, 1]) {
    // Common iliac arteries & veins entering pelvic ring
    vessels.add(new THREE.Mesh(
      anatTubeGeo([[0.008, 0.022, -0.028], [s * 0.034, -0.032, -0.018], [s * 0.068, -0.072, -0.002]], (u) => 0.0056 - u * 0.0012, 12, 7, [0, 0, 1]),
      arteryMat,
    ));
    vessels.add(new THREE.Mesh(
      anatTubeGeo([[-0.013, 0.022, -0.026], [s * 0.042, -0.034, -0.014], [s * 0.074, -0.074, 0.002]], (u) => 0.0058 - u * 0.0012, 12, 7, [0, 0, 1]),
      veinMat,
    ));
    // Subtle subclavian arteries/veins tucked strictly inside clavicle curve (|x| <= 0.13)
    vessels.add(new THREE.Mesh(
      anatTubeGeo([[s * 0.012, 0.415, 0.016], [s * 0.062, 0.432, 0.016], [s * 0.128, 0.422, 0.004]], (u) => 0.0038 - u * 0.001, 10, 6, [0, 1, 0]),
      arteryMat,
    ));
    vessels.add(new THREE.Mesh(
      anatTubeGeo([[s * 0.016, 0.408, 0.018], [s * 0.068, 0.424, 0.020], [s * 0.126, 0.414, 0.008]], (u) => 0.0040 - u * 0.001, 10, 6, [0, 1, 0]),
      veinMat,
    ));
    // Renal vessels feeding kidney hila
    const ky = s < 0 ? 0.094 : 0.112;
    vessels.add(new THREE.Mesh(anatTubeGeo([[0.010, ky + 0.003, -0.034], [s * 0.042, ky + 0.002, -0.034]], () => 0.0034, 8, 6, [0, 1, 0]), arteryMat));
    vessels.add(new THREE.Mesh(anatTubeGeo([[-0.015, ky - 0.003, -0.030], [s * 0.042, ky - 0.003, -0.032]], () => 0.0036, 8, 6, [0, 1, 0]), veinMat));
  }

  // ── 10. Sculpted Liver Wedge (#8F2E28 under right diaphragm) + Attached Gallbladder ──
  const liverMat = organMat('#8F2E28', '#7C201C', 0.34, { sheenColor: '#E07E74', roughness: 0.22, clearcoat: 0.90 });
  const liver = new THREE.Mesh(
    cachedMesh('anat-liver-v3', (p) => {
      let d = ellipsoid(p, [-0.030, 0.010, 0.002], [0.062, 0.048, 0.044]);
      d = smin(d, ellipsoid(p, [-0.010, -0.016, 0.006], [0.048, 0.036, 0.038]), 0.024);
      d = smin(d, capsule(p, [-0.008, 0.018, 0.012], [0.088, 0.030, 0.010], 0.034, 0.012), 0.026);
      const planeCut = (p[1] + 0.046) - (p[0] + 0.072) * 0.50;
      d = smax(d, -planeCut, 0.016);
      d = ssub(d, capsule(p, [0.022, 0.058, 0.044], [0.026, -0.012, 0.040], 0.006, 0.004), 0.006);
      return d;
    }, [[-0.108, -0.070, -0.055], [0.108, 0.074, 0.060]], 0.005),
    liverMat,
  );
  liver.position.set(-0.040, 0.224, 0.016);
  // Emerald-olive gallbladder tucked snugly into inferior hepatic border (zero floating gap!)
  const gb = new THREE.Mesh(
    new THREE.SphereGeometry(0.011, 14, 10),
    organMat('#5E8C4A', '#4B7836', 0.34, { sheenColor: '#A8E08A', roughness: 0.22, clearcoat: 0.88 }),
  );
  gb.scale.set(0.82, 1.38, 0.82);
  gb.position.set(-0.012, -0.022, 0.022);
  gb.rotation.z = -0.22;
  liver.add(gb);

  // ── 11. Detailed J-Curved Stomach (#F09A6A glowing diagnostic coral-gold) ──
  const stomach = new THREE.Group();
  stomach.position.set(0.032, 0.140, 0.016); // matches shots.js org.stomach.position.y = 0.14 + spasm!
  const stomachMat = organMat('#F09A6A', '#E88246', 0.44, { sheenColor: '#FFE2BA', roughness: 0.22, clearcoat: 0.90, opacity: 1.0 });
  const stomachMesh = new THREE.Mesh(
    cachedMesh('anat-stomach-v3', (p) => {
      // Smooth seamless J-sac shifted +0.018 up inside Group so fundus kisses left diaphragm dome!
      const q = [p[0], p[1] - 0.016, p[2]];
      let d = ellipsoid(q, [0.022, 0.062, -0.004], [0.031, 0.031, 0.027]); // fundus dome
      d = smin(d, capsule(q, [0.022, 0.056, -0.002], [0.040, 0.000, 0.009], 0.031, 0.035), 0.030); // smooth greater curve
      d = smin(d, capsule(q, [0.040, 0.000, 0.009], [0.004, -0.030, 0.017], 0.035, 0.028), 0.030); // antrum curve
      d = smin(d, capsule(q, [0.004, -0.030, 0.017], [-0.032, -0.010, 0.008], 0.025, 0.016), 0.024); // pylorus
      d = smin(d, capsule(q, [-0.032, -0.010, 0.008], [-0.048, 0.020, -0.008], 0.014, 0.012), 0.016); // duodenum C-loop
      d = smin(d, capsule(q, [-0.004, 0.052, -0.010], [-0.022, 0.105, -0.020], 0.013, 0.0085), 0.016); // cardia
      return d;
    }, [[-0.072, -0.068, -0.048], [0.092, 0.138, 0.062]], 0.0045),
    stomachMat,
  );
  stomach.add(stomachMesh);

  // Esophagus continuing up behind trachea to throat
  trachea.add(new THREE.Mesh(
    anatTubeGeo([[0, 0.505, -0.004], [0, 0.390, -0.012], [0.008, 0.245, -0.006]], () => 0.0068, 16, 8, [0, 0, 1]),
    organMat('#D47D72', '#C2645A', 0.24, { roughness: 0.36, opacity: 0.88 }),
  ));

  // ── 12. Coiled Intestines (Haustrated Colon Arch + Convoluted Small Bowel) ──
  const colonMat = organMat('#C97168', '#B85A52', 0.30, { sheenColor: '#F6B8AE', roughness: 0.28, clearcoat: 0.80 });
  const smallMat = organMat('#E09588', '#D67C6C', 0.32, { sheenColor: '#FFD6CA', roughness: 0.24, clearcoat: 0.84 });

  const colonPts = [
    [-0.076, -0.018, 0.002], // cecum (patient's lower right)
    [-0.086,  0.036, 0.004], // ascending colon
    [-0.082,  0.092, 0.010], // hepatic flexure
    [-0.036,  0.106, 0.022], // transverse colon R
    [ 0.028,  0.088, 0.028], // subtle transverse dip below stomach
    [ 0.080,  0.106, 0.014], // splenic flexure
    [ 0.086,  0.038, 0.004], // descending colon
    [ 0.076, -0.028, 0.002],
    [ 0.038, -0.056, -0.006], // sigmoid S-loop
    [ 0.004, -0.068, -0.018],
    [ 0.000, -0.108, -0.030], // rectum descending in front of sacrum
  ];
  intestines.add(new THREE.Mesh(
    anatTubeGeo(colonPts, (u) => 0.0155 * (0.86 + 0.16 * Math.sin(u * Math.PI * 30)), 64, 10, [0, 0, 1]),
    colonMat,
  ));

  const smallPts = [
    [-0.042,  0.078, 0.006],
    [-0.010,  0.062, 0.024],
    [ 0.036,  0.074, 0.016],
    [ 0.054,  0.048, 0.028],
    [ 0.016,  0.038, 0.018],
    [-0.024,  0.054, 0.028],
    [-0.056,  0.032, 0.022],
    [-0.026,  0.012, 0.032],
    [ 0.022,  0.022, 0.024],
    [ 0.052,  0.006, 0.030],
    [ 0.018, -0.014, 0.020],
    [-0.024,  0.000, 0.028],
    [-0.052, -0.016, 0.022],
    [-0.014, -0.032, 0.026],
    [ 0.026, -0.026, 0.018],
    [ 0.044, -0.042, 0.012],
    [-0.002, -0.044, 0.010],
    [-0.036, -0.022, 0.006],
  ];
  intestines.add(new THREE.Mesh(
    anatTubeGeo(smallPts, (u) => 0.0114 * (0.90 + 0.14 * Math.sin(u * Math.PI * 22)), 96, 9, [0, 0, 1]),
    smallMat,
  ));

  // ── 13. Bilateral Bean Kidneys + Adrenal Caps + Ureters + Glowing Bladder ──
  const kidneyMat = organMat('#A83842', '#B83644', 0.44, { sheenColor: '#FF8492', roughness: 0.22, clearcoat: 0.92 });
  const ureterMat = new THREE.MeshPhysicalMaterial({ color: '#EBB468', emissive: '#E09A40', emissiveIntensity: 0.34, roughness: 0.26, clearcoat: 0.80 });
  const adrenalMat = organMat('#E6B264', '#D8963C', 0.32, { roughness: 0.30, clearcoat: 0.75 });
  const bladderMat = organMat('#EB9E4C', '#F09438', 0.40, { sheenColor: '#FFE4BA', roughness: 0.22, clearcoat: 0.92, opacity: 1.0 });

  for (const s of [-1, 1]) {
    const ky = s < 0 ? 0.094 : 0.112; // anatomical right kidney sits slightly lower under liver!
    const kMesh = new THREE.Mesh(
      cachedMesh(`anat-kidney-v2-${s}`, (p) => {
        // Bean shape with crisp medial renal hilum indentation facing spine
        let d = ellipsoid(p, [0, 0, 0], [0.022, 0.036, 0.018]);
        d = smin(d, ellipsoid(p, [s * 0.008, 0.014, 0], [0.018, 0.020, 0.016]), 0.014);
        d = smin(d, ellipsoid(p, [s * 0.008, -0.014, 0], [0.018, 0.020, 0.016]), 0.014);
        d = ssub(d, sphere(p, [-s * 0.022, 0, 0.002], 0.015), 0.007);
        return d;
      }, [[-0.036, -0.048, -0.028], [0.036, 0.048, 0.028]], 0.004),
      kidneyMat,
    );
    kMesh.position.set(s * 0.056, ky, -0.034);
    kMesh.rotation.z = s * -0.14;
    kidneys.add(kMesh);

    // Subtle adrenal gland cap on superior pole
    const adr = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.016, 10), adrenalMat);
    adr.scale.set(1.15, 0.85, 0.72);
    adr.position.set(s * 0.050, ky + 0.036, -0.034);
    adr.rotation.z = s * 0.28;
    kidneys.add(adr);

    // Slender curved ureter routing retroperitoneally into bladder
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

  // Sculpted glowing amber urinary bladder nestled cleanly behind pubic symphysis
  const bladder = new THREE.Mesh(
    cachedMesh('anat-bladder-v2', (p) => {
      let d = ellipsoid(p, [0, 0, 0], [0.024, 0.020, 0.020]);
      return smin(d, capsule(p, [0, -0.014, 0], [0, -0.032, 0.004], 0.0065, 0.004), 0.006);
    }, [[-0.032, -0.038, -0.028], [0.032, 0.028, 0.028]], 0.004),
    bladderMat,
  );
  bladder.position.set(0, -0.078, 0.024);
  kidneys.add(bladder);

  g.add(skeleton, trachea, ...lungs, heart, vessels, liver, stomach, intestines, kidneys);
  return {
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
  };
}

// ═════════════════════════ BLOOD VESSEL (Upgraded tunnel depth, rim light & micro-plasma clarity) ═════════════════════════
export function vessel(E) {
  const scene = new THREE.Scene();
  scene.environment = E.setEnvMood ? E.setEnvMood('night') : E.envMap;
  scene.environmentIntensity = 0.24;
  scene.background = new THREE.Color('#1B0306');
  scene.fog = new THREE.FogExp2('#240408', 0.11);

  const tubeGeo = new THREE.CylinderGeometry(1.62, 1.62, 42, 96, 200, true);
  const pos = tubeGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), a = Math.atan2(z, x);
    const n = 1 + 0.08 * noise3(Math.cos(a) * 3, y * 0.55, Math.sin(a) * 3) + 0.03 * Math.sin(y * 2.8 + a * 5);
    pos.setXYZ(i, x * n, y, z * n);
  }
  tubeGeo.computeVertexNormals();
  const orgMaps = proceduralMaps('organic', { repeat: [6, 14], strength: 2.3, baseHex: '#7E1422' });
  const wall = new THREE.Mesh(tubeGeo, new THREE.MeshPhysicalMaterial({
    color: '#841624',
    map: orgMaps.map,
    normalMap: orgMaps.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: orgMaps.roughnessMap,
    roughness: 0.28,
    clearcoat: 0.9,
    clearcoatRoughness: 0.18,
    side: THREE.BackSide,
    emissive: '#2A0408',
    emissiveIntensity: 0.28,
  }));
  wall.rotation.x = Math.PI / 2;
  scene.add(wall);

  const prof = [];
  for (let i = 0; i <= 24; i++) {
    const r = i / 24 * 0.32;
    const t = r / 0.32;
    prof.push(new THREE.Vector2(r, 0.05 * (0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - t * t))) * (0.6 + 0.8 * t * t)));
  }
  const cellGeo = new THREE.LatheGeometry(prof, 48);
  const rbc = new THREE.MeshPhysicalMaterial({
    color: '#B81428',
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.14,
    emissive: '#38040B',
    emissiveIntensity: 0.24,
    side: THREE.DoubleSide,
    sheen: 0.72,
    sheenColor: new THREE.Color('#FF6C82'),
  });
  const N = 48, inst = new THREE.InstancedMesh(cellGeo, rbc, N * 2), seeds = [];
  for (let i = 0; i < N; i++) seeds.push([Math.random() * Math.PI * 2, 0.52 + Math.random() * 0.78, Math.random() * 28, Math.random() * 6, Math.random() * 6]);
  scene.add(inst);

  const NB = 64, bub = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.068, 20, 14),
    new THREE.MeshPhysicalMaterial({ color: '#AEE8F8', roughness: 0.08, transparent: true, opacity: 0.62, clearcoat: 1.0, emissive: '#36B8DE', emissiveIntensity: 0.28 }),
    NB,
  );
  bub.count = 0;
  scene.add(bub);
  const bseeds = [];
  for (let i = 0; i < NB; i++) bseeds.push([Math.random() * Math.PI * 2, 0.28 + Math.random() * 1.02, Math.random() * 26, 0.4 + Math.random() * 1.15]);

  // Subtle plasma micro-motes adding crisp parallax depth
  const plasma = FX.particleSystem({ count: 75, mode: 'airflow', color: '#E88A80', size: 0.015, spread: [2.4, 2.4, 18.0], center: [0, 0, -9.0], speed: 0.75 });
  scene.add(plasma.points);

  const RED = new THREE.Color('#B81428'), DARK = new THREE.Color('#420814');
  const l1 = new THREE.PointLight('#FFB09E', 16, 12, 1.85);
  const lDepth = new THREE.PointLight('#FF5266', 10, 14, 1.8);
  scene.add(l1, lDepth);
  scene.add(new THREE.HemisphereLight('#CC4A52', '#220307', 0.36));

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
