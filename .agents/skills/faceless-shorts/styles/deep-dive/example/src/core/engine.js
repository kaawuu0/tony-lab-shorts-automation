// Renderer + film look: ACES tone, crisp studio shadows, soft diffused HDRI environment, bloom disabled by default,
// optional shallow DOF, shadow-toe lift, cinematic split-tone color grade, subtle motion blur streak & film grain.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createHDRIEnv } from './pbr.js';

const Q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
export const IS_WIDE = Q.get('aspect') === '16x9';
export const W = IS_WIDE ? 1920 : 1080;
export const H = IS_WIDE ? 1080 : 1920;
export const SAFE = IS_WIDE
  ? { x0: 110, x1: 1810, y0: 96, y1: 800, cx: 960, cy: 480, pillY: 92 }
  : { x0: 80, x1: 1000, y0: 140, y1: 1200, cx: 540, cy: 640, pillY: 165 };

/** Render quality overrides via query string (?res=0.75&aa=0&shadow=1024&nodof=1) */
export const RES = Math.max(0.35, Math.min(1.0, +(Q.get('res') || 1)));
export const AA = Math.max(0, Math.min(4, +(Q.get('aa') ?? 4)));
export const SHADOW = Math.max(512, Math.min(2048, +(Q.get('shadow') || 2048)));
export const NO_DOF = Q.has('nodof');

const GRADE = {
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(W, H) },
    uInk: { value: 0.68 },
    uVig: { value: 0.14 },
    uGrain: { value: 0.012 },
    uTime: { value: 0 },
    uWarm: { value: 0.034 },
    uContrast: { value: 1.07 },
    uShadowLift: { value: 0.024 },
    uMotionBlur: { value: 0.0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uRes;
    uniform float uInk, uVig, uGrain, uTime, uWarm, uContrast, uShadowLift, uMotionBlur;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 7.13) * 43758.5453); }
    float lum(vec3 v){ return dot(v, vec3(0.299, 0.587, 0.114)); }
    void main(){
      vec2 d = vUv - 0.5;
      vec4 c = texture2D(tDiffuse, vUv);
      if (uMotionBlur > 0.001) {
        vec2 stepV = d * (uMotionBlur * 0.014);
        c = (c * 2.0 + texture2D(tDiffuse, vUv - stepV) + texture2D(tDiffuse, vUv - stepV * 2.0) + texture2D(tDiffuse, vUv + stepV)) * 0.2;
      }
      // Subtle illustrated Marvel Rivals / Spider-Verse 4-tap comic ink contour linework
      vec2 px = 1.15 / max(uRes, vec2(320.0));
      vec3 cL = texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb;
      vec3 cR = texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb;
      vec3 cU = texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb;
      vec3 cD = texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb;
      float edgeC = length(cR - cL) + length(cU - cD) + abs(lum(cR) - lum(cL)) + abs(lum(cU) - lum(cD));
      float inkMask = smoothstep(0.23, 0.52, edgeC) * clamp(uInk, 0.0, 1.0);
      // Warm painterly shadow lift + vivid contrast + golden highlight / cool shadow harmony
      vec3 rgb = max(c.rgb, vec3(0.0));
      rgb = mix(rgb, vec3(0.08, 0.05, 0.07), inkMask * 0.54);
      rgb = rgb + uShadowLift * (1.0 - smoothstep(0.0, 0.38, rgb));
      rgb = clamp((rgb - 0.5) * uContrast + 0.5, 0.0, 1.0);
      float luma = lum(rgb);
      rgb.r += uWarm * 0.52 * luma;
      rgb.g += uWarm * 0.14 * luma;
      rgb.b += uWarm * (-0.32 * luma + 0.28 * (1.0 - luma));
      vec2 vd = d; vd.x *= ${IS_WIDE ? '1.0' : '0.5625'};
      rgb *= 1.0 - uVig * smoothstep(0.36, 0.92, length(vd) * 1.28);
      rgb += (hash(vUv * 1000.0) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), c.a);
    }
  `,
};

export function makeEngine(canvas, { w = W, h = H, samples = AA, shadowSize = SHADOW, envMood = 'tonyLab' } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: samples > 0, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setSize(w, h, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.userData = { shadowSize };

  const envMap = createHDRIEnv(renderer, envMood);
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples });
  const composer = new EffectComposer(renderer, rt);
  composer.setSize(w, h);

  const rp = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  composer.addPass(rp);
  const bokeh = new BokehPass(rp.scene, rp.camera, { focus: 3.0, aperture: 0.0014, maxblur: 0.0055 });
  composer.addPass(bokeh);
  // Bloom disabled by default so highlights never smear into glowing halos over skin, cloth, or organs
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.0, 0.25, 0.99);
  bloom.enabled = false;
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
      const grade = new ShaderPass(GRADE);
  grade.uniforms.uRes.value.set(w, h);
  composer.addPass(grade);

  return {
    renderer,
    envMap,
    setEnvMood(mood = 'tonyLab') { return createHDRIEnv(renderer, mood); },
    composer,
    render(sceneOrStage, camOrWrap, look = {}) {
      const scene = (sceneOrStage && sceneOrStage.scene) ? sceneOrStage.scene : sceneOrStage;
      const cam = (camOrWrap && camOrWrap.camera) ? camOrWrap.camera : camOrWrap;
      rp.scene = scene;
      rp.camera = cam;
      bokeh.scene = scene;
      bokeh.camera = cam;
      const ap = look.aperture ?? 0.0018;
      bokeh.enabled = !NO_DOF && ap > 0;
      bokeh.uniforms.focus.value = look.focus ?? 2.6;
      bokeh.uniforms.aperture.value = ap;
      bokeh.uniforms.maxblur.value = look.maxblur ?? 0.0068;
      const maxBloom = look.maxBloom ?? 0.05;
      const bloomStr = Math.max(0.0, Math.min(maxBloom, look.bloom ?? 0.0));
      bloom.enabled = bloomStr > 0.001;
      bloom.strength = bloomStr;
      bloom.threshold = Math.max(0.96, look.bloomThreshold ?? 0.99);
      bloom.radius = Math.min(0.35, look.bloomRadius ?? 0.25);
      renderer.toneMappingExposure = look.exposure ?? 1.08;
      grade.uniforms.uInk.value = look.ink ?? 0.68;
      grade.uniforms.uVig.value = look.vignette ?? 0.14;
      grade.uniforms.uGrain.value = look.grain ?? 0.012;
      grade.uniforms.uWarm.value = look.warm ?? 0.034;
      grade.uniforms.uContrast.value = look.contrast ?? 1.07;
      grade.uniforms.uShadowLift.value = look.shadowLift ?? 0.024;
      grade.uniforms.uMotionBlur.value = look.motionBlur ?? 0.0;
      grade.uniforms.uTime.value = look.t ?? 0;
      try {
        composer.render();
      } catch (err) {
        try { renderer.clear(true, true, true); } catch {}
        renderer.render(scene, cam);
        console.warn('[engine-composer-fallback]', err && err.message ? err.message : String(err));
      }
    },
  };
}

/**
 * Balanced 4-point Marvel studio sculpting rig: warm key with crisp soft shadow, cool camera-side fill
 * (prevents crushed black eye shadows), restrained rim & edge kicker, and controlled hemi bounce.
 */
export function lightRig(scene, {
  key = '#FFE4C8',
  keyI = 2.65,
  keyPos = [2.4, 3.8, 3.4],
  fillCol = '#C2D8F2',
  fillI = 1.25,
  fillPos = [-2.6, 2.0, 3.6],
  rimCol = '#6BCDE6',
  rimI = 0.85,
  rimPos = [-2.8, 2.8, -2.6],
  accentCol = null,
  accentI = 0.62,
  accentPos = [2.6, 2.9, -2.4],
  sky = '#9BBCE0',
  ground = '#1A2738',
  hemiI = 0.78,
  shadowBox = 3.2,
  target = [0, 1.05, 0],
} = {}) {
  const g = new THREE.Group();
  scene.add(g);

  const k = new THREE.DirectionalLight(key, keyI);
  k.position.set(...keyPos);
  k.target.position.set(...target);
  k.castShadow = true;
  k.shadow.mapSize.set(SHADOW, SHADOW);
  k.shadow.bias = -0.0003;
  k.shadow.normalBias = 0.018;
  k.shadow.radius = 4;
  Object.assign(k.shadow.camera, {
    left: -shadowBox, right: shadowBox, top: shadowBox, bottom: -shadowBox, near: 0.1, far: 24,
  });
  k.shadow.camera.updateProjectionMatrix();
  g.add(k, k.target);

  const fill = new THREE.DirectionalLight(fillCol, fillI);
  fill.position.set(...fillPos);
  fill.target.position.set(...target);
  g.add(fill, fill.target);

  const r = new THREE.DirectionalLight(rimCol, rimI);
  r.position.set(...rimPos);
  r.target.position.set(...target);
  g.add(r, r.target);

  let accent = null;
  if (accentCol && accentI > 0) {
    accent = new THREE.DirectionalLight(accentCol, accentI);
    accent.position.set(...accentPos);
    accent.target.position.set(...target);
    g.add(accent, accent.target);
  }

  const hemi = new THREE.HemisphereLight(sky, ground, hemiI);
  g.add(hemi);

  return { key: k, fill, rim: r, accent, hemi, group: g };
}

export function camera(fov = IS_WIDE ? 38 : 30) {
  return new THREE.PerspectiveCamera(fov, W / H, 0.05, 160);
}

/** Smooth Zack D. Films cinema dolly/orbit camera sweep with optional deterministic impact micro-shake. */
export function camSweep(cam, fromPos, toPos, fromLook, toLook, k = 0, { shakeAmp = 0, t = 0 } = {}) {
  const s = Math.max(0, Math.min(1, Number(k) || 0));
  const e = s * s * (3 - 2 * s);
  const px = fromPos[0] + (toPos[0] - fromPos[0]) * e;
  const py = fromPos[1] + (toPos[1] - fromPos[1]) * e;
  const pz = fromPos[2] + (toPos[2] - fromPos[2]) * e;
  const sx = shakeAmp > 0 ? Math.sin(t * 47.0) * shakeAmp : 0;
  const sy = shakeAmp > 0 ? Math.cos(t * 53.0) * shakeAmp * 0.75 : 0;
  cam.position.set(px + sx, py + sy, pz);
  const lx = fromLook[0] + (toLook[0] - fromLook[0]) * e;
  const ly = fromLook[1] + (toLook[1] - fromLook[1]) * e;
  const lz = fromLook[2] + (toLook[2] - fromLook[2]) * e;
  cam.lookAt(lx + sx * 0.4, ly + sy * 0.4, lz);
}
