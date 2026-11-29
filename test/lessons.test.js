import test from 'node:test'; import assert from 'node:assert/strict';
import { excerpt, tidy } from '../src/lessons.js';
test('long chapters are sampled from start to end', () => {
  const text = 'A' + 'x'.repeat(100000) + 'Z', cut = excerpt(text);
  assert.ok(cut.length < 31000 && cut.startsWith('A') && cut.endsWith('Z'));
  assert.equal(excerpt('short'), 'short');
});
test('unusable questions are dropped and answers are placed', () => {
  const good = { question: 'Q', correct: 'right', wrong: ['a', 'b', 'c'], why: 'w' };
  const data = { summary: 'S', points: ['P'], questions: [good, good, good, { ...good, wrong: ['a', 'right', 'b'] }] };
  const out = tidy(JSON.stringify(data), () => 0.5);
  assert.equal(out.questions.length, 3);
  assert.equal(out.questions[0].options[2], 'right');
  assert.equal(tidy('not json'), null);
  assert.equal(tidy({ summary: 'S', points: ['P'], questions: [good] }), null);
});
test('a question whose right answer is far longer is dropped when enough remain', () => {
  const fair = { question: 'Q', correct: 'right', wrong: ['aaaaa', 'bbbbb', 'ccccc'], why: 'w' };
  const giveaway = { ...fair, correct: 'a very long and detailed right answer that stands out' };
  const data = qs => ({ summary: 'S', points: ['P'], questions: qs });
  assert.equal(tidy(data([fair, fair, fair, giveaway])).questions.length, 3);
  assert.equal(tidy(data([fair, fair, giveaway])).questions.length, 3);
});
