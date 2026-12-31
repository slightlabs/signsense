import test from 'node:test';
import assert from 'node:assert/strict';
import { Guide, decodeLine, distance, project, shownDistance, spokenDistance } from '../docs/guide.js';

const encode = pts => {
  let la = 0, lo = 0, s = '';
  const put = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { s += String.fromCharCode((32 | v & 31) + 63); v >>= 5; } s += String.fromCharCode(v + 63); };
  for (const p of pts) { const a = Math.round(p.lat * 1e6), b = Math.round(p.lon * 1e6); put(a - la); put(b - lo); la = a; lo = b; }
  return s;
};
// 1 km north, then a left turn and 500 m west, near Wellington
const LAT = -41.3, LON = 174.8, dLat = 1000 / 111320, dLon = 500 / (111320 * Math.cos(LAT * Math.PI / 180));
const line = [{ lat: LAT, lon: LON }, { lat: LAT + dLat, lon: LON }, { lat: LAT + dLat, lon: LON - dLon }];
const trip = () => ({ legs: [{ shape: encode(line), maneuvers: [
  { type: 1, instruction: 'Drive north.', begin_shape_index: 0 },
  { type: 15, instruction: 'Turn left onto Test Street.', street_names: ['Test Street'], begin_shape_index: 1 },
  { type: 4, instruction: 'You have arrived at your destination.', begin_shape_index: 2 }] }] });
const at = (m, side = 0) => m <= 1000 ? { lat: LAT + m / 111320, lon: LON + side / 83600, accuracy: 5, speed: 14 }
  : { lat: LAT + dLat + side / 111320, lon: LON - dLon * (m - 1000) / 500, accuracy: 5, speed: 14 };

test('line decoding round-trips', () => {
  decodeLine(encode(line)).forEach((p, i) => assert.ok(distance(p, line[i]) < 0.2));
});
test('a drive with GPS wobble gives one early call, one late call, then arrival', () => {
  const g = new Guide(trip()), said = [];
  for (let m = 0; m <= 1500; m += 14) { const r = g.update(at(m, m % 3 * 6 - 6)); assert.equal(r.offRoute, false); if (r.say) said.push([m, r.say]); }
  assert.deepEqual(said.map(s => s[1]), ['In 300 metres, turn left onto Test Street.', 'Turn left onto Test Street.',
    'In 300 metres, you have arrived at your destination.', 'You have arrived at your destination.', 'You have arrived'].map((s, i) => s));
  assert.ok(said[1][0] > 900 && said[1][0] < 1000);
});
test('missing the turn is noticed, one bad fix is not', () => {
  const g = new Guide(trip());
  for (let m = 0; m < 1000; m += 14) g.update(at(m));
  const past = m => ({ lat: LAT + (1000 + m) / 111320, lon: LON, accuracy: 5, speed: 14 });
  assert.equal(g.update(past(60)).offRoute, false);
  assert.equal([74, 88, 102, 116].map(m => g.update(past(m)).offRoute).at(-1), true);
});
test('the drawn path bends to the correct side and sits below the horizon', () => {
  const g = new Guide(trip());
  for (let m = 0; m <= 960; m += 14) g.update(at(m));
  const path = g.ahead(0, 7, g.next().distance + 20), end = path.at(-1);
  assert.ok(Math.abs(path[0].x) < 0.5);
  assert.ok(end.x < -15, `left turn should go left, got ${end.x}`);
  const view = { width: 1280, height: 720 }, near = project(path[0], view), far = project(end, view);
  assert.ok(near.y > far.y && far.y > 360 && far.x < 640);
});
test('arrow angle: left turn is about -90 degrees, a roundabout points to its exit', () => {
  const g = new Guide(trip());
  assert.ok(Math.abs(g.angle(g.turns[0]) + 90) < 3);
  // enter going north, 20 m left round the edge, leave heading east (a right turn overall)
  const m = (x, y) => ({ lat: LAT + y / 111320, lon: LON + x / 83600 });
  const r = new Guide({ legs: [{ shape: encode([m(0, 0), m(0, 200), m(-10, 210), m(0, 220), m(10, 210), m(200, 210)]), maneuvers: [
    { type: 1, instruction: 'Go.', begin_shape_index: 0 }, { type: 26, instruction: 'Enter.', begin_shape_index: 1 },
    { type: 27, instruction: 'Exit.', begin_shape_index: 4 }, { type: 4, instruction: 'Done.', begin_shape_index: 5 }] }] });
  assert.ok(Math.abs(r.angle(r.turns[0]) - 90) < 10, String(r.angle(r.turns[0])));
});
test('distances read naturally', () => {
  assert.deepEqual([8, 47, 312, 1000, 2540, 12400].map(shownDistance), ['Now', '50 m', '300 m', '1.0 km', '2.5 km', '12 km']);
  assert.deepEqual([47, 1000, 2540].map(spokenDistance), ['50 metres', '1 kilometre', '2.5 kilometres']);
});
