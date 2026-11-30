import test from 'node:test'; import assert from 'node:assert/strict';
import { excerpt, sections, tidy, writeLesson } from '../src/lessons.js';
import { quiz, reordered, testQuestions, scoreText } from '../public/course.js';
test('long chapters are sampled from start to end', () => {
  const text = 'A' + 'x'.repeat(100000) + 'Z', cut = excerpt(text);
  assert.ok(cut.length < 31000 && cut.startsWith('A') && cut.endsWith('Z'));
  assert.equal(excerpt('short'), 'short');
});
const source = 'A pilot must keep the aircraft within sight at all times. The ceiling is 400 feet above the ground. That is right.';
const good = { point: 1, question: 'Q', quote: 'The ceiling is 400 feet above the ground.', correct: 'right', wrong: ['aaaaa', 'bbbbb', 'ccccc'], why: 'w' };
const data = questions => ({ summary: 'S', points: ['P'], questions });
test('questions need four answers and a sentence that is really in the chapter', () => {
  const out = tidy(JSON.stringify(data([good, { ...good, wrong: ['a', 'right', 'b'] }, { ...good, quote: 'The ceiling is 900 feet above the ground.' },
    { ...good, point: 7, quote: 'the ceiling is  400 feet above the ground' }])), source, () => 0.5);
  assert.equal(out.questions.length, 2);
  assert.equal(out.questions[0].options[2], 'right');
  assert.deepEqual([out.questions[0].point, out.questions[1].point], [0, null]);
  assert.equal(out.questions[1].quote, good.quote); // the chapter's words, not the AI's copy
  assert.equal(tidy('not json', source), null);
});
test('a question whose right answer is far longer is dropped when enough remain', () => {
  const giveaway = { ...good, correct: 'a very long and detailed right answer that stands out' };
  const wordy = source + ' ' + giveaway.correct + '.';
  assert.equal(tidy(data([good, good, good, giveaway]), wordy).questions.length, 3);
  assert.equal(tidy(data([good, good, giveaway]), wordy).questions.length, 3);
});
test('long chapters are split so every part is read', () => {
  const text = Array.from({ length: 2000 }, (_, i) => `Line ${i} of a long chapter about flying.`).join('\n');
  const parts = sections(text);
  assert.ok(parts.length === 3 && parts.every(p => p.length <= 31000));
  assert.equal(parts.join(''), text);
  assert.equal(sections('x'.repeat(400000)).length, 4);
});
test('only questions the second reading agrees with are kept, and points keep their questions', async () => {
  const line = n => `Rule number ${n} says the pilot checks item ${n} is right before flight.`;
  const text = Array.from({ length: 800 }, (_, i) => line(i)).join('\n');
  const ai = { run: async (m, input) => {
    const [system, user] = input.messages.map(x => x.content);
    if (system.startsWith('You check an exam')) {
      const letters = [...user.matchAll(/^([ABCD])\. right$/gm)].map(x => x[1]);
      return { response: { answers: letters.map((l, i) => (i === 0 ? 'X' : l)) } }; // doubts the first one
    }
    const quote = user.match(/Rule number \d+ says[^\n]*/)[0];
    return { response: data([0, 1, 2].map(() => ({ ...good, quote }))) };
  } };
  const lesson = await writeLesson(ai, 'T', text);
  assert.equal(lesson.points.length, 2);
  assert.deepEqual(lesson.questions.map(q => q.point), [0, 0, 1, 1]);
  assert.equal(await writeLesson({ run: async () => ({ response: data([]) }) }, 'T', source), null);
});
test('retries move the answer and the course test draws on every module', () => {
  const q = { options: ['a', 'b', 'c', 'd'], answer: 2 };
  for (let i = 0; i < 20; i++) { const r = reordered(q); assert.equal(r.options[r.answer], 'c'); }
  const lessons = Array.from({ length: 12 }, (_, m) => Array.from({ length: 8 }, () => ({ m })));
  const picked = testQuestions(lessons);
  assert.ok(picked.length === 24 && new Set(picked.map(p => p.m)).size === 12);
  assert.equal(testQuestions([[{}, {}]]).length, 2);
  assert.match(scoreText({ score: 5, total: 8, best: 100 }), /^Learned/);
  assert.match(scoreText({ score: 5, total: 8, best: 63 }), /^Not learned yet/);
  assert.equal(typeof quiz, 'function');
});
test('the second model stands in when the stronger one cannot be used', async () => {
  const ai = { run: async (model, input) => {
    if (model.includes('gpt-oss')) return { choices: [{ message: { content: 'Sorry, no.' } }] };
    return input.messages[0].content.startsWith('You check') ? { response: { answers: [...input.messages[1].content.matchAll(/^([ABCD])\. right$/gm)].map(x => x[1]) } } : { response: data([good, good, good]) };
  } };
  assert.deepEqual((await writeLesson(ai, 'T', source)).models, ['@cf/meta/llama-3.3-70b-instruct-fp8-fast']);
  // The stronger model's own reply shape, with words around the JSON
  const strong = { run: async (model, input) => ({ choices: [{ message: { content: input.messages[0].content.startsWith('You check')
    ? JSON.stringify({ answers: [...input.messages[1].content.matchAll(/^([ABCD])\. right$/gm)].map(x => x[1]) }) : 'Here:\n```json\n' + JSON.stringify(data([good, good, good])) + '\n```' } }] }) };
  assert.deepEqual((await writeLesson(strong, 'T', source)).models, ['@cf/openai/gpt-oss-120b']);
});
test('reasons are cut from answers and questions with careless choices are dropped', () => {
  const reasoned = { ...good, correct: 'Postpone the flight, because rain does harm.', wrong: ['Fly at once, since it is dry', 'Fly higher up', 'Fly much lower'] };
  const careless = { ...good, wrong: ['Ignore the moisture', 'bbbbb', 'ccccc'] };
  const out = tidy(data([reasoned, careless]), source + ' Postpone the flight.', () => 0);
  assert.equal(out.questions.length, 1);
  assert.deepEqual(out.questions[0].options.slice(0, 2), ['Postpone the flight', 'Fly at once']);
});
test('the checker removes unsupported answers, and easy ones when enough remain', async () => {
  const run = (count, flags) => writeLesson({ run: async (m, input) => (input.messages[0].content.startsWith('You check an exam')
    ? { response: { answers: [...input.messages[1].content.matchAll(/^([ABCD])\. right$/gm)].map(x => x[1]), ...flags } }
    : { response: data(Array.from({ length: count }, (_, i) => ({ ...good, question: 'Q' + 'abcdef'[i] }))) }) }, 'T', source);
  const names = async (...a) => (await run(...a)).questions.map(q => q.question);
  assert.deepEqual(await names(6, { unsupported: [1], giveaway: [2, 3] }), ['Qd', 'Qe', 'Qf']);
  assert.deepEqual(await names(5, { unsupported: [1], giveaway: [2, 3] }), ['Qb', 'Qc', 'Qd', 'Qe']);
});
