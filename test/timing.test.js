import test from 'node:test'; import assert from 'node:assert/strict';
import { estimate, wait, clock } from '../public/timing.js';
test('waiting times read naturally', () => {
  assert.equal(wait(estimate(18000, true)), 'about 12 minutes');
  assert.equal(wait(estimate(200000, false)), 'about 7 hours');
  assert.equal(wait(estimate(1000, true, 1)), 'about 17 minutes');
  assert.deepEqual([clock(5), clock(75), clock(3725)], ['0:05', '1:15', '1:02:05']);
});
