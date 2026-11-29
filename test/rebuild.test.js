import test from 'node:test'; import assert from 'node:assert/strict';
import { match } from '../src/rebuild.js';
test('identical chapters follow their text; others go to the chapter holding their first page', () => {
  const old = [{ idx: 0, etag: 'a', start_page: 1 }, { idx: 1, etag: 'b', start_page: 5 }, { idx: 2, etag: 'c', start_page: 40 }];
  const { same, to } = match(old, [{ etag: 'a', startPage: 1, endPage: 4 }, { etag: 'x', startPage: 5, endPage: 9 }, { etag: 'c', startPage: 10, endPage: 60 }]);
  assert.deepEqual([...same], [[0, 0], [2, 2]]);
  assert.deepEqual([...to], [[0, 0], [1, 1], [2, 2]]);
});
