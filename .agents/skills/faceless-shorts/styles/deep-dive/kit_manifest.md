# Deep Dive V6 3D Studio Component Manifest — The Tony Lab (`@thetonylab`)

Canvas & WebGL automatically adapt to aspect:
- **9:16 Vertical Shorts:** `W = 1080`, `H = 1920`, `FPS = 24`, `IS_WIDE === false`. Captions occupy `y = 1310..1620`.
- **16:9 Widescreen Cinema:** `W = 1920`, `H = 1080`, `FPS = 24`, `IS_WIDE === true`. Captions occupy `y = 820..1020`.
- Top stage HUD (`stageHud`) renders automatically after `2.2s`, and post overlays (`arrow3d`, `listX`, `pin3d`, `label3d`, `circleInset`, `mediaCard`, `@thetonylab`) come automatically from `data/overlays.json`.

## Core Imports for `src/shots.js`
```js
import * as THREE from 'three';
import { ctx, C, W, H, IS_WIDE, SAFE, clamp, lerp, seg, eo, eio, eob } from './core/lib.js';
import { L, Le, Wd, T, mouthShapeAt } from './core/timing.js';
import { camera, lightRig } from './core/engine.js';
import { Human, createTony } from './core/human.js';
import * as SETS from './core/sets.js';
import * as PBR from './core/pbr.js';
import * as FX3D from './core/fx3d.js';
import * as Props3D from './core/props3d.js';
import * as K2D from './core/look2d.js';
```

## 1. Host Rig — 3D Tony (`./core/human.js`)
- `createTony(opts)` / `Tony` / `new Human(opts)` — defaults to canonical **Tony** (`@thetonylab`): swept-back dark espresso hair (`#24150E`) with warm golden rim highlight & single forehead strand, thick mustache & angular anchor goatee, steel-blue eyes (no glasses), dark slate-navy crew-neck tee (`#273242`) with glowing cyan pulse-wave chest emblem (`#4FD1E8`), dark tailored pants (`#1F2A44`), dark-navy sneakers with cyan lace ticks + white midsole.
- `.talkAt(t, mouthShapeAt)` — pure-time audio-driven lip-sync (`closed|narrow|open|wide|o|smile|smirk|grin`).
- `.act(preset, t)` — pure-time gesture presets (`'present'|'shrug'|'point'|'think'|'shock'|'explain'|'idle'`).
- `.pose({ head, spine, shL, elL, shR, elR, hipL, knL, hipR, knR, lid, look, brow, smirk, frown })` — direct joint/expression control.
- `.walk(phase)` — walk cycle; `.setBodyMaterial(SETS.xrayMaterial())` — converts torso/limbs to cyan X-ray glass while keeping Tony's head solid (anatomy topics only).

## 2. Studio & Pillar-Matched 3D Environments (`./core/sets.js`)
- `SETS.tonyLab(E)` — **flagship hub**: dark architectural science lab (`#0B1422`), brushed dark floor with glowing cyan grid reflections, holographic oscilloscope wall, glowing glass beakers/pedestal, warm key + cyan rim studio lighting so Tony's face is crisply lit with zero crushed eye shadows.
- `SETS.spaceStage(E)` — space & astrophysics pillar: nebula dome, starfield, orbital trajectory rings, crisp rim key light.
- `SETS.physicsLab(E)` — physics, engineering & extreme scenarios: test chamber, steel rig platform, hazard markings, volumetric spotlights.
- `SETS.oceanAbyss(E)` — deep ocean & survival underwater: sapphire caustic shafts, volcanic rocky seafloor, rising bioluminescent bubbles.
- `SETS.xrayStage(E)` — anatomy diagnostic stage: dark reflective sci-grid floor, volumetric cyan scan beam, glowing particle motes.
- `SETS.vessel(E)` — macro endothelial blood vessel tunnel, SSS translucent red blood cells + CO2 bubbles (`.update(t, camZ, co2, dark)`).
- `SETS.insides()` — `{ group, stomach, heart, lungs }` attached to `tony.spine` (anatomy/body topics only).
- `SETS.xrayMaterial(color, strength)` — additive cyan Fresnel glass shader for X-ray body shell.
- `SETS.kitchen(E)` — legacy backward-compatible domestic set (do NOT select for new Tony Lab episodes).
- `Props3D.studioPlinth(E, { color, floorPreset, beamColor })` — reflective pedestal studio plinth + overhead volumetric spotlight cone (`floorPreset`: `'tarmac'|'rock'|'snow'|'grid'|'wood'|'ice'`).
- `Props3D.monochromeDiorama(E, { focusCol, secondCol })` — dark charcoal isometric blocks + grid + saturated hero accent pedestals.
- Pass `look` options to `E.render(scene, cam, look)`: `{ focus, aperture, maxblur, bloom, bloomThreshold, exposure, vignette, grain, warm, contrast, motionBlur, t }`.

## 3. Procedural 3D Hero Rigs & Hologram PBR Props (`./core/props3d.js`)
- `Props3D.dnaHelix(opts)` — animated rotating 3D double helix rig (`.update(t)`).
- `Props3D.blackHoleCore(opts)` — gravitational black hole core with glowing swirling accretion disk & lensing halo (`.update(t)`).
- `Props3D.lightningArc(opts)` — animated high-voltage plasma lightning arc rig (`.update(t)`).
- `Props3D.scannerRig({ ringCol, accentCol, beamCol })` — animated CT/MRI gantry ring + sliding bed + moving laser scan sheet (`.update(t)`).
- `Props3D.turbineCutaway({ blades, radius })` — cutaway jet/power turbine with spinning blades + combustion glow (`.update(t, rpm)`).
- `Props3D.planetOrb('earth'|'mars'|'ice'|'sun'|'blackhole', { radius })` — procedural normal/roughness planet or glowing accretion orb (`.update(t)`).
- `Props3D.billboardProp(name, { height, pos, rimCol, hologramFrame: true })` — wraps preloaded Kaggle PBR PNG cutouts (`assets/props/` / `data/props/`) in a glowing 3D holographic pedestal frame (smooth prism fallback if missing).
- `Props3D.backdropPlate(name, { pos, width, height, tint })` — full-bleed background plate behind 3D subject.

## 4. Volumetric FX, Shaders & 2D Overlays (`fx3d.js`, `pbr.js`, `look2d.js`)
- `FX3D.lightCone({ color, radiusTop, radiusBottom, height, opacity, pos, rot })`
- `FX3D.scanSheet({ color, width, depth, thickness })`
- `FX3D.texturedFloor({ preset, color, size, repeat, roughness, metalness, clearcoat })`
- `FX3D.particleSystem({ count, mode, color, size, spread, center, speed })` (`mode`: `'sparks'|'snow'|'bubbles'|'stars'|'embers'|'airflow'`, `.update(t)`)
- `FX3D.wavePulses({ count, color, maxRadius, spreadZ })` (`.update(t)`)
- `PBR.sssMaterial(color, { sheenColor, emissiveIntensity, transmission, thickness })`
- `PBR.pbrMaterial(preset, { color, roughness, metalness, clearcoat })`
- `K2D.label(text, x, y, tx, ty, sc)` · `K2D.pill(text, x, y, sc, col, bg, size)` · `K2D.warning(x, y, s)` (`s <= 1.2`) · `K2D.blackout(k)`
