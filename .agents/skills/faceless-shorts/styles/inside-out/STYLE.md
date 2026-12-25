# Inside Out: flat 2D "What happens if…?" shorts, 9:16

Curious, slightly shocking, satisfying. A simple flat hero, x-ray cutaways into the body, organs and props as clean
vector shapes, bold 1-3 word captions with one yellow word, and a cut every 1-3 seconds with the camera always moving.
Example to study and copy: `example/` = **WHAT IF YOU SWALLOW GUM?** (30 s, 11 shots). Style sheet: `style-sheet.png`.

## 1. The look (Tony Lab V4 Studio Lookbook)
- **Crisp cel-shaded foregrounds + 3-layer atmospheric backgrounds (`drawBg`, `drawMid`, `drawFg`).** Characters, `K.sprite` PNGs, and `K.asset` vectors use clean 2-tone cel-shading, tapered ink outlines (`6px` outer contour, `2.5–3.5px` interior details), directional rim lighting (`rim: 'cyan' | 'gold' | 'red'`), and soft ambient vignetting.
- **Palette:** skin `#E8B89A` · organ pink `#E57A8A` · danger red `#D62839` · x-ray cyan `#4FD1E8` · highlight yellow
  `#FFD43B` · background `#F4F1EA` · ink `#1A1A1E`, plus `rimCyan`, `rimGold`, `rimWarm`, `cardBg`, `cardBorder` in `lib.js` `C`.
- **X-ray cyan is for inside-the-body views & telemetry** (`xray`, `labScene`). **Red marks danger or the problem** (X, warning, blockage ring, `!WORD` caption). **Yellow is for hooks, highlights, and impact bursts** (`*WORD` caption).
- **One visual mode per shot.** X-ray means the whole body is x-ray (arms, neck, legs), only the head stays normal (or cranial cutaway with `organ: 'brain'`).
- Characters are expressive cel-shaded hosts: pass `t` to `K.man` for automatic breathing, natural blinking, speaking cadence, and lip-sync (`mouth: 'talk'`). Use `rim: 'cyan'` in dark scenes so Tony separates cleanly from the background.
- Mood: curious, slightly shocking, satisfying. Accurate science, no gore, no injury on screen.

## 2. Format
- **1080x1920 (9:16 Shorts) or 1920x1080 (16:9 Cinema via `--aspect 16x9`), 30 fps, 25-45 s per segment.** Lead silence 0.35 s, outro 0.85 s.
- **Story shape (9-beat retention flow):** split/shock hook (`0–1.5s`) → rapid X-contrast (`"not X, not Y"`) → concrete everyman/scale figure → step-by-step physical mechanism → pivot question (`?`) → key reasons → twist (`"but if you…"`) → circular loop ending.
- **Macro continuous shots + declarative post overlays:** Group the 9–12 spoken lines into **5–6 macro world shots** (`4–12s` continuous camera drifts) while word-timed declarative overlays (`data/overlays.json`: `arrow3d`, `listX`, `pin3d`, `label3d`, `question`, `mediaCard`, `circleInset`) pop on exact word timestamps. Keep world backdrops monochrome/dark (`dioramaScene`, `clayTownScene`, `blueprintScene`, `spaceScene`) with **1–2 saturated hero subjects** so the viewer's eye locks on the target immediately.
- **Narration:** conversational, like explaining to a friend: flowing sentences with connecting words, never a list of
  caption-like fragments. Kokoro `am_michael` x1.07 (or `am_puck` / `af_heart`). Calm, curious, matter-of-fact. Numbers spelled as said.
- **Music moods:** `"bed"` (curiosity) · `"tension"` (danger/mystery) · `"wonder"` (space/ocean) · `"pulse"` (extreme physics/speed).

## 3. Captions
`script.json` line: `{ "text": "Stuck for seven years? Total myth.", "caps": "STUCK 7 *YEARS? | TOTAL *MYTH" }`
- `|` splits the line into caption chunks; `*` marks the ONE yellow word of each chunk. 1-3 words per chunk.
- A chunk appears when its first word is spoken (matched by spelling, else by word count), pops in (0.2 s overshoot), and
  stays until the next chunk. Inter Black 150 px, white, ink outline 30 px + drop, centred at y 1400 (`CAP` in captions.js).
- Caps may differ from the spoken words ("7" for "seven") but should start with the same word as the spoken chunk.
- Without `caps`, lines are auto-chunked (2-3 words, longest word yellow): fine for drafts, write caps for the final.

## 4. Engine map (`example/`)
| file | gives you |
|---|---|
| `script.json` | title, voice, speed, lead, outro, gap, music (`bed`·`none`·`audio/x.mp3`), sources, lines `{text, caps, gap}` |
| `src/shots.js` | **the per-video file**: the shot list + sound cues |
| `src/core/kit.js` | the component zoo (below) |
| `src/core/lib.js` | `W H FPS`, palette `C`, `clamp lerp seg eo eio eob rnd`, `rr circle ell line fillAll bigText` |
| `src/core/timing.js` | `L(i)` line start, `Le(i)` line end, `Wd(word, line)` word start (prefix match, throws if missing), `T.dur` |
| `src/core/captions.js` | caption chunking + drawing (`CAP` = position/size) |
| `src/main.js` | boot, camera (punch-in + slow push), cut flash, fades, `window.OP` for capture |
| `tools/capture.mjs` | `check` · `cues` · `sheet` · `frames` · `video [start end] [--draft]` · `preview` |
| `tools/mix.py` | voice + music bed (ducked) + procedural effects → `data/mix.wav` |
| `data/` | `lines.json`, `words.json` (timing), `narration.wav`, `cues.json`, `mix.wav` |

## 5. The component zoo (`kit.js`, `import * as K`)
**Hero** `K.man({ x, y, s, t, arm, armL, finger, eyes, mouth, lipSync, headTilt, lean, rim, chew, brow, smirk, frown, look, xray, organ, pulse, shadow, holding, inside })`
- origin = chest centre; at `s: 1` he is ~1100 px tall (head top ≈ -480, feet ≈ +620). Close-up: `s: 1.45-1.85`, y 1120-1260.
- `arm`: `K.ARM.down | mouth | point | wave | hip | present | shrug | chin | crossed`, blend with `K.armPose(a, b, t)`. `finger`: angle (rad) shows a raised index finger.
- `eyes`: `'n' | 'wide' | 'closed' | 'wink' | 'squint'` · `mouth`: `'smile' | 'smirk' | 'chew' | 'o' | 'flat' | 'grin' | 'talk'` (auto lip-sync when `t` is passed).
- `xray: true` with `organ`: `'stomach' | 'heart' | 'lungs' | 'brain' | 'nerves' | 'digestive' | 'none'`.
- `holding: (x, y) => K.gum(x, y, 0.55)` draws a prop AT THE HAND. `inside: [x, y, rot]` = prop inside the body; `K.foodAt(u)` walks mouth → throat → stomach (u 0..1).
**Organs & V3 Science Props** `K.gum` · `K.stomach` · `K.heart` · `K.stopwatch` · `K.calendar` · `K.makeGut` · `K.gutTube` · `K.loupe(x, y, r, drawInside, opts)` · `K.counter(x, y, val, opts)` · `K.compareCard(x, y, w, h, left, right, p)` · `K.progressRing(x, y, r, frac, label, col)` · `K.planet(x, y, r, type, rot)` · `K.dna(x, y, h, t)` · `K.atom(x, y, r, t)` · `K.thermometer(x, y, h, frac, label)`
**Graphics & Charts** `K.pill` · `K.tag` · `K.redX` · `K.arrow` · `K.warning` · `K.chomper` · `K.burst` · `K.speedLines` · `K.shockLines` · `K.barChart` · `K.barCompare` · `K.explodedLayers` · `K.xrayHotspot` · `K.timelinePill` · `K.dotGrid` · `bigText`
**Backgrounds** `K.labScene(t)` · `K.room(t)` · `K.xray(t)` · `K.insideStomach(t, acid)` · `K.skyScene(t, opts)` · `K.spaceScene(t)` · `K.oceanScene(t, depth)` · `K.macroBg(t)` · `K.splitScreen(l, r, x)`
**Transitions (`sh.trans`)** `'whip'` (default) · `'cut'` · `'zoomThrough'` · `'xrayScan'` · `'irisWipe'` · `sh.impulses = [{ at, mag, dur }]`
**Safe Zones** Pills at `y = 175`; Tony + props in `y = 260..1180`; captions occupy `y = 1260..1620` (`maxW = 840`).

## 6. A shot
```js
const st = cut(5), slam = Wd('myth', 5) - st - 0.05;          // cut just before line 5; the X lands on "myth"
add({ id: 'S06', at: st, cam: [540, 800], zoom: 0.06, note: 'calendar drops, red X on "myth"',
  draw(lt, d, t) {                                              // pure function of time: no state between frames
    ctx.fillStyle = C.bg; ctx.fillRect(-300, -300, W + 600, H + 600);   // fill past the edges (the camera zooms)
    K.calendar(540, lerp(-400, 780, eob(seg(lt, 0, 0.45))), 1, '7', 'YEARS');
    if (lt > slam) K.redX(540, 780, lerp(1.9, 1, eo(seg(lt, slam, slam + 0.2))), 1);
  } });
cue(st, 'whoosh'); cue(st + 0.4, 'thud'); cue(st + slam + 0.1, 'slam');
```
`cam` = the point the camera pushes toward; `zoom` = how much it pushes over the shot (0.06 default, 0.3 = strong).
Keep the hero and key objects between y 250 and 1250 so the caption (y 1250-1550) never covers them.

**Sound cues** `cue(t, type, { gain, dur })`: `whoosh` (every cut) · `slide` (dur, something travelling) · `pop` (a label
appears) · `plop` (lands in liquid) · `gulp` · `boing` (bounce, comedic beat) · `bubbles` (dur) · `sizzle` (dur, acid) ·
`sparkle` (dur, dissolving / magic) · `thud` (something lands) · `slam` (the big X / impact) · `tock` (time passing,
soft) · `zip` (fast exit) · `alarm` (dur, low danger pulse). All soft and rounded by design.

## 7. QA pitfalls we've hit (check these first)
- An x-ray body with normal shirt sleeves or skin arms → `xray: true` handles the whole body; never x-ray only part.
- A prop floating where it will be, before the hand gets there → use `holding`, which follows the hand.
- A moving object crossing a label or counter (the gum zipping through "DAY 3") → give moving things their own lane.
- A caption landing a word early → put `caps` chunk boundaries on real spoken words; check `capture.mjs check` output.
- Things hidden under the caption → keep key action above y 1250.
