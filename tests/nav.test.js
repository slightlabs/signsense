import test from 'node:test';
import assert from 'node:assert/strict';
import { mapsUrl } from '../docs/nav.js';

test('maps link carries the destination safely and asks for navigation', () => {
  const u = new URL(mapsUrl('  12 Smith & Sons Rd, Taupō #3 '));
  assert.equal(u.origin + u.pathname, 'https://www.google.com/maps/dir/');
  assert.equal(u.searchParams.get('destination'), '12 Smith & Sons Rd, Taupō #3');
  assert.equal(u.searchParams.get('dir_action'), 'navigate');
});
test('with no destination it just opens directions', () => {
  assert.equal(new URL(mapsUrl(' ')).searchParams.has('destination'), false);
});
