import test from 'node:test'; import assert from 'node:assert/strict';
import { cleanPages, detectChapters, chapterText } from '../public/chapters.js';
const page = (n, head) => ['My Great Book', ...(head ? [head] : []), `Body line ${'abcdefghij'[n]} one.`, 'More text', 'and more.', String(n + 1)];
const raw = [['Contents', 'Chapter 1', 'Chapter 2'], page(1, 'Chapter 1: Start'), page(2), page(3, 'Chapter 2: Middle'), page(4), page(5, 'Chapter 3'), page(6)];
test('removes headers and page numbers, keeps headings', () => {
  const c = cleanPages(raw);
  assert.ok(!c[2].includes('My Great Book')); assert.ok(!c[2].includes('3'));
  assert.ok(c[1].includes('Chapter 1: Start'));
});
test('finds chapters from headings, skips contents page', () => {
  const r = detectChapters(cleanPages(raw));
  assert.equal(r.method, 'headings');
  assert.deepEqual(r.chapters.map(c => [c.start, c.end]), [[0, 0], [1, 2], [3, 4], [5, 6]]);
});
test('prefers bookmarks', () => {
  const r = detectChapters(raw, [{ title: 'A', page: 0 }, { title: 'B', page: 3 }]);
  assert.equal(r.method, 'bookmarks'); assert.equal(r.chapters.length, 2);
});
test('falls back to one section', () => assert.equal(detectChapters([['x'], ['y']]).method, 'none'));
test('joins wrapped and hyphenated lines', () => assert.equal(chapterText([['An exam-', 'ple of text', 'that wraps.']], { start: 0, end: 0 }), 'An example of text that wraps.'));
