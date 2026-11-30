import test from 'node:test'; import assert from 'node:assert/strict';
import { pageStarts, pageAt } from '../public/follow.js';
const words = (n, from) => Array.from({ length: n }, (_, i) => `word${from + i} and more`).join(' ');
test('pages are placed where their words are read, ignoring page headers', () => {
  const a = words(40, 0), b = words(120, 100), c = words(40, 500);
  const s = pageStarts([a, b, c].join('\n'), ['HEADER ' + a, 'A RUNNING HEADER 12 ' + b, 'ANOTHER HEADER 13 ' + c]);
  assert.equal(s[0], 0);
  assert.ok(Math.abs(s[1] - 0.2) < 0.03 && Math.abs(s[2] - 0.8) < 0.03, s.join(' '));
  assert.deepEqual([0, 0.1, 0.5, 0.9, 1].map(x => pageAt(s, x)), [0, 0, 1, 2, 2]);
});
test('picture and scanned pages share the time between their neighbours', () => {
  const a = words(40, 0), c = words(40, 500);
  const s = pageStarts(a + '\n' + c, [a, '', c]);
  assert.ok(s[1] > 0 && s[1] < s[2]);
  assert.deepEqual(pageStarts('some chapter text', ['', '', '', '']), [0, 0.25, 0.5, 0.75]);
});
