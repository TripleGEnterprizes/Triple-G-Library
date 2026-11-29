import test from 'node:test'; import assert from 'node:assert/strict';
import { percent } from '../public/percent.js';
import { find, passages } from '../public/search.js';
const chapters = [{ idx: 0, title: 'Front matter', char_count: 100 }, { idx: 1, title: 'A', char_count: 450 }, { idx: 2, title: 'B', char_count: 450 }];
test('books count text read, courses count finished modules', () => {
  assert.equal(percent({ kind: 'book', chapters, progress: { chapter_idx: 1, position: 0.5 } }), 32);
  assert.equal(percent({ kind: 'book', chapters, progress: { chapter_idx: 2, position: 1 } }), 100);
  assert.equal(percent({ kind: 'book', chapters, progress: null }), 0);
  assert.equal(percent({ kind: 'course', chapters, done: [0, 1] }), 50);
});
test('search returns the matching passage and its place', () => {
  const text = ('Weather changes lift and battery life. '.repeat(40)) + 'Class B airspace surrounds the busiest airports and needs authorization. ' + 'Checklists help pilots. '.repeat(40);
  const [best] = find('What is class B airspace?', [{ idx: 3, text }]);
  assert.equal(best.chapter, 3);
  assert.ok(text.slice(best.start, best.end).includes('Class B airspace'));
  assert.ok(passages(text).every(p => p.end - p.start <= 900));
  assert.deepEqual(find('the and of', [{ idx: 0, text }]), []);
});
