import test from 'node:test'; import assert from 'node:assert/strict';
import { watch, limit, nextTry, chip } from '../public/stall.js';
test('silence is noticed, sleep is not counted', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0, stalls = 0;
  const step = (ms, n = 1) => { for (let i = 0; i < n; i++) { now += ms; t.mock.timers.tick(5000); } };
  const w = watch(60_000, () => stalls++, () => now);
  step(5000, 11); assert.equal(stalls, 0);
  step(3_600_000); step(5000, 11); assert.equal(stalls, 0); // an hour asleep starts the count again
  w.heard(); step(5000, 11); assert.equal(stalls, 0);
  step(60_000); assert.equal(stalls, 1); // a background tab ticks slowly but still counts
  step(5000, 30); assert.equal(stalls, 1);
});
test('slow devices are given longer', () => {
  assert.equal(limit({ speaking: true, fast: true, letters: 800, rate: 0.04 }), 180_000);
  assert.equal(limit({ speaking: true, fast: false, letters: 800, rate: 0.5 }), 2_000_000);
});
test('a stuck voice is restarted, then run without the graphics chip, then given up', () => {
  const stuck = Object.assign(new Error('The voice stopped responding.'), { stalled: true }), failed = { network: 0, voice: 0 };
  assert.equal(nextTry(stuck, true, failed).fast, true);
  assert.equal(nextTry(stuck, true, failed).fast, false);
  assert.equal(nextTry(stuck, false, failed).fast, false);
  assert.equal(nextTry(stuck, false, failed), null);
  const net = { network: 0, voice: 0 }, drop = new Error('Failed to fetch');
  assert.ok(nextTry(drop, true, net).fast && nextTry(drop, true, net).fast);
  assert.equal(nextTry(drop, true, net), null);
});
test('the graphics chip is tried again each chapter until two in a row fail', () => {
  const c = chip(true);
  c.ran(true, false); assert.ok(c.use() && c.failedLast());
  c.ran(true, true); c.ran(true, false); assert.ok(c.use()); // not in a row
  c.ran(true, false); assert.ok(!c.use());
  c.ran(false, false); assert.ok(!c.use());
  assert.ok(!chip(false).use());
});
