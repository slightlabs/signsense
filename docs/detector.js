// Finds red-bordered road signs in an RGBA frame and classifies them.
// No browser APIs here: the same file runs in the web worker, tests and training.

export const SIZE = 32;
export const CLASSES = ['none', 'stop', 'giveway', 'noentry',
  '10', '20', '30', '40', '50', '60', '70', '80', '90', '100', '110'];

const LEVELS = [0.05, 0.10, 0.18]; // redness thresholds; loose ones catch faded signs
const MIN_SIDE = 12;
const MAX_CANDIDATES = 24;

/** Boxes {x,y,w,h} around connected red regions that are roughly sign-shaped. */
export function findCandidates(img) {
  const { data, width: W, height: H } = img;
  const n = W * H;
  const level = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const d = r - (g > b ? g : b);
    if (d < 6) continue;
    const red = d / (r + g + b);
    if (red > LEVELS[0]) level[i] = red > LEVELS[2] ? 3 : red > LEVELS[1] ? 2 : 1;
  }
  const out = [];
  const stack = new Int32Array(n);
  for (let L = 1; L <= LEVELS.length; L++) {
    const seen = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      if (level[s] < L || seen[s]) continue;
      let top = 0, area = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
      stack[top++] = s; seen[s] = 1;
      while (top) {
        const i = stack[--top], y = (i / W) | 0, x = i - y * W;
        area++;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= W) continue;
            const j = yy * W + xx;
            if (!seen[j] && level[j] >= L) { seen[j] = 1; stack[top++] = j; }
          }
        }
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1, ar = w / h, fill = area / (w * h);
      if (w < MIN_SIDE || h < MIN_SIDE || w > H * 0.6 || ar < 0.6 || ar > 1.6 || fill < 0.12) continue;
      out.push({ x: x0, y: y0, w, h, fill });
    }
  }
  // The three levels often return the same sign: keep one box per near-identical group.
  const kept = [];
  out.sort((a, b) => b.w * b.h - a.w * a.h);
  for (const c of out) if (!kept.some(k => iou(k, c) > 0.8)) kept.push(c);
  return kept.slice(0, MAX_CANDIDATES);
}

export function iou(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

/** Crop a box plus a small margin to SIZE x SIZE RGB (channel-first, 0..255). */
export function cropBox(img, box, margin = 0.08) {
  const { data, width: W, height: H } = img;
  const side = Math.max(box.w, box.h) * (1 + 2 * margin);
  const x0 = box.x + box.w / 2 - side / 2, y0 = box.y + box.h / 2 - side / 2;
  const step = side / SIZE, sub = Math.max(1, Math.min(4, Math.ceil(step)));
  const out = new Float32Array(3 * SIZE * SIZE), A = SIZE * SIZE;
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < sub; v++) for (let u = 0; u < sub; u++) {
      const fx = clamp(x0 + (i + (u + 0.5) / sub) * step - 0.5, 0, W - 1);
      const fy = clamp(y0 + (j + (v + 0.5) / sub) * step - 0.5, 0, H - 1);
      const xa = fx | 0, ya = fy | 0, xb = Math.min(xa + 1, W - 1), yb = Math.min(ya + 1, H - 1);
      const ax = fx - xa, ay = fy - ya;
      const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
      const a = (ya * W + xa) * 4, c = (ya * W + xb) * 4, d = (yb * W + xa) * 4, e = (yb * W + xb) * 4;
      r += data[a] * w00 + data[c] * w10 + data[d] * w01 + data[e] * w11;
      g += data[a + 1] * w00 + data[c + 1] * w10 + data[d + 1] * w01 + data[e + 1] * w11;
      b += data[a + 2] * w00 + data[c + 2] * w10 + data[d + 2] * w01 + data[e + 2] * w11;
    }
    const k = j * SIZE + i, q = sub * sub;
    out[k] = r / q; out[A + k] = g / q; out[2 * A + k] = b / q;
  }
  return out;
}

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/** Same normalisation as training/train.py: zero mean, unit variance per crop. */
export function normalise(x) {
  let m = 0, s = 0;
  for (const v of x) m += v;
  m /= x.length;
  for (const v of x) s += (v - m) * (v - m);
  s = Math.sqrt(s / x.length) + 5;
  return x.map(v => (v - m) / s);
}

/** Small CNN: three (conv3x3, relu, maxpool2) blocks, then two dense layers. */
export class SignNet {
  constructor(meta, buffer) {
    this.w = {};
    for (const t of meta.tensors) this.w[t.name] = new Float32Array(buffer, t.offset, t.length);
    this.channels = meta.channels;
  }
  /** Returns class probabilities for one normalised crop. */
  run(x) {
    let c = 3, s = SIZE;
    this.channels.forEach((o, i) => {
      x = convReluPool(x, c, s, o, this.w[`c${i}w`], this.w[`c${i}b`]);
      c = o; s >>= 1;
    });
    x = dense(x, this.w.f0w, this.w.f0b).map(v => v > 0 ? v : 0);
    const z = dense(x, this.w.f1w, this.w.f1b);
    const m = Math.max(...z), e = z.map(v => Math.exp(v - m)), t = e.reduce((a, b) => a + b, 0);
    return e.map(v => v / t);
  }
}

function convReluPool(x, C, S, O, w, bias) {
  const P = S + 2, pad = new Float32Array(C * P * P);
  for (let c = 0; c < C; c++) for (let y = 0; y < S; y++)
    pad.set(x.subarray((c * S + y) * S, (c * S + y + 1) * S), (c * P + y + 1) * P + 1);
  const T = S >> 1, out = new Float32Array(O * T * T), acc = new Float32Array(S * S);
  for (let o = 0; o < O; o++) {
    acc.fill(bias[o]);
    for (let c = 0; c < C; c++) {
      const k = (o * C + c) * 9, base = c * P * P;
      const a = w[k], b = w[k + 1], d = w[k + 2], e = w[k + 3], f = w[k + 4],
        g = w[k + 5], h = w[k + 6], i = w[k + 7], j = w[k + 8];
      for (let y = 0; y < S; y++) {
        let p = base + y * P, q = y * S;
        for (let n = 0; n < S; n++, p++, q++)
          acc[q] += a * pad[p] + b * pad[p + 1] + d * pad[p + 2]
            + e * pad[p + P] + f * pad[p + P + 1] + g * pad[p + P + 2]
            + h * pad[p + 2 * P] + i * pad[p + 2 * P + 1] + j * pad[p + 2 * P + 2];
      }
    }
    for (let y = 0; y < T; y++) for (let n = 0; n < T; n++) {
      const q = 2 * y * S + 2 * n;
      const v = Math.max(acc[q], acc[q + 1], acc[q + S], acc[q + S + 1]);
      out[(o * T + y) * T + n] = v > 0 ? v : 0;
    }
  }
  return out;
}

function dense(x, w, b) {
  const out = new Float32Array(b.length), n = x.length;
  for (let o = 0; o < b.length; o++) {
    let s = b[o];
    for (let i = 0, k = o * n; i < n; i++, k++) s += x[i] * w[k];
    out[o] = s;
  }
  return out;
}

/** Full pipeline: signs found in one frame, best first. */
export function detect(img, net, minProb = 0.9) {
  const hits = [];
  for (const box of findCandidates(img)) {
    const p = net.run(normalise(cropBox(img, box)));
    let k = 0;
    for (let i = 1; i < p.length; i++) if (p[i] > p[k]) k = i;
    if (k && p[k] >= minProb) hits.push({ ...box, cls: CLASSES[k], prob: p[k] });
  }
  hits.sort((a, b) => b.prob - a.prob);
  const kept = [];
  for (const h of hits) if (!kept.some(k => iou(k, h) > 0.3)) kept.push(h);
  return kept;
}
