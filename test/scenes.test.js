import test from 'node:test'; import assert from 'node:assert/strict';
import { sceneCount, sceneStarts } from '../src/art.js';
test('how many pictures a chapter gets', () => {
  assert.equal(sceneCount(900), 1);
  assert.equal(sceneCount(2000), 2);
  assert.equal(sceneCount(18000), 6);
  assert.equal(sceneCount(90000), 8);
});
test('scenes begin at the start and at sentence or paragraph breaks, in order', () => {
  const text = Array.from({ length: 120 }, (_, i) => `Sentence number ${i} goes here.`).join(' ');
  const starts = sceneStarts(text, 5);
  assert.equal(starts.length, 5);
  assert.equal(starts[0], 0);
  for (let i = 1; i < starts.length; i++) {
    assert.ok(starts[i] > starts[i - 1]);
    assert.match(text.slice(starts[i] - 2, starts[i]), /\.\s/);
  }
  assert.deepEqual(sceneStarts('Short.', 1), [0]);
  assert.ok(sceneStarts('abc', 3).every((s, i, a) => i === 0 || s > a[i - 1]));
});
