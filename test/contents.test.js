import test from 'node:test'; import assert from 'node:assert/strict';
import { splitPage } from '../public/layout.js';
import { detectChapters } from '../public/chapters.js';
import { locatePicked } from '../public/contents.js';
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
const dots = ' . . . . . . . . . ';
test('chapter banners become chapters, topics stay inside them', () => {
  const toc = ['TABLE OF CONTENTS', `FOREWORD${dots}xi`, `PREFACE${dots}xm`, `ATTITUDE SURVEY${dots}xvii`, '_______CHAPTER 1_______', 'THE ROAD TO SUCCESS:', 'FUNDAMENTAL, TECHNICAL,', 'OR MENTAL ANALYSIS?',
    `IN THE BEGINNING${dots}1`, `THE SHIFT${dots}3`, '_____CHAPTER 2_____', 'THE LURE (AND THE DANGERS)', 'OF TRADING', `THE ATTRACTION${dots}5`, `THE DANGERS${dots}7`, 'THE SAFEGUARDS. . . . . . . .'];
  const pages = [toc, ['FOREWORD'], ['PREFACE'], ['ATTITUDE SURVEY'], ['CHAPTER 1', 'THE ROAD TO SUCCESS:'], body, ['THE SHIFT'], body, ['smudge', 'THE LURE (AND THE DANGERS)', 'OF TRADING'], ['THE ATTRACTION'], ['THE DANGERS']];
  const r = detectChapters(pages);
  assert.deepEqual(r.chapters.map(c => c.start), [0, 1, 2, 3, 4, 8]);
  assert.deepEqual(r.chapters.slice(4).map(c => c.title), ['Chapter 1: The Road to Success: Fundamental, Technical, or Mental Analysis?', 'Chapter 2: The Lure (and the Dangers) of Trading']);
});
test('ticked contents lines work for any layout', () => {
  const pages = [['What is inside', '1 ~ Quiet Beginnings', 'a note', '2 ~ Loud Endings', `Hidden Part${dots}5`], ['Quiet Beginnings', '1 ~ Quiet Beginnings'], body, ['2 ~ Loud Endings'], body, body];
  const r = locatePicked(pages, ['1 ~ Quiet Beginnings', '2 ~ Loud Endings', `Hidden Part${dots}5`], 0);
  assert.deepEqual(r.map(s => [s.page, s.confirmed]), [[1, true], [3, true], [4, false]]);
  const laws = locatePicked(book([]), ['LAW 1 pagel', 'LAW 2 pages'], 0, ['LAW 1 pagel', 'WIN QUIETLY', 'About.', 'LAW 2 pages', 'STAY CALM']);
  assert.deepEqual(laws.map(s => [s.page, s.confirmed]), [[2, true], [4, true]]);
});
