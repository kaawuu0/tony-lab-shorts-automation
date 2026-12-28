# Deep Dive V6 3D Studio Component Manifest (Real Three.js PBR + 12-Pass Realism)

Canvas & WebGL automatically adapt to aspect:
- **9:16 Vertical Shorts:** `W = 1080`, `H = 1920`, `FPS = 24`, `IS_WIDE === false`. Captions occupy `y = 1310..1620`.
- **16:9 Widescreen Cinema:** `W = 1920`, `H = 1080`, `FPS = 24`, `IS_WIDE === true`. Captions occupy `y = 820..1020`.
- Top stage HUD (`stageHud`) renders automatically after `2.2s`, and post overlays (`arrow3d`, `listX`, `pin3d`, `label3d`, `circleInset`, `mediaCard`, `@thetonylab`) come automatically from `data/overlays.json`.

## Core Imports for `src/shots.js`
```js
import * as THREE from 'three';
import { ctx, W, H, IS_WIDE, SAFE, clamp, lerp, seg, eo, eio, eob } from './core/lib.js';
import { L, Le, Wd, T } from './core/timing.js';
import { camera } from './core/engine.js';
import { Human } from './core/human.js';
import * as SETS from './core/sets.js';
import * as PBR from './core/pbr.js';
import * as FX3D from './core/fx3d.js';
import * as Props3D from './core/props3d.js';
import { label, pill, warning, blackout } from './core/look2d.js';
```

## 1. Environments & 12-Pass PBR Lighting
- `SETS.kitchen(E)` — warm low sun, PBR wood floor (`normalMap`/`roughnessMap`), volumetric window sunbeam, subtle ember motes.
- `SETS.xrayStage(E)` — dark reflective sci-grid floor, volumetric cyan scan beam, glowing particle motes.
- `SETS.vessel(E)` — procedural organic endothelial vessel tunnel, SSS translucent red blood cells + CO2 bubbles (`.update(t, camZ, co2, dark)`).
- `Props3D.studioPlinth(E, { color, floorPreset, beamColor })` — reflective studio plinth, overhead volumetric spotlight cone, warm key + rim lights (`floorPreset`: `'tarmac'|'rock'|'snow'|'grid'|'wood'|'ice'`).
- `Props3D.monochromeDiorama(E, { focusCol, secondCol })` — dark charcoal isometric world blocks + grid + saturated hero accent pedestal.
- Pass `look` options to `E.render(scene, cam, look)`: `{ focus, aperture, maxblur, bloom, bloomThreshold, exposure, vignette, grain, warm, contrast, motionBlur, t }`.

## 2. 3D Hero Rigs, Subsurface Materials & Kaggle PBR Props
- `new Human({ skin, shirt, pants, shoes, hair, iris })` — `.pose({ head, spine, shL, elL, shR, elR, hipL, knL, hipR, knR, lid, look })`, `.walk(phase)`, `.setBodyMaterial(SETS.xrayMaterial())`.
- `SETS.insides()` — `{ group, stomach, heart, lungs }` attached to `xh.spine`.
- `Props3D.billboardProp(name, { height, pos, rimCol })` — renders a preloaded Kaggle PBR PNG cutout (`assets/props/` / `data/props/`) in 3D space with rim glow halo!
- `Props3D.backdropPlate(name, { pos, width, height, tint })` — full-bleed background image/plate behind 3D subject.
- `Props3D.scannerRig({ ringCol, accentCol, beamCol })` — animated CT/MRI gantry ring + sliding bed + moving laser scan sheet (`.update(t)`).
- `Props3D.turbineCutaway({ blades, radius })` — cutaway engine with spinning blades + glowing combustion jet (`.update(t, rpm)`).
- `Props3D.planetOrb('earth'|'mars'|'ice'|'sun'|'blackhole', { radius })` — procedural normal/roughness planet or glowing accretion black hole (`.update(t)`).

## 3. Volumetric FX, Shaders & 2D Overlays (`look2d.js`)
- `FX3D.lightCone({ color, radiusTop, radiusBottom, height, opacity, pos, rot })`
- `FX3D.scanSheet({ color, width, depth, thickness })`
- `FX3D.texturedFloor({ preset, color, size, repeat, roughness, metalness, clearcoat })`
- `FX3D.particleField` -> `FX3D.particleSystem({ count, mode, color, size, spread, center, speed })` (`mode`: `'sparks'|'snow'|'bubbles'|'stars'|'embers'|'airflow'`, `.update(t)`)
- `FX3D.wavePulses({ count, color, maxRadius, spreadZ })` (`.update(t)`)
- `PBR.sssMaterial(color, { sheenColor, emissiveIntensity, transmission, thickness })`
- `PBR.pbrMaterial(preset, { color, roughness, metalness, clearcoat })`
- `label(text, x, y, tx, ty, sc)` · `pill(text, x, y, sc, col, bg, size)` · `warning(x, y, s)` (keep `s <= 1.2`) · `blackout(k)`
