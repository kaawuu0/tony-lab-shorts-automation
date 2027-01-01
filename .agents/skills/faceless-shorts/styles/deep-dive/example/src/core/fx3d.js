// Restrained Atmospheric FX, Tactile PBR Floors, Subtle Particle Rigs & Telemetry Wave Rings (Pure time functions).
import * as THREE from 'three';
import { proceduralMaps } from './pbr.js';

/**
 * Ultra-subtle atmospheric gradient cone (capped opacity <= 0.03, NormalBlending so it never shines whiteout beams).
 */
export function lightCone({ color = '#4FD1E8', radiusTop = 0.08, radiusBottom = 1.2, height = 3.2, opacity = 0.025, pos = [0, 3.0, 0], rot = [0, 0, 0] } = {}) {
  const safeOpacity = Math.max(0.0, Math.min(0.03, opacity));
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 36, 1, true);
  geo.translate(0, -height * 0.5, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: safeOpacity },
    },
    vertexShader: `
      varying vec3 vN;
      varying vec3 vV;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vN;
      varying vec3 vV;
      varying vec2 vUv;
      void main() {
        float rim = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.4);
        float yFade = smoothstep(0.0, 0.55, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
        float a = rim * yFade * uOpacity;
        gl_FragColor = vec4(uColor, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(...pos);
  mesh.rotation.set(...rot);
  mesh.visible = safeOpacity > 0.001;
  return mesh;
}

/**
 * Crisp low-glare diagnostic scan plane (NormalBlending, thin core so internal anatomy stays completely readable).
 */
export function scanSheet({ color = '#4FD1E8', width = 1.6, depth = 1.2, thickness = 0.012 } = {}) {
  const grp = new THREE.Group();
  const t = Math.min(thickness, 0.012);
  const core = new THREE.Mesh(
    new THREE.BoxGeometry(width, t, depth),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.24, blending: THREE.NormalBlending, depthWrite: false }),
  );
  const halo = new THREE.Mesh(
    new THREE.BoxGeometry(width * 1.03, t * 2.4, depth * 1.04),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.04, blending: THREE.NormalBlending, depthWrite: false }),
  );
  grp.add(core, halo);
  return grp;
}

/**
 * Textured PBR studio or outdoor floor with crisp normal/roughness/AO maps and controlled specular response.
 */
export function texturedFloor({ preset = 'tarmac', color = '#FFFFFF', size = 16, repeat = [5, 5], roughness = 0.62, metalness = 0.08, clearcoat = 0.12 } = {}) {
  const maps = proceduralMaps(preset, { size: 256, repeat, strength: 2.6, baseHex: color });
  const mat = new THREE.MeshPhysicalMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: maps.roughnessMap,
    roughness: Math.max(roughness, 0.42),
    metalness,
    aoMap: maps.aoMap,
    aoMapIntensity: 0.72,
    clearcoat: Math.min(clearcoat, 0.22),
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.36,
  });
  const geo = new THREE.PlaneGeometry(size, size);
  geo.setAttribute('uv2', geo.attributes.uv);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Time-pure subtle atmospheric particle field ('sparks' | 'snow' | 'bubbles' | 'stars' | 'embers' | 'airflow').
 */
export function particleSystem({ count = 180, mode = 'sparks', color = '#8CE8FF', size = 0.025, spread = [2.6, 2.2, 2.6], center = [0, 1.0, 0], speed = 0.9 } = {}) {
  const seeds = [];
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const s = (n) => {
      const v = Math.sin((i + 1) * 91.3 + n * 47.7) * 43758.5453;
      return v - Math.floor(v);
    };
    seeds.push([s(1) - 0.5, s(2) - 0.5, s(3) - 0.5, 0.5 + s(4) * 0.9, s(5) * Math.PI * 2]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: new THREE.Color(color),
    size,
    transparent: true,
    opacity: mode === 'stars' ? 0.62 : 0.32,
    blending: THREE.NormalBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geo, mat);
  const [sx, sy, sz] = spread;
  const [cx, cy, cz] = center;

  const update = (t = 0) => {
    for (let i = 0; i < count; i++) {
      const [rx, ry, rz, sp, ph] = seeds[i];
      let x = cx + rx * sx, y = cy + ry * sy, z = cz + rz * sz;
      const tt = t * speed * sp;
      if (mode === 'snow') {
        const drop = ((0.5 - ry + tt * 0.35) % 1 + 1) % 1;
        y = cy + (0.5 - drop) * sy;
        x += Math.sin(t * 2.2 + ph) * 0.14;
      } else if (mode === 'bubbles' || mode === 'embers') {
        const rise = ((ry + 0.5 + tt * 0.38) % 1 + 1) % 1;
        y = cy + (rise - 0.5) * sy;
        x += Math.sin(t * 3.0 + ph) * 0.08;
      } else if (mode === 'airflow') {
        const flow = ((rz + 0.5 + tt * 0.65) % 1 + 1) % 1;
        z = cz + (flow - 0.5) * sz;
        x += Math.cos(t * 4.0 + ph) * 0.06;
      } else {
        x += Math.sin(tt * 1.4 + ph) * 0.12;
        y += Math.cos(tt * 1.2 + ph) * 0.12;
      }
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
    }
    geo.attributes.position.needsUpdate = true;
  };
  update(0);
  points.points = points;
  points.group = points;
  points.mat = mat;
  points.material = mat;
  points.update = update;
  return points;
}

/**
 * Expanding crisp thin 3D acoustic / telemetry resonance rings (NormalBlending, zero whiteout bloom).
 */
export function wavePulses({ count = 6, color = '#56E0FF', maxRadius = 0.55, spreadZ = 1.1 } = {}) {
  const grp = new THREE.Group();
  const rings = [];
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(
      new THREE.TorusGeometry(0.16, 0.0045, 10, 48),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        emissive: new THREE.Color(color),
        emissiveIntensity: 0.45,
        roughness: 0.35,
        transparent: true,
        opacity: 0.24,
        blending: THREE.NormalBlending,
        depthWrite: false,
      }),
    );
    grp.add(m);
    rings.push(m);
  }
  const update = (t = 0) => {
    for (let i = 0; i < count; i++) {
      const p = ((t * 1.15 + i / count) % 1 + 1) % 1;
      const sc = 0.25 + p * (maxRadius / 0.16);
      rings[i].scale.setScalar(sc);
      rings[i].position.z = p * spreadZ;
      rings[i].material.opacity = (1 - p) * (1 - p) * 0.22;
    }
  };
  update(0);
  grp.group = grp;
  grp.rings = rings;
  grp.mat = rings[0] ? rings[0].material : null;
  grp.material = rings[0] ? rings[0].material : null;
  grp.update = update;
  return grp;
}
