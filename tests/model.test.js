import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SignNet, normalise, findCandidates, detect, CLASSES } from '../docs/detector.js';

const pub = new URL('../docs/', import.meta.url);
const bin = fs.readFileSync(new URL('model.bin', pub));
const meta = JSON.parse(fs.readFileSync(new URL('model.json', pub)));
const net = new SignNet(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length));

const refFile = new URL('reference.json', import.meta.url);
test('browser network gives the same answers as the trained one', { skip: !fs.existsSync(refFile) && 'run training/train.py first' }, () => {
  assert.deepEqual(meta.classes, CLASSES);
  const ref = JSON.parse(fs.readFileSync(refFile));
  assert.ok(ref.length >= 20);
  for (const { x, p } of ref) net.run(normalise(Float32Array.from(x))).forEach((v, i) => assert.ok(Math.abs(v - p[i]) < 1e-3));
});
test('finds a red ring, ignores a plain grey frame', () => {
  const width = 200, height = 150, data = new Uint8ClampedArray(width * height * 4).fill(120);
  assert.deepEqual(detect({ data, width, height }, net), []);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const r = Math.hypot(x - 100, y - 70);
    if (r < 20) data.set(r > 13 ? [200, 30, 40] : [250, 250, 250], (y * width + x) * 4);
  }
  const [c] = findCandidates({ data, width, height });
  assert.ok(Math.abs(c.x - 81) < 3 && Math.abs(c.w - 39) < 4);
});
