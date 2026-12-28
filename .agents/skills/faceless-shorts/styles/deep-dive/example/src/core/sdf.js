// Signed-distance sculpting: build smooth, clay-like 3D shapes from simple primitives, then mesh them (surface nets).
// Everything stylized-3D in this style (people, organs, props) is sculpted here, so shapes blend smoothly with no seams.
import * as THREE from 'three';

// ---------- primitives (p = [x, y, z]) ----------
export const len = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
export const sphere = (p, c, r) => len(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r;
/** ellipsoid (approximate, good for sculpting) */
export function ellipsoid(p, c, r) {
  const x = (p[0] - c[0]) / r[0], y = (p[1] - c[1]) / r[1], z = (p[2] - c[2]) / r[2];
  const k0 = len(x, y, z), k1 = len(x / r[0], y / r[1], z / r[2]);
  return k0 * (k0 - 1) / (k1 || 1e-9);
}
/** capsule from a to b with radius ra at a and rb at b (a round cone) */
export function capsule(p, a, b, ra, rb = ra) {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2], pax = p[0] - a[0], pay = p[1] - a[1], paz = p[2] - a[2];
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
  return len(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}
/** rounded box centred at c with half-size s and corner radius r */
export function rbox(p, c, s, r) {
  const qx = Math.abs(p[0] - c[0]) - s[0] + r, qy = Math.abs(p[1] - c[1]) - s[1] + r, qz = Math.abs(p[2] - c[2]) - s[2] + r;
  return len(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}
export function torus(p, c, R, r) { const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2]; const q = Math.sqrt(x * x + z * z) - R; return Math.sqrt(q * q + y * y) - r; }
/** vertical capped cylinder centred at c with radius r and half-height hh */
export function cylinder(p, c, r, hh) {
  const dx = Math.hypot(p[0] - c[0], p[2] - c[2]) - r;
  const dy = Math.abs(p[1] - c[1]) - hh;
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
}
/** tapered oriented ellipsoid loft centred at c, tapering X/Z radii from rBot (y=-hh) to rTop (y=+hh) */
export function taperedEllipsoid(p, c, rBot, rTop, hh) {
  const dy = p[1] - c[1];
  const t = Math.max(0, Math.min(1, (dy / (hh * 2 || 1e-6)) + 0.5));
  const rx = rBot[0] + (rTop[0] - rBot[0]) * t;
  const rz = rBot[1] + (rTop[1] - rBot[1]) * t;
  return ellipsoid(p, c, [Math.max(1e-4, rx), Math.max(1e-4, hh), Math.max(1e-4, rz)]);
}
/** smooth union / subtraction / intersection (k = blend size in metres) */
export function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
export function smax(a, b, k) { return -smin(-a, -b, k); }
export const ssub = (a, b, k) => smax(a, -b, k);
/** volume-preserving Taubin smoothing on an indexed BufferGeometry (eliminates surface-nets voxel faceting) */
export function smoothGeo(geo, iterations = 2, lambda = 0.46, mu = -0.49) {
  if (!geo || iterations <= 0) return geo;
  const posAttr = geo.getAttribute('position');
  const index = geo.getIndex();
  if (!posAttr || !index) return geo;
  const nV = posAttr.count;
  const pos = posAttr.array;
  const tmp = new Float32Array(pos.length);
  const adj = Array.from({ length: nV }, () => new Set());
  const idxArr = index.array;
  for (let i = 0; i < idxArr.length; i += 3) {
    const a = idxArr[i], b = idxArr[i + 1], c = idxArr[i + 2];
    adj[a].add(b); adj[a].add(c);
    adj[b].add(a); adj[b].add(c);
    adj[c].add(a); adj[c].add(b);
  }
  const nbrs = adj.map((s) => Array.from(s));
  const pass = (factor) => {
    for (let v = 0; v < nV; v++) {
      const nb = nbrs[v];
      const o = v * 3;
      if (!nb.length) { tmp[o] = pos[o]; tmp[o + 1] = pos[o + 1]; tmp[o + 2] = pos[o + 2]; continue; }
      let sx = 0, sy = 0, sz = 0;
      for (let j = 0; j < nb.length; j++) {
        const no = nb[j] * 3;
        sx += pos[no]; sy += pos[no + 1]; sz += pos[no + 2];
      }
      const inv = 1 / nb.length;
      tmp[o] = pos[o] + (sx * inv - pos[o]) * factor;
      tmp[o + 1] = pos[o + 1] + (sy * inv - pos[o + 1]) * factor;
      tmp[o + 2] = pos[o + 2] + (sz * inv - pos[o + 2]) * factor;
    }
    pos.set(tmp);
  };
  for (let it = 0; it < iterations; it++) {
    pass(lambda);
    pass(mu);
  }
  posAttr.needsUpdate = true;
  return geo;
}
/** smooth union of a polyline of capsule segments: pts = [[x,y,z,r], ...] */
export function polyCapsule(p, pts, k = 0.01) {
  if (!pts || pts.length < 2) return 1e9;
  let d = capsule(p, pts[0], pts[1], pts[0][3] ?? 0.01, pts[1][3] ?? 0.01);
  for (let i = 1; i < pts.length - 1; i++) {
    const seg = capsule(p, pts[i], pts[i + 1], pts[i][3] ?? 0.01, pts[i + 1][3] ?? 0.01);
    d = k > 0 ? smin(d, seg, k) : Math.min(d, seg);
  }
  return d;
}
/** find the frontmost (+Z) surface coordinate where f([x, y, z]) crosses 0 between zMin and zMax */
export function surfaceZ(f, x, y, zMin = -0.02, zMax = 0.26, steps = 28) {
  const q = [x, y, zMax];
  let prevZ = zMax, prevD = f(q);
  for (let i = 1; i <= steps; i++) {
    const z = zMax - ((zMax - zMin) * i) / steps;
    q[2] = z;
    const d = f(q);
    if (d <= 0 && prevD > 0) {
      let lo = z, hi = prevZ;
      for (let b = 0; b < 10; b++) {
        const mid = (lo + hi) * 0.5;
        q[2] = mid;
        if (f(q) <= 0) lo = mid; else hi = mid;
      }
      return (lo + hi) * 0.5;
    }
    prevZ = z; prevD = d;
  }
  return zMin;
}
/** raycast from origin along unit-normalized dir until f crosses <= 0; returns [x, y, z] or null */
export function surfaceCast(f, origin, dir, tMin = 0.0, tMax = 0.25, steps = 36) {
  const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dx = dir[0] / dl, dy = dir[1] / dl, dz = dir[2] / dl;
  const q = [origin[0] + dx * tMin, origin[1] + dy * tMin, origin[2] + dz * tMin];
  let prevT = tMin, prevD = f(q);
  for (let i = 1; i <= steps; i++) {
    const t = tMin + ((tMax - tMin) * i) / steps;
    q[0] = origin[0] + dx * t; q[1] = origin[1] + dy * t; q[2] = origin[2] + dz * t;
    const d = f(q);
    if (d <= 0 && prevD > 0) {
      let lo = prevT, hi = t;
      for (let b = 0; b < 10; b++) {
        const mid = (lo + hi) * 0.5;
        q[0] = origin[0] + dx * mid; q[1] = origin[1] + dy * mid; q[2] = origin[2] + dz * mid;
        if (f(q) <= 0) hi = mid; else lo = mid;
      }
      const tf = (lo + hi) * 0.5;
      return [origin[0] + dx * tf, origin[1] + dy * tf, origin[2] + dz * tf];
    }
    prevT = t; prevD = d;
  }
  return null;
}
/** unit outward gradient normal of SDF f at point p */
export function surfaceNormal(f, p, e = 0.0015) {
  const x = p[0], y = p[1], z = p[2];
  const gx = f([x + e, y, z]) - f([x - e, y, z]);
  const gy = f([x, y + e, z]) - f([x, y - e, z]);
  const gz = f([x, y, z + e]) - f([x, y, z - e]);
  const l = Math.hypot(gx, gy, gz) || 1;
  return [gx / l, gy / l, gz / l];
}
/** cheap smooth 3D value noise in [-1, 1] (for hair clumps, organic surfaces) */
export function noise3(x, y, z) {
  const h = (i, j, k) => { const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf), L = (a, b, t) => a + (b - a) * t;
  return L(L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v), L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
}

/**
 * Mesh an SDF with naive surface nets. f(p) -> distance, bounds = [[x0,y0,z0],[x1,y1,z1]], step = cell size (m),
 * color(p) -> [r, g, b] 0..1 (optional, becomes vertex colours). Normals come from the SDF gradient, so it's smooth.
 * Optional opts = { smooth: 0, lambda: 0.46, mu: -0.49 } runs volume-preserving Taubin smoothing before gradient normals.
 */
export function mesh(f, bounds, step, color = null, opts = null) {
  const [mn, mx] = bounds, nx = Math.ceil((mx[0] - mn[0]) / step) + 1, ny = Math.ceil((mx[1] - mn[1]) / step) + 1, nz = Math.ceil((mx[2] - mn[2]) / step) + 1;
  const V = new Float32Array(nx * ny * nz), id = (i, j, k) => i + nx * (j + ny * k), p = [0, 0, 0];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { p[0] = mn[0] + i * step; p[1] = mn[1] + j * step; p[2] = mn[2] + k * step; V[id(i, j, k)] = f(p); }
  const cell = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1), cid = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const pos = [], EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const cv = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0; for (let c = 0; c < 8; c++) { cv[c] = V[id(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))]; if (cv[c] < 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of EDGES) {
      if ((cv[a] < 0) === (cv[b] < 0)) continue;
      const t = cv[a] / (cv[a] - cv[b]);
      sx += (a & 1) + t * ((b & 1) - (a & 1)); sy += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1)); sz += ((a >> 2) & 1) + t * (((b >> 2) & 1) - ((a >> 2) & 1)); n++;
    }
    cell[cid(i, j, k)] = pos.length / 3;
    pos.push(mn[0] + (i + sx / n) * step, mn[1] + (j + sy / n) * step, mn[2] + (k + sz / n) * step);
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const s0 = V[id(i, j, k)] < 0; if (s0 === (V[id(i + 1, j, k)] < 0)) continue; quad(cell[cid(i, j - 1, k - 1)], cell[cid(i, j, k - 1)], cell[cid(i, j, k)], cell[cid(i, j - 1, k)], !s0); }
  for (let k = 1; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const s0 = V[id(i, j, k)] < 0; if (s0 === (V[id(i, j + 1, k)] < 0)) continue; quad(cell[cid(i - 1, j, k - 1)], cell[cid(i - 1, j, k)], cell[cid(i, j, k)], cell[cid(i, j, k - 1)], !s0); }
  for (let k = 0; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const s0 = V[id(i, j, k)] < 0; if (s0 === (V[id(i, j, k + 1)] < 0)) continue; quad(cell[cid(i - 1, j - 1, k)], cell[cid(i, j - 1, k)], cell[cid(i, j, k)], cell[cid(i - 1, j, k)], !s0); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const smoothIters = opts && opts.smooth ? opts.smooth : 0;
  if (smoothIters > 0) smoothGeo(geo, smoothIters, opts.lambda ?? 0.46, opts.mu ?? -0.49);
  const pArr = geo.getAttribute('position').array;
  const nrm = new Float32Array(pArr.length), col = color ? new Float32Array(pArr.length) : null, e = opts?.gradEps ?? step * 0.5, q = [0, 0, 0];
  for (let v = 0; v < pArr.length; v += 3) {
    const x = pArr[v], y = pArr[v + 1], z = pArr[v + 2], g = (dx, dy, dz) => { q[0] = x + dx; q[1] = y + dy; q[2] = z + dz; return f(q); };
    let gx = g(e, 0, 0) - g(-e, 0, 0), gy = g(0, e, 0) - g(0, -e, 0), gz = g(0, 0, e) - g(0, 0, -e); const l = Math.hypot(gx, gy, gz) || 1;
    nrm[v] = gx / l; nrm[v + 1] = gy / l; nrm[v + 2] = gz / l;
    if (col) { q[0] = x; q[1] = y; q[2] = z; const c = color(q); col[v] = c[0]; col[v + 1] = c[1]; col[v + 2] = c[2]; }
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
/** hex '#rrggbb' -> linear [r, g, b] for vertex colours */
export function rgb(hex) { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; }
