import test from 'node:test'; import assert from 'node:assert/strict';
import { splitPage } from '../public/layout.js';
import { detectChapters } from '../public/chapters.js';
const line = (text, x0, x1, y0 = 500) => ({ text, x0, x1, y0, y1: y0 + 20, conf: 95 });
test('keeps margin quotes apart and drops page labels', () => {
  const p = splitPage([line('A quote in the', 40, 250), line('margin', 100, 250), line('Main text line one is long', 300, 900), line('Main text line two is long', 300, 900),
    line('Main text line three is long', 300, 900), line('short end.', 300, 420), line('18 LAW 3', 40, 160, 150), line('xviii | PREFACE', 60, 250, 1350)], 1000, 1500);
  assert.deepEqual(p.side, ['A quote in the', 'margin']);
  assert.equal(p.main.length, 4);
});
const body = ['Ordinary words here.'];
const book = contents => { const p = [contents, body, ['LAW', 'WIN QUIETLY'], body, ['LAW', 'STAY CALM'], body, ['LAW', 'LEAVE EARLY'], body]; return p; };
test('reads "Law 1 page 1" contents with any section word', () => {
  const r = detectChapters(book(['CONTENTS', 'LAW 1 pagel', 'WIN QUIETLY', 'About it.', 'LAW 2 pages', 'STAY CALM', 'LAW 3. page 5', 'LEAVE EARLY']));
  assert.equal(r.method, 'the Contents page');
  assert.deepEqual(r.chapters.map(c => c.start), [0, 2, 4, 6]);
  assert.equal(r.chapters[1].title, 'LAW 1: WIN QUIETLY');
});
test('reads dotted contents and fills a misread heading from page numbers', () => {
  const pages = [['Contents', 'The Fox ..... 1', 'The Crow ..... 3', 'The Hare ..... 5', 'The Owl ..... 7'], ['The Fox'], body, ['The Crow'], body, ['smudged'], body, ['The Owl'], body];
  assert.deepEqual(detectChapters(pages).chapters.map(c => c.start), [0, 1, 3, 5, 7]);
});
