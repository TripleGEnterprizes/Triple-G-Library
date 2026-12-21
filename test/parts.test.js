import test from 'node:test'; import assert from 'node:assert/strict';
import { partOf, partsOf } from '../public/parts.js';
const ch = titles => titles.map((title, idx) => ({ idx, title }));
test('a name followed by a number is a book inside the book', () => {
  assert.equal(partOf('Genesis 12'), 'Genesis'); assert.equal(partOf('1 Samuel 3'), '1 Samuel'); assert.equal(partOf('Song of Solomon 8'), 'Song of Solomon');
  assert.equal(partOf('Chapter 4'), null); assert.equal(partOf('Module 2'), null); assert.equal(partOf('Introduction'), null); assert.equal(partOf('2024'), null);
});
test('a Bible groups by book, in order, and Psalms keeps its 150 chapters', () => {
  const titles = [...Array.from({ length: 50 }, (_, i) => `Genesis ${i + 1}`), ...Array.from({ length: 40 }, (_, i) => `Exodus ${i + 1}`),
    ...Array.from({ length: 150 }, (_, i) => `Psalms ${i + 1}`), 'Obadiah 1', ...Array.from({ length: 28 }, (_, i) => `Matthew ${i + 1}`)];
  const p = partsOf(ch(titles));
  assert.deepEqual(p.map(x => x.name), ['Genesis', 'Exodus', 'Psalms', 'Obadiah', 'Matthew']);
  assert.equal(p[2].idxs.length, 150); assert.deepEqual(p[3].idxs, [240]); assert.equal(p.flatMap(x => x.idxs).length, titles.length);
});
test('front matter is its own book; ordinary books are not split', () => {
  const p = partsOf(ch(['Front matter', 'Genesis 1', 'Genesis 2', 'Exodus 1', 'Exodus 2', 'Leviticus 1', 'Leviticus 2', 'Numbers 1', 'Numbers 2']));
  assert.equal(p[0].name, 'Front matter'); assert.deepEqual(p[0].idxs, [0]); assert.deepEqual(p[1].idxs, [1, 2]);
  assert.equal(partsOf(ch(Array.from({ length: 30 }, (_, i) => `Chapter ${i + 1}`))), null);
  assert.equal(partsOf(ch(['Intro', 'Basics', 'Genesis 1', 'Genesis 2'])), null);
  assert.equal(partsOf(ch([])), null);
});
