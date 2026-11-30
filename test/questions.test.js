import test from 'node:test'; import assert from 'node:assert/strict';
import { bookQuestions, byModule, fillQuestions, courseQuestions } from '../public/questions.js';
import { mixed, reordered } from '../public/course.js';
const exam = `Practice Test 1
1. How high may the kite fly over
the north field?
A. 200 feet
B. 300 feet
C. 500 feet
Correct Answer:  B. 300 feet
Explanation: The north field has a kite ceiling.
It applies all day.
2.Who inspects the string before a launch?
A. The spectator
B. The vendor
C. The flyer
Correct
Answer:
C. The flyer
Explanation: Flyers inspect string.
3. Which answer is damaged here?
A. One thing
B. Another thing
Correct Answer: B. One thing
Practice Test 2
1. What colour is the launch flag at the field?
A. Red
B. Green
Correct Answer: A.Red
`;
test("the book's own questions are read with their answers, however the answer line is broken", () => {
  const out = bookQuestions(exam);
  assert.deepEqual(out.map(q => [q.test, q.options[q.answer]]), [['Practice Test 1', '300 feet'], ['Practice Test 1', 'The flyer'], ['Practice Test 2', 'Red']]);
  assert.equal(out[0].question, 'How high may the kite fly over the north field?');
  assert.equal(out[0].why, 'The north field has a kite ceiling. It applies all day.'); // stops before the next question
  assert.deepEqual(bookQuestions('1. A list item.\nA. no answer line'), []);
});
const kites = `Kite Rules
A flyer must keep the kite below 300 feet (91 meters) above the north field at all times.
The string must be inspected at least 15 minutes before each launch from the field.
Suppose a flyer plans a 45-minute session with friends on a windy afternoon.
Box Kite: A framed design with two open cells that holds steady in strong wind.
Delta Kite: A triangular design that lifts easily when the wind is very light indeed.
Sled Kite: A frameless design that fills with air and folds flat to be carried home.
Stunt Kite: A steerable design with two lines that can turn loops above the crowd.`;
test('fill-in questions come from amounts and set-out terms, and made-up stories are skipped', () => {
  const out = fillQuestions(kites);
  const amounts = out.filter(q => q.question.startsWith('Fill'));
  assert.deepEqual(amounts.map(q => q.options[q.answer]), ['300 feet', '15 minutes']);
  assert.ok(!amounts[0].question.includes('91 meters'));
  assert.ok(amounts[0].question.startsWith('Fill in the blank: A flyer')); // the heading is not part of the sentence
  for (const q of out) assert.equal(new Set(q.options).size, 4);
  const box = out.find(q => q.options[q.answer] === 'Box Kite');
  assert.match(box.question, /framed design/);
  assert.equal(out.filter(q => q.question.startsWith('Which')).length, 4);
});
test('questions go to the module that teaches them, and practice tests stay whole', () => {
  const chapters = [{ idx: 0, title: 'Chapter 1: Heights', text: 'The kite ceiling over the north field is 300 feet. Flyers watch the height.' },
    { idx: 1, title: 'Chapter 2: String', text: 'A flyer inspects the string before launch. Worn string is replaced.' },
    { idx: 2, title: 'Practice Exams', text: exam + exam }];
  const placed = byModule(bookQuestions(exam), chapters);
  assert.equal(placed[0][0].options[placed[0][0].answer], '300 feet');
  assert.equal(placed[2], undefined);
  const all = courseQuestions(chapters);
  assert.deepEqual(all.tests.map(t => t.name), ['Practice Test 1', 'Practice Test 2']);
  assert.deepEqual(all.modules[2], { book: [], fill: [] });
  const asked = [...all.modules[0].book, ...all.modules[1].book].map(q => q.question);
  assert.ok(asked.length && new Set(asked).size === asked.length); // printed twice, asked once
});
test('a quiz mixes the three kinds and keeps printed order where it matters', () => {
  const some = (from, n) => Array.from({ length: n }, (_, i) => ({ from, question: from + i, options: ['a', 'b', 'c', 'd'], answer: 1 }));
  const full = mixed({ ai: some('ai', 10), book: some('book', 50), fill: some('fill', 30) });
  assert.deepEqual(['book', 'fill', 'ai'].map(k => full.filter(q => q.from === k).length), [9, 5, 6]);
  const short = mixed({ book: some('book', 50) });
  assert.equal(short.length, 20);
  assert.equal(new Set(short.map(q => q.question)).size, 20);
  const fixed = { options: ['x', 'y', 'Both A and B'], answer: 2 };
  assert.equal(reordered(fixed), fixed);
});
test('choices that are nearly the same term are never offered together', () => {
  const terms = ['Real Time Data', 'Real Time Updates', 'Radar Imagery', 'Forecast Models', 'Class B Airspace', 'Class C Airspace'];
  const text = terms.map((t, i) => `${t}: A thing numbered ${i} that pilots look at before they set off on a flight.`).join('\n');
  for (let i = 0; i < 20; i++) for (const q of fillQuestions(text)) assert.ok(!(q.options.includes('Real Time Data') && q.options.includes('Real Time Updates')));
  assert.ok(fillQuestions(text).some(q => q.options.includes('Class B Airspace') && q.options.includes('Class C Airspace')));
});
