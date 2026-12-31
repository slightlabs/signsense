// Reads the pictures made by nz_scenes.py and scores the detector. Usage: node nz_score.js <dir>
import fs from 'node:fs';
import { detect, iou, SignNet } from '../docs/detector.js';
import { readPPM } from './prepare.js';

const dir = process.argv[2], docs = new URL('../docs/', import.meta.url);
const bin = fs.readFileSync(new URL('model.bin', docs));
const net = new SignNet(JSON.parse(fs.readFileSync(new URL('model.json', docs))), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length));
const by = {}, size = {};
for (const j of fs.readdirSync(dir).filter(f => f.endsWith('.json')))
  for (const [f, signs] of Object.entries(JSON.parse(fs.readFileSync(`${dir}/${j}`)))) {
    const hits = detect(readPPM(`${dir}/${f}`), net);
    for (const [cls, name, w, x, y, W, H] of signs) {
      const got = hits.find(h => iou(h, { x, y, w: W, h: H }) > 0.25)?.cls ?? 'none';
      for (const r of [by[name] ??= { signs: 0, right: 0, wrong: 0 }, ...(cls === 'none' ? [] : [size[`${w}px`] ??= { signs: 0, right: 0, wrong: 0 }])]) {
        r.signs++; if (got === cls) r.right++; else if (got !== 'none') r.wrong++;
      }
    }
  }
console.table(by); console.table(size);
