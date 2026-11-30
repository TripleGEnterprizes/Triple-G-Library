import test from 'node:test'; import assert from 'node:assert/strict';
import { qkey, notInBook, closest, tidyQuestion, sort } from '../public/review.js';
const chapter = 'Kites must stay below 300 feet above the north field. A flyer must be at least twelve years old to register a kite.';
const q = { from: 'ai', question: 'Ana wants to fly her kite over the north field. How high may it go?', options: ['Below 300 feet', 'Below 900 feet'], answer: 0, quote: 'Kites must stay below 300 feet above the north field.' };
test('an AI question must be found in the book, amounts included', () => {
  assert.equal(notInBook(q, chapter), '');
  assert.match(notInBook({ ...q, question: 'Ana flies her kite at 800 feet. What applies?' }, chapter), /never mentions 800/);
  assert.equal(notInBook({ ...q, question: 'Ben, 12 years old, wants to register a kite. May the flyer?' }, chapter), ''); // "twelve" and 12 are the same
  assert.match(notInBook({ ...q, options: ['Dry the sensors thoroughly', 'x'] }, chapter), /wording/);
  assert.match(notInBook({ ...q, quote: 'Not a sentence from this chapter at all.' }, chapter), /source/);
  assert.match(closest({ ...q, quote: '' }, chapter), /300 feet/);
});
test('only approved questions count, in their checked wording', () => {
  const list = [q, { ...q, question: 'Two?' }, { ...q, question: 'Three?' }, { ...q, question: 'Four?' }];
  const fixed = { ...q, question: 'Fixed wording' };
  const out = sort(list, { [qkey(list[0])]: { status: 'approved', question: fixed }, [qkey(list[1])]: { status: 'removed' }, [qkey(list[2])]: { status: 'flagged' } });
  assert.deepEqual([out.approved, out.flagged, out.waiting].map(x => x.map(y => y.question)), [['Fixed wording'], ['Three?'], ['Four?']]);
  assert.match(qkey(q), /^[0-9a-f]{16}$/);
  assert.notEqual(qkey(q), qkey({ ...q, answer: 1 }));
  // shuffled choices are still the same question
  assert.equal(qkey(q), qkey({ ...q, options: [...q.options].reverse(), answer: 1 }));
});
test('saved questions need wording, different answers and a correct one', () => {
  assert.ok(tidyQuestion(q));
  for (const bad of [{ question: ' ' }, { options: ['a', 'A'] }, { answer: 2 }, { options: ['a', ''] }, { from: 'x' }]) assert.equal(tidyQuestion({ ...q, ...bad }), null);
});
