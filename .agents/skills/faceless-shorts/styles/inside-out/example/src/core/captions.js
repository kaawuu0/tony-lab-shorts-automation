// Captions: 1-3 words, Inter Black, white with a thick ink outline, ONE yellow word, centre lower third.
// Each script line has "caps": "WHAT IF *YOU | SWALLOW *GUM?"  ("|" = next caption, "*" = the yellow word).
// Without "caps", the line is chunked automatically (2-3 words, the longest word goes yellow).
// A chunk appears 0.05 s before its first word and stays until the next chunk (or shortly after the line ends).
import { ctx, C, W, H, clamp, lerp, seg, eo, eob, spring } from './lib.js';
import { T, lineWords } from './timing.js';

export const CAP = W > H
  ? { x: 960, y: 925, size: 84, maxW: 1380, minY: 810, maxY: 1025 }
  : { x: 540, y: 1410, size: 136, maxW: 860, minY: 1260, maxY: 1580 };
let caps = [];

function autoChunks(text) {
  const ws = text.toUpperCase().split(/\s+/).filter(Boolean), out = [];
  for (let i = 0; i < ws.length;) { const n = ws.length - i === 4 ? 2 : Math.min(3, ws.length - i); out.push(ws.slice(i, i + n)); i += n; }
  return out.map((c) => { const k = c.reduce((b, w, j) => (w.replace(/[^A-Z]/g, '').length > c[b].replace(/[^A-Z]/g, '').length ? j : b), 0); return c.map((w, j) => (j === k ? '*' + w : w)).join(' '); });
}

export function buildCaptions(script) {
  caps = [];
  script.lines.forEach((ln, i) => {
    const chunks = (ln.caps ? ln.caps.split('|') : autoChunks(ln.text)).map((s) => s.trim()).filter(Boolean);
    const ws = lineWords(i); if (!ws.length) return;
    const counts = chunks.map((c) => c.split(/\s+/).length), N = counts.reduce((a, b) => a + b, 0);
    const nm = (w) => String(w).toLowerCase().replace(/[^a-z0-9']+/g, '');
    let acc = 0, from = 0;
    chunks.forEach((c, j) => {
      // find the chunk's first word in the spoken line (from where the last chunk started); else place it by word count
      const first = nm(c.split(/\s+/)[0]);
      let idx = j === 0 ? 0 : ws.findIndex((w, k) => k > from && first && (nm(w.w) === first || (first.length > 2 && nm(w.w).startsWith(first))));
      if (idx < 0) idx = Math.min(ws.length - 1, Math.max(from + (j ? 1 : 0), Math.round(acc * ws.length / N)));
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
        return { txt: clean, hi: tok === 'gold', tok, s: match.s, e: match.e };
      });
      caps.push({ line: i, s: (i === 0 && j === 0) ? 0 : ws[idx].s - 0.05, words });
    });
  });
  caps.forEach((c, k) => {
    const next = caps[k + 1], lineEnd = (T.lines[c.line] && T.lines[c.line].end != null) ? T.lines[c.line].end : (c.s + 1.0);
    c.e = next ? (next.s - lineEnd > 0.7 && next.line !== c.line ? lineEnd + 0.35 : next.s) : T.dur;
    const span = Math.max(0.15, c.e - c.s);
    c.words.forEach((w, wi) => {
      if (w.s == null || w.e == null) {
        w.s = c.s + (wi / c.words.length) * span;
        w.e = c.s + ((wi + 1) / c.words.length) * span;
      }
    });
  });
  return caps;
}
export const captionList = () => caps;

export function drawCaption(t) {
  const c = caps.find((c) => t >= c.s && t < c.e); if (!c) return;
  const lt = t - c.s, size = CAP.size;
  ctx.font = `900 ${size}px Inter`; ctx.letterSpacing = '-2px';
  const sp = size * 0.25;
  c.words.forEach((w) => (w.w = ctx.measureText(w.txt).width));
  const width = (ws) => ws.reduce((a, w) => a + w.w, 0) + sp * (ws.length - 1);
  let lines = [c.words];
  if (width(c.words) > CAP.maxW && c.words.length > 1) {
    let best = null;
    for (let i = 1; i < c.words.length; i++) { const a = c.words.slice(0, i), b = c.words.slice(i), m = Math.max(width(a), width(b)); if (!best || m < best.m) best = { m, l: [a, b] }; }
    lines = best.l;
  }
  const fit = Math.min(1, CAP.maxW / Math.max(...lines.map(width)));
  const enterSc = lt < 0.18 ? lerp(0.7, 1, eob(seg(lt, 0, 0.18))) : 1;
  const sc = enterSc * fit;
  const lh = size * 1.07;
  const totalH = (lines.length - 1) * lh + size * 1.15;
  const minCenter = CAP.minY + totalH * 0.5;
  const maxCenter = CAP.maxY - totalH * 0.5;
  const capY = clamp(CAP.y, minCenter, maxCenter);

  // Dynamic legibility scrim so captions pop over bright backgrounds without darkening the stage
  const scrimA = clamp(lt / 0.12), sy0 = Math.round(H * 0.59);
  ctx.save();
  const sg = ctx.createLinearGradient(0, sy0, 0, H);
  sg.addColorStop(0, 'rgba(10, 16, 28, 0)');
  sg.addColorStop(1, `rgba(10, 16, 28, ${(0.55 * scrimA).toFixed(3)})`);
  ctx.fillStyle = sg; ctx.fillRect(0, sy0, W, H - sy0);
  ctx.restore();

  ctx.save(); ctx.translate(CAP.x ?? 500, capY); ctx.scale(sc, sc);
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.miterLimit = 2;
  const y0 = -(lines.length - 1) * lh / 2;
  lines.forEach((ln, li) => {
    let x = -width(ln) / 2; const y = y0 + li * lh;
    const boxes = ln.map((w) => { const bx = x; x += w.w + sp; return { w, bx }; });
    const actIdx = boxes.findIndex((b) => t >= b.w.s && t < b.w.e);
    if (actIdx >= 0) {
      const cur = boxes[actIdx], prev = actIdx > 0 ? boxes[actIdx - 1] : cur;
      const gp = eo(seg(t - cur.w.s, 0, 0.07));
      const px = lerp(prev.bx, cur.bx, gp), pw = lerp(prev.w.w, cur.w.w, gp);
      const tok = cur.w.tok, hi = cur.w.hi;
      ctx.save();
      ctx.fillStyle = 'rgba(11, 20, 34, 0.84)';
      ctx.beginPath(); ctx.roundRect(px - 16, y - size * 0.56, pw + 32, size * 1.12, 22); ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = tok === 'red' ? 'rgba(255,77,94,0.68)' : tok === 'cyan' ? 'rgba(79,209,232,0.68)' : (hi || tok === 'gold') ? 'rgba(255,212,59,0.74)' : 'rgba(255,255,255,0.28)';
      ctx.stroke();
      ctx.restore();
    }
    for (const { w, bx } of boxes) {
      const wlt = t - w.s;
      const isActive = t >= w.s && t < w.e;
      const spPop = wlt >= 0 && isActive ? lerp(1.0, 1.05, clamp(spring(wlt, 260, 18))) : 1;
      const shakeX = isActive && w.tok === 'red' && wlt >= 0 && wlt < 0.14 ? Math.sin(wlt * 130) * 3.0 * (1 - wlt / 0.14) : 0;
      const lift = wlt >= 0 && isActive ? -4 * (1 - eo(seg(wlt, 0, 0.18))) : 0;

      ctx.save();
      ctx.translate(bx + w.w * 0.5 + shakeX, y + lift);
      ctx.scale(spPop, spPop);
      ctx.translate(-w.w * 0.5, 0);

      // Soft drop shadow + crisp ink outline + semantic fill (* gold, ! red, ~ cyan)
      ctx.lineWidth = 26;
      ctx.strokeStyle = 'rgba(10, 16, 28, 0.48)';
      ctx.strokeText(w.txt, 0, 10);
      ctx.strokeStyle = C.ink;
      ctx.strokeText(w.txt, 0, 0);
      ctx.save();
      if (isActive && (w.hi || w.tok)) {
        ctx.shadowColor = w.tok === 'red' ? '#FF4D5E' : w.tok === 'cyan' ? C.cyan : C.yellow;
        ctx.shadowBlur = 18;
      }
      ctx.fillStyle = w.tok === 'red' ? '#FF4D5E' : w.tok === 'cyan' ? C.cyan : (w.hi || w.tok === 'gold') ? C.yellow : C.white;
      ctx.fillText(w.txt, 0, 0);
      ctx.restore();
      ctx.restore();
    }
  });
  ctx.letterSpacing = '0px'; ctx.restore();
}
