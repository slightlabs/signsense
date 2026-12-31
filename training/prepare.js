// Builds 32x32 training crops with the app's own detector code.
// Usage: node prepare.js <gtsrb-train> <gtsrb-test> <gt.csv> <scenes> <out-dir> train|test|scenes [from] [to]
import fs from 'node:fs';
import path from 'node:path';
import { cropBox, findCandidates, iou, CLASSES } from '../docs/detector.js';

// German class id -> our class. Everything else (120, no overtaking, ...) is "none".
export const MAP = { 0: '20', 1: '30', 2: '50', 3: '60', 4: '70', 5: '80', 7: '100', 13: 'giveway', 14: 'stop', 17: 'noentry' };
export const classIndex = id => MAP[id] ? CLASSES.indexOf(MAP[id]) : 0;

export function readPPM(file) {
  const b = fs.readFileSync(file);
  let p = 0; const f = [];
  while (f.length < 4) {
    while (b[p] <= 32) p++;
    if (b[p] === 35) { while (b[p] !== 10) p++; continue; }
    let q = p; while (b[q] > 32) q++;
    f.push(b.toString('ascii', p, q)); p = q;
  }
  p++;
  const width = +f[1], height = +f[2], data = new Uint8ClampedArray(width * height * 4);
  if (f[0] !== 'P6' || f[3] !== '255' || b.length - p < width * height * 3) throw Error(`Bad PPM ${file}`);
  for (let i = 0, j = 0; j < data.length; j += 4) {
    data[j] = b[p + i++]; data[j + 1] = b[p + i++]; data[j + 2] = b[p + i++]; data[j + 3] = 255;
  }
  return { data, width, height };
}

export function find(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (e.name === name) return path.join(e.parentPath, name);
  throw Error(`${name} not found in ${dir}`);
}

export function sceneTruth(dir) {
  const truth = {};
  for (const l of fs.readFileSync(find(dir, 'gt.txt'), 'utf8').trim().split(/\r?\n/)) {
    const [f, x0, y0, x1, y1, id] = l.split(';');
    (truth[f] ??= []).push({ x: +x0, y: +y0, w: x1 - x0 + 1, h: y1 - y0 + 1, id: +id });
  }
  return truth;
}

function writer(out, name) {
  const xs = [], ys = [], gs = [];
  return {
    add(crop, y, group) { xs.push(Buffer.from(Uint8Array.from(crop, Math.round))); ys.push(y); gs.push(group); },
    done() {
      fs.writeFileSync(path.join(out, `${name}.x`), Buffer.concat(xs));
      fs.writeFileSync(path.join(out, `${name}.y`), Buffer.from(ys));
      fs.writeFileSync(path.join(out, `${name}.g`), Buffer.from(Int32Array.from(gs).buffer));
      console.log(name, ys.length, CLASSES.map((c, i) => `${c}:${ys.filter(y => y === i).length}`).join(' '));
    },
  };
}

const rows = f => fs.readFileSync(f, 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(';'));
const roi = r => ({ x: +r[3], y: +r[4], w: r[5] - r[3] + 1, h: r[6] - r[4] + 1 });

if (process.argv[1] === import.meta.filename) {
  const [trainDir, testDir, gtCsv, scenes, out, part, from = 0, to = 449] = process.argv.slice(2);
  if (part === 'train') {
    const w = writer(out, 'train');
    const base = path.dirname(path.dirname(find(trainDir, 'GT-00000.csv')));
    for (const d of fs.readdirSync(base).sort()) {
      if (!/^\d{5}$/.test(d)) continue;
      // Each physical sign is a "track" of ~30 photos: keep the id so validation can split by sign.
      for (const r of rows(path.join(base, d, `GT-${d}.csv`)))
        w.add(cropBox(readPPM(path.join(base, d, r[0])), roi(r)), classIndex(+r[7]), +d * 1000 + +r[0].slice(0, 5));
    }
    w.done();
  } else if (part === 'test') {
    const w = writer(out, 'test'), base = path.dirname(find(testDir, '00000.ppm'));
    for (const r of rows(gtCsv)) w.add(cropBox(readPPM(path.join(base, r[0])), roi(r)), classIndex(+r[7]), 0);
    w.done();
  } else {
    // What the red-area finder really picks up in street scenes, signs and rubbish alike.
    const w = writer(out, `scenes-${from}`), truth = sceneTruth(scenes), base = path.dirname(find(scenes, '00000.ppm'));
    for (let n = +from; n <= +to; n++) { // scenes 450-599 are kept for evaluate.js
      const f = `${String(n).padStart(5, '0')}.ppm`, img = readPPM(path.join(base, f));
      for (const c of findCandidates(img)) {
        const m = (truth[f] || []).map(t => [iou(c, t), t]).sort((a, b) => b[0] - a[0])[0];
        if (m && m[0] > 0.6) w.add(cropBox(img, c), classIndex(m[1].id), n);
        else if (!m || m[0] < 0.3) w.add(cropBox(img, c), 0, n);
      }
    }
    w.done();
  }
}
