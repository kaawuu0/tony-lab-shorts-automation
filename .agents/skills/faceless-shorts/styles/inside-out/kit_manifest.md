# Inside-Out V3 Component Manifest (`import * as K from './core/kit.js'`)

Canvas: `W = 1080`, `H = 1920`, `FPS = 30`.
Safe zones:
- Top header pill: `y = 175`, `x = 540`, `size = 46..56`, max 1 pill per shot (`K.pill`).
- Visual focal stage: `x = 120..960`, `y = 260..1160` (centered at `(540, 680)`).
- Bottom captions: `y = 1260..1580` (`maxW = 840` at `x = 500`). Never place props/labels below `y = 1180`.

## Shot Object & Camera API (`src/main.js`)
```js
{
  id: 'S01', at: st, cam: [540, 760], zoom: 0.06,
  trans: 'whip', // 'cut' | 'whip' | 'zoomThrough' | 'xrayScan' | 'irisWipe'
  impulses: [{ at: 0.6, mag: 16, dur: 0.28 }], // optional screen-shake on slam/thud/alarm
  note: '...',
  draw(lt, d, t) { ... } // or drawBg(lt, d, t), drawMid(lt, d, t), drawFg(lt, d, t) for 3-layer parallax
}
```

## 1. Host Rig (`K.man` V3)
Origin = chest centre; at `s = 1`, head top ≈ `-480`, feet ≈ `+620`. Pass `t` (film time) for auto-breathing, blinking & speaking bob!
```js
K.man({
  x: 540, y: 1120, s: 1.45, t,
  arm: K.ARM.point,   // down | mouth | point | wave | hip | present | shrug | chin | crossed
  armL: K.ARM.down,   // optional left arm pose; blend via K.armPose(a, b, u)
  finger: 0,          // rad angle for raised index finger (null = fist)
  eyes: 'n',          // 'n' | 'wide' | 'closed' | 'wink' | 'squint'
  mouth: 'talk',      // 'talk' (auto word lip-sync!) | 'smile' | 'smirk' | 'chew' | 'o' | 'flat' | 'grin'
  rim: 'cyan',        // 'cyan' (dark scenes) | 'gold' (room/sky) | 'red' (danger) | 'none'
  headTilt: 0, lean: 0, brow: 0, smirk: false, frown: false, look: 0,
  xray: false, xrayMix: null, organ: 'stomach', // xrayMix: 0..1 smoothly dissolves clothed -> x-ray in same shot!
  pulse: 0, shadow: true,
  holding: (hx, hy) => ..., // optional prop at right hand
  inside: [ix, iy, rot],    // optional food inside body; K.foodAt(u) -> [x, y]
})
```

## 2. Environments (never repeat consecutively)
- `K.labScene(t)` — dark navy studio, overhead spotlight, oscilloscope, glowing flask, dust motes.
- `K.room(t)` — warm cream room, sunlight shaft, window, plant.
- `K.xray(t)` — dark navy medical grid, `SCAN // LIVE` brackets, sweeping cyan beam.
- `K.insideStomach(t, acid = 1)` — animated pink stomach wall, acid pool, rising bubbles.
- `K.skyScene(t, { night = false, groundColor = null })` — day clouds/sun or night moon/stars.
- `K.spaceScene(t)` — 3-layer parallax starfield, nebula, distant ringed planet.
- `K.oceanScene(t, depth = 0.5)` — layered ocean waves, volumetric god-rays, bubbles.
- `K.macroBg(t, base = '#9B2C46', shade = '#7F2037', rim = '#D65C76')` — cellular macro + bokeh.
- `K.splitScreen(leftColor, rightColor, splitX = 540)` — crisp ink-divided comparison stage.

## 3. Science, Anatomy & Data Props
- `K.loupe(x, y, r = 240, (lx, ly, lr) => { ... }, { label = '', borderCol = C.cyan })` — circular zoomed inset!
- `K.counter(x, y, value, { prefix = '', suffix = '', label = '', col = C.yellow, size = 76 })`
- `K.compareCard(x, y, w = 880, h = 420, { title, value, sub, color }, { title, value, sub, color }, p = 1)`
- `K.progressRing(x, y, r = 130, frac, label = '', col = C.cyan)`
- `K.asset(name, x, y, s = 1, rot = 0)` — curated cel-shaded studio vector illustrations! Available `name`s: `'diver' | 'submarine' | 'shark' | 'tick' | 'virus' | 'rocket' | 'airplane' | 'volcano' | 'neuron' | 'burger' | 'smartphone' | 'skull'` (use these instead of drawing crude ovals!).
- `K.planet(x, y, r, type, rot)` · `K.satellite(x, y, s, rot, damaged, t)` · `K.circuitBoard(x, y, w, h, surge, fried)` · `K.explosion(x, y, r, p, col)` · `K.bowlingBall(x, y, r)`
- `K.dna(x, y, h = 420, t)` · `K.atom(x, y, r = 160, t)` · `K.thermometer(x, y, h = 360, frac, label = '')`
- `K.brain(x, y, s = 1, pulse = 0, glowOn = false)` · `K.cell(x, y, r = 150, t = 0, label = '')`
- `K.heart(x, y, s = 1, beat = 0)` · `K.stomach(x, y, s = 1, pulse = 0)` · `K.lungs(x, y, s = 1, compress = 0)` · `K.earth(x, y, r = 180, rot = 0)`
- `K.gauge(x, y, r = 170, val = 0.5, label = '', accent = C.red)`
- `K.barChart(x, y, w = 820, h = 520, items = [{ label, value }], p = 1, { heroIdx: -1, suffix: '', deltaText: '' })`
- `K.barCompare(x, y, w, h, leftFrac, rightFrac, leftLbl, rightLbl, leftCol = C.cyan, rightCol = C.red)`
- `K.dotGrid(x, y, cols = 6, rows = 4, filled = 24, p = 1, { r: 28, gap: 22, fillCol: C.cyan, legend: '' })`
- `K.timelinePill(x, y, w = 740, frac = 0.5, label = '', startLbl = '', endLbl = '')`
- `K.explodedLayers(x, y, w = 440, layers = [{ label, color, thickness: 58 }], explodeFrac = 1)`
- `K.xrayHotspot(x, y, r = 64, t = 0, col = C.red)` · `K.stopwatch(x, y, s, ang)` · `K.calendar(x, y, s, big, sub, rot)`
- `K.pill(text, x, y, size = 50, bg = C.ink, fg = C.white, sc = 1)` · `K.tag(text, x, y, tx, ty, size = 54, sc = 1)`
- `K.redX(x, y, s = 0.95, a = 1)` · `K.warning(x, y, s)` · `K.arrow(x, y, len, ang, a)` · `K.bolt(x, y, s, col)` · `K.flame(x, y, s, t)` · `K.drop(x, y, s, col)` · `K.burst(x, y, s, a)` · `K.shockLines(x, y, r, a)` · `K.speedLines(x, y, a)`

## 4. Visual Storytelling & Layout Archetypes
**WATCH-WITH-SOUND-OFF RULE:** Every shot MUST show real illustrated objects interacting (never floating words like `BOUNCE` or `PLASMA` alone, and NEVER use `xray: true` on non-human-body topics!).
1. **Host Hook**: `K.labScene(t)` + `K.man({ x: 540, y: 1120, s: 1.45, t, mouth: 'talk', rim: 'cyan', arm: K.ARM.shrug })` + `K.pill(..., 540, 175)`.
2. **X-Ray Cutaway (ANATOMY/MEDICAL TOPICS ONLY)**: `trans: 'xrayScan'`, `K.xray(t)` + `K.man({ x: 540, y: 1050, s: 1.15, t, xray: true, organ: 'heart' })` + `K.xrayHotspot(...)` + `K.tag(...)`.
3. **Illustrated Mechanism / Space / Tech**: `K.spaceScene(t)` + `K.satellite(...)` + `K.explosion(...)` or `K.circuitBoard(...)` or custom multi-part Canvas 2D scene (`400x400px+` focal artwork).
4. **Microscope / Comparison**: `K.loupe(540, 680, 250, ...)` or `K.splitScreen(...)` with real illustrated objects (`K.bowlingBall`, `K.planet`, `K.cell`).
5. **Twist Outro**: `K.labScene(t)` + `K.man({ x: 540, y: 1140, s: 1.55, t, mouth: 'smirk', rim: 'cyan', arm: K.ARM.point, finger: Math.sin(lt * 11) * 0.3 })` — NEVER cover Tony's face with a prop or label.
