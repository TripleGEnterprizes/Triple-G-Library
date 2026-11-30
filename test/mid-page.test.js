import test from 'node:test'; import assert from 'node:assert/strict';
import { detectChapters, chapterText, spans } from '../public/chapters.js';
const dots = ' . . . . . . . . . ';
const prose = n => Array.from({ length: n }, (_, i) => `Ordinary words of the book, line ${i}.`);
const toc = ['TABLE OF CONTENTS', `FOREWORD${dots}xi`, '____CHAPTER 1____', 'THE FIRST ROAD', `A topic${dots}1`, '____CHAPTER 2____', 'TAKING CARE', `A topic${dots}40`,
  '____CHAPTER 3____', 'THE LAST MILE', `A topic${dots}90`];
test('chapters that begin partway down a page are cut at their heading', () => {
  const pages = [toc, ['FOREWORD', ...prose(5)], ['CHAPTER 1', 'THE FIRST ROAD', ...prose(5)],
    // a sentence that repeats the next title must not be taken for the heading
    ['We talk about taking care here.', ...prose(5)],
    [...prose(4), 'The end of one. CH', 'APTER', 'CHAPTER 2', 'TAKING CARE', 'Second chapter opens.'],
    [...prose(4), 'The end of two. CHAPTER 3'], ['CHAPTER 3', 'THE LAST MILE', ...prose(3)]];
  const r = detectChapters(pages);
  assert.deepEqual(r.chapters.map(c => c.start), [0, 1, 2, 4, 6]);
  const [, , one, two, three] = r.chapters.map(c => chapterText(pages, c));
  assert.ok(one.endsWith('The end of one.'));
  assert.ok(two.startsWith('CHAPTER 2\nTAKING CARE\nSecond chapter opens.'));
  assert.ok(two.endsWith('The end of two.'));
  assert.ok(three.startsWith('CHAPTER 3'));
});
test('a repeat of a heading in the notes at the back is passed over', () => {
  const notes = ['CHAPTER 2', 'TAKING CARE', 'A note about it.'];
  const pages = [toc, ['FOREWORD'], ['CHAPTER 1', 'THE FIRST ROAD'], ['TAKING CARE', ...prose(3)], prose(3), ['CHAPTER 3', 'THE LAST MILE'], notes];
  assert.deepEqual(detectChapters(pages).chapters.map(c => c.start), [0, 1, 2, 3, 5]);
});
test('rows without a heading position still divide by whole pages', () => {
  assert.deepEqual(spans([{ start: 0 }, { start: 3 }], 5), [{ start: 0, end: 2 }, { start: 3, end: 4 }]);
});
