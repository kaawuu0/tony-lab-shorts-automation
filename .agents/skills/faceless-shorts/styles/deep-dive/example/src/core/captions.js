// Clean Studio Reference Captions (matching D:\My Github\REA Video refs 1, 2, 3):
// Sharp bold Inter Black, tight negative tracking, crisp dark ink stroke + soft ambient shadow,
// warm amber-gold active keyword emphasis glow, ZERO clunky rounded-rect word boxes!
import { ctx, C, W, H, clamp, lerp, seg, eo, eob, spring } from './lib.js';
import { T, lineWords } from './timing.js';

export const CAP = W > H
  ? { x: 960, y: 925, size: 78, maxW: 1380, minY: 820, maxY: 1020 }
  : { x: 540, y: 1470, size: 112, maxW: 880, minY: 1310, maxY: 1620 };
let caps = [];

function autoChunks(text) {
  const ws = String(text || '').toUpperCase().split(/\s+/).filter(Boolean), out = [];
  for (let i = 0; i < ws.length;) {
    const n = ws.length - i === 4 ? 2 : Math.min(3, ws.length - i);
    out.push(ws.slice(i, i + n));
    i += n;
  }
  return out.map((c) => {
    const k = c.reduce((b, w, j) => (w.replace(/[^A-Z]/g, '').length > c[b].replace(/[^A-Z]/g, '').length ? j : b), 0);
    return c.map((w, j) => (j === k ? '*' + w : w)).join(' ');
  });
}

export function buildCaptions(script) {
  caps = [];
  const rawLines = Array.isArray(script?.lines) ? script.lines : [];
  rawLines.forEach((ln, i) => {
    const chunks = (ln.caps ? String(ln.caps).split('|') : autoChunks(ln.text)).map((s) => s.trim()).filter(Boolean);
    const ws = lineWords(i);
    if (!ws.length) return;
    const counts = chunks.map((c) => c.split(/\s+/).length), N = counts.reduce((a, b) => a + b, 0);
    const nm = (w) => String(w).toLowerCase().replace(/[^a-z0-9']+/g, '');
    let acc = 0, from = 0;
    chunks.forEach((c, j) => {
      const first = nm(c.split(/\s+/)[0]);
      let idx = j === 0 ? 0 : ws.findIndex((w, k) => k > from && first && (nm(w.w) === first || (first.length > 2 && nm(w.w).startsWith(first))));
      if (idx < 0) idx = Math.min(ws.length - 1, Math.max(from + (j ? 1 : 0), Math.round(acc * ws.length / Math.max(1, N))));
      idx = Math.max(0, Math.min(ws.length - 1, idx));
      acc += counts[j]; from = idx;
      const rawWords = c.split(/\s+/);
      let wi = idx;
      const words = rawWords.map((w, k) => {
        const tok = w[0] === '*' ? 'gold' : w[0] === '!' ? 'red' : w[0] === '~' ? 'cyan' : null;
        const clean = tok ? w.slice(1) : w;
        const target = nm(clean);
        let match = ws[Math.min(ws.length - 1, wi)];
        if (k > 0 && target) {
          const found = ws.findIndex((tw, m) => m >= wi && (nm(tw.w) === target || (target.length > 2 && nm(tw.w).startsWith(target))));
          if (found >= 0 && found <= wi + 2) { wi = found; match = ws[found]; }
        }
        wi = Math.min(ws.length - 1, wi + 1);
        return { txt: clean, hi: tok === 'gold', tok, s: match?.s ?? 0, e: match?.e ?? 0 };
      });
      caps.push({ line: i, s: (i === 0 && j === 0) ? 0 : (ws[idx]?.s ?? 0) - 0.05, words });
    });
  });
  caps.forEach((c, k) => {
    const next = caps[k + 1];
    const lineEnd = (T.lines[c.line] && T.lines[c.line].end != null) ? T.lines[c.line].end : (c.s + 1.0);
    c.e = next ? (next.s - lineEnd > 0.7 && next.line !== c.line ? lineEnd + 0.35 : next.s) : T.dur;
    const span = Math.max(0.15, c.e - c.s);
    c.words.forEach((w, wi) => {
      if (w.s == null || w.e == null || w.e <= w.s) {
        w.s = c.s + (wi / c.words.length) * span;
        w.e = c.s + ((wi + 1) / c.words.length) * span;
      }
    });
  });
  return caps;
}
export const captionList = () => caps;

export function drawCaption(t) {
  if (!ctx) return;
  const c = caps.find((x) => t >= x.s && t < x.e);
  if (!c || !c.words.length) return;
  const lt = Math.max(0, t - c.s), size = CAP.size;
  ctx.font = `900 ${size}px Inter, sans-serif`;
  ctx.letterSpacing = '-2px';
  const sp = size * 0.25;
  c.words.forEach((w) => (w.w = ctx.measureText(w.txt).width));
  const width = (ws) => ws.reduce((a, w) => a + w.w, 0) + sp * Math.max(0, ws.length - 1);
  let lines = [c.words];
  if (width(c.words) > CAP.maxW && c.words.length > 1) {
    let best = null;
    for (let i = 1; i < c.words.length; i++) {
      const a = c.words.slice(0, i), b = c.words.slice(i), m = Math.max(width(a), width(b));
      if (!best || m < best.m) best = { m, l: [a, b] };
    }
    if (best) lines = best.l;
  }
  const fit = Math.min(1, CAP.maxW / Math.max(1, ...lines.map(width)));
  const enterSc = lt < 0.14 ? lerp(0.84, 1, eob(seg(lt, 0, 0.14))) : 1;
  const sc = enterSc * fit;
  const lh = size * 1.08;
  const totalH = (lines.length - 1) * lh + size * 1.1;
  const capY = clamp(CAP.y, CAP.minY + totalH * 0.5, CAP.maxY - totalH * 0.5);

  // Subtle bottom legibility gradient scrim only (no distracting pill borders)
  const scrimA = clamp(lt / 0.12), sy0 = Math.round(H * 0.65);
  ctx.save();
  const sg = ctx.createLinearGradient(0, sy0, 0, H);
  sg.addColorStop(0, 'rgba(6, 10, 18, 0)');
  sg.addColorStop(1, `rgba(6, 10, 18, ${(0.52 * scrimA).toFixed(3)})`);
  ctx.fillStyle = sg; ctx.fillRect(0, sy0, W, H - sy0);
  ctx.restore();

  ctx.save();
  ctx.translate(CAP.x, capY);
  ctx.scale(sc, sc);
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.miterLimit = 2;
  const y0 = -(lines.length - 1) * lh / 2;

  lines.forEach((ln, li) => {
    let x = -width(ln) / 2;
    const y = y0 + li * lh;
    for (const w of ln) {
      const wlt = t - w.s;
      const isActive = t >= w.s && t < w.e;
      const pop = isActive && wlt >= 0 ? lerp(1.0, 1.06, clamp(spring(wlt, 280, 18))) : 1;
      const lift = isActive && wlt >= 0 ? -3 * (1 - eo(seg(wlt, 0, 0.16))) : 0;

      ctx.save();
      ctx.translate(x + w.w * 0.5, y + lift);
      ctx.scale(pop, pop);
      ctx.translate(-w.w * 0.5, 0);

      // Soft studio drop shadow + tight clean stroke (Ref 1 & Ref 2 clarity)
      ctx.lineWidth = Math.max(12, size * 0.17);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.strokeText(w.txt, 0, 7);
      ctx.lineWidth = Math.max(10, size * 0.15);
      ctx.strokeStyle = '#0D1017';
      ctx.strokeText(w.txt, 0, 0);

      ctx.save();
      if (isActive || w.hi || w.tok) {
        ctx.shadowColor = w.tok === 'red' ? 'rgba(255,77,94,0.65)' : w.tok === 'cyan' ? 'rgba(79,209,232,0.65)' : 'rgba(255,212,59,0.55)';
        ctx.shadowBlur = isActive ? 16 : 8;
      }
      ctx.fillStyle = w.tok === 'red' ? '#FF4D5E' : w.tok === 'cyan' ? C.cyan : (w.hi || w.tok === 'gold') ? C.yellow : isActive ? '#FFF7D6' : C.white;
      ctx.fillText(w.txt, 0, 0);
      ctx.restore();

      ctx.restore();
      x += w.w + sp;
    }
  });
  ctx.letterSpacing = '0px';
  ctx.restore();
}
