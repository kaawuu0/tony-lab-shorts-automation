# Deep Dive V6 3D Studio Component Manifest — The Tony Lab (`@thetonylab`)

Canvas & WebGL automatically adapt to aspect:
- **9:16 Vertical Shorts:** `W = 1080`, `H = 1920`, `FPS = 24`, `IS_WIDE === false`. Captions occupy `y = 1310..1620`.
- **16:9 Widescreen Cinema:** `W = 1920`, `H = 1080`, `FPS = 24`, `IS_WIDE === true`. Captions occupy `y = 820..1020`.
- Top stage HUD (`stageHud`) renders automatically after `2.2s`, and post overlays (`arrow3d`, `listX`, `pin3d`, `label3d`, `circleInset`, `mediaCard`, `@thetonylab`) come automatically from `data/overlays.json`.

## Core Imports for `src/shots.js`
```js
import * as THREE from 'three';
import { ctx, C, W, H, IS_WIDE, SAFE, clamp, lerp, seg, eo, eio, eob } from './core/lib.js';
import { L, Le, Wd, T, mouthShapeAt, speechStateAt } from './core/timing.js';
import { camera, lightRig, camSweep } from './core/engine.js';
import { Human, createTony } from './core/human.js';
import * as SETS from './core/sets.js';
import * as PBR from './core/pbr.js';
import * as FX3D from './core/fx3d.js';
import * as Props3D from './core/props3d.js';
import * as K2D from './core/look2d.js';
```

## 1. Host Rig — 3D Tony (`./core/human.js`)
- `createTony(opts)` / `Tony` / `new Human(opts)` — defaults to canonical **Tony** (`@thetonylab`): swept-back dark espresso hair (`#24150E`) with warm golden rim highlight & single forehead strand, thick mustache & angular anchor goatee, steel-blue eyes (no glasses), dark slate-navy crew-neck tee (`#273242`) with glowing cyan pulse-wave chest emblem (`#4FD1E8`), dark tailored pants (`#1F2A44`), dark-navy sneakers with cyan lace ticks + white midsole.
- `.talkAt(t, speechStateAt)` — pure-time coarticulated lip-sync (`closed|narrow|open|wide|o|smile|smirk|grin`). Call **only** during active speaking host beats (never when silent, breath-holding, X-rayed, or unconscious).
- `.act(preset, t, { lipSync })` — pure-time human acting (`'present'|'shrug'|'point'|'think'|'shock'|'explain'|'demonstrate'|'brace'|'recoil'|'float'|'inspect'|'idle'`) with contrapposto weight shift, saccades & overlapping follow-through.
- `.actBlend(presetA, presetB, blend, t, { lipSync })` — smooth eased transition between any two acting presets (`0..1`) within one continuous shot!
- `.pose({ head, spine, shL, elL, shR, elR, hipL, knL, hipR, knR, lid, look, brow, smirk, frown })` — direct joint/expression control.
- `.walk(phase)` — walk cycle; `.setBodyMaterial(SETS.xrayMaterial())` — converts torso/limbs to cyan X-ray glass while keeping Tony's head solid (anatomy topics only).

## 2. Studio & Pillar-Matched 3D Environments (`./core/sets.js`)
- `SETS.studioStage(E, opts)` — **bespoke topic-tailored 3D architectural stage generator**: `{ theme: 'cyberLab'|'thermalHeat'|'cryoIce'|'deepSea'|'cosmicOrbit'|'clinicalXray'|'industrialBlast'|'geoVolcanic'|'bioMicro'|'opticsPrism'|'highVoltage', wallStyle: 'columns'|'arches'|'baffles'|'rings'|'truss', floorPreset: 'labFloor'|'grid'|'tarmac'|'rock'|'ice'|'volcanic'|'brushedDark', accentCol, secondCol, bgTop, bgBot, particleMode }` — **use this with unique themes/colors per shot so no two videos or beats look the same!**
- `SETS.tonyLab(E, opts)` — optional host studio (supports `{ bgTop, bgMid, bgBot, accentCol, secondCol, floorPreset, floorCol }` to match the topic's color palette — **use at most once per video, NEVER on two shots!**).
- `SETS.spaceStage(E)` — space & astrophysics pillar: nebula dome, starfield, orbital trajectory rings, crisp rim key light.
- `SETS.physicsLab(E)` — physics, engineering & extreme scenarios: test chamber, steel rig platform, hazard markings.
- `SETS.oceanAbyss(E)` — deep ocean & survival underwater: sapphire caustic shafts, volcanic rocky seafloor, rising bioluminescent bubbles.
- `SETS.xrayStage(E)` — torso anatomy diagnostic stage: dark reflective sci-grid floor & volumetric scan bay (torso skeleton topics ONLY).
- `SETS.vessel(E)` — macro endothelial blood vessel tunnel, SSS translucent red blood cells + CO2 bubbles (`.update(t, camZ, co2, dark)`).
- `SETS.insides()` — `{ group, stomach, heart, lungs }` attached to `tony.spine` (torso/chest/abdomen topics only).
- `SETS.xrayMaterial(color, strength)` — additive cyan Fresnel glass shader for X-ray body shell.
- `SETS.kitchen(E)` — legacy backward-compatible domestic set (do NOT select for new Tony Lab episodes).
- `Props3D.studioPlinth(E, { color, floorPreset, beamColor })` — matte museum-grade reflective pedestal studio plinth (`floorPreset`: `'tarmac'|'rock'|'snow'|'grid'|'wood'|'ice'`). Returns `{ scene, beam, update }`.
- `Props3D.monochromeDiorama(E, { focusCol, secondCol })` — dark slate architectural blocks + grid + saturated hero accent pedestals. Returns `{ scene, blocks, update }`.
- Pass `look` options to `E.render(scene, cam, look)`: `{ focus, aperture, maxblur, bloom: 0, exposure: 1.06, vignette: 0.20, grain: 0.014, warm: 0.03, contrast: 1.05, shadowLift: 0.016, motionBlur, t }`. Note: keep `bloom: 0` (zero overshining light glare!).
- Studio Transitions on shot objects (`trans`): `'cut' | 'whip' | 'zoomThrough' | 'xrayScan' | 'irisWipe' | 'crossfade'` — rendered by `main.js` compositor + synced with SFX cues!

## 3. Procedural 3D Hero Rigs & Display Frames (`./core/props3d.js`)
Note: All `Props3D.*` rigs return wrapper objects `{ group, update }` (except `billboardProp`/`backdropPlate` which return a `THREE.Group`/`THREE.Mesh`); never access `.opacity` or `.material` directly on a `{ group, update }` wrapper.
- `Props3D.fitHero(objOrGroup, { maxRadius, centerY })` — auto-normalizes scale and centers custom/procedural 3D rigs so oversized spheres/meshes NEVER clip into the camera!
- `Props3D.pressureVesselRig({ fluidCol, gaugeCol, bubbleCol })` — hyperbaric/barometric diving pressure chamber with sweeping gauge needle, brass valve & rising gas bubbles (`.update(t, stress)`).
- `Props3D.opticalBenchRig({ beamCol, targetCol })` — chromatic prism, focusing lens & photon beam pulses for optics/light/sky/vision topics (`.update(t)`).
- `Props3D.molecularLatticeRig({ coreCol, altCol })` — 3D atomic/gas cluster animating thermal vibration & phase expansion (`.update(t, agitation, expansion)`).
- `Props3D.geoCoreCutaway({ crustCol, mantleCol, coreCol })` — 3D planetary/volcanic strata cutaway exposing mantle & glowing core (`.update(t)`).
- `Props3D.pendulumClockworkRig({ brassCol, accentCol })` — meshing gears + swinging pendulum for mechanics, gravity & time topics (`.update(t)`).
- `Props3D.earCochleaRig({ membraneCol, nerveCol })` — 3D cutaway eardrum, ossicles & spiral cochlea for hearing/sound/tinnitus topics (`.update(t, freq)`).
- `Props3D.dnaHelix(opts)` — animated rotating 3D double helix rig (`.update(t)`).
- `Props3D.blackHoleCore(opts)` — gravitational black hole core with glowing swirling accretion disk & lensing halo (`.update(t)`) — use ONLY for astrophysics/gravity/black-hole shots.
- `Props3D.aerospaceCraft(kind, opts)` — **articulated Zack D. 3D vehicle rigs** (`'satellite' | 'capsule' | 'aircraft' | 'rocket'`) with detaching canister, deploying 3D parachute, spinning props + trailing grapple hook, or gimballed exhaust (`.update(t, param)`).
- `Props3D.shockwaveBlast(opts)` — expanding 3D Mach shock hemisphere, supersonic pressure rings, plasma core & radial debris (`.update(t, progress)`).
- `Props3D.brainNeuralRig(opts)` — sculpted 3D cerebral cortex + brainstem + firing axon pulses (`.update(t)`).
- `Props3D.eyeRetinaRig(opts)` — 3D macro cutaway eyeball with cornea, dilating iris/pupil, photoreceptor retina bowl, optic nerve & flowing retinal leukocytes (`.update(t, pulseSpeed)`) — **USE INSTEAD OF `SETS.insides()` / torso X-ray on eye, retina, pupil & vision topics!**
- `Props3D.submarineRig(opts)` — deep-sea 3D submersible with acrylic dome & spinning thruster (`.update(t)`).
- `Props3D.cutawayChamber(opts)` — 3D mechanical piston & fluid pressure cross-section cutaway (`.update(t, level, stress)`).
- `Props3D.lightningArc(opts)` — animated high-voltage plasma lightning arc rig (`.update(t)`).
- `Props3D.scannerRig({ ringCol, accentCol, beamCol })` — animated carbon/titanium CT/MRI gantry ring + sliding bed (`.update(t)`).
- `Props3D.turbineCutaway({ blades, radius })` — brushed-titanium cutaway jet/power turbine with spinning blades (`.update(t, rpm)`).
- `Props3D.planetOrb('earth'|'mars'|'ice'|'sun'|'blackhole', { radius })` — procedural normal/roughness planet or glowing accretion orb (`.update(t)`).
- `K2D.callout3d(cam, worldPos, text, opts)` — projects a 3D world point `[x, y, z]` onto screen pixels with a crisp leader line & clamped pill label!
- `camSweep(cam, fromPos, toPos, fromLook, toLook, k, { shakeAmp, t })` — smooth eased dolly/orbit camera sweep + impact micro-shake (`./core/engine.js`).
- **IMPORTANT**: Do NOT use `Props3D.billboardProp` (flat 2D cutouts inside frames) for storytelling scenes — build pure 3D geometry & articulated `Props3D.*` / `THREE.*` assemblies!

## 4. Subtle FX, Shaders & 2D Overlays (`fx3d.js`, `pbr.js`, `look2d.js`)
- `FX3D.texturedFloor({ preset, color, size, repeat, roughness, metalness, clearcoat })`
- `FX3D.particleSystem({ count, mode, color, size, spread, center, speed })` (`mode`: `'sparks'|'snow'|'bubbles'|'stars'|'embers'|'airflow'`, returns `{ points, update(t) }`)
- `FX3D.wavePulses({ count, color, maxRadius, spreadZ })` (returns `{ group, update(t) }`)
- `PBR.sssMaterial(color, { sheenColor, emissiveIntensity, transmission, thickness })`
- `PBR.pbrMaterial(preset, { color, roughness, metalness, clearcoat })`
- `K2D.label(text, x, y, tx, ty, sc)` · `K2D.pill(text, x, y, sc, col, bg, size)` · `K2D.warning(x, y, s)` (`s <= 1.2`) · `K2D.blackout(k)`
