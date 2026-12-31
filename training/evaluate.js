// End-to-end check on full street scenes the network was not trained on.
// Usage: node evaluate.js <scenes-dir> [first] [last]
import fs from 'node:fs';
import path from 'node:path';
import { findCandidates, detect, iou, SignNet, CLASSES } from '../docs/detector.js';
import { readPPM, find, sceneTruth, classIndex } from './prepare.js';

const [dir, a = 450, b = 599] = process.argv.slice(2);
const pub = path.join(import.meta.dirname, '../docs');
const bin = fs.readFileSync(path.join(pub, 'model.bin'));
const net = new SignNet(JSON.parse(fs.readFileSync(path.join(pub, 'model.json'))), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length));
const truth = sceneTruth(dir), base = path.dirname(find(dir, '00000.ppm'));
const bins = { '16-24px': [16, 24], '24-40px': [24, 40], '40px+': [40, 1e9] }, s = {};
for (const k in bins) s[k] = { signs: 0, found: 0, right: 0, wrong: 0 };
let extra = 0, ms = 0, n = 0; const ex = [];
for (let i = +a; i <= +b; i++, n++) {
  const f = `${String(i).padStart(5, '0')}.ppm`, img = readPPM(path.join(base, f)), t = performance.now();
  const hits = detect(img, net); ms += performance.now() - t;
  const cand = findCandidates(img), gt = truth[f] || [];
  for (const g of gt) {
    const c = classIndex(g.id); if (!c) continue;
    const size = Math.max(g.w, g.h), bin = Object.keys(bins).find(k => size >= bins[k][0] && size < bins[k][1]);
    const hit = hits.find(h => iou(h, g) > 0.4), r = s[bin]; if (!r) continue;
    r.signs++; if (cand.some(h => iou(h, g) > 0.5)) r.found++;
    if (hit) hit.cls === CLASSES[c] ? r.right++ : (r.wrong++, ex.push(`${f} ${CLASSES[c]} read as ${hit.cls}`));
  }
  for (const h of hits) if (!gt.some(g => iou(h, g) > 0.4 && classIndex(g.id))) { extra++; ex.push(`${f} false ${h.cls} p=${h.prob.toFixed(3)} ${h.w}px`); }
}
console.table(s);
console.log(`${n} scenes, false signs: ${extra}, ${(ms / n).toFixed(0)} ms per frame on this computer`);
console.log(ex.slice(0, 25).join('\n'));
