// High-detail 3D Studio Hero Rigs & Kaggle PBR Plate Loader for Deep Dive V6.
// All components animate purely as functions of film/shot time t so seeking & parallel Chromium chunks stay frame-exact.
import * as THREE from 'three';
import { pbrMaterial, sssMaterial, proceduralMaps, loadSpriteTextures } from './pbr.js';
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

/**
 * Place a Kaggle SDXL PBR cutout prop as a 3D billboard card with subtle depth shadow & glowing rim.
 */
export function billboardProp(name, { height = 1.15, pos = [0, 1.0, 0], rimCol = '#4FD1E8' } = {}) {
  const tex = getLoadedTexture(name);
  const grp = new THREE.Group();
  grp.position.set(...pos);
  if (!tex) {
    // Crisp fallback faceted holographic crystal prism so missing raster never renders blank
    const orb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(height * 0.28, 1),
      sssMaterial('#5FE0FF', { sheenColor: '#FFFFFF', emissiveIntensity: 0.35, transmission: 0.5 }),
    );
    grp.add(orb);
    return grp;
  }
  const iw = tex.image?.naturalWidth || tex.image?.width || 1024;
  const ih = tex.image?.naturalHeight || tex.image?.height || 1024;
  const w = height * (iw / Math.max(1, ih));
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.14,
    roughness: 0.42,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const card = new THREE.Mesh(new THREE.PlaneGeometry(w, height), mat);
  card.castShadow = true;
  card.receiveShadow = true;
  grp.add(card);

  // Backlight halo disk
  const halo = new THREE.Mesh(
    new THREE.CircleGeometry(Math.max(w, height) * 0.48, 32),
    new THREE.MeshBasicMaterial({ color: rimCol, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  halo.position.z = -0.06;
  grp.add(halo);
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
 * Dark reflective pedestal studio plinth + overhead volumetric light beam + contact disk.
 */
export function studioPlinth(E, { color = '#0A1220', floorPreset = 'tarmac', beamColor = '#4FD1E8' } = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.envMap;
  scene.environmentIntensity = 0.72;
  scene.background = new THREE.Color(color);
  scene.fog = new THREE.FogExp2(color, 0.085);

  const floor = FX.texturedFloor({ preset: floorPreset, color: '#8A9BB0', size: 18, repeat: [6, 6], roughness: 0.36, metalness: 0.14, clearcoat: 0.55 });
  scene.add(floor);

  const pedMat = pbrMaterial('metal', { color: '#1F2A3A', roughness: 0.28, metalness: 0.65, clearcoat: 0.5 });
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.78, 0.18, 48), pedMat);
  ped.position.set(0, 0.09, 0);
  ped.castShadow = true;
  ped.receiveShadow = true;
  scene.add(ped);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.69, 0.012, 12, 64),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(beamColor).multiplyScalar(1.8) }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.182;
  scene.add(rim);

  const beam = FX.lightCone({ color: beamColor, radiusTop: 0.15, radiusBottom: 1.05, height: 3.4, opacity: 0.24, pos: [0, 3.4, 0] });
  scene.add(beam);

  const key = new THREE.DirectionalLight('#FFE4C4', 3.4);
  key.position.set(2.8, 4.2, 3.0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0005;
  scene.add(key);

  const rimLight = new THREE.DirectionalLight(beamColor, 2.4);
  rimLight.position.set(-2.5, 2.8, -2.5);
  scene.add(rimLight);
  scene.add(new THREE.HemisphereLight('#8EC5FF', '#121824', 0.65));

  return { scene, ped, beam, rim };
}

/**
 * Monochrome dark charcoal 3D diorama grid stage with 1-2 saturated hero accent blocks (Ref 2 / Flow-3D).
 */
export function monochromeDiorama(E, { focusCol = '#FF5722', secondCol = '#4FD1E8' } = {}) {
  const scene = new THREE.Scene();
  scene.environment = E.envMap;
  scene.environmentIntensity = 0.55;
  scene.background = new THREE.Color('#0B1018');
  scene.fog = new THREE.FogExp2('#0B1018', 0.07);

  const floor = FX.texturedFloor({ preset: 'grid', color: '#4B6480', size: 22, repeat: [8, 8], roughness: 0.35, metalness: 0.25, clearcoat: 0.4 });
  scene.add(floor);

  const greyMat = pbrMaterial('rock', { color: '#39414F', roughness: 0.72, metalness: 0.1 });
  const coords = [[-1.6, 0.2, -1.2], [-1.3, 0.35, 0.6], [1.4, 0.25, -1.1], [1.5, 0.42, 0.4], [-0.4, 0.18, -1.8]];
  coords.forEach(([x, h, z], idx) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.95, h, 0.95), greyMat);
    b.position.set(x, h * 0.5, z);
    b.rotation.y = (idx % 3) * 0.14;
    b.castShadow = true;
    b.receiveShadow = true;
    scene.add(b);
  });

  const heroTile = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.34, 1.15),
    new THREE.MeshPhysicalMaterial({ color: focusCol, roughness: 0.3, clearcoat: 0.75, emissive: focusCol, emissiveIntensity: 0.24 }),
  );
  heroTile.position.set(0.32, 0.17, 0);
  heroTile.castShadow = true;
  heroTile.receiveShadow = true;
  scene.add(heroTile);

  const secTile = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.26, 0.9),
    new THREE.MeshPhysicalMaterial({ color: secondCol, roughness: 0.32, clearcoat: 0.6, emissive: secondCol, emissiveIntensity: 0.18 }),
  );
  secTile.position.set(-0.78, 0.13, 0.18);
  secTile.castShadow = true;
  secTile.receiveShadow = true;
  scene.add(secTile);

  const key = new THREE.DirectionalLight('#FFF0DC', 3.6);
  key.position.set(2.5, 4.5, 2.8);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  scene.add(key);
  scene.add(new THREE.HemisphereLight('#8FC6F5', '#0B1018', 0.55));
  return { scene, heroTile, secTile };
}

/**
 * CT / MRI Diagnostic Scanner Ring + sliding table + scanning laser plane (Ref 1 00:00-00:06).
 */
export function scannerRig({ ringCol = '#53CBD0', accentCol = '#192634', beamCol = '#4FE8FF' } = {}) {
  const grp = new THREE.Group();
  const housingMat = new THREE.MeshPhysicalMaterial({ color: ringCol, roughness: 0.28, clearcoat: 0.85, clearcoatRoughness: 0.15 });
  const darkMat = new THREE.MeshStandardMaterial({ color: accentCol, roughness: 0.45, metalness: 0.35 });

  const gantry = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.22, 24, 56), housingMat);
  gantry.position.set(0, 1.05, -0.35);
  gantry.castShadow = true;
  grp.add(gantry);

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.36, 0.48), darkMat);
  base.position.set(0, 0.18, -0.35);
  base.castShadow = true;
  grp.add(base);

  const bed = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 1.85), new THREE.MeshStandardMaterial({ color: '#263445', roughness: 0.55, metalness: 0.25 }));
  bed.position.set(0, 0.52, 0.15);
  bed.castShadow = true;
  bed.receiveShadow = true;
  grp.add(bed);

  const laser = FX.scanSheet({ color: beamCol, width: 1.15, depth: 0.85, thickness: 0.025 });
  laser.position.set(0, 1.05, -0.2);
  grp.add(laser);

  const update = (t = 0) => {
    laser.position.y = 0.86 + Math.sin(t * 2.5) * 0.22;
    laser.position.z = -0.25 + Math.cos(t * 1.4) * 0.18;
  };
  return { group: grp, bed, laser, update };
}

/**
 * Animated 3D Mechanical Turbine / Cutaway Engine with spinning rotor blades & combustion glow (Ref 3 00:36-01:52).
 */
export function turbineCutaway({ blades = 12, radius = 0.42 } = {}) {
  const grp = new THREE.Group();
  const metalMat = pbrMaterial('metal', { color: '#C2CDD9', roughness: 0.26, metalness: 0.82, clearcoat: 0.4 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: '#78C8E8', roughness: 0.15, transmission: 0.65, thickness: 0.12, transparent: true, opacity: 0.38, side: THREE.DoubleSide });

  const casing = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.15, radius * 1.06, 1.45, 36, 1, true, 0, Math.PI * 1.38), metalMat);
  casing.rotation.z = Math.PI / 2;
  casing.rotation.x = 0.55;
  casing.castShadow = true;
  grp.add(casing);

  const windowShell = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.14, radius * 1.05, 1.42, 36, 1, true), glassMat);
  windowShell.rotation.z = Math.PI / 2;
  grp.add(windowShell);

  const rotor = new THREE.Group();
  rotor.position.set(-0.42, 0, 0);
  const hub = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.28, 0.32, 24), new THREE.MeshStandardMaterial({ color: '#263240', roughness: 0.35, metalness: 0.7 }));
  hub.rotation.z = Math.PI / 2;
  rotor.add(hub);
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const bl = new THREE.Mesh(new THREE.BoxGeometry(0.03, radius * 0.88, 0.11), metalMat);
    bl.position.set(0, Math.cos(a) * radius * 0.5, Math.sin(a) * radius * 0.5);
    bl.rotation.x = a;
    bl.rotation.y = 0.38;
    rotor.add(bl);
  }
  grp.add(rotor);

  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(radius * 0.68, 0.95, 24),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#FF6A1A').multiplyScalar(2.4), transparent: true, opacity: 0.76, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  flame.rotation.z = -Math.PI / 2;
  flame.position.set(0.32, 0, 0);
  grp.add(flame);

  const update = (t = 0, rpm = 9.0) => {
    rotor.rotation.x = t * rpm;
    const p = 1 + Math.sin(t * 22) * 0.09;
    flame.scale.set(p, 0.9 + Math.cos(t * 16) * 0.08, p);
  };
  return { group: grp, rotor, flame, update };
}

/**
 * High-detail 3D celestial sphere ('earth' | 'mars' | 'ice' | 'sun' | 'blackhole') with normal/roughness & atmosphere/accretion.
 */
export function planetOrb(type = 'earth', { radius = 0.52 } = {}) {
  const grp = new THREE.Group();
  if (type === 'blackhole') {
    const core = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.64, 48, 36), new THREE.MeshBasicMaterial({ color: '#020305' }));
    const disk = new THREE.Mesh(
      new THREE.TorusGeometry(radius * 1.25, radius * 0.18, 16, 72),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#FF8B2B').multiplyScalar(2.4), transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending }),
    );
    disk.scale.set(1, 1, 0.16);
    disk.rotation.set(Math.PI * 0.42, 0.18, 0.12);
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(radius * 0.92, radius * 0.05, 16, 64),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFD275').multiplyScalar(1.9), transparent: true, opacity: 0.68, blending: THREE.AdditiveBlending }),
    );
    grp.add(core, disk, halo);
    return {
      group: grp,
      update(t = 0) { disk.rotation.z = t * 1.8; halo.rotation.y = t * 0.5; },
    };
  }

  const preset = type === 'sun' ? 'rock' : type === 'ice' ? 'ice' : 'rock';
  const col = { earth: '#2A72C8', mars: '#C95638', ice: '#B2E4FF', sun: '#FFAA2B' }[type] || '#3E84D8';
  const maps = proceduralMaps(preset, { repeat: [2, 1], strength: 2.0, baseHex: col });
  const mat = type === 'sun'
    ? new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFCC44').multiplyScalar(2.0), map: maps.map })
    : new THREE.MeshPhysicalMaterial({ map: maps.map, normalMap: maps.normalMap, roughnessMap: maps.roughnessMap, roughness: type === 'ice' ? 0.2 : 0.62, clearcoat: type === 'earth' || type === 'ice' ? 0.7 : 0.0 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 36), mat);
  body.castShadow = true;
  grp.add(body);

  if (type === 'earth' || type === 'ice') {
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.07, 40, 28),
      new THREE.MeshBasicMaterial({ color: '#64C8FF', transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false }),
    );
    grp.add(atmo);
  }
  return {
    group: grp,
    update(t = 0) { body.rotation.y = t * 0.28; },
  };
}
