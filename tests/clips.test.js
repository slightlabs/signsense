import test from 'node:test';
import assert from 'node:assert/strict';
import { marksIn } from '../docs/clips.js';

const seconds = (at, id, ms) => marksIn([{ at }], id, ms).map(m => m.second);
test('a mark belongs to the clip it was made in', () => {
  assert.deepEqual(seconds(100000 + 34000, 100000, 60000), [34]);
  assert.deepEqual(seconds(99000, 100000, 60000), []);
});
test('a mark made just after a clip also marks its end, a later one does not', () => {
  assert.deepEqual(seconds(100000 + 65000, 100000, 60000), [60]);
  assert.deepEqual(seconds(100000 + 73000, 100000, 60000), []);
});
