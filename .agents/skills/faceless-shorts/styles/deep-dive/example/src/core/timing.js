// Timing: everything on screen is placed on the narration's clock.
//   data/lines.json  { duration, lines: [{ i, text, start, end }] }   (voice.py, or estimate.py for captions-only)
//   data/words.json  [{ w, line, s, e }]                                (words.py, or estimate.py)
// L(i) = line i start · Le(i) = line i end · Wd(word, line) = start of the first word in that line matching
// the prefix (case/punctuation ignored; throws if it isn't there, so a rewritten script can't silently drift).
export const T = { dur: 0, lines: [], words: [] };
const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9']+/g, '');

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
export function mouthShapeAt(t) {
  const words = T.words || [];
  const hit = words.find((w) => t >= w.s && t <= w.e);
  if (!hit) return 'closed';
  const txt = String(hit.w || '').toLowerCase().replace(/[^a-z']/g, '');
  if (!txt) return 'closed';
  const rel = Math.max(0, t - hit.s);
  if (rel < 0.04 && /^[mbp]/.test(txt)) return 'closed';
  const slot = Math.floor(rel / 0.085);
  const vowels = txt.replace(/[^aeiouy]/g, '') || 'a';
  const ch = vowels[slot % vowels.length];
  if (ch === 'o' || ch === 'u') return slot % 3 === 2 ? 'narrow' : 'o';
  if (ch === 'e' || ch === 'i' || ch === 'y') return slot % 2 ? 'narrow' : 'open';
  return slot % 3 === 0 ? 'open' : slot % 3 === 1 ? 'wide' : 'narrow';
}
