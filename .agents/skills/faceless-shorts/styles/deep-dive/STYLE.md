# Deep Dive 3D: The Tony Lab (`@thetonylab`) stylized 3D "What happens if…?" explainers, 9:16 & 16:9

Real 3D, rendered in the browser with three.js: sculpted host **Tony** in a sleek dark science studio and pillar-matched 3D sets, glowing x-ray cutaways for human-body stories, macro journeys through blood vessels, volumetric light shafts, shallow focus, and a camera that never stops moving. Fast, visual, fact-checked Zack D. Films-style curiosity with zero filler.

## 1. Host Identity & The Look (rules)
- **Canonical Host — Tony (`@thetonylab`):** Always stage Tony via `createTony()` (or `new Human()`, which defaults to Tony):
  - Hair: cropped athletic charcoal-black hair (`#151212`) with spiky forehead bangs and stepped angular sideburns.
  - Facial hair & eyes: razor-parted dark mustache connecting smoothly into a bold flat-bottomed angular Stark goatee (`#151212`), compact steel-blue almond eyes (`#699AD0`) with sharp catchlights, focused angled brows — **no glasses**, zero dark shadow caves under brow ridges.
  - Outfit: two-tone charcoal (`#343940`) & steel-grey (`#79808A`) fitted athletic compression tee with subtle matte center arc-ring emblem, mid-grey straight trousers (`#62676E`), dark charcoal sneakers (`#22252A`).
  - Pure-time lip-sync & acting: call `tony.act(preset, t, { lipSync: true })` (`'present'|'shrug'|'point'|'think'|'shock'|'explain'|'idle'`) and `tony.talkAt(t, speechStateAt)` ONLY on active speaking host beats (never on silent, breath-holding, X-ray, or unconscious shots).
- **Pillar-Matched Unique 3D Worlds (NO beige domestic kitchen as hub; NO repeating generic sets):**
  - **(A) Procedural Studio Stage Generator — `SETS.studioStage(E, opts)`:** 11 distinct studio themes (`'cyberLab'`, `'thermalHeat'`, `'cryoIce'`, `'deepSea'`, `'cosmicOrbit'`, `'clinicalXray'`, `'industrialBlast'`, `'geoVolcanic'`, `'bioMicro'`, `'opticsPrism'`, `'highVoltage'`) x 5 architectural wall styles (`'columns'`, `'arches'`, `'baffles'`, `'rings'`, `'truss'`) + topic-tuned `accentCol` / `secondCol`. Use unique themes and wall styles per shot so no two videos or beats look the same!
  - **(B) Optional Host Studio — `SETS.tonyLab(E, opts)`:** sleek dark architectural science lab (`#0B1422`), brushed floor with cyan grid reflections, holographic oscilloscope wall, customizable `{ bgTop, bgBot, accentCol, secondCol, floorPreset }` — **use at most 1 shot per video**.
  - **(C) Pillar Worlds:** `SETS.spaceStage(E)`, `SETS.physicsLab(E)`, `SETS.oceanAbyss(E)`, plus `Props3D.studioPlinth(E)` and `Props3D.monochromeDiorama(E)`.
  - **(D) Anatomy / Inside the Body (ONLY on human-body/circulatory topics):** `SETS.xrayStage(E)` (cyan glass body via `setBodyMaterial(SETS.xrayMaterial())` + glowing skeleton & SSS organs from `SETS.insides()`) and `SETS.vessel(E)` (macro deep-red endothelial blood vessel tunnel). Never use X-ray skeletons on eye/ear/brain-only, space, physics, ocean, or history topics.
  - `SETS.kitchen(E)` exists solely for legacy backward compatibility — do not select it for new Tony Lab episodes.
- **Warm Key + Cyan Rim, Crisp Readable Faces:** Studio key lights keep Tony's face clearly lit with cyan rim separation (`#4FD1E8`). Never crush eye sockets or brows into pure black. Use red `#B8283A` / `#E8141C` for blood or danger alerts, gold `#FFD43B` for high-energy highlights.
- **Shallow focus always:** focus on the hero subject or Tony, soft background (`aperture` 0.002-0.005).
- **The camera always moves:** every shot orbits, pushes in, sweeps, or drifts continuously from frame 0.
- **No gore.** Injury or danger is shown as x-ray, glow, red alarm colour, or `K2D.warning()`, never wounds.
- Captions: sentence case, 1-3 words, white with a dark outline, one yellow highlight (`src/core/captions.js`, bottom band). Labels: dark pills with leader line (`K2D.label()`), facts as pills (`K2D.pill()`), `K2D.warning()` for danger (`s <= 1.2`).

## 2. Format & Channel Pillars (`branding/channel_profile.json`)
- **9:16 Shorts:** 1080×1920, 24 fps, 30-45 s. **16:9 Cinema:** 1920×1080, 24 fps, multi-chapter (~40 s/chapter). Deep baritone narration `0.75*am_onyx+0.25*am_echo` (`speed: 1.04`), conversational US English, "What happens if…?" zero-filler pacing.
- **4 Core Content Pillars:**
  1. What Happens If (Physics, Space & Extreme Scenarios)
  2. Human Body & Everyday Science Mysteries
  3. Survival & Life-or-Death Scenarios
  4. Mind-Blowing True History & Strange Events
- One continuous macro shot per 1-2 narration lines (`cut(i)`), with declarative word-timed post overlays (`data/overlays.json`) delivering punch on beats.
- Music moods: `"tension"` (danger/body/survival), `"pulse"` (physics/engineering/fast facts), `"wonder"` (space/cosmos), `"mystery"` (deep sea/weird history), `"epic"` (extreme scale), `"bed"` (light everyday science).

## 3. Engine map (`example/src/`)
| file | gives you |
|---|---|
| `core/engine.js` | `makeEngine`, `lightRig`, `camera`, `camSweep(cam, fromPos, toPos, fromLook, toLook, k, { shakeAmp, t })`: ACES tone, soft shadows, studio HDRI reflections, shallow DOF, split-tone color grade, vignette + grain (`W`, `H`, `IS_WIDE`, `SAFE`). |
| `core/pbr.js` | `proceduralMaps(preset)` (`wood|tarmac|snow|rock|metal|skin|organic|grid|ice|resin`), `pbrMaterial`, `sssMaterial`, `createHDRIEnv`, `loadSpriteTextures`. |
| `core/fx3d.js` | `lightCone` (volumetric beam), `scanSheet` (CT laser), `texturedFloor` (PBR reflective floor), `particleSystem` (`sparks|snow|bubbles|stars|embers|airflow`), `wavePulses` (3D acoustic resonance rings). |
| `core/props3d.js` | `fitHero`, `pressureVesselRig`, `opticalBenchRig`, `molecularLatticeRig`, `geoCoreCutaway`, `pendulumClockworkRig`, `earCochleaRig`, `aerospaceCraft` (`satellite|capsule|aircraft|rocket`), `shockwaveBlast`, `brainNeuralRig`, `eyeRetinaRig`, `submarineRig`, `cutawayChamber`, `studioPlinth`, `monochromeDiorama`, `dnaHelix`, `blackHoleCore`, `lightningArc`, `scannerRig`, `turbineCutaway`, `planetOrb`. |
| `core/sdf.js` | sculpting: `sphere, ellipsoid, capsule, rbox, torus, smin/smax/ssub, noise3`, `mesh(sdf, bounds, step, colorFn)`. |
| `core/human.js` | `createTony(opts)` / `Tony` / `new Human(opts)`: `.pose(...)`, `.walk(phase)`, `.talkAt(t, speechStateAt)`, `.act(preset, t, { lipSync })` (`present|shrug|point|think|shock|explain|demonstrate|brace|recoil|float|inspect`), `.actBlend(a, b, blend, t, opts)`, `.setBodyMaterial(m)`. |
| `core/sets.js` | `studioStage(E, { theme, wallStyle, accentCol, secondCol })`, `tonyLab(E, opts)`, `spaceStage(E)`, `physicsLab(E)`, `oceanAbyss(E)`, `xrayStage(E)`, `vessel(E)` (`.update(t, camZ, co2, dark)`), `xrayMaterial(color)`, `insides()`, legacy `kitchen(E)`. |
| `core/look2d.js` | `caption`, `label`, `pill`, `callout3d`, `warning`, `blackout`, `stageHud`, `arrow3d`, `listX`, `pin3d`, `label3d`, `circleInset`, `mediaCard`, `handleBadge`. |
| `src/main.js` | Renders 3D WebGL `#gl` -> `#cv`, executes GPU compositor transitions (`whip`, `zoomThrough`, `xrayScan`, `irisWipe`, `crossfade`) deterministically across `shots[i-1] -> shots[i]`, applies `stageHud`, declarative `data/overlays.json` (`@thetonylab`), and clean shadow-stroked captions. |

## 4. A shot
```js
const lab = SETS.tonyLab(E);
const tony = createTony({ scale: 0.96 });
tony.group.position.set(IS_WIDE ? -0.58 : -0.24, 0, 0.05);
lab.scene.add(tony.group);
const bh = Props3D.blackHoleCore({ radius: 0.34 });
bh.group.position.set(IS_WIDE ? 0.62 : 0.28, 1.24, -0.2);
lab.scene.add(bh.group);

add({ id: 'S01', at: 0, trans: 'cut', note: 'Tony Lab hook with black hole core', draw(lt, d, t, blit) {
  tony.act('present', t, { lipSync: true });
  bh.update(t);
  lab.update?.(t);
  cam.position.set(lerp(0.45, 0.22, eio(lt / d)), 1.48, (IS_WIDE ? 2.85 : 3.25) - eio(lt / d) * 0.45);
  cam.lookAt(0, 1.22, 0);
  E.render(lab.scene, cam, { focus: cam.position.distanceTo(new THREE.Vector3(0, 1.22, 0)), aperture: 0.0022, bloom: 0, exposure: 1.06, warm: 0.03, contrast: 1.05, shadowLift: 0.016, vignette: 0.20, t });
  blit();
  K2D.pill('EVENT HORIZON', SAFE.cx, SAFE.pillY, clamp(lt / 0.22, 0.2, 1), C.white, 'rgba(10,16,26,0.84)', IS_WIDE ? 46 : 50);
} });
```
Keep 2D pills and labels off faces (`SAFE.pillY` at top, never inside the bottom caption band `y 1260-1620` in 9:16 or `y 805-1025` in 16:9).

## 5. Rendering speed
On a machine with a GPU it renders at full quality. On CPU/CI software GL, render with `SOFTWARE_GL=1 QS='&res=0.6&aa=0&shadow=1024' FPS=24` and inspect `sheet-shots review/all.jpg` before final export.

## 6. QA pitfalls we've hit
- Camera inside a volumetric light cone washes the frame flat: keep cameras clear of glow cones.
- Props or gantry frames between camera and Tony's face: keep clear line-of-sight.
- Dark shadow caves under brow ridges: rely on `SETS.tonyLab(E)` / tuned `lightRig` fill rather than unlit ambient voids.
- Overlays on faces or inside caption bands: keep `K2D.pill` at `SAFE.pillY` and `K2D.warning` `s <= 1.2`.
- X-ray body must be x-ray everywhere except the head (`setBodyMaterial`) and used ONLY on anatomy/body topics.

## 7. Plate-First Consistency & Style Lock (for hybrid 3D / SDXL plates)
- **Order of generation:** canonical portrait (`branding/avatar.png`) + 3D turnaround sheet (`branding/character_sheet_3d.png`) → clean dark-studio 3D plate (`mode: "plate"`, `cutout: false`) → camera-animated shot / overlays added in post (never bake arrows, red X, captions, or watermarks into generated stills/plates).
- **Dark architectural world + 1–2 saturated heroes:** Keep surrounding studio/diorama geometry dark slate-charcoal so cyan pulse accents, gold energy, and the hero rig pop immediately.
- **Negative guardrails:** Always exclude `captions, subtitles, floating text, arrows, watermark, split screen, morphing faces, extra limbs`.
