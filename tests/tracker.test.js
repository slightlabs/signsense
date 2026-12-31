import test from 'node:test';
import assert from 'node:assert/strict';
import { SignTracker, SpeedMonitor } from '../docs/tracker.js';

const hit = (cls, x = 500, w = 30) => ({ cls, x, y: 200, w, h: w });

test('one or two sightings are not announced, the third is, once', () => {
  const t = new SignTracker();
  assert.deepEqual([0, 100, 200, 300].map(at => t.update([hit('50')], at)), [[], [], ['50'], []]);
});
test('a sign that flickers between two readings is not announced', () => {
  const t = new SignTracker(), said = [];
  for (let i = 0; i < 12; i++) said.push(...t.update([hit(i % 2 ? '60' : '80')], i * 100));
  assert.deepEqual(said, []);
});
test('sightings spread too far apart in time do not add up', () => {
  const t = new SignTracker(), said = [];
  for (let i = 0; i < 5; i++) said.push(...t.update([hit('stop')], i * 2000));
  assert.deepEqual(said, []);
});
test('two signs in one frame are both confirmed; same sign type repeats after the cooldown', () => {
  const t = new SignTracker(); let said = [];
  for (let i = 0; i < 3; i++) said = t.update([hit('stop', 100), hit('50', 900)], i * 100);
  assert.deepEqual(said.sort(), ['50', 'stop']);
  said = [];
  for (let i = 0; i < 3; i++) said.push(...t.update([hit('stop', 100)], 20000 + i * 100));
  assert.deepEqual(said, ['stop']);
});
test('speed warning needs a limit, a margin and time, and does not nag', () => {
  const m = new SpeedMonitor();
  assert.equal(m.update(90, 0), false);
  m.setLimit(50);
  assert.equal(m.update(54, 0), false);
  assert.equal(m.update(60, 1000), false);
  assert.equal(m.update(60, 3100), true);
  assert.equal(m.update(60, 5000), false);
  assert.equal(m.update(60, 23200), true);
  assert.equal(m.update(null, 50000), false);
});
