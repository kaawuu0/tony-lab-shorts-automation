# Inside-Out V4 Studio Component Manifest (`import * as K from './core/kit.js'`)

Canvas adapts automatically to aspect:
- **9:16 Vertical Shorts:** `W = 1080`, `H = 1920`, `FPS = 30`, `K.IS_WIDE === false`.
  - Top header pill: `y = 175`, `x = 540`, `size = 46..54`, max 1 pill per shot (`K.pill`).
  - Focal stage: `x = 80..1000`, `y = 250..1170` (center `(540, 680)`).
  - Bottom captions: `y = 1260..1580` (`CAP.x = 540`). NEVER place props/labels below `y = 1180`.
- **16:9 Widescreen Cinema:** `W = 1920`, `H = 1080`, `FPS = 30`, `K.IS_WIDE === true`.
  - Top header pill: `y = 88`, `x = 960`, `size = 44..50`.
  - Focal stage: `x = 96..1824`, `y = 135..800` (Tony on left `x = 380, y = 780, s = 0.95`, stage center `x = 1220, y = 465`).
  - Bottom captions: `y = 810..1025` (`CAP.x = 960`). NEVER place props/labels below `y = 800`.
- Use `K.SAFE` (`{ x0, x1, y0, y1, cx, cy, pillY, hostX, stageX }`) or `K.IS_WIDE` when laying out shots so every shot looks crisp in both 9:16 and 16:9!

## Shot Object & 3-Layer Depth Parallax API (`src/main.js`)
Prefer **3-layer parallax** (`drawBg` / `drawMid` / `drawFg`) on hero/illustrated scenes for true studio depth!
```js
{
  id: 'S01', at: st, cam: [K.SAFE.cx, K.SAFE.cy], zoom: 0.08,
  trans: 'whip', // 'cut' | 'whip' | 'zoomThrough' | 'xrayScan' | 'irisWipe'
  impulses: [{ at: 0.6, mag: 16, dur: 0.28 }], // optional screen-shake on slam/thud/alarm
  note: '...',
  drawBg(lt, d, t) { ... },  // moves at 0.35x camera parallax (environment, sky, ocean, lab)
  drawMid(lt, d, t) { ... }, // moves at 0.70x camera parallax (secondary silhouettes, diagrams)
  drawFg(lt, d, t) { ... },  // moves at 1.00x camera parallax (hero Tony, focal props, pills)
}
```
*(Single `draw(lt, d, t)` also works when all layers move together.)*

## 1. Host Rig (`K.man` V4)
Origin = chest centre; at `s = 1`, head top ≈ `-480`, feet ≈ `+620`. Pass `t` (film time) for auto-breathing, blinking & lip-sync!
```js
K.man({
  x: K.SAFE.hostX, y: K.IS_WIDE ? 780 : 1120, s: K.IS_WIDE ? 0.95 : 1.45, t,
  arm: K.ARM.point,   // down | mouth | point | wave | hip | present | shrug | chin | crossed
  armL: K.ARM.down,   // optional left arm pose; blend via K.armPose(a, b, u)
  reachR: [x, y],     // optional 2D FABRIK IK world target for right hand (overrides arm)
  reachL: [x, y],     // optional 2D FABRIK IK world target for left hand (overrides armL)
  mocap: 'wave',      // optional seek-safe acting cycle: idle|wave|point_bounce|shrug_loop|think|celebrate|present_sweep|walk_bob
  finger: 0,          // rad angle for raised index finger (null = fist)
  eyes: 'n',          // 'n' | 'wide' | 'closed' | 'wink' | 'squint'
  mouth: 'talk',      // 'talk' (auto word lip-sync!) | 'smile' | 'smirk' | 'chew' | 'o' | 'flat' | 'grin'
  rim: 'cyan',        // 'cyan' (dark scenes) | 'gold' (room/sky) | 'red' (danger) | 'none'
  headTilt: 0, lean: 0, brow: 0, smirk: false, frown: false, look: 0,
  xray: false, xrayMix: null, organ: 'stomach', // xrayMix: 0..1 smoothly dissolves clothed -> x-ray in same shot!
  pulse: 0, shadow: true,
  holding: (hx, hy) => ..., // optional small prop held at right hand
  inside: [ix, iy, rot],    // optional food inside body; K.foodAt(u) -> [x, y]
})
```

## 2. Studio Environments (never repeat consecutively)
- `K.labScene(t)` — dark navy studio, overhead spotlight, oscilloscope, glowing flask, dust motes.
- `K.room(t)` — sunlit room, window light shaft, framed art, plant.
- `K.xray(t)` — dark navy medical grid, `SCAN // LIVE` brackets, sweeping cyan beam.
- `K.insideStomach(t, acid = 1)` — animated pink stomach wall, acid pool, rising bubbles.
- `K.skyScene(t, { night = false, groundColor = null, sun = true })` — pass `sun: false` if your shot animates its own sun!
- `K.spaceScene(t)` — deep space radial nebula, 3-layer parallax stars, distant ringed planet.
- `K.oceanScene(t, depth = 0.5)` — layered ocean waves, foam crest, volumetric god-rays, bubbles.
- `K.abyssScene(t)` — midnight/hadal deep-ocean gradient with drifting bioluminescence.
- `K.bloodstreamScene(t)` — crimson arterial depth gradient with flowing out-of-focus red blood cells.
- `K.blueprintScene(t, accent = C.cyan)` — clean dark engineering schematic grid with glowing radar rings.
- `K.macroBg(t, base = '#9B2C46', shade = '#7F2037', rim = '#D65C76')` — cellular macro + bokeh.
- `K.splitScreen(l, r, splitX = W * 0.5)` — crisp ink-divided comparison stage.
- `K.dioramaScene(t, { focusColor, secondColor, labelA, labelB })` — monochrome dark-charcoal miniature world grid with `+` ticks and 1–2 saturated extruded hero tiles.
- `K.clayTownScene(t, { night })` — matte white-grey clay town under dark sky so one saturated red/gold hero object pops immediately.
- `K.splitHook(drawTopOrRight, drawBottomOrLeft, { title, sub, inset, t })` — Frame-0 split-screen hook with white divider, red title bar, and optional circular proof inset.

## 3. Curated Studio Sprites, Vectors & Science Props
- `K.sprite(name, x, y, maxSize = 380, { rot, flipX, bob, t, rim, shadow, alpha })` — draws preloaded studio PNG artwork (from `assets/props/` or `data/props/`) OR automatically renders the matching curated vector illustration from `K.asset`! **Always prefer `K.sprite(...)` / `K.asset(...)` over drawing crude rectangles or ovals.**
- `K.mediaCard(name, x, y, w = 640, h = 420, { t, borderCol, label, credit, kenBurns })` — draws a framed open-archive NASA/NOAA/Wikimedia photo from `data/media/` with Ken Burns drift and attribution pill.
- `K.springEase(p, { stiffness, damping, mass })` · `K.fabrik(lengths, origin, target)` · `K.ikArmPose(targetLocal, side)` · `K.mocapPose(clipName, t)` — seek-safe closed-form springs, 2D IK solver, and acting cycles.
- `K.asset(name, x, y, s = 1, rot = 0, { t })` — **36+ curated cel-shaded vector illustrations**:
  - **Ocean & Nature:** `'diver'`, `'submarine'`, `'shark'`, `'lanternfish'`, `'whale'`, `'jellyfish'`, `'squid'`, `'krill'`, `'iceberg'`, `'tornado'`, `'lightningCloud'`, `'citySkyline'`, `'tree'`, `'mountain'`, `'volcano'`
  - **Space & Physics:** `'rocket'`, `'spacecraft'`, `'astronaut'`, `'comet'`, `'diamond'`, `'anvil'`, `'prism'`, `'magnet'`, `'microscope'`, `'beaker'`, `'airplane'`, `'car'`, `'clock'`, `'hourglass'`
  - **Body & Medical:** `'neuron'`, `'tongue'`, `'eye'`, `'ear'`, `'tooth'`, `'redBloodCell'`, `'whiteBloodCell'`, `'bacteria'`, `'virus'`, `'tick'`, `'syringe'`, `'pill'`, `'skull'`
  - **Concepts & Food:** `'shield'`, `'lock'`, `'trophy'`, `'bomb'`, `'balanceScale'`, `'burger'`, `'smartphone'`
- `K.planet(x, y, r, 'earth'|'mars'|'jupiter'|'saturn'|'sun'|'moon'|'blackhole', rot)` · `K.satellite(x, y, s, rot, damaged, t)` · `K.circuitBoard(x, y, w, h, surge, fried)` · `K.explosion(x, y, r, p, col)` · `K.bowlingBall(x, y, r)`
- `K.dna(x, y, h, t)` · `K.atom(x, y, r, t)` · `K.thermometer(x, y, h, frac, label)` · `K.brain(x, y, s, pulse)` · `K.cell(x, y, r, bodyCol, nucCol, pulse)` · `K.heart(x, y, s, beat)` · `K.stomach(x, y, s, pulse)` · `K.lungs(x, y, s, compress)` · `K.earth(x, y, r, rot)`
- `K.loupe(x, y, r, (lx, ly, lr) => { ... }, { label, borderCol })` · `K.counter(x, y, val, { prefix, suffix, label, col, size })` · `K.compareCard(x, y, w, h, left, right, p)` · `K.progressRing(x, y, r, frac, label, col)` · `K.gauge(x, y, r, val, label, accent)` · `K.barChart(...)` · `K.barCompare(...)` · `K.dotGrid(...)` · `K.timelinePill(...)` · `K.explodedLayers(...)` · `K.xrayHotspot(x, y, r, t, col)` · `K.stopwatch` · `K.calendar`
- `K.pill(text, x, y, size, bg, fg, sc)` · `K.tag(text, x, y, tx, ty, size, sc)` · `K.redX` · `K.warning` · `K.arrow` · `K.bolt` · `K.flame` · `K.drop` · `K.burst` · `K.shockLines` · `K.speedLines`
- **3D Glossy Overlays & Declarative Post Layer (`data/overlays.json`):** `K.arrow3d(x, y, size, ang, { t, bob, color })` · `K.listX(x, y, size)` · `K.pin3d(x, y, size, { t })` · `K.label3d(text, x, y, size, 'red3d'|'white3d'|'neon'|'title'|'question')` · `K.circleInset(name, x, y, d)` · `K.handleBadge('@thetonylab')`
