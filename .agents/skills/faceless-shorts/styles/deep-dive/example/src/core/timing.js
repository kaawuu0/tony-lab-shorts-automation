// Timing: everything on screen is placed on the narration's clock.
//   data/lines.json  { duration, lines: [{ i, text, start, end }] }   (voice.py, or estimate.py for captions-only)
//   data/words.json  [{ w, line, s, e }]                                (words.py, or estimate.py)
// L(i) = line i start · Le(i) = line i end · Wd(word, line) = start of the first word in that line matching
// the prefix (case/punctuation ignored; throws if it isn't there, so a rewritten script can't silently drift).
// speechStateAt(t) produces a continuous C1 coarticulated viseme + prosody curve (pure function of t).
export const T = { dur: 0, lines: [], words: [] };
const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9']+/g, '');
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / Math.max(1e-6, b - a)); return t * t * (3 - 2 * t); };
const hash1 = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); };

export async function loadTiming() {
  const get = async (f) => { const r = await fetch(f, { cache: 'no-store' }); if (!r.ok) throw new Error(`missing ${f}: run voice.py + words.py (or estimate.py)`); return r.json(); };
  const lines = await get('data/lines.json'), words = await get('data/words.json');
  T.lines = lines.lines; T.words = words; T.dur = lines.duration;
  return T;
}
export const L = (i) => { const l = T.lines[i]; if (!l) throw new Error(`no line ${i}`); return l.start; };
export const Le = (i) => { const l = T.lines[i]; if (!l) throw new Error(`no line ${i}`); return l.end; };
export function Wd(word, line, which = 's') {
  const n = norm(word);
  const hit = T.words.find((w) => (line == null || w.line === line) && norm(w.w).startsWith(n));
  if (!hit) throw new Error(`word "${word}" not found${line != null ? ` in line ${line}` : ''}`);
  return hit[which];
}
export const lineWords = (i) => T.words.filter((w) => w.line === i);
export const isSpeakingAt = (t) => T.words.some((w) => t >= w.s && t <= w.e);

// ─────────────────────── Grapheme -> Phoneme Viseme Targets ───────────────────────
const VIS = {
  MBP: { open: 0.00, width: 0.92, round: 0.00, wide: 0.00, press: 1.00, tuck: 0.00, teeth: 0.00, lowerTeeth: 0.00, tongue: 0.00, jawDrop: 0.00, w: 0.80 },
  FV:  { open: 0.12, width: 0.94, round: 0.00, wide: 0.12, press: 0.00, tuck: 1.00, teeth: 0.72, lowerTeeth: 0.00, tongue: 0.08, jawDrop: 0.12, w: 0.80 },
  TH:  { open: 0.22, width: 0.96, round: 0.00, wide: 0.14, press: 0.00, tuck: 0.00, teeth: 0.62, lowerTeeth: 0.24, tongue: 0.68, jawDrop: 0.20, w: 0.80 },
  SZ:  { open: 0.18, width: 1.00, round: 0.00, wide: 0.36, press: 0.00, tuck: 0.00, teeth: 0.60, lowerTeeth: 0.28, tongue: 0.24, jawDrop: 0.14, w: 0.72 },
  SH:  { open: 0.24, width: 0.82, round: 0.46, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.54, lowerTeeth: 0.24, tongue: 0.34, jawDrop: 0.20, w: 0.82 },
  TDNL:{ open: 0.26, width: 0.96, round: 0.00, wide: 0.18, press: 0.00, tuck: 0.00, teeth: 0.56, lowerTeeth: 0.20, tongue: 0.54, jawDrop: 0.24, w: 0.64 },
  R:   { open: 0.30, width: 0.74, round: 0.56, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.28, lowerTeeth: 0.10, tongue: 0.44, jawDrop: 0.26, w: 0.65 },
  W:   { open: 0.22, width: 0.58, round: 0.95, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.08, lowerTeeth: 0.00, tongue: 0.10, jawDrop: 0.18, w: 0.78 },
  KG:  { open: 0.30, width: 0.94, round: 0.10, wide: 0.10, press: 0.00, tuck: 0.00, teeth: 0.38, lowerTeeth: 0.14, tongue: 0.24, jawDrop: 0.28, w: 0.58 },
  NG:  { open: 0.26, width: 0.94, round: 0.00, wide: 0.18, press: 0.00, tuck: 0.00, teeth: 0.32, lowerTeeth: 0.10, tongue: 0.28, jawDrop: 0.24, w: 0.68 },
  OO:  { open: 0.32, width: 0.58, round: 1.00, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.10, lowerTeeth: 0.04, tongue: 0.16, jawDrop: 0.28, w: 1.24 },
  OU:  { open: 0.56, width: 0.62, round: 0.88, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.20, lowerTeeth: 0.10, tongue: 0.20, jawDrop: 0.54, w: 1.20 },
  O:   { open: 0.62, width: 0.64, round: 0.84, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.24, lowerTeeth: 0.12, tongue: 0.22, jawDrop: 0.60, w: 1.15 },
  U:   { open: 0.44, width: 0.66, round: 0.80, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.20, lowerTeeth: 0.08, tongue: 0.22, jawDrop: 0.42, w: 1.06 },
  ER:  { open: 0.38, width: 0.76, round: 0.52, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.34, lowerTeeth: 0.12, tongue: 0.42, jawDrop: 0.36, w: 1.05 },
  AA:  { open: 0.88, width: 0.98, round: 0.06, wide: 0.00, press: 0.00, tuck: 0.00, teeth: 0.44, lowerTeeth: 0.32, tongue: 0.44, jawDrop: 0.88, w: 1.28 },
  A:   { open: 0.82, width: 1.00, round: 0.00, wide: 0.10, press: 0.00, tuck: 0.00, teeth: 0.46, lowerTeeth: 0.28, tongue: 0.40, jawDrop: 0.80, w: 1.15 },
  EH:  { open: 0.50, width: 1.04, round: 0.00, wide: 0.62, press: 0.00, tuck: 0.00, teeth: 0.58, lowerTeeth: 0.24, tongue: 0.30, jawDrop: 0.44, w: 1.08 },
  EE:  { open: 0.38, width: 1.06, round: 0.00, wide: 0.78, press: 0.00, tuck: 0.00, teeth: 0.66, lowerTeeth: 0.24, tongue: 0.28, jawDrop: 0.32, w: 1.18 },
  IY:  { open: 0.34, width: 1.06, round: 0.00, wide: 0.72, press: 0.00, tuck: 0.00, teeth: 0.60, lowerTeeth: 0.20, tongue: 0.26, jawDrop: 0.28, w: 0.98 },
  SCH: { open: 0.34, width: 0.95, round: 0.08, wide: 0.10, press: 0.00, tuck: 0.00, teeth: 0.38, lowerTeeth: 0.14, tongue: 0.26, jawDrop: 0.32, w: 0.75 },
};

const WORD_OVERRIDES = {
  the: ['TH', 'SCH'],
  a: ['SCH'],
  an: ['A', 'TDNL'],
  you: ['IY', 'OO'],
  your: ['IY', 'OU', 'R'],
  "you're": ['IY', 'OU', 'R'],
  for: ['FV', 'OU', 'R'],
  of: ['SCH', 'FV'],
  to: ['TDNL', 'OO'],
  do: ['TDNL', 'OO'],
  two: ['TDNL', 'OO'],
  who: ['KG', 'OO'],
  one: ['W', 'AA', 'TDNL'],
  what: ['W', 'AA', 'TDNL'],
  was: ['W', 'AA', 'SZ'],
  are: ['AA', 'R'],
  our: ['AA', 'OO', 'R'],
  no: ['TDNL', 'O'],
  so: ['SZ', 'O'],
  go: ['KG', 'O'],
  my: ['MBP', 'AA', 'EE'],
  by: ['MBP', 'AA', 'EE'],
  why: ['W', 'AA', 'EE'],
  eye: ['AA', 'EE'],
  eyes: ['AA', 'EE', 'SZ'],
  is: ['IY', 'SZ'],
  if: ['IY', 'FV'],
  this: ['TH', 'IY', 'SZ'],
  that: ['TH', 'A', 'TDNL'],
  with: ['W', 'IY', 'TH'],
  be: ['MBP', 'EE'],
  he: ['KG', 'EE'],
  me: ['MBP', 'EE'],
  we: ['W', 'EE'],
  she: ['SH', 'EE'],
  have: ['KG', 'A', 'FV'],
  save: ['SZ', 'EH', 'EE', 'FV'],
  hold: ['KG', 'O', 'TDNL'],
  blood: ['MBP', 'TDNL', 'U', 'TDNL'],
  brain: ['MBP', 'R', 'EH', 'EE', 'TDNL'],
  heart: ['KG', 'AA', 'R', 'TDNL'],
  breath: ['MBP', 'R', 'EH', 'TH'],
  breathe: ['MBP', 'R', 'EE', 'TH'],
  lungs: ['TDNL', 'U', 'NG', 'SZ'],
  oxygen: ['AA', 'KG', 'SZ', 'IY', 'KG', 'SCH', 'TDNL'],
  dioxide: ['TDNL', 'AA', 'EE', 'AA', 'KG', 'SZ', 'AA', 'EE', 'TDNL'],
  carbon: ['KG', 'AA', 'R', 'MBP', 'O', 'TDNL'],
  diaphragm: ['TDNL', 'AA', 'EE', 'SCH', 'FV', 'R', 'A', 'MBP'],
  underwater: ['U', 'TDNL', 'TDNL', 'ER', 'W', 'AA', 'TDNL', 'ER'],
  nothing: ['TDNL', 'AA', 'TH', 'IY', 'NG'],
  through: ['TH', 'R', 'OO'],
  thought: ['TH', 'AA', 'TDNL'],
  enough: ['IY', 'TDNL', 'U', 'FV'],
};

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'is', 'it', 'at', 'as', 'or', 'and',
  'for', 'but', 'by', 'on', 'if', 'be', 'are', 'was', 'were', 'with', 'that',
  'this', 'you', 'your', 'its', 'into', 'from', 'so', 'we', 'he', 'she', 'they',
]);

const PUNCH_WORDS = new Set([
  'never', 'not', 'zero', 'all', 'only', 'every', 'still', 'actually', 'simply',
  'desperate', 'force', 'stops', 'off', 'first', 'full', 'blood', 'brain', 'heart',
  'lungs', 'oxygen', 'carbon', 'dioxide', 'diaphragm', 'underwater', 'twitching',
  'pass', 'out', 'hold', 'breath', 'breathe', 'thirty', 'nothing', 'dead', 'die',
  'freeze', 'burn', 'explode', 'danger', 'warning', 'happens', 'switches', 'slows',
]);

function tokenizeWord(raw) {
  const s = String(raw || '').toLowerCase().replace(/[^a-z']/g, '').replace(/^'+|'+$/g, '');
  if (!s) return [];
  if (WORD_OVERRIDES[s]) return WORD_OVERRIDES[s];
  const bare = s.replace(/'/g, '');
  if (WORD_OVERRIDES[bare]) return WORD_OVERRIDES[bare];

  const out = [];
  const push = (k, wScale = 1) => {
    const base = VIS[k];
    if (!base) return;
    if (wScale === 1) out.push(k);
    else out.push({ k, w: base.w * wScale });
  };

  const len = bare.length;
  let i = 0;
  while (i < len) {
    const c = bare[i];
    const c2 = bare.slice(i, i + 2);
    const c3 = bare.slice(i, i + 3);

    // Silent trailing -e (e.g., "save", "make", "force")
    if (i === len - 1 && c === 'e' && len > 2 && !/[aeiouy]/.test(bare[i - 1])) break;

    if (c3 === 'tch') { push('SH', 1.05); i += 3; continue; }
    if (c3 === 'igh') { push('AA', 0.85); push('EE', 0.72); i += 3; continue; }
    if (c3 === 'ing') { push('IY', 0.90); push('NG', 0.95); i += 3; continue; }
    if (c3 === 'tion' || c3 === 'sion') { push('SH', 0.9); push('SCH', 0.65); push('TDNL', 0.75); i += 4; continue; }

    if (c2 === 'ch' || c2 === 'sh' || c2 === 'zh') { push('SH'); i += 2; continue; }
    if (c2 === 'th') { push('TH'); i += 2; continue; }
    if (c2 === 'ph') { push('FV'); i += 2; continue; }
    if (c2 === 'wh') { push('W'); i += 2; continue; }
    if (c2 === 'qu') { push('KG', 0.55); push('W', 0.75); i += 2; continue; }
    if (c2 === 'ng' || c2 === 'nk') { push('NG'); i += 2; continue; }
    if (c2 === 'oo' || c2 === 'ew') { push('OO'); i += 2; continue; }
    if (c2 === 'ow' || c2 === 'ou') { push('OU', 0.78); push('OO', 0.72); i += 2; continue; }
    if (c2 === 'oi' || c2 === 'oy') { push('O', 0.75); push('EE', 0.72); i += 2; continue; }
    if (c2 === 'oa' || c2 === 'oe' || c2 === 'au') { push('OU'); i += 2; continue; }
    if (c2 === 'aw' || c2 === 'ah' || c2 === 'ar' || c2 === 'aa') { push('AA'); if (c2 === 'ar') push('R', 0.7); i += 2; continue; }
    if (c2 === 'ee' || c2 === 'ea' || c2 === 'ey' || c2 === 'ie' || c2 === 'ei') { push('EE'); i += 2; continue; }
    if (c2 === 'ai' || c2 === 'ay') { push('EH', 0.78); push('EE', 0.65); i += 2; continue; }
    if (c2 === 'er' || c2 === 'ir' || c2 === 'ur') { push('ER'); i += 2; continue; }
    if (c2 === 'or') { push('OU', 0.80); push('R', 0.72); i += 2; continue; }

    // Double consonants collapse cleanly
    if (i + 1 < len && bare[i + 1] === c && !/[aeiouy]/.test(c)) {
      i += 1;
      continue;
    }

    if (c === 'm' || c === 'b' || c === 'p') push('MBP');
    else if (c === 'f' || c === 'v') push('FV');
    else if (c === 'w') push('W');
    else if (c === 's' || c === 'z' || c === 'x') push('SZ');
    else if (c === 'c') push((i + 1 < len && /[eiy]/.test(bare[i + 1])) ? 'SZ' : 'KG');
    else if (c === 'd' || c === 't' || c === 'n' || c === 'l') push('TDNL');
    else if (c === 'r') push('R');
    else if (c === 'j' || c === 'g' || c === 'k' || c === 'h' || c === 'q') push('KG');
    else if (c === 'a') push('A');
    else if (c === 'o') push('O');
    else if (c === 'u') push('U');
    else if (c === 'e') push('EH');
    else if (c === 'i' || c === 'y') push('IY');
    i += 1;
  }

  if (out.length === 0) out.push('SCH');
  return out;
}

// ─────────────────────── Timeline Cache (O(1) Mutation-Safe) ───────────────────────
let _cacheKey = '';
let _cache = null;

function buildCache() {
  const words = Array.isArray(T?.words) ? T.words : [];
  const lines = Array.isArray(T?.lines) ? T.lines : [];
  const first = words[0];
  const last = words[words.length - 1];
  const key = `${words.length}:${lines.length}:${first ? `${first.w}@${first.s}` : ''}:${last ? `${last.w}@${last.e}` : ''}:${T?.dur || 0}`;
  if (_cache && _cacheKey === key) return _cache;

  const anchors = [];
  const phrases = [];
  const stresses = [];
  const breaths = [];

  let curPhrase = null;
  const lineStarts = new Set(lines.map((l) => l.start));

  for (let wi = 0; wi < words.length; wi++) {
    const wd = words[wi];
    const ws = Number(wd.s) || 0;
    const we = Math.max(ws + 0.04, Number(wd.e) || ws + 0.16);
    const dur = we - ws;
    const raw = String(wd.w || '');
    const clean = norm(raw).replace(/'/g, '');
    const prev = wi > 0 ? words[wi - 1] : null;
    const next = wi + 1 < words.length ? words[wi + 1] : null;
    const gapBefore = prev ? ws - (Number(prev.e) || ws) : ws;
    const gapAfter = next ? (Number(next.s) || we) - we : 1.0;

    // Group continuous speaking phrases (merge tiny intra-phrase gaps < 0.14s)
    if (!curPhrase || gapBefore >= 0.14) {
      curPhrase = { s: ws, e: we, startIdx: wi, endIdx: wi };
      phrases.push(curPhrase);
    } else {
      curPhrase.e = we;
      curPhrase.endIdx = wi;
    }

    // Record pre-breath windows before line gaps > 0.22s (or opening sentence if >= 0.28s lead-in)
    const isLineStart = !prev || wd.line !== prev.line || lineStarts.has(ws);
    if (isLineStart && gapBefore > 0.22) {
      const bDur = Math.min(0.28, Math.max(0.18, gapBefore * 0.92));
      breaths.push({ s: ws - bDur, e: ws, peak: ws - bDur * 0.42 });
    }

    // Tokenize into weighted phoneme anchors across [ws, we]
    const tokens = tokenizeWord(raw);
    const items = tokens.map((tok) => {
      if (typeof tok === 'string') return { vis: VIS[tok], k: tok, w: VIS[tok].w };
      return { vis: VIS[tok.k], k: tok.k, w: tok.w };
    });
    const wSum = items.reduce((a, it) => a + it.w, 0) || 1;
    let cur = ws;
    for (let pi = 0; pi < items.length; pi++) {
      const it = items[pi];
      const span = dur * (it.w / wSum);
      anchors.push({
        t: cur + span * 0.5,
        s: cur,
        e: cur + span,
        span,
        k: it.k,
        v: it.vis,
        wi,
      });
      cur += span;
    }

    // Compute natural prosodic stress pulse (NOT a sine wave!)
    const hasPunct = /[,!?;:.]$/.test(raw.trim());
    const hasStrongPunct = /[!?]$/.test(raw.trim());
    const isClauseStart = isLineStart || (prev && /[,!?;:.]$/.test(String(prev.w || '').trim()));
    let amp = 0.0;
    if (PUNCH_WORDS.has(clean)) amp = Math.max(amp, 0.88);
    if (!STOP_WORDS.has(clean)) {
      if (clean.length >= 7) amp = Math.max(amp, 0.82);
      else if (clean.length >= 5) amp = Math.max(amp, 0.60);
      else if (clean.length >= 3) amp = Math.max(amp, 0.36);
      if (isClauseStart) amp = Math.max(amp, 0.62);
    } else if (isClauseStart && clean.length >= 3) {
      amp = Math.max(amp, 0.28);
    }
    if (hasStrongPunct) amp = Math.max(amp, 0.90);
    else if (hasPunct || gapAfter > 0.16) amp = Math.max(amp, 0.58);

    if (amp > 0.18) {
      const peakT = ws + Math.min(dur * 0.34, 0.12);
      const attack = clamp(dur * 0.35 + 0.045, 0.075, 0.12);
      const release = clamp(dur * 0.65 + 0.10, 0.16, 0.29);
      const tiltDir = (hash1(wi * 17.3 + 5.1) > 0.5 ? 1 : -1) * (0.45 + 0.55 * hash1(wi * 7.9 + 1.3));
      stresses.push({ peakT, attack, release, amp: clamp(amp, 0, 1), tiltDir, wi });
    }
  }

  _cacheKey = key;
  _cache = { anchors, phrases, stresses, breaths, words };
  return _cache;
}

// Smooth C1 compact-support raised-cosine bump: 1 at u=0, 0 for |u| >= 1, derivative 0 at u=0 and |u|=1
function c1Bump(u) {
  const a = Math.abs(u);
  if (a >= 1) return 0;
  const c = 0.5 + 0.5 * Math.cos(Math.PI * a);
  return Math.pow(c, 1.25);
}

const NEUTRAL_STATE = Object.freeze({
  active: 0,
  open: 0,
  width: 0.97,
  round: 0,
  wide: 0,
  smile: 0.08,
  press: 0,
  tuck: 0,
  teeth: 0,
  lowerTeeth: 0,
  tongue: 0,
  jawDrop: 0,
  skew: 0,
  emphasis: 0,
  emphasisTilt: 0,
  preBreath: 0,
  wordIndex: -1,
  label: 'closed',
});

/**
 * Pure continuous C1 coarticulated lip-sync & prosody state at narration clock t (seconds).
 * Handles:
 *  - ±0.075s coarticulated Gaussian/raised-cosine phoneme crossfade
 *  - -0.045s speech onset anticipation & +0.075s soft jaw release tail
 *  - Bilabial closure dominance (m/b/p press=1, open=0) & labiodental tuck (f/v tuck=1, teeth=0.72)
 *  - Non-periodic phrase emphasis pulses & pre-line breath anticipation (0.28s before gaps > 0.22s)
 */
export function speechStateAt(t) {
  const time = Number(t) || 0;
  const { anchors, phrases, stresses, breaths, words } = buildCache();
  if (!anchors.length) return { ...NEUTRAL_STATE };

  // 1. Speech activity envelope across merged phrases (-0.045s onset, +0.075s soft release)
  let active = 0;
  for (let i = 0; i < phrases.length; i++) {
    const ph = phrases[i];
    if (time < ph.s - 0.045 || time > ph.e + 0.075) continue;
    const on = sstep(ph.s - 0.045, ph.s + 0.030, time);
    const off = 1 - sstep(ph.e - 0.015, ph.e + 0.075, time);
    const a = on * off;
    if (a > active) active = a;
  }

  // 2. Pre-breath pulse over 0.28s before line gaps > 0.22s
  let preBreath = 0;
  for (let i = 0; i < breaths.length; i++) {
    const b = breaths[i];
    if (time <= b.s || time >= b.e) continue;
    const u = (time - b.s) / Math.max(1e-6, b.e - b.s);
    const v = u < 0.58
      ? Math.pow(Math.sin((u / 0.58) * Math.PI * 0.5), 1.4)
      : Math.pow(Math.cos(((u - 0.58) / 0.42) * Math.PI * 0.5), 1.5);
    if (v > preBreath) preBreath = v;
  }

  // 3. Emphasis prosody pulse (smooth non-periodic word stress peaks)
  let emphasis = 0;
  let emphasisTilt = 0;
  let tiltW = 0;
  for (let i = 0; i < stresses.length; i++) {
    const st = stresses[i];
    if (time < st.peakT - st.attack || time > st.peakT + st.release) continue;
    const dt = time - st.peakT;
    const u = dt < 0 ? dt / st.attack : dt / st.release;
    const w = c1Bump(u) * st.amp;
    if (w > emphasis) emphasis = w;
    emphasisTilt += w * st.tiltDir;
    tiltW += w;
  }
  emphasisTilt = tiltW > 1e-4 ? clamp(emphasisTilt / Math.max(tiltW, 0.35), -1, 1) * emphasis : 0;

  // Quick exit if completely silent outside anticipation/release envelope
  if (active <= 0.0001) {
    return {
      ...NEUTRAL_STATE,
      emphasis,
      emphasisTilt,
      preBreath,
    };
  }

  // 4. Coarticulated C1 Gaussian * raised-cosine crossfade over nearby phoneme anchors.
  //    Crisp radius R=0.088s with sigma=0.036..0.052s gives energetic animated cartoon lip movement
  //    with clear open vowels & snappy bilabial closures rather than half-closed slurring.
  const R = 0.088;
  let wSum = 0;
  let open = 0, width = 0, round = 0, wide = 0, teeth = 0, lowerTeeth = 0, tongue = 0, jawDrop = 0;
  let pressEnv = 0;
  let tuckEnv = 0;
  let wordIndex = -1;
  let bestWordDist = Infinity;

  // Binary search start index (anchors are strictly ordered by time)
  let lo = 0, hi = anchors.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (anchors[mid].t < time - R - 0.02) lo = mid + 1;
    else hi = mid;
  }

  for (let i = lo; i < anchors.length; i++) {
    const a = anchors[i];
    const d = time - a.t;
    if (d < -R - 0.02) break;
    if (Math.abs(d) < bestWordDist) { bestWordDist = Math.abs(d); wordIndex = a.wi; }

    // Consonant dominance envelopes ensure real lip seals on m/b/p and real tuck on f/v across 3-4 frames!
    if (a.k === 'MBP') {
      const pr = c1Bump(d / clamp(a.span * 0.85, 0.048, 0.072));
      if (pr > pressEnv) pressEnv = pr;
    } else if (a.k === 'FV') {
      const tk = c1Bump(d / clamp(a.span * 0.85, 0.046, 0.070));
      if (tk > tuckEnv) tuckEnv = tk;
    }

    if (Math.abs(d) >= R) continue;
    const sigma = clamp(a.span * 0.72, 0.036, 0.052);
    const hann = 0.5 + 0.5 * Math.cos(Math.PI * (d / R));
    const g = Math.exp(-0.5 * (d * d) / (sigma * sigma));
    const wt = hann * g * (a.v.w || 1.0);
    wSum += wt;
    open += a.v.open * wt;
    width += a.v.width * wt;
    round += a.v.round * wt;
    wide += a.v.wide * wt;
    teeth += a.v.teeth * wt;
    lowerTeeth += a.v.lowerTeeth * wt;
    tongue += a.v.tongue * wt;
    jawDrop += a.v.jawDrop * wt;
  }

  if (wSum > 1e-6) {
    open /= wSum; width /= wSum; round /= wSum; wide /= wSum;
    teeth /= wSum; lowerTeeth /= wSum; tongue /= wSum; jawDrop /= wSum;
  } else {
    open = 0.14; width = 0.96; round = 0; wide = 0.08;
    teeth = 0.24; lowerTeeth = 0.04; tongue = 0.08; jawDrop = 0.12;
  }

  // Bilabial lip-press & labiodental tuck articulatory constraints (preserve full C1 smoothness)
  const closeMod = (1 - pressEnv * 0.96) * (1 - tuckEnv * 0.72);
  const jawMod = (1 - pressEnv * 0.94) * (1 - tuckEnv * 0.68);
  open *= closeMod;
  jawDrop *= jawMod;
  round *= (1 - pressEnv * 0.78) * (1 - tuckEnv * 0.65);
  wide *= (1 - pressEnv * 0.85);
  teeth = lerp(teeth, 0.0, pressEnv * 0.98);
  teeth = lerp(teeth, 0.72, tuckEnv * 0.86);
  lowerTeeth *= (1 - pressEnv * 0.98) * (1 - tuckEnv * 0.92);
  tongue *= (1 - pressEnv * 0.95) * (1 - tuckEnv * 0.80);

  // Subtle conversational smile warmth boosted naturally by spread vowels & prosody stress
  const smile = clamp(0.08 + active * (0.04 + wide * 0.20 + emphasis * 0.06), 0, 0.6);

  // Blend smoothly against neutral rest mouth across onset/release envelope
  const outOpen = clamp(open * active, 0, 1);
  const outWidth = clamp(lerp(0.97, width, active), 0.54, 1.12);
  const outRound = clamp(round * active, 0, 1);
  const outWide = clamp(wide * active, 0, 1);
  const outPress = clamp(pressEnv * active, 0, 1);
  const outTuck = clamp(tuckEnv * active, 0, 1);
  const outTeeth = clamp(teeth * active, 0, 1);
  const outLowTeeth = clamp(lowerTeeth * active, 0, 1);
  const outTongue = clamp(tongue * active, 0, 1);
  const outJawDrop = clamp(jawDrop * active, 0, 1);

  // Subtle organic left/right corner skew on stressed conversational vowels
  const skew = active * emphasis * 0.06 * emphasisTilt;

  // Derive cleanest discrete label for legacy callers
  let label = 'closed';
  if (active >= 0.16 && outPress < 0.55) {
    if (outRound > 0.52) label = 'o';
    else if (outOpen > 0.54) label = 'open';
    else if (outWide > 0.46 && outOpen > 0.22) label = 'wide';
    else if (outOpen > 0.10 || outTuck > 0.38 || outTeeth > 0.30) label = 'narrow';
  }

  return {
    active,
    open: outOpen,
    width: outWidth,
    round: outRound,
    wide: outWide,
    smile,
    press: outPress,
    tuck: outTuck,
    teeth: outTeeth,
    lowerTeeth: outLowTeeth,
    tongue: outTongue,
    jawDrop: outJawDrop,
    skew,
    emphasis,
    emphasisTilt,
    preBreath,
    wordIndex: wordIndex >= 0 && wordIndex < words.length ? wordIndex : -1,
    label,
  };
}

export function mouthShapeAt(t) {
  return speechStateAt(t).label;
}
