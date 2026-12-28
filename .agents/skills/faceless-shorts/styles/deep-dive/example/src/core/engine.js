// Renderer + film look: ACES tone, soft shadows, studio HDRI environment, bloom, optional shallow DOF,
// teal/orange split-tone color grade, subtle motion blur streak & film grain. Supports both 9:16 and 16:9.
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
    uVig: { value: 0.34 },
    uGrain: { value: 0.022 },
    uTime: { value: 0 },
    uWarm: { value: 0.05 },
    uContrast: { value: 1.07 },
    uMotionBlur: { value: 0.0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVig, uGrain, uTime, uWarm, uContrast, uMotionBlur;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 7.13) * 43758.5453); }
    void main(){
      vec2 d = vUv - 0.5;
      vec4 c = texture2D(tDiffuse, vUv);
      if (uMotionBlur > 0.001) {
        vec2 stepV = d * (uMotionBlur * 0.014);
        c = (c * 2.0 + texture2D(tDiffuse, vUv - stepV) + texture2D(tDiffuse, vUv - stepV * 2.0) + texture2D(tDiffuse, vUv + stepV)) * 0.2;
      }
      // Filmic S-curve contrast + warm highlight / cool shadow split-toning
      c.rgb = clamp((c.rgb - 0.5) * uContrast + 0.5, 0.0, 1.0);
      float luma = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.r += uWarm * 0.55 * luma;
      c.b += uWarm * (-0.42 * luma + 0.24 * (1.0 - luma));
      vec2 vd = d; vd.x *= ${IS_WIDE ? '1.0' : '0.5625'};
      c.rgb *= 1.0 - uVig * smoothstep(0.28, 0.82, length(vd) * 1.38);
      c.rgb += (hash(vUv * 1000.0) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 1.0), c.a);
    }
  `,
};

export function makeEngine(canvas, { w = W, h = H, samples = AA, shadowSize = SHADOW, envMood = 'studio' } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: samples > 0, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setSize(w, h, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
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
  const bokeh = new BokehPass(rp.scene, rp.camera, { focus: 3, aperture: 0.002, maxblur: 0.008 });
  composer.addPass(bokeh);
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.35, 0.65, 0.82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GRADE);
  composer.addPass(grade);

  return {
    renderer,
    envMap,
    setEnvMood(mood = 'studio') { return createHDRIEnv(renderer, mood); },
    composer,
    render(scene, cam, look = {}) {
      rp.scene = scene;
      rp.camera = cam;
      bokeh.scene = scene;
      bokeh.camera = cam;
      bokeh.enabled = !NO_DOF && (look.aperture ?? 0.0018) > 0;
      bokeh.uniforms.focus.value = look.focus ?? 3;
      bokeh.uniforms.aperture.value = look.aperture ?? 0.0018;
      bokeh.uniforms.maxblur.value = look.maxblur ?? 0.007;
      bloom.strength = look.bloom ?? 0.32;
      bloom.threshold = look.bloomThreshold ?? 0.82;
      bloom.radius = 0.62;
      renderer.toneMappingExposure = look.exposure ?? 1.05;
      grade.uniforms.uVig.value = look.vignette ?? 0.32;
      grade.uniforms.uGrain.value = look.grain ?? 0.018;
      grade.uniforms.uWarm.value = look.warm ?? 0.05;
      grade.uniforms.uContrast.value = look.contrast ?? 1.07;
      grade.uniforms.uMotionBlur.value = look.motionBlur ?? 0.0;
      grade.uniforms.uTime.value = look.t ?? 0;
      composer.render();
    },
  };
}

/** Studio light rig: warm key with soft shadow, cool fill, rim, sky/ground bounce. */
export function lightRig(scene, { key = '#FFE2C2', keyI = 3.4, keyPos = [2.6, 4.2, 3.0], rimCol = '#BFD8FF', rimI = 2.4, sky = '#FFF4E6', ground = '#4E3F33', hemiI = 0.85, shadowBox = 3.2, target = [0, 1, 0] } = {}) {
  const g = new THREE.Group();
  scene.add(g);
  const k = new THREE.DirectionalLight(key, keyI);
  k.position.set(...keyPos);
  k.target.position.set(...target);
  k.castShadow = true;
  k.shadow.mapSize.set(SHADOW, SHADOW);
  k.shadow.bias = -0.0004;
  k.shadow.normalBias = 0.022;
  k.shadow.radius = 6;
  Object.assign(k.shadow.camera, { left: -shadowBox, right: shadowBox, top: shadowBox, bottom: -shadowBox, near: 0.1, far: 22 });
  k.shadow.camera.updateProjectionMatrix();
  g.add(k, k.target);
  const r = new THREE.DirectionalLight(rimCol, rimI);
  r.position.set(-3.2, 3.0, -3.2);
  g.add(r);
  g.add(new THREE.HemisphereLight(sky, ground, hemiI));
  return { key: k, rim: r, group: g };
}

export function camera(fov = IS_WIDE ? 38 : 30) {
  return new THREE.PerspectiveCamera(fov, W / H, 0.05, 140);
}
